package com.lanbridge.share

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Pure-Kotlin Offline Local Wi-Fi / Hotspot HTTP/1.1 + SSE Server.
 * Allows any PC on the same Wi-Fi or Phone Hotspot to open http://<phone-ip>:8765/
 * and exchange real-time messages, files with captions, and live popup notifications
 * with ZERO internet connection.
 */
class LanHttpServer(
    context: Context,
    initialDeviceName: String,
    private val transferManager: SocketTransferManager,
    private val onIncomingAlert: (senderName: String, kindLabel: String, body: String, peerId: String?) -> Unit = { _, _, _, _ -> }
) {
    companion object {
        private const val TAG = "LanHttpServer"
        const val DEFAULT_PORT = 8765
        private const val IO_BUFFER_BYTES = 64 * 1024
        private const val MAX_JSON_BODY_BYTES = 512 * 1024
    }

    private data class SharedFileEntry(
        val id: String,
        val uri: Uri,
        val fileName: String,
        val fileSize: Long,
        val mimeType: String,
        val caption: String?,
        val timestamp: Long = System.currentTimeMillis()
    )

    private data class SseClient(
        val id: String,
        val socket: Socket,
        val output: OutputStream
    )

    private val appContext = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var localDeviceName: String = initialDeviceName

    @Volatile
    private var serverSocket: ServerSocket? = null

    @Volatile
    private var boundPort: Int = DEFAULT_PORT

    private val sseClients = CopyOnWriteArrayList<SseClient>()
    private val sharedFiles = ConcurrentHashMap<String, SharedFileEntry>()

    private val _lanUrl = MutableStateFlow<String?>(null)
    val lanUrl: StateFlow<String?> = _lanUrl.asStateFlow()

    private val _connectedPcCount = MutableStateFlow(0)
    val connectedPcCount: StateFlow<Int> = _connectedPcCount.asStateFlow()

    fun start() {
        scope.launch {
            try {
                stopInternal()
                val socket = try {
                    ServerSocket(DEFAULT_PORT).apply { reuseAddress = true }
                } catch (_: Exception) {
                    ServerSocket(0).apply { reuseAddress = true }
                }
                serverSocket = socket
                boundPort = socket.localPort
                refreshLanAddress()
                Log.d(TAG, "Offline LAN HTTP portal listening on port $boundPort (${_lanUrl.value})")

                launch {
                    while (isActive && serverSocket != null && !socket.isClosed) {
                        delay(15_000)
                        sendSseComment("ping")
                        refreshLanAddress()
                    }
                }

                while (isActive && !socket.isClosed) {
                    val client = try {
                        socket.accept()
                    } catch (e: Exception) {
                        if (!socket.isClosed) Log.w(TAG, "HTTP accept interrupted", e)
                        break
                    }
                    launch { handleClient(client) }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed starting LanHttpServer", e)
            }
        }
    }

    fun updateDeviceName(newName: String) {
        if (newName.isBlank()) return
        localDeviceName = newName.trim()
        val payload = JSONObject().apply {
            put("deviceName", localDeviceName)
            put("lanUrl", _lanUrl.value ?: "")
        }
        broadcastSseEvent("device", payload.toString())
    }

    fun refreshLanAddress(): String? {
        val ip = detectLocalIpv4Address()
        val url = ip?.let { "http://$it:$boundPort" }
        _lanUrl.value = url
        return url
    }

    fun broadcastMessage(
        msgId: String,
        text: String,
        senderName: String = localDeviceName,
        recordInDb: Boolean = true,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false
    ) {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return
        if (recordInDb) {
            transferManager.recordMessage(
                id = msgId,
                text = cleaned,
                peerName = "Offline LAN PC",
                direction = TransferDirection.SENT,
                replyToSender = replyToSender,
                replyToText = replyToText,
                isForwarded = isForwarded,
                targetPeerId = "offline-lan"
            )
        }
        val payload = JSONObject().apply {
            put("id", msgId)
            put("senderName", senderName)
            put("text", cleaned)
            put("direction", "from-phone")
            if (!replyToSender.isNullOrBlank()) put("replyToSender", replyToSender)
            if (!replyToText.isNullOrBlank()) put("replyToText", replyToText)
            if (isForwarded) put("forwarded", true)
            put("timestamp", System.currentTimeMillis())
        }
        broadcastSseEvent("message", payload.toString())
    }

    fun shareUrisToOfflinePcs(
        uris: List<Uri>,
        caption: String? = null,
        recordInDb: Boolean = true,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false,
        overrideFileName: String? = null
    ) {
        if (uris.isEmpty()) return
        scope.launch {
            uris.forEachIndexed { index, uri ->
                val meta = queryUriMeta(uri)
                val id = UUID.randomUUID().toString()
                val itemCaption = if (index == 0) caption?.trim()?.takeIf { it.isNotEmpty() } else null
                val resolvedName = if (index == 0 && !overrideFileName.isNullOrBlank()) {
                    overrideFileName.trim()
                } else {
                    meta.first
                }
                val entry = SharedFileEntry(
                    id = id,
                    uri = uri,
                    fileName = resolvedName,
                    fileSize = meta.second,
                    mimeType = meta.third,
                    caption = itemCaption
                )
                sharedFiles[id] = entry

                if (recordInDb) {
                    transferManager.recordExternalOutgoingStart(
                        transferId = id,
                        fileName = entry.fileName,
                        fileSize = entry.fileSize,
                        mimeType = entry.mimeType,
                        peerName = "Offline LAN PC",
                        caption = itemCaption,
                        sourceUri = uri.toString(),
                        targetPeerId = "offline-lan",
                        replyToSender = if (index == 0) replyToSender else null,
                        replyToText = if (index == 0) replyToText else null,
                        isForwarded = isForwarded
                    )
                    transferManager.recordExternalOutgoingComplete(id, 0.0, "Offline LAN PC")
                }

                val payload = JSONObject().apply {
                    put("id", id)
                    put("name", entry.fileName)
                    put("size", entry.fileSize)
                    put("mime", entry.mimeType)
                    put("senderName", localDeviceName)
                    if (!itemCaption.isNullOrBlank()) put("caption", itemCaption)
                    if (index == 0 && !replyToSender.isNullOrBlank()) put("replyToSender", replyToSender)
                    if (index == 0 && !replyToText.isNullOrBlank()) put("replyToText", replyToText)
                    if (isForwarded) put("forwarded", true)
                    put("downloadUrl", "/api/file?id=$id")
                    put("timestamp", entry.timestamp)
                }
                broadcastSseEvent("file", payload.toString())
            }
        }
    }

    fun stop() {
        stopInternal()
    }

    fun destroy() {
        stopInternal()
        scope.cancel()
    }

    private fun stopInternal() {
        sseClients.forEach { client ->
            runCatching { client.socket.close() }
        }
        sseClients.clear()
        _connectedPcCount.value = 0
        runCatching { serverSocket?.close() }
        serverSocket = null
    }

    private fun handleClient(socket: Socket) {
        var keepOpenForSse = false
        try {
            socket.soTimeout = 30_000
            val input = BufferedInputStream(socket.getInputStream(), IO_BUFFER_BYTES)
            val output = socket.getOutputStream()

            val requestLine = readHttpLine(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readHttpLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val key = line.substring(0, colon).trim().lowercase()
                    val value = line.substring(colon + 1).trim()
                    headers[key] = value
                }
            }

            val path = rawTarget.substringBefore('?')
            val query = rawTarget.substringAfter('?', "")

            if (method == "OPTIONS") {
                writeEmptyCors(output)
                return
            }

            when {
                method == "GET" && (path == "/" || path == "/index.html") -> {
                    val html = buildOfflinePortalHtml(localDeviceName)
                    writeResponse(output, 200, "OK", "text/html; charset=utf-8", html.toByteArray(Charsets.UTF_8))
                }
                method == "GET" && path == "/api/info" -> {
                    val info = buildInfoJson()
                    writeResponse(output, 200, "OK", "application/json; charset=utf-8", info.toByteArray(Charsets.UTF_8))
                }
                method == "GET" && path == "/api/events" -> {
                    keepOpenForSse = true
                    socket.soTimeout = 0
                    registerSseClient(socket, output)
                }
                method == "POST" && path == "/api/message" -> {
                    handleIncomingMessage(input, output, headers)
                }
                method == "POST" && path == "/api/upload" -> {
                    handleIncomingUpload(input, output, headers)
                }
                method == "GET" && path == "/api/file" -> {
                    val fileId = parseQueryParam(query, "id")
                    handleFileDownload(output, fileId)
                }
                else -> {
                    writeResponse(output, 404, "Not Found", "text/plain; charset=utf-8", "Not found".toByteArray(Charsets.UTF_8))
                }
            }
        } catch (e: Exception) {
            if (!keepOpenForSse) {
                Log.w(TAG, "HTTP client handling error: ${e.message}")
            }
        } finally {
            if (!keepOpenForSse) {
                runCatching { socket.close() }
            }
        }
    }

    private fun registerSseClient(socket: Socket, output: OutputStream) {
        val header = buildString {
            append("HTTP/1.1 200 OK\r\n")
            append("Content-Type: text/event-stream; charset=utf-8\r\n")
            append("Cache-Control: no-cache\r\n")
            append("Connection: keep-alive\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("\r\n")
        }
        output.write(header.toByteArray(Charsets.UTF_8))
        val readyPayload = JSONObject().apply {
            put("deviceName", localDeviceName)
            put("lanUrl", _lanUrl.value ?: "")
            put("connectedAt", System.currentTimeMillis())
        }
        output.write("event: ready\ndata: $readyPayload\n\n".toByteArray(Charsets.UTF_8))
        output.flush()

        val client = SseClient(UUID.randomUUID().toString(), socket, output)
        sseClients.add(client)
        _connectedPcCount.value = sseClients.size

        // Replay recent shared phone files so newly opened offline PC browsers can grab them immediately
        sharedFiles.values.sortedByDescending { it.timestamp }.take(10).reversed().forEach { entry ->
            val payload = JSONObject().apply {
                put("id", entry.id)
                put("name", entry.fileName)
                put("size", entry.fileSize)
                put("mime", entry.mimeType)
                put("senderName", localDeviceName)
                if (!entry.caption.isNullOrBlank()) put("caption", entry.caption)
                put("downloadUrl", "/api/file?id=${entry.id}")
                put("timestamp", entry.timestamp)
                put("replay", true)
            }
            runCatching {
                synchronized(client.output) {
                    client.output.write("event: file\ndata: $payload\n\n".toByteArray(Charsets.UTF_8))
                    client.output.flush()
                }
            }
        }
    }

    private fun broadcastSseEvent(eventName: String, jsonData: String) {
        val frame = "event: $eventName\ndata: $jsonData\n\n".toByteArray(Charsets.UTF_8)
        val dead = mutableListOf<SseClient>()
        for (client in sseClients) {
            try {
                synchronized(client.output) {
                    client.output.write(frame)
                    client.output.flush()
                }
            } catch (_: Exception) {
                dead.add(client)
            }
        }
        if (dead.isNotEmpty()) {
            dead.forEach {
                sseClients.remove(it)
                runCatching { it.socket.close() }
            }
            _connectedPcCount.value = sseClients.size
        }
    }

    private fun sendSseComment(comment: String) {
        val frame = ": $comment\n\n".toByteArray(Charsets.UTF_8)
        val dead = mutableListOf<SseClient>()
        for (client in sseClients) {
            try {
                synchronized(client.output) {
                    client.output.write(frame)
                    client.output.flush()
                }
            } catch (_: Exception) {
                dead.add(client)
            }
        }
        if (dead.isNotEmpty()) {
            dead.forEach {
                sseClients.remove(it)
                runCatching { it.socket.close() }
            }
            _connectedPcCount.value = sseClients.size
        }
    }

    private fun handleIncomingMessage(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>
    ) {
        val contentLength = headers["content-length"]?.toIntOrNull()?.coerceIn(0, MAX_JSON_BODY_BYTES) ?: 0
        val bodyBytes = readExactBytes(input, contentLength)
        val json = runCatching { JSONObject(String(bodyBytes, Charsets.UTF_8)) }.getOrNull()
        val text = json?.optString("text", "")?.trim().orEmpty()
        val senderName = json?.optString("senderName", "Offline PC")?.trim().orEmpty().ifBlank { "Offline PC" }
        if (text.isEmpty()) {
            writeResponse(output, 400, "Bad Request", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"Empty message\"}".toByteArray(Charsets.UTF_8))
            return
        }

        val id = "lan-msg-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
        transferManager.recordMessage(id, text, senderName, TransferDirection.RECEIVED)
        onIncomingAlert(senderName, "New Message (Offline LAN)", text, "offline-lan")

        val res = JSONObject().apply {
            put("ok", true)
            put("id", id)
            put("timestamp", System.currentTimeMillis())
        }
        writeResponse(output, 200, "OK", "application/json; charset=utf-8", res.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleIncomingUpload(
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>
    ) {
        val contentLength = headers["content-length"]?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
        val fileName = decodeHeader(headers["x-file-name"], "offline_file_${System.currentTimeMillis()}.bin")
        val mimeType = decodeHeader(headers["x-mime-type"], "application/octet-stream")
        val senderName = decodeHeader(headers["x-sender-name"], "Offline PC")
        val caption = decodeHeader(headers["x-caption"], "").takeIf { it.isNotBlank() }

        val transferId = UUID.randomUUID().toString()
        val handle = transferManager.beginExternalIncoming(
            transferId = transferId,
            rawFileName = fileName,
            fileSize = contentLength,
            mimeType = mimeType,
            peerName = senderName,
            caption = caption
        )

        if (handle == null) {
            writeResponse(output, 500, "Internal Server Error", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"Cannot open receive folder\"}".toByteArray(Charsets.UTF_8))
            return
        }

        try {
            val buffer = ByteArray(IO_BUFFER_BYTES)
            var remaining = contentLength
            while (remaining > 0L) {
                val toRead = minOf(buffer.size.toLong(), remaining).toInt()
                val read = input.read(buffer, 0, toRead)
                if (read == -1) break
                val chunk = if (read == buffer.size) buffer.copyOf() else buffer.copyOf(read)
                transferManager.writeExternalIncomingChunk(handle, chunk)
                remaining -= read
            }
            if (contentLength > 0L && remaining > 0L) {
                throw IllegalStateException("Incomplete upload (${contentLength - remaining} / $contentLength bytes)")
            }
            val finishedOk = transferManager.finishExternalIncoming(handle)
            if (!finishedOk) {
                throw IllegalStateException("Failed finalizing uploaded file")
            }

            val alertBody = if (!caption.isNullOrBlank()) "$fileName\n\"$caption\"" else fileName
            onIncomingAlert(senderName, "File Received (Offline LAN)", alertBody, "offline-lan")

            val res = JSONObject().apply {
                put("ok", true)
                put("id", transferId)
                put("fileName", handle.fileName)
                put("savedLocation", handle.displayPath)
            }
            writeResponse(output, 200, "OK", "application/json; charset=utf-8", res.toString().toByteArray(Charsets.UTF_8))
        } catch (e: Exception) {
            transferManager.failExternalIncoming(handle, e.message ?: "Upload interrupted")
            writeResponse(output, 500, "Internal Server Error", "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"Upload failed\"}".toByteArray(Charsets.UTF_8))
        }
    }

    private fun handleFileDownload(output: OutputStream, fileId: String?) {
        val entry = fileId?.let { sharedFiles[it] }
        if (entry == null) {
            writeResponse(output, 404, "Not Found", "text/plain; charset=utf-8", "File no longer available".toByteArray(Charsets.UTF_8))
            return
        }
        val stream = runCatching { appContext.contentResolver.openInputStream(entry.uri) }.getOrNull()
        if (stream == null) {
            writeResponse(output, 404, "Not Found", "text/plain; charset=utf-8", "Cannot open file stream".toByteArray(Charsets.UTF_8))
            return
        }

        val safeDispositionName = entry.fileName.replace("\"", "_")
        val header = buildString {
            append("HTTP/1.1 200 OK\r\n")
            append("Content-Type: ${entry.mimeType.ifBlank { "application/octet-stream" }}\r\n")
            if (entry.fileSize > 0L) append("Content-Length: ${entry.fileSize}\r\n")
            append("Content-Disposition: attachment; filename=\"$safeDispositionName\"\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(header.toByteArray(Charsets.UTF_8))

        val buffer = ByteArray(IO_BUFFER_BYTES)
        BufferedInputStream(stream, IO_BUFFER_BYTES).use { buffered ->
            while (true) {
                val read = buffered.read(buffer)
                if (read == -1) break
                output.write(buffer, 0, read)
            }
        }
        output.flush()
    }

    private fun buildInfoJson(): String {
        val arr = JSONArray()
        transferManager.transfers.value.take(40).forEach { rec ->
            arr.put(
                JSONObject().apply {
                    put("id", rec.id)
                    put("fileName", rec.fileName)
                    put("fileSize", rec.fileSize)
                    put("mimeType", rec.mimeType)
                    put("peerName", rec.peerName)
                    put("direction", rec.direction.name.lowercase())
                    put("status", rec.status.name.lowercase())
                    put("timestamp", rec.timestampMillis)
                    put("isMessage", rec.isMessage)
                    if (!rec.messageText.isNullOrBlank()) put("messageText", rec.messageText)
                    if (sharedFiles.containsKey(rec.id)) put("downloadUrl", "/api/file?id=${rec.id}")
                }
            )
        }
        return JSONObject().apply {
            put("deviceName", localDeviceName)
            put("lanUrl", _lanUrl.value ?: "")
            put("connectedPcs", sseClients.size)
            put("history", arr)
        }.toString()
    }

    private fun queryUriMeta(uri: Uri): Triple<String, Long, String> {
        var name = "file_${System.currentTimeMillis()}"
        var size = 0L
        val mime = appContext.contentResolver.getType(uri) ?: "application/octet-stream"
        appContext.contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nIdx >= 0) cursor.getString(nIdx)?.takeIf { it.isNotBlank() }?.let { name = it }
                if (sIdx >= 0 && !cursor.isNull(sIdx)) size = cursor.getLong(sIdx)
            }
        }
        return Triple(name, size, mime)
    }

    private fun detectLocalIpv4Address(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            var fallback: String? = null
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val name = iface.name.lowercase()
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val host = addr.hostAddress ?: continue
                        if (name.contains("wlan") || name.contains("ap") || name.contains("swlan") || name.contains("wifi")) {
                            return host
                        }
                        if (fallback == null) fallback = host
                    }
                }
            }
            fallback
        } catch (_: Exception) {
            null
        }
    }

    private fun readHttpLine(input: BufferedInputStream): String? {
        val out = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (out.size() == 0) null else out.toString("UTF-8")
            }
            if (b == '\n'.code) {
                val bytes = out.toByteArray()
                val len = if (bytes.isNotEmpty() && prev == '\r'.code) bytes.size - 1 else bytes.size
                return String(bytes, 0, len, Charsets.UTF_8)
            }
            out.write(b)
            prev = b
        }
    }

    private fun readExactBytes(input: BufferedInputStream, length: Int): ByteArray {
        if (length <= 0) return ByteArray(0)
        val out = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val read = input.read(out, offset, length - offset)
            if (read == -1) break
            offset += read
        }
        return if (offset == length) out else out.copyOf(offset)
    }

    private fun decodeHeader(raw: String?, fallback: String): String {
        if (raw.isNullOrBlank()) return fallback
        return runCatching { URLDecoder.decode(raw, "UTF-8") }.getOrDefault(raw).ifBlank { fallback }
    }

    private fun parseQueryParam(query: String, key: String): String? {
        if (query.isBlank()) return null
        return query.split("&").firstNotNullOfOrNull { pair ->
            val idx = pair.indexOf('=')
            if (idx > 0 && pair.substring(0, idx) == key) {
                runCatching { URLDecoder.decode(pair.substring(idx + 1), "UTF-8") }.getOrNull()
            } else null
        }
    }

    private fun writeEmptyCors(output: OutputStream) {
        val resp = buildString {
            append("HTTP/1.1 204 No Content\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
            append("Access-Control-Allow-Headers: Content-Type, X-File-Name, X-Mime-Type, X-Sender-Name, X-Caption\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(resp.toByteArray(Charsets.UTF_8))
        output.flush()
    }

    private fun writeResponse(
        output: OutputStream,
        code: Int,
        reason: String,
        contentType: String,
        body: ByteArray
    ) {
        val header = buildString {
            append("HTTP/1.1 $code $reason\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: ${body.size}\r\n")
            append("Cache-Control: no-cache\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(header.toByteArray(Charsets.UTF_8))
        output.write(body)
        output.flush()
    }

    private fun escapeHtml(text: String): String {
        return text
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
    }

    private fun buildOfflinePortalHtml(phoneName: String): String {
        val safePhone = escapeHtml(phoneName)
        return """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>LANBridge Offline Direct · $safePhone</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #090D16; color: #F8FAFC; min-height: 100vh; display: flex; flex-direction: column; }
  header { padding: 14px 20px; background: #111827; border-bottom: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .logo { width: 34px; height: 34px; border-radius: 10px; background: linear-gradient(135deg,#6366F1,#06B6D4); display: grid; place-items: center; font-weight: 800; color: #fff; }
  .badge { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(16,185,129,0.14); border: 1px solid rgba(16,185,129,0.35); color: #6EE7B7; }
  .controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  input[type="text"] { background: rgba(15,23,42,0.9); border: 1px solid rgba(255,255,255,0.14); color: #F8FAFC; border-radius: 10px; padding: 8px 12px; font-size: 13px; outline: none; }
  input[type="text"]:focus { border-color: #38BDF8; }
  button { border: none; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .btn-primary { background: linear-gradient(135deg,#6366F1,#06B6D4); color: #fff; }
  .btn-ghost { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); color: #E2E8F0; }
  main { flex: 1; max-width: 920px; width: 100%; margin: 0 auto; padding: 18px; display: flex; flex-direction: column; gap: 14px; }
  .feed { flex: 1; min-height: 320px; max-height: 60vh; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 18px; background: rgba(17,24,39,0.75); border: 1px solid rgba(255,255,255,0.08); }
  .item { padding: 12px 14px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.08); background: rgba(15,23,42,0.9); display: flex; flex-direction: column; gap: 6px; }
  .item.from-pc { border-color: rgba(56,189,248,0.28); }
  .item.from-phone { border-color: rgba(16,185,129,0.32); }
  .item-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12px; color: #94A3B8; }
  .item-text { font-size: 14px; color: #F8FAFC; white-space: pre-wrap; word-break: break-word; }
  .caption { font-size: 13px; color: #BAE6FD; background: rgba(56,189,248,0.1); border-left: 3px solid #38BDF8; padding: 6px 10px; border-radius: 6px; }
  .composer { background: #111827; border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .composer-row { display: flex; gap: 8px; flex-wrap: wrap; }
  .composer-row input { flex: 1; min-width: 200px; }
  .staged { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { font-size: 12px; background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.3); color: #BAE6FD; padding: 4px 10px; border-radius: 8px; display: inline-flex; align-items: center; gap: 6px; }
  .popup-stack { position: fixed; top: 16px; right: 16px; width: min(360px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: 10px; z-index: 9999; }
  .popup { background: #0F172A; border: 1px solid rgba(56,189,248,0.5); border-radius: 16px; padding: 12px 14px; box-shadow: 0 18px 40px rgba(0,0,0,0.55); display: flex; flex-direction: column; gap: 8px; animation: slideIn 0.2s ease; }
  @keyframes slideIn { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: translateX(0); } }
  .popup-reply { display: flex; gap: 6px; }
  .popup-reply input { flex: 1; padding: 6px 10px; font-size: 12px; }
  .drop-active { outline: 3px dashed #38BDF8; outline-offset: -8px; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <div class="logo">LB</div>
    <div>
      <div style="font-weight:700;font-size:15px">LANBridge Offline Wi-Fi Direct</div>
      <div style="font-size:12px;color:#94A3B8">Phone: <strong id="phoneName" style="color:#E2E8F0">$safePhone</strong> · Zero-Internet Local Mode</div>
    </div>
  </div>
  <div class="controls">
    <span id="connBadge" class="badge">Connecting...</span>
    <input id="pcNameInput" type="text" placeholder="PC Name" style="width:150px" />
    <button id="notifBtn" class="btn-ghost" type="button">Enable Popups</button>
  </div>
</header>

<main>
  <div id="feed" class="feed"></div>

  <div class="composer">
    <div id="stagedFiles" class="staged"></div>
    <div class="composer-row">
      <button id="pickBtn" class="btn-ghost" type="button">+ Any Files</button>
      <input id="fileInput" type="file" multiple hidden />
      <input id="msgInput" type="text" placeholder="Type a message or file caption... (Drop files anywhere)" />
      <button id="sendBtn" class="btn-primary" type="button">Send</button>
    </div>
    <div id="statusLine" style="font-size:12px;color:#94A3B8">Works over local Wi-Fi or Phone Hotspot with no internet required.</div>
  </div>
</main>

<div id="popupStack" class="popup-stack"></div>

<script>
(function() {
  var feed = document.getElementById('feed');
  var msgInput = document.getElementById('msgInput');
  var fileInput = document.getElementById('fileInput');
  var pickBtn = document.getElementById('pickBtn');
  var sendBtn = document.getElementById('sendBtn');
  var stagedEl = document.getElementById('stagedFiles');
  var statusLine = document.getElementById('statusLine');
  var connBadge = document.getElementById('connBadge');
  var pcNameInput = document.getElementById('pcNameInput');
  var phoneNameEl = document.getElementById('phoneName');
  var notifBtn = document.getElementById('notifBtn');
  var popupStack = document.getElementById('popupStack');

  var pcName = localStorage.getItem('lanbridge_offline_pc_name') || 'PC Browser';
  pcNameInput.value = pcName;
  pcNameInput.addEventListener('change', function() {
    pcName = (pcNameInput.value || 'PC Browser').trim();
    localStorage.setItem('lanbridge_offline_pc_name', pcName);
  });

  var stagedFiles = [];

  function playChime() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(980, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
    } catch (e) {}
  }

  function formatBytes(n) {
    if (!n || n <= 0) return '0 B';
    var u = ['B','KB','MB','GB'];
    var i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
    return (n / Math.pow(1024, i)).toFixed(1) + ' ' + u[i];
  }

  function showPopup(sender, kind, body, downloadUrl) {
    // Do not popup when the chat window is already open & focused
    if (!document.hidden && document.hasFocus()) return;
    playChime();
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try { new Notification(sender + ' · ' + kind, { body: body }); } catch (e) {}
    }
    var card = document.createElement('div');
    card.className = 'popup';

    var head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;';
    var title = document.createElement('strong');
    title.style.color = '#38BDF8';
    title.textContent = sender + ' · ' + kind;
    var closeBtn = document.createElement('button');
    closeBtn.className = 'btn-ghost';
    closeBtn.style.cssText = 'padding:2px 8px;font-size:11px;';
    closeBtn.textContent = '×';
    closeBtn.onclick = function() { card.remove(); };
    head.appendChild(title);
    head.appendChild(closeBtn);
    card.appendChild(head);

    var txt = document.createElement('div');
    txt.style.cssText = 'font-size:13px;color:#F8FAFC;white-space:pre-wrap;word-break:break-word;';
    txt.textContent = body;
    card.appendChild(txt);

    if (downloadUrl) {
      var dl = document.createElement('a');
      dl.href = downloadUrl;
      dl.download = '';
      dl.textContent = 'Download File';
      dl.style.cssText = 'display:inline-block;font-size:12px;color:#6EE7B7;text-decoration:underline;font-weight:600;';
      card.appendChild(dl);
    }

    var replyRow = document.createElement('div');
    replyRow.className = 'popup-reply';
    var replyInput = document.createElement('input');
    replyInput.type = 'text';
    replyInput.placeholder = 'Quick reply...';
    var replyBtn = document.createElement('button');
    replyBtn.className = 'btn-primary';
    replyBtn.style.cssText = 'padding:6px 10px;font-size:12px;';
    replyBtn.textContent = 'Reply';
    replyBtn.onclick = function() {
      var v = replyInput.value.trim();
      if (!v) return;
      sendTextMessage(v);
      card.remove();
    };
    replyInput.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') replyBtn.click();
    });
    replyRow.appendChild(replyInput);
    replyRow.appendChild(replyBtn);
    card.appendChild(replyRow);

    popupStack.prepend(card);
    setTimeout(function() {
      if (document.activeElement !== replyInput && card.parentNode) card.remove();
    }, 9000);
  }

  function addFeedItem(opts) {
    var row = document.createElement('div');
    row.className = 'item ' + (opts.fromPc ? 'from-pc' : 'from-phone');

    var head = document.createElement('div');
    head.className = 'item-head';
    var left = document.createElement('span');
    left.textContent = (opts.fromPc ? 'You (' + pcName + ')' : opts.sender) + ' · ' + (opts.isMessage ? 'Message' : 'File');
    var right = document.createElement('span');
    right.textContent = new Date(opts.timestamp || Date.now()).toLocaleTimeString();
    head.appendChild(left);
    head.appendChild(right);
    row.appendChild(head);

    if (opts.isMessage) {
      var p = document.createElement('div');
      p.className = 'item-text';
      p.textContent = opts.text;
      row.appendChild(p);

      var copyBtn = document.createElement('button');
      copyBtn.className = 'btn-ghost';
      copyBtn.style.cssText = 'align-self:flex-start;padding:4px 10px;font-size:11px;';
      copyBtn.textContent = 'Copy Message';
      copyBtn.onclick = function() {
        if (navigator.clipboard) navigator.clipboard.writeText(opts.text);
        copyBtn.textContent = 'Copied';
        setTimeout(function() { copyBtn.textContent = 'Copy Message'; }, 1200);
      };
      row.appendChild(copyBtn);
    } else {
      var fn = document.createElement('div');
      fn.className = 'item-text';
      fn.style.fontWeight = '600';
      fn.textContent = opts.fileName + (opts.fileSize ? ' (' + formatBytes(opts.fileSize) + ')' : '');
      row.appendChild(fn);

      if (opts.caption) {
        var cap = document.createElement('div');
        cap.className = 'caption';
        cap.textContent = opts.caption;
        row.appendChild(cap);
      }

      if (opts.downloadUrl) {
        var a = document.createElement('a');
        a.href = opts.downloadUrl;
        a.download = opts.fileName || '';
        a.className = 'btn-primary';
        a.style.cssText = 'display:inline-block;align-self:flex-start;padding:6px 12px;border-radius:8px;text-decoration:none;font-size:12px;';
        a.textContent = 'Download File';
        row.appendChild(a);
      }
    }

    feed.prepend(row);
  }

  function renderStaged() {
    stagedEl.innerHTML = '';
    stagedFiles.forEach(function(file, idx) {
      var chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = file.name + ' (' + formatBytes(file.size) + ') ';
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.style.cssText = 'background:transparent;color:#F8FAFC;padding:0 2px;font-size:13px;';
      rm.textContent = '×';
      rm.onclick = function() {
        stagedFiles.splice(idx, 1);
        renderStaged();
      };
      chip.appendChild(rm);
      stagedEl.appendChild(chip);
    });
  }

  function sendTextMessage(text) {
    statusLine.textContent = 'Sending message...';
    return fetch('/api/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text, senderName: pcName })
    }).then(function(r) { return r.json(); }).then(function(res) {
      if (res.ok) {
        addFeedItem({ fromPc: true, sender: pcName, isMessage: true, text: text, timestamp: res.timestamp });
        statusLine.textContent = 'Message delivered directly over local Wi-Fi.';
      }
    }).catch(function() {
      statusLine.textContent = 'Failed sending message. Check Wi-Fi connection.';
    });
  }

  function uploadFiles(files, caption) {
    var chain = Promise.resolve();
    files.forEach(function(file, index) {
      chain = chain.then(function() {
        var itemCaption = index === 0 ? caption : '';
        statusLine.textContent = 'Sending ' + file.name + ' (' + (index + 1) + '/' + files.length + ')...';
        return fetch('/api/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name),
            'X-Mime-Type': encodeURIComponent(file.type || 'application/octet-stream'),
            'X-Sender-Name': encodeURIComponent(pcName),
            'X-Caption': encodeURIComponent(itemCaption || '')
          },
          body: file
        }).then(function(r) { return r.json(); }).then(function(res) {
          if (res.ok) {
            addFeedItem({
              fromPc: true,
              sender: pcName,
              isMessage: false,
              fileName: file.name,
              fileSize: file.size,
              caption: itemCaption
            });
          }
        });
      });
    });
    return chain.then(function() {
      statusLine.textContent = 'Transfer complete over zero-internet Wi-Fi.';
    }).catch(function() {
      statusLine.textContent = 'Upload interrupted. Check Wi-Fi connection.';
    });
  }

  function handleSend() {
    var text = msgInput.value.trim();
    if (stagedFiles.length > 0) {
      var batch = stagedFiles.slice();
      stagedFiles = [];
      renderStaged();
      msgInput.value = '';
      uploadFiles(batch, text);
    } else if (text) {
      msgInput.value = '';
      sendTextMessage(text);
    }
  }

  pickBtn.onclick = function() { fileInput.click(); };
  fileInput.onchange = function() {
    if (fileInput.files && fileInput.files.length) {
      for (var i = 0; i < fileInput.files.length; i++) stagedFiles.push(fileInput.files[i]);
      renderStaged();
      fileInput.value = '';
    }
  };
  sendBtn.onclick = handleSend;
  msgInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') handleSend();
  });

  window.addEventListener('dragover', function(e) { e.preventDefault(); document.body.classList.add('drop-active'); });
  window.addEventListener('dragleave', function() { document.body.classList.remove('drop-active'); });
  window.addEventListener('drop', function(e) {
    e.preventDefault();
    document.body.classList.remove('drop-active');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      for (var i = 0; i < e.dataTransfer.files.length; i++) stagedFiles.push(e.dataTransfer.files[i]);
      renderStaged();
    }
  });

  notifBtn.onclick = function() {
    if ('Notification' in window) {
      Notification.requestPermission().then(function(p) {
        notifBtn.textContent = p === 'granted' ? 'Popups Enabled' : 'Popups Blocked';
      });
    }
  };

  fetch('/api/info').then(function(r) { return r.json(); }).then(function(info) {
    if (info.deviceName) phoneNameEl.textContent = info.deviceName;
    if (Array.isArray(info.history)) {
      info.history.slice().reverse().forEach(function(rec) {
        addFeedItem({
          fromPc: rec.direction === 'received',
          sender: rec.direction === 'received' ? rec.peerName : (info.deviceName || 'Phone'),
          isMessage: !!rec.isMessage,
          text: rec.messageText || rec.fileName,
          fileName: rec.fileName,
          fileSize: rec.fileSize,
          caption: rec.isMessage ? '' : (rec.messageText || ''),
          downloadUrl: rec.downloadUrl || '',
          timestamp: rec.timestamp
        });
      });
    }
  }).catch(function() {});

  var es = new EventSource('/api/events');
  es.onopen = function() { connBadge.textContent = 'Offline Direct · Connected'; };
  es.onerror = function() { connBadge.textContent = 'Reconnecting...'; };
  es.addEventListener('device', function(ev) {
    try {
      var d = JSON.parse(ev.data);
      if (d.deviceName) phoneNameEl.textContent = d.deviceName;
    } catch (e) {}
  });
  es.addEventListener('message', function(ev) {
    try {
      var m = JSON.parse(ev.data);
      addFeedItem({ fromPc: false, sender: m.senderName || 'Phone', isMessage: true, text: m.text, timestamp: m.timestamp });
      showPopup(m.senderName || 'Phone', 'New Message', m.text, null);
    } catch (e) {}
  });
  es.addEventListener('file', function(ev) {
    try {
      var f = JSON.parse(ev.data);
      addFeedItem({
        fromPc: false,
        sender: f.senderName || 'Phone',
        isMessage: false,
        fileName: f.name,
        fileSize: f.size,
        caption: f.caption || '',
        downloadUrl: f.downloadUrl,
        timestamp: f.timestamp
      });
      if (!f.replay) {
        var preview = f.name + (f.caption ? '\n"' + f.caption + '"' : '');
        showPopup(f.senderName || 'Phone', 'File Ready', preview, f.downloadUrl);
      }
    } catch (e) {}
  });
})();
</script>
</body>
</html>"""
    }
}
