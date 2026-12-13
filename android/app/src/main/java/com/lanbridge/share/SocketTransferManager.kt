package com.lanbridge.share

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import androidx.core.content.FileProvider
import androidx.documentfile.provider.DocumentFile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

enum class TransferDirection {
    SENT,
    RECEIVED
}

enum class TransferStatus {
    IN_PROGRESS,
    COMPLETED,
    FAILED
}

data class TransferRecord(
    val id: String = UUID.randomUUID().toString(),
    val fileName: String,
    val fileSize: Long,
    val mimeType: String,
    val peerName: String,
    val direction: TransferDirection,
    val progressPercent: Int = 0,
    val speedMbps: Double = 0.0,
    val status: TransferStatus = TransferStatus.IN_PROGRESS,
    val savedLocation: String? = null,
    val errorMessage: String? = null,
    val timestampMillis: Long = System.currentTimeMillis(),
    val isMessage: Boolean = false,
    val messageText: String? = null,
    val fileUri: String? = null,
    val targetPeerId: String? = null,
    val replyToSender: String? = null,
    val replyToText: String? = null,
    val isForwarded: Boolean = false
)

class SocketTransferManager(
    context: Context,
    initialDeviceName: String
) {
    companion object {
        private const val TAG = "SocketTransferManager"
        private const val CHUNK_SIZE_BYTES = 64 * 1024 // 64 KB streaming buffer
        private const val CONNECT_TIMEOUT_MS = 10_000
        private const val MAX_HEADER_BYTES = 64 * 1024
        private const val SUBDIR_NAME = "LANBridge"
        private const val PREFS_NAME = "lanbridge_prefs"
        private const val KEY_RECEIVE_FOLDER_URI = "receive_folder_uri"
    }

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val historyDb = TransferHistoryDbHelper(appContext)
    private val notificationHelper = TransferNotificationHelper(appContext)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var localDeviceName: String = initialDeviceName

    private var serverSocket: ServerSocket? = null
    private val activeSockets = ConcurrentHashMap<String, Socket>()
    private val cancelledIds = Collections.synchronizedSet(HashSet<String>())

    private val _listeningPort = MutableStateFlow(0)
    val listeningPort: StateFlow<Int> = _listeningPort.asStateFlow()

    private val _transfers = MutableStateFlow<List<TransferRecord>>(historyDb.loadAllTransfers())
    val transfers: StateFlow<List<TransferRecord>> = _transfers.asStateFlow()

    private val _receiveFolderUri = MutableStateFlow<Uri?>(loadPersistedReceiveFolder())
    val receiveFolderUri: StateFlow<Uri?> = _receiveFolderUri.asStateFlow()

    private val _receiveFolderLabel = MutableStateFlow(formatFolderLabel(_receiveFolderUri.value))
    val receiveFolderLabel: StateFlow<String> = _receiveFolderLabel.asStateFlow()

    @Volatile
    var shouldSuppressNotification: ((peerName: String?) -> Boolean)? = null

    @Volatile
    var onTransferStateChanged: (() -> Unit)? = null

    fun hasActiveTransfers(): Boolean {
        return _transfers.value.any { it.status == TransferStatus.IN_PROGRESS }
    }

    fun activeTransferSummary(): String? {
        val active = _transfers.value.filter { it.status == TransferStatus.IN_PROGRESS }
        if (active.isEmpty()) return null
        val first = active.first()
        val verb = if (first.direction == TransferDirection.SENT) "Sending" else "Receiving"
        return if (active.size == 1) {
            "$verb ${first.fileName} (${first.progressPercent}%)"
        } else {
            "$verb ${first.fileName} (${first.progressPercent}%) + ${active.size - 1} more"
        }
    }

    fun updateLocalDeviceName(newName: String) {
        if (newName.isNotBlank()) {
            localDeviceName = newName.trim()
        }
    }

    fun setReceiveFolder(treeUri: Uri?) {
        _receiveFolderUri.value = treeUri
        _receiveFolderLabel.value = formatFolderLabel(treeUri)
        if (treeUri != null) {
            prefs.edit().putString(KEY_RECEIVE_FOLDER_URI, treeUri.toString()).apply()
        } else {
            prefs.edit().remove(KEY_RECEIVE_FOLDER_URI).apply()
        }
    }

    fun clearCompletedHistory() {
        historyDb.clearSettledTransfers()
        _transfers.update { list -> list.filter { it.status == TransferStatus.IN_PROGRESS } }
    }

    fun cancelTransfer(id: String) {
        cancelledIds.add(id)
        activeSockets.remove(id)?.let { sock ->
            runCatching { sock.close() }
        }
        val current = _transfers.value.firstOrNull { it.id == id }
        if (current != null && current.status == TransferStatus.IN_PROGRESS) {
            markFailed(id, "Cancelled")
        }
    }

    fun deleteTransfer(id: String) {
        cancelTransfer(id)
        runCatching { historyDb.deleteTransfer(id) }
        _transfers.update { list -> list.filterNot { it.id == id } }
        onTransferStateChanged?.invoke()
    }

    fun renameTransfer(id: String, rawNewName: String): Boolean {
        val cleaned = rawNewName.trim()
        if (cleaned.isEmpty()) return false
        val existing = _transfers.value.firstOrNull { it.id == id } ?: return false

        val updated = if (existing.isMessage) {
            existing.copy(
                fileName = cleaned.take(60),
                messageText = cleaned,
                fileSize = cleaned.toByteArray(Charsets.UTF_8).size.toLong()
            )
        } else {
            val safeName = sanitizeFileName(cleaned)
            var nextSavedLocation = existing.savedLocation
            // Best-effort rename on disk / SAF / MediaStore if we own the saved file
            existing.fileUri?.let { uriStr ->
                runCatching {
                    val uri = Uri.parse(uriStr)
                    if (uri.scheme == "content") {
                        val doc = DocumentFile.fromSingleUri(appContext, uri)
                        if (doc != null && doc.renameTo(safeName)) {
                            nextSavedLocation = nextSavedLocation?.substringBeforeLast('/')?.let { "$it/$safeName" } ?: safeName
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            val cv = ContentValues().apply {
                                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                            }
                            if (appContext.contentResolver.update(uri, cv, null, null) > 0) {
                                nextSavedLocation = "Downloads/$SUBDIR_NAME/$safeName"
                            }
                        }
                    } else if (uri.scheme == "file" && uri.path != null) {
                        val oldFile = File(uri.path!!)
                        val newFile = File(oldFile.parentFile, safeName)
                        if (oldFile.exists() && !newFile.exists() && oldFile.renameTo(newFile)) {
                            nextSavedLocation = newFile.absolutePath
                        }
                    }
                }
            }
            existing.copy(
                fileName = safeName,
                savedLocation = nextSavedLocation
            )
        }

        _transfers.update { list -> list.map { if (it.id == id) updated else it } }
        persistRecord(updated)
        return true
    }

    fun saveTransferCopy(record: TransferRecord, resolvedSourceUri: Uri? = null): String? {
        return try {
            if (record.isMessage) {
                val textBody = record.messageText ?: record.fileName
                val baseName = sanitizeFileName(record.fileName.take(36)).removeSuffix(".txt")
                val fileName = "$baseName.txt"
                val sink = openDownloadSink(fileName, "text/plain")
                try {
                    BufferedOutputStream(sink.outputStream, CHUNK_SIZE_BYTES).use { out ->
                        out.write(textBody.toByteArray(Charsets.UTF_8))
                        out.flush()
                    }
                    sink.onComplete()
                    sink.displayPath
                } catch (e: Exception) {
                    runCatching { sink.onAbort() }
                    throw e
                }
            } else {
                val uri = resolvedSourceUri
                    ?: record.fileUri?.let { runCatching { Uri.parse(it) }.getOrNull() }
                    ?: return null
                val inputStream = appContext.contentResolver.openInputStream(uri) ?: return null
                val safeName = sanitizeFileName(record.fileName)
                val safeMime = record.mimeType.ifBlank { "application/octet-stream" }
                val sink = openDownloadSink(safeName, safeMime)
                try {
                    inputStream.use { input ->
                        BufferedOutputStream(sink.outputStream, CHUNK_SIZE_BYTES).use { out ->
                            val buf = ByteArray(CHUNK_SIZE_BYTES)
                            while (true) {
                                val r = input.read(buf)
                                if (r == -1) break
                                out.write(buf, 0, r)
                            }
                            out.flush()
                        }
                    }
                    sink.onComplete()
                    // Update record savedLocation & fileUri so opening/resending uses the saved copy
                    _transfers.update { list ->
                        list.map {
                            if (it.id == record.id) {
                                val updated = it.copy(
                                    savedLocation = sink.displayPath,
                                    fileUri = sink.savedUri ?: it.fileUri
                                )
                                persistRecord(updated)
                                updated
                            } else {
                                it
                            }
                        }
                    }
                    sink.displayPath
                } catch (e: Exception) {
                    runCatching { sink.onAbort() }
                    throw e
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed saving copy of ${record.fileName}", e)
            null
        }
    }

    fun startServer(onPortReady: (Int) -> Unit) {
        scope.launch {
            try {
                stopServer()
                val socket = ServerSocket(0).apply {
                    reuseAddress = true
                }
                serverSocket = socket
                val assignedPort = socket.localPort
                _listeningPort.value = assignedPort
                onPortReady(assignedPort)
                Log.d(TAG, "Embedded TCP file server listening on port $assignedPort")

                while (isActive && !socket.isClosed) {
                    val client = try {
                        socket.accept()
                    } catch (e: Exception) {
                        if (!socket.isClosed) {
                            Log.w(TAG, "ServerSocket accept interrupted", e)
                        }
                        break
                    }
                    launch { handleIncomingClient(client) }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to start TCP ServerSocket", e)
            }
        }
    }

    fun sendFiles(targetDevice: LanDevice, uris: List<Uri>) {
        if (uris.isEmpty()) return
        scope.launch {
            for (uri in uris) {
                sendSingleFile(targetDevice, uri)
            }
        }
    }

    fun sendFilesToMultipleDevices(targets: List<LanDevice>, uris: List<Uri>) {
        if (targets.isEmpty() || uris.isEmpty()) return
        for (target in targets) {
            sendFiles(target, uris)
        }
    }

    data class ExternalReceiveHandle(
        val id: String,
        val fileName: String,
        val fileSize: Long,
        val startedNanos: Long,
        var receivedBytes: Long,
        var lastUiUpdateMillis: Long,
        internal val sink: BufferedOutputStream,
        internal val displayPath: String,
        internal val savedUri: String?,
        internal val onComplete: () -> Unit,
        internal val onAbort: () -> Unit
    )

    fun recordMessage(
        id: String,
        text: String,
        peerName: String,
        direction: TransferDirection,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false,
        targetPeerId: String? = null
    ) {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return
        val record = TransferRecord(
            id = id,
            fileName = cleaned.take(60),
            fileSize = cleaned.toByteArray(Charsets.UTF_8).size.toLong(),
            mimeType = "text/plain",
            peerName = peerName,
            direction = direction,
            progressPercent = 100,
            speedMbps = 0.0,
            status = TransferStatus.COMPLETED,
            savedLocation = if (direction == TransferDirection.RECEIVED) "Local DB" else "Sent",
            isMessage = true,
            messageText = cleaned,
            targetPeerId = targetPeerId,
            replyToSender = replyToSender?.trim()?.takeIf { it.isNotEmpty() },
            replyToText = replyToText?.trim()?.takeIf { it.isNotEmpty() },
            isForwarded = isForwarded
        )
        addOrUpdateRecord(record)
        historyDb.upsertTransfer(record)
        if (direction == TransferDirection.RECEIVED && shouldSuppressNotification?.invoke(peerName) != true) {
            notificationHelper.notifyIncomingMessage(id, peerName, cleaned, targetPeerId)
        }
    }

    fun beginExternalIncoming(
        transferId: String,
        rawFileName: String,
        fileSize: Long,
        mimeType: String,
        peerName: String,
        caption: String? = null,
        targetPeerId: String? = null,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false
    ): ExternalReceiveHandle? {
        return try {
            val safeName = sanitizeFileName(rawFileName)
            val safeMime = mimeType.ifBlank { "application/octet-stream" }
            addOrUpdateRecord(
                TransferRecord(
                    id = transferId,
                    fileName = safeName,
                    fileSize = fileSize.coerceAtLeast(0L),
                    mimeType = safeMime,
                    peerName = peerName,
                    direction = TransferDirection.RECEIVED,
                    progressPercent = 0,
                    speedMbps = 0.0,
                    status = TransferStatus.IN_PROGRESS,
                    messageText = caption?.trim()?.takeIf { it.isNotEmpty() },
                    targetPeerId = targetPeerId,
                    replyToSender = replyToSender?.trim()?.takeIf { it.isNotEmpty() },
                    replyToText = replyToText?.trim()?.takeIf { it.isNotEmpty() },
                    isForwarded = isForwarded
                )
            )
            onTransferStateChanged?.invoke()
            val sink = openDownloadSink(safeName, safeMime)
            ExternalReceiveHandle(
                id = transferId,
                fileName = safeName,
                fileSize = fileSize.coerceAtLeast(0L),
                startedNanos = System.nanoTime(),
                receivedBytes = 0L,
                lastUiUpdateMillis = 0L,
                sink = BufferedOutputStream(sink.outputStream, CHUNK_SIZE_BYTES),
                displayPath = sink.displayPath,
                savedUri = sink.savedUri,
                onComplete = sink.onComplete,
                onAbort = sink.onAbort
            )
        } catch (e: Exception) {
            Log.e(TAG, "Failed opening receive sink for WebRTC file $rawFileName", e)
            markFailed(transferId, e.message ?: "Failed opening receive folder")
            null
        }
    }

    fun writeExternalIncomingChunk(handle: ExternalReceiveHandle, chunk: ByteArray) {
        handle.sink.write(chunk)
        handle.receivedBytes += chunk.size
        val nowMillis = System.currentTimeMillis()
        if (nowMillis - handle.lastUiUpdateMillis >= 100L || (handle.fileSize > 0L && handle.receivedBytes >= handle.fileSize)) {
            handle.lastUiUpdateMillis = nowMillis
            val elapsedSec = ((System.nanoTime() - handle.startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
            val speedMbps = (handle.receivedBytes / (1024.0 * 1024.0)) / elapsedSec
            val pct = if (handle.fileSize > 0L) {
                ((handle.receivedBytes * 100) / handle.fileSize).toInt().coerceIn(0, 100)
            } else {
                100
            }
            updateProgress(handle.id, pct, speedMbps)
        }
    }

    fun finishExternalIncoming(handle: ExternalReceiveHandle): Boolean {
        return try {
            handle.sink.flush()
            handle.sink.close()
            if (handle.fileSize > 0L && handle.receivedBytes < handle.fileSize) {
                handle.onAbort()
                markFailed(
                    handle.id,
                    "Incomplete file (${handle.receivedBytes} / ${handle.fileSize} bytes) — tap to resend"
                )
                return false
            }
            handle.onComplete()
            val elapsedSec = ((System.nanoTime() - handle.startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
            val finalSpeed = (handle.receivedBytes / (1024.0 * 1024.0)) / elapsedSec
            markCompleted(handle.id, finalSpeed, handle.displayPath, handle.savedUri)
            true
        } catch (e: Exception) {
            runCatching { handle.onAbort() }
            markFailed(handle.id, e.message ?: "Failed finalizing file")
            false
        }
    }

    fun failExternalIncoming(handle: ExternalReceiveHandle, reason: String) {
        runCatching { handle.sink.close() }
        runCatching { handle.onAbort() }
        markFailed(handle.id, reason)
    }

    fun recordExternalOutgoingStart(
        transferId: String,
        fileName: String,
        fileSize: Long,
        mimeType: String,
        peerName: String,
        caption: String? = null,
        sourceUri: String? = null,
        targetPeerId: String? = null,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false
    ) {
        addOrUpdateRecord(
            TransferRecord(
                id = transferId,
                fileName = sanitizeFileName(fileName),
                fileSize = fileSize,
                mimeType = mimeType.ifBlank { "application/octet-stream" },
                peerName = peerName,
                direction = TransferDirection.SENT,
                progressPercent = 0,
                speedMbps = 0.0,
                status = TransferStatus.IN_PROGRESS,
                messageText = caption?.trim()?.takeIf { it.isNotEmpty() },
                fileUri = sourceUri,
                targetPeerId = targetPeerId,
                replyToSender = replyToSender?.trim()?.takeIf { it.isNotEmpty() },
                replyToText = replyToText?.trim()?.takeIf { it.isNotEmpty() },
                isForwarded = isForwarded
            )
        )
        onTransferStateChanged?.invoke()
    }

    fun recordExternalOutgoingProgress(transferId: String, percent: Int, speedMbps: Double) {
        updateProgress(transferId, percent.coerceIn(0, 100), speedMbps)
    }

    fun recordExternalOutgoingComplete(transferId: String, speedMbps: Double, peerName: String) {
        markCompleted(transferId, speedMbps, "Sent to $peerName")
    }

    fun recordExternalOutgoingFailed(transferId: String, reason: String) {
        markFailed(transferId, reason)
    }

    fun stopServer() {
        try {
            serverSocket?.close()
        } catch (e: Exception) {
            Log.w(TAG, "Error closing ServerSocket", e)
        }
        serverSocket = null
        _listeningPort.value = 0
    }

    fun destroy() {
        stopServer()
        scope.cancel()
    }

    private fun sendSingleFile(target: LanDevice, uri: Uri) {
        val meta = queryUriMetadata(uri)
        val transferId = UUID.randomUUID().toString()

        addOrUpdateRecord(
            TransferRecord(
                id = transferId,
                fileName = meta.fileName,
                fileSize = meta.fileSize,
                mimeType = meta.mimeType,
                peerName = target.displayName,
                direction = TransferDirection.SENT,
                progressPercent = 0,
                speedMbps = 0.0,
                status = TransferStatus.IN_PROGRESS,
                fileUri = uri.toString(),
                targetPeerId = target.serviceName
            )
        )
        onTransferStateChanged?.invoke()

        try {
            Socket().use { socket ->
                activeSockets[transferId] = socket
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress(target.hostAddress, target.port), CONNECT_TIMEOUT_MS)

                val dataOut = DataOutputStream(BufferedOutputStream(socket.getOutputStream(), CHUNK_SIZE_BYTES))

                val headerJson = JSONObject().apply {
                    put("fileName", meta.fileName)
                    put("fileSize", meta.fileSize)
                    put("mimeType", meta.mimeType)
                    put("senderName", localDeviceName)
                }.toString().toByteArray(Charsets.UTF_8)

                // Binary framing protocol: [4-byte HeaderLength][UTF-8 JSON Header][Raw File Stream]
                dataOut.writeInt(headerJson.size)
                dataOut.write(headerJson)

                val inputStream = appContext.contentResolver.openInputStream(uri)
                    ?: throw IllegalStateException("Cannot open selected file stream")

                val buffer = ByteArray(CHUNK_SIZE_BYTES)
                var totalSent = 0L
                val startedNanos = System.nanoTime()
                var lastUiUpdateMillis = 0L

                BufferedInputStream(inputStream, CHUNK_SIZE_BYTES).use { bufferedIn ->
                    while (true) {
                        if (cancelledIds.contains(transferId)) {
                            throw IllegalStateException("Cancelled")
                        }
                        val read = bufferedIn.read(buffer)
                        if (read == -1) break
                        dataOut.write(buffer, 0, read)
                        totalSent += read

                        val nowMillis = System.currentTimeMillis()
                        if (nowMillis - lastUiUpdateMillis >= 100L || totalSent == meta.fileSize) {
                            lastUiUpdateMillis = nowMillis
                            val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                            val speedMbps = (totalSent / (1024.0 * 1024.0)) / elapsedSec
                            val percent = if (meta.fileSize > 0) {
                                ((totalSent * 100) / meta.fileSize).toInt().coerceIn(0, 100)
                            } else {
                                100
                            }
                            updateProgress(transferId, percent, speedMbps)
                        }
                    }
                }
                dataOut.flush()

                val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                val finalSpeed = (totalSent / (1024.0 * 1024.0)) / elapsedSec
                markCompleted(transferId, finalSpeed, "Sent to ${target.displayName}")
            }
        } catch (e: Exception) {
            val cancelled = cancelledIds.remove(transferId)
            Log.e(TAG, "Failed sending ${meta.fileName} to ${target.hostAddress}:${target.port}", e)
            markFailed(transferId, if (cancelled) "Cancelled" else (e.message ?: "Socket transfer failed"))
        } finally {
            activeSockets.remove(transferId)
            cancelledIds.remove(transferId)
        }
    }

    private fun handleIncomingClient(clientSocket: Socket) {
        var transferId: String? = null
        try {
            clientSocket.use { socket ->
                val dataIn = DataInputStream(BufferedInputStream(socket.getInputStream(), CHUNK_SIZE_BYTES))

                val headerLength = dataIn.readInt()
                if (headerLength <= 0 || headerLength > MAX_HEADER_BYTES) {
                    throw IllegalArgumentException("Invalid header frame length: $headerLength")
                }

                val headerBytes = ByteArray(headerLength)
                dataIn.readFully(headerBytes)
                val header = JSONObject(String(headerBytes, Charsets.UTF_8))

                val rawFileName = header.optString("fileName", "received_file.bin")
                val safeFileName = sanitizeFileName(rawFileName)
                val fileSize = header.optLong("fileSize", 0L).coerceAtLeast(0L)
                val mimeType = header.optString("mimeType", "application/octet-stream")
                val senderName = header.optString("senderName", socket.inetAddress?.hostAddress ?: "LAN Peer")

                val id = UUID.randomUUID().toString()
                transferId = id
                activeSockets[id] = socket

                addOrUpdateRecord(
                    TransferRecord(
                        id = id,
                        fileName = safeFileName,
                        fileSize = fileSize,
                        mimeType = mimeType,
                        peerName = senderName,
                        direction = TransferDirection.RECEIVED,
                        progressPercent = 0,
                        speedMbps = 0.0,
                        status = TransferStatus.IN_PROGRESS
                    )
                )
                onTransferStateChanged?.invoke()

                val sink = openDownloadSink(safeFileName, mimeType)
                val buffer = ByteArray(CHUNK_SIZE_BYTES)
                var totalReceived = 0L
                val startedNanos = System.nanoTime()
                var lastUiUpdateMillis = 0L

                try {
                    BufferedOutputStream(sink.outputStream, CHUNK_SIZE_BYTES).use { out ->
                        while (fileSize == 0L || totalReceived < fileSize) {
                            if (cancelledIds.contains(id)) {
                                throw IllegalStateException("Cancelled")
                            }
                            val toRead = if (fileSize > 0L) {
                                minOf(buffer.size.toLong(), fileSize - totalReceived).toInt()
                            } else {
                                buffer.size
                            }
                            val read = dataIn.read(buffer, 0, toRead)
                            if (read == -1) break
                            out.write(buffer, 0, read)
                            totalReceived += read

                            val nowMillis = System.currentTimeMillis()
                            if (nowMillis - lastUiUpdateMillis >= 100L || (fileSize > 0L && totalReceived >= fileSize)) {
                                lastUiUpdateMillis = nowMillis
                                val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                                val speedMbps = (totalReceived / (1024.0 * 1024.0)) / elapsedSec
                                val percent = if (fileSize > 0L) {
                                    ((totalReceived * 100) / fileSize).toInt().coerceIn(0, 100)
                                } else {
                                    100
                                }
                                updateProgress(id, percent, speedMbps)
                            }
                        }
                        out.flush()
                    }
                    if (fileSize > 0L && totalReceived < fileSize) {
                        throw IllegalStateException("Incomplete LAN transfer ($totalReceived / $fileSize bytes)")
                    }
                    sink.onComplete()
                } catch (writeErr: Exception) {
                    sink.onAbort()
                    throw writeErr
                }

                val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                val finalSpeed = (totalReceived / (1024.0 * 1024.0)) / elapsedSec
                markCompleted(id, finalSpeed, sink.displayPath, sink.savedUri)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error receiving incoming file stream", e)
            transferId?.let { tid ->
                val cancelled = cancelledIds.remove(tid)
                markFailed(tid, if (cancelled) "Cancelled" else (e.message ?: "Receive failed"))
            }
        } finally {
            transferId?.let { tid ->
                activeSockets.remove(tid)
                cancelledIds.remove(tid)
            }
        }
    }

    private data class DownloadSink(
        val outputStream: OutputStream,
        val displayPath: String,
        val savedUri: String?,
        val onComplete: () -> Unit,
        val onAbort: () -> Unit
    )

    private fun openDownloadSink(fileName: String, mimeType: String): DownloadSink {
        // 1. Honor manually configured SAF receive folder if set and writable
        val customTreeUri = _receiveFolderUri.value
        if (customTreeUri != null) {
            try {
                val treeDoc = DocumentFile.fromTreeUri(appContext, customTreeUri)
                if (treeDoc != null && treeDoc.canWrite()) {
                    val uniqueName = deduplicateDocumentName(treeDoc, fileName)
                    val safeMime = mimeType.ifBlank { "application/octet-stream" }
                    val createdDoc = treeDoc.createFile(safeMime, uniqueName)
                        ?: throw IllegalStateException("Could not create file in custom folder")
                    val stream = appContext.contentResolver.openOutputStream(createdDoc.uri)
                        ?: throw IllegalStateException("Could not open stream in custom folder")

                    return DownloadSink(
                        outputStream = stream,
                        displayPath = "${formatFolderLabel(customTreeUri)}/$uniqueName",
                        savedUri = createdDoc.uri.toString(),
                        onComplete = {},
                        onAbort = { createdDoc.delete() }
                    )
                }
            } catch (e: Exception) {
                Log.w(TAG, "Custom receive folder unavailable, falling back to Downloads/LANBridge", e)
            }
        }

        // 2. Default public Downloads/LANBridge directory
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = appContext.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$SUBDIR_NAME")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Failed to create MediaStore entry in Downloads/$SUBDIR_NAME")

            val stream = resolver.openOutputStream(itemUri)
                ?: throw IllegalStateException("Failed to open MediaStore output stream")

            DownloadSink(
                outputStream = stream,
                displayPath = "Downloads/$SUBDIR_NAME/$fileName",
                savedUri = itemUri.toString(),
                onComplete = {
                    val doneValues = ContentValues().apply {
                        put(MediaStore.Downloads.IS_PENDING, 0)
                    }
                    resolver.update(itemUri, doneValues, null, null)
                },
                onAbort = {
                    resolver.delete(itemUri, null, null)
                }
            )
        } else {
            @Suppress("DEPRECATION")
            val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            val targetDir = File(downloadsDir, SUBDIR_NAME).apply {
                if (!exists()) mkdirs()
            }
            val targetFile = deduplicateFile(targetDir, fileName)
            val providerUri = runCatching {
                FileProvider.getUriForFile(
                    appContext,
                    "${appContext.packageName}.fileprovider",
                    targetFile
                ).toString()
            }.getOrNull() ?: Uri.fromFile(targetFile).toString()
            DownloadSink(
                outputStream = FileOutputStream(targetFile),
                displayPath = targetFile.absolutePath,
                savedUri = providerUri,
                onComplete = {},
                onAbort = {
                    if (targetFile.exists()) targetFile.delete()
                }
            )
        }
    }

    private fun deduplicateDocumentName(directory: DocumentFile, fileName: String): String {
        if (directory.findFile(fileName) == null) return fileName
        val dotIndex = fileName.lastIndexOf('.')
        val base = if (dotIndex > 0) fileName.substring(0, dotIndex) else fileName
        val ext = if (dotIndex > 0) fileName.substring(dotIndex) else ""
        var counter = 1
        while (counter < 999) {
            val candidate = "${base}_($counter)$ext"
            if (directory.findFile(candidate) == null) return candidate
            counter++
        }
        return "${base}_${System.currentTimeMillis()}$ext"
    }

    private fun deduplicateFile(directory: File, fileName: String): File {
        var candidate = File(directory, fileName)
        if (!candidate.exists()) return candidate
        val dotIndex = fileName.lastIndexOf('.')
        val base = if (dotIndex > 0) fileName.substring(0, dotIndex) else fileName
        val ext = if (dotIndex > 0) fileName.substring(dotIndex) else ""
        var counter = 1
        while (candidate.exists()) {
            candidate = File(directory, "${base}_($counter)$ext")
            counter++
        }
        return candidate
    }

    private fun loadPersistedReceiveFolder(): Uri? {
        val raw = prefs.getString(KEY_RECEIVE_FOLDER_URI, null) ?: return null
        return runCatching { Uri.parse(raw) }.getOrNull()
    }

    private fun formatFolderLabel(treeUri: Uri?): String {
        if (treeUri == null) return "Downloads/$SUBDIR_NAME (Default)"
        val decoded = Uri.decode(treeUri.lastPathSegment ?: treeUri.toString())
        return decoded.substringAfterLast(':').ifBlank { decoded }
    }

    private fun persistRecord(record: TransferRecord) {
        runCatching { historyDb.upsertTransfer(record) }
    }

    private data class UriFileMeta(
        val fileName: String,
        val fileSize: Long,
        val mimeType: String
    )

    private fun queryUriMetadata(uri: Uri): UriFileMeta {
        var name = "file_${System.currentTimeMillis()}"
        var size = 0L
        val mime = appContext.contentResolver.getType(uri) ?: "application/octet-stream"

        appContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) {
                        cursor.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { name = it }
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        size = cursor.getLong(sizeIdx)
                    }
                }
            }

        return UriFileMeta(
            fileName = sanitizeFileName(name),
            fileSize = size,
            mimeType = mime
        )
    }

    private fun sanitizeFileName(raw: String): String {
        return raw.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[\\r\\n\\t:*?\"<>|]"), "_")
            .trim()
            .ifBlank { "lanbridge_file_${System.currentTimeMillis()}" }
    }

    private fun addOrUpdateRecord(record: TransferRecord) {
        _transfers.update { list -> listOf(record) + list }
    }

    private fun updateProgress(id: String, progressPercent: Int, speedMbps: Double) {
        _transfers.update { list ->
            list.map { item ->
                if (item.id == id) {
                    item.copy(progressPercent = progressPercent, speedMbps = speedMbps)
                } else {
                    item
                }
            }
        }
        onTransferStateChanged?.invoke()
    }

    private fun markCompleted(
        id: String,
        finalSpeedMbps: Double,
        savedLocation: String,
        savedUri: String? = null
    ) {
        var completedRecord: TransferRecord? = null
        _transfers.update { list ->
            list.map { item ->
                if (item.id == id) {
                    val done = item.copy(
                        progressPercent = 100,
                        speedMbps = finalSpeedMbps,
                        status = TransferStatus.COMPLETED,
                        savedLocation = savedLocation,
                        fileUri = savedUri ?: item.fileUri
                    )
                    completedRecord = done
                    done
                } else {
                    item
                }
            }
        }
        completedRecord?.let { rec ->
            persistRecord(rec)
            if (shouldSuppressNotification?.invoke(rec.peerName) != true) {
                notificationHelper.notifyTransferCompleted(rec)
            }
        }
        onTransferStateChanged?.invoke()
    }

    private fun markFailed(id: String, error: String) {
        var failedRecord: TransferRecord? = null
        _transfers.update { list ->
            list.map { item ->
                if (item.id == id) {
                    val failed = item.copy(
                        status = TransferStatus.FAILED,
                        errorMessage = error
                    )
                    failedRecord = failed
                    failed
                } else {
                    item
                }
            }
        }
        failedRecord?.let { persistRecord(it) }
        onTransferStateChanged?.invoke()
    }
}
