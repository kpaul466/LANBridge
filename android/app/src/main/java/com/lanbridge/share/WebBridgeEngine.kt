package com.lanbridge.share

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.util.Collections
import java.util.TreeMap
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

data class WebPeerDevice(
    val peerId: String,
    val name: String,
    val platform: String,
    val transport: String = "Connected",
    val deviceKey: String? = null,
    val lastSeen: Long = System.currentTimeMillis()
)

private data class MqttBrokerSpec(
    val name: String,
    val url: String,
    val username: String? = null,
    val password: String? = null
)

/**
 * 100% Native Kotlin OkHttp Multi-Channel Bridge Engine (ZERO WebView!):
 * - Runs natively on Dispatchers.IO so it NEVER suspends when switching apps or locking screen
 * - Parallel Transports (4 total relays):
 *   1) HTTPS SSE Relay (https://ntfy.sh/lanbridge-v2-<ROOM>/json?since=60s) -> Port 443 plain HTTPS with 60s instant replay!
 *   2) MQTT-WSS Port 443 (wss://public.cloud.shiftr.io)
 *   3) MQTT-WSS Port 8084 (wss://broker.emqx.io:8084/mqtt)
 *   4) MQTT-WSS Port 8884 (wss://broker.hivemq.com:8884/mqtt)
 * - Strictly ordered single-thread incoming file writer prevents chunk races on multi-file transfers
 */
class WebBridgeEngine(
    context: Context,
    initialDeviceName: String,
    private val transferManager: SocketTransferManager,
    private val onUpdatePushReceived: (versionCode: Int, versionName: String, apkUrl: String, githubRepo: String?) -> Unit,
    private val onIncomingAlert: (senderName: String, kindLabel: String, body: String, peerId: String?) -> Unit = { _, _, _, _ -> }
) {
    companion object {
        private const val TAG = "WebBridgeEngine"
        private const val MQTT_CHUNK_BYTES = 16 * 1024 // 16 KB raw (~21.8 KB b64) — safely under all public MQTT broker limits
        private const val HTTPS_FALLBACK_CHUNK_BYTES = 2048
        private const val WINDOW_CHUNKS = 16 // 256 KB sliding window before waiting for receiver ACK
        private const val MAX_WS_QUEUE_BYTES = 256L * 1024L
        private const val MAX_RECOVERY_ROUNDS = 6
        private const val INCOMING_IDLE_TIMEOUT_MS = 28_000L
        private val PLAIN_TEXT = "text/plain; charset=utf-8".toMediaType()

        // Identical broker list shared with docs/app.js and src/utils/lanBridgeTransport.ts
        private val BROKER_SPECS = listOf(
            MqttBrokerSpec("shiftr-443", "wss://public.cloud.shiftr.io", "public", "public"),
            MqttBrokerSpec("emqx-8084", "wss://broker.emqx.io:8084/mqtt", null, null),
            MqttBrokerSpec("hivemq-8884", "wss://broker.hivemq.com:8884/mqtt", null, null)
        )
    }

    private class IncomingFileSession(
        val id: String,
        val peerId: String,
        val senderName: String,
        val fileName: String,
        val caption: String?,
        var expectedSize: Long,
        var totalChunks: Int,
        val handle: SocketTransferManager.ExternalReceiveHandle,
        var nextExpectedSeq: Int = 0,
        val pendingChunks: TreeMap<Int, ByteArray> = TreeMap(),
        var doneReceived: Boolean = false,
        var lastActivityMs: Long = System.currentTimeMillis(),
        var chunksSinceLastAck: Int = 0,
        var watchdogJob: Job? = null
    )

    private class PeerAckState(
        @Volatile var ackSeq: Int = -1,
        @Volatile var receivedAnyAck: Boolean = false,
        @Volatile var done: Boolean = false,
        @Volatile var failedReason: String? = null,
        @Volatile var missingSeqs: List<Int> = emptyList(),
        @Volatile var ackSignalCounter: Int = 0,
        @Volatile var lastAckMs: Long = System.currentTimeMillis()
    )

    private class OutgoingTransferState(
        val targets: List<String>,
        val peerAcks: ConcurrentHashMap<String, PeerAckState> = ConcurrentHashMap()
    ) {
        init {
            targets.forEach { peerAcks[it] = PeerAckState() }
        }
    }

    private inner class BrokerConnection(val spec: MqttBrokerSpec) {
        @Volatile var ws: WebSocket? = null
        @Volatile var subscribed: Boolean = false
        var recvBuffer: ByteArray = ByteArray(0)
        var pingJob: Job? = null
        var reconnectJob: Job? = null
    }

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val incomingWriteDispatcher = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val incomingWriteScope = CoroutineScope(SupervisorJob() + incomingWriteDispatcher)
    private val stableDeviceKey: String = loadOrCreateStableDeviceKey()
    private val clientId: String = "and-$stableDeviceKey"

    private fun loadOrCreateStableDeviceKey(): String {
        val existing = prefs.getString("stable_device_key", null)?.trim()
        if (!existing.isNullOrBlank()) return existing
        val created = "dev-${UUID.randomUUID().toString().replace("-", "").take(12)}"
        prefs.edit().putString("stable_device_key", created).apply()
        return created
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var localDeviceName: String = initialDeviceName

    @Volatile
    private var activeRoomId: String? = null

    @Volatile
    private var activeTopic: String? = null

    @Volatile
    private var activeNtfyTopic: String? = null

    @Volatile
    private var ntfyConnected: Boolean = false

    @Volatile
    private var activeNtfyCall: Call? = null

    @Volatile
    private var lastNtfyHelloMillis: Long = 0L

    private val brokerConnections = mutableListOf<BrokerConnection>()
    private val peersMap = ConcurrentHashMap<String, WebPeerDevice>()
    private val incomingSessions = ConcurrentHashMap<String, IncomingFileSession>()
    private val outgoingTransfers = ConcurrentHashMap<String, OutgoingTransferState>()
    private val outgoingJobs = ConcurrentHashMap<String, Job>()
    private val cancelledTransferIds = Collections.synchronizedSet(HashSet<String>())
    private val activeOutgoingCount = AtomicInteger(0)
    private val seenMsgIds = Collections.synchronizedSet(LinkedHashSet<String>())

    @Volatile
    var onTransferStateChanged: (() -> Unit)? = null

    fun hasActiveTransfers(): Boolean {
        return activeOutgoingCount.get() > 0 || incomingSessions.isNotEmpty()
    }

    fun cancelTransfer(transferId: String) {
        cancelledTransferIds.add(transferId)
        outgoingJobs.remove(transferId)?.cancel()
        val outState = outgoingTransfers.remove(transferId)
        if (outState != null) {
            outState.targets.forEach { tid ->
                publishSignal(
                    JSONObject().apply {
                        put("type", "file-cancel")
                        put("target", tid)
                        put("id", transferId)
                        put("reason", "Cancelled by sender")
                    },
                    includeNtfy = true
                )
            }
            transferManager.recordExternalOutgoingFailed(transferId, "Cancelled")
        }
        incomingWriteScope.launch {
            val session = incomingSessions[transferId]
            if (session != null) {
                publishSignal(
                    JSONObject().apply {
                        put("type", "file-cancel")
                        put("target", session.peerId)
                        put("id", transferId)
                        put("reason", "Cancelled by receiver")
                    },
                    includeNtfy = true
                )
                abortIncomingSession(session, "Cancelled")
            }
        }
        onTransferStateChanged?.invoke()
    }

    private var ntfyStreamJob: Job? = null
    private var heartbeatJob: Job? = null
    private var pruneJob: Job? = null

    private val _webPeers = MutableStateFlow<List<WebPeerDevice>>(emptyList())
    val webPeers: StateFlow<List<WebPeerDevice>> = _webPeers.asStateFlow()

    private val _connectionState = MutableStateFlow("Idle")
    val connectionState: StateFlow<String> = _connectionState.asStateFlow()

    @Synchronized
    fun connectToRoom(roomId: String, forceReconnect: Boolean = false) {
        val cleanRoom = roomId.trim().uppercase()
        if (cleanRoom.isBlank()) return

        if (!forceReconnect && activeRoomId == cleanRoom && (brokerConnections.isNotEmpty() || ntfyStreamJob != null)) {
            reconnectActiveRoom()
            return
        }

        teardownConnectionsLocked(sendLeave = activeTopic != null)

        activeRoomId = cleanRoom
        activeTopic = "lanbridge/v2/$cleanRoom"
        activeNtfyTopic = "lanbridge-v2-$cleanRoom"
        ntfyConnected = false
        peersMap.clear()
        _webPeers.value = emptyList()
        _connectionState.value = "Room $cleanRoom · Connecting to relays..."

        // 1. Start HTTPS SSE relay with 60-second instant replay (works through every firewall/proxy!)
        startNtfyStream(cleanRoom)

        // 2. Start 3 MQTT-over-WSS relays in parallel
        BROKER_SPECS.forEach { spec ->
            val conn = BrokerConnection(spec)
            brokerConnections.add(conn)
            openBroker(conn)
        }

        heartbeatJob = ioScope.launch {
            while (isActive && activeTopic != null) {
                delay(if (peersMap.isEmpty()) 4_500L else 10_000L)
                announceHello(null)
            }
        }

        pruneJob = ioScope.launch {
            while (isActive && activeTopic != null) {
                delay(10_000)
                val now = System.currentTimeMillis()
                var removed = false
                val iter = peersMap.entries.iterator()
                while (iter.hasNext()) {
                    val entry = iter.next()
                    if (now - entry.value.lastSeen > 45_000) {
                        iter.remove()
                        removed = true
                    }
                }
                if (removed) emitPeersAndStatus()
            }
        }
    }

    @Synchronized
    fun reconnectActiveRoom() {
        val room = activeRoomId ?: return
        if (brokerConnections.isEmpty() && ntfyStreamJob == null) {
            connectToRoom(room, forceReconnect = true)
            return
        }
        if (ntfyStreamJob?.isActive != true) {
            startNtfyStream(room)
        }
        brokerConnections.forEach { conn ->
            if (!conn.subscribed || conn.ws == null) {
                openBroker(conn)
            }
        }
        announceHello(null)
    }

    fun updateDeviceName(newName: String) {
        if (newName.isBlank()) return
        localDeviceName = newName.trim()
        announceHello(null)
    }

    @Synchronized
    fun disconnect() {
        teardownConnectionsLocked(sendLeave = true)
        activeRoomId = null
        activeTopic = null
        activeNtfyTopic = null
        ntfyConnected = false
        peersMap.clear()
        _webPeers.value = emptyList()
        _connectionState.value = "Idle"
        LanBridgeSessionService.stopSession(appContext)
    }

    fun sendMessageToWebPeer(
        targetPeerId: String?,
        text: String,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false
    ) {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return
        val peerLabel = if (targetPeerId != null) {
            peersMap[targetPeerId]?.name ?: "PC Browser"
        } else {
            "All Web Devices (${peersMap.size.coerceAtLeast(1)})"
        }
        val msgId = "msg-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
        val ts = System.currentTimeMillis()
        ioScope.launch {
            val targets = if (targetPeerId != null) listOf(targetPeerId) else peersMap.keys.toList()
            targets.forEach { tid ->
                publishSignal(
                    JSONObject().apply {
                        put("type", "chat-msg")
                        put("id", msgId)
                        put("target", tid)
                        put("senderName", localDeviceName)
                        put("text", cleaned)
                        put("timestamp", ts)
                        if (!replyToSender.isNullOrBlank()) put("replyToSender", replyToSender)
                        if (!replyToText.isNullOrBlank()) put("replyToText", replyToText)
                        if (isForwarded) put("forwarded", true)
                    },
                    includeNtfy = true
                )
            }
            if (targets.isNotEmpty()) {
                transferManager.recordMessage(
                    id = msgId,
                    text = cleaned,
                    peerName = peerLabel,
                    direction = TransferDirection.SENT,
                    replyToSender = replyToSender,
                    replyToText = replyToText,
                    isForwarded = isForwarded,
                    targetPeerId = targetPeerId
                )
            }
        }
    }

    fun sendFilesToWebPeer(
        targetPeerId: String?,
        uris: List<Uri>,
        caption: String? = null,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false,
        overrideFileName: String? = null
    ) {
        if (uris.isEmpty()) return
        val peerLabel = if (targetPeerId != null) {
            peersMap[targetPeerId]?.name ?: "PC Browser"
        } else {
            "All Web Devices (${peersMap.size})"
        }

        ioScope.launch {
            uris.forEachIndexed { index, uri ->
                val itemCaption = if (index == 0) caption?.trim()?.takeIf { it.isNotEmpty() } else null
                val customName = if (index == 0) overrideFileName?.trim()?.takeIf { it.isNotEmpty() } else null
                streamUriOverBridge(
                    targetPeerId = targetPeerId,
                    peerLabel = peerLabel,
                    uri = uri,
                    caption = itemCaption,
                    replyToSender = if (index == 0) replyToSender else null,
                    replyToText = if (index == 0) replyToText else null,
                    isForwarded = isForwarded,
                    overrideFileName = customName
                )
            }
        }
    }

    fun destroy() {
        incomingSessions.values.forEach { session ->
            session.watchdogJob?.cancel()
            transferManager.failExternalIncoming(session.handle, "Bridge closed")
        }
        incomingSessions.clear()
        outgoingTransfers.clear()
        synchronized(this) {
            teardownConnectionsLocked(sendLeave = true)
            activeRoomId = null
            activeTopic = null
            activeNtfyTopic = null
            ntfyConnected = false
        }
        ioScope.cancel()
        incomingWriteScope.cancel()
        incomingWriteDispatcher.close()
        httpClient.dispatcher.executorService.shutdown()
        httpClient.connectionPool.evictAll()
    }

    private fun teardownConnectionsLocked(sendLeave: Boolean) {
        if (sendLeave && activeTopic != null) {
            runCatching { clearRetainedPresenceLocked() }
            runCatching { publishSignal(JSONObject().put("type", "leave"), includeNtfy = true) }
        }
        heartbeatJob?.cancel()
        heartbeatJob = null
        pruneJob?.cancel()
        pruneJob = null
        ntfyStreamJob?.cancel()
        ntfyStreamJob = null
        runCatching { activeNtfyCall?.cancel() }
        activeNtfyCall = null
        ntfyConnected = false

        brokerConnections.forEach { conn ->
            synchronized(conn) {
                conn.reconnectJob?.cancel()
                conn.pingJob?.cancel()
                conn.subscribed = false
                runCatching { conn.ws?.close(1000, "disconnect") }
                conn.ws = null
            }
        }
        brokerConnections.clear()
    }

    /* ===================== HTTPS SSE STREAM (NTFY.SH WITH 60S REPLAY) ===================== */
    private fun startNtfyStream(room: String) {
        ntfyStreamJob?.cancel()
        runCatching { activeNtfyCall?.cancel() }
        val expectedNtfyTopic = "lanbridge-v2-$room"

        ntfyStreamJob = ioScope.launch {
            while (isActive && activeNtfyTopic == expectedNtfyTopic) {
                try {
                    val req = Request.Builder()
                        .url("https://ntfy.sh/$expectedNtfyTopic/json?since=60s")
                        .header("Accept", "application/x-ndjson")
                        .build()
                    val call = httpClient.newCall(req)
                    activeNtfyCall = call
                    call.execute().use { resp ->
                        if (!resp.isSuccessful) {
                            throw IOException("ntfy HTTP ${resp.code}")
                        }
                        val body = resp.body ?: throw IOException("Empty ntfy body")
                        ntfyConnected = true
                        emitPeersAndStatus()

                        // Immediately announce presence over HTTPS + MQTT
                        ioScope.launch {
                            announceHello(null)
                            delay(1_200)
                            if (activeNtfyTopic == expectedNtfyTopic) announceHello(null)
                        }

                        BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8)).use { reader ->
                            while (isActive && activeNtfyTopic == expectedNtfyTopic) {
                                val line = reader.readLine() ?: break
                                if (line.isBlank()) continue
                                val envelope = runCatching { JSONObject(line) }.getOrNull() ?: continue
                                if (envelope.optString("event") == "message") {
                                    val inner = envelope.optString("message", "")
                                    if (inner.isNotBlank()) {
                                        handleSignalJson(inner)
                                    }
                                }
                            }
                        }
                    }
                } catch (e: Exception) {
                    if (isActive && activeNtfyTopic == expectedNtfyTopic) {
                        Log.w(TAG, "HTTPS SSE stream reconnect: ${e.message}")
                    }
                } finally {
                    ntfyConnected = false
                    emitPeersAndStatus()
                }
                if (isActive && activeNtfyTopic == expectedNtfyTopic) {
                    delay(2_500)
                }
            }
        }
    }

    private fun postToNtfy(jsonPayload: String) {
        val topic = activeNtfyTopic ?: return
        // ntfy.sh plain message limit is 4096 bytes
        if (jsonPayload.toByteArray(Charsets.UTF_8).size > 3800) return
        val req = Request.Builder()
            .url("https://ntfy.sh/$topic")
            .post(jsonPayload.toRequestBody(PLAIN_TEXT))
            .build()
        httpClient.newCall(req).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                // Silent; MQTT relays run in parallel
            }
            override fun onResponse(call: Call, response: Response) {
                response.close()
            }
        })
    }

    /* ===================== MQTT-OVER-WSS BROKERS ===================== */
    private fun openBroker(conn: BrokerConnection) {
        val topicAtStart = activeTopic ?: return
        synchronized(conn) {
            conn.reconnectJob?.cancel()
            conn.pingJob?.cancel()
            conn.subscribed = false
            conn.recvBuffer = ByteArray(0)
            runCatching { conn.ws?.close(1000, "reopen") }
            conn.ws = null
        }

        val request = Request.Builder()
            .url(conn.spec.url)
            .header("Sec-WebSocket-Protocol", "mqtt")
            .build()

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val valid = synchronized(conn) {
                    (conn.ws == null || conn.ws === webSocket) && activeTopic == topicAtStart
                }
                if (!valid) {
                    webSocket.close(1000, "stale")
                    return
                }
                synchronized(conn) { conn.ws = webSocket }
                val mqttClientId = "lba-${clientId.takeLast(8)}-${UUID.randomUUID().toString().take(4)}"
                val connectPacket = buildMqttConnect(mqttClientId, conn.spec.username, conn.spec.password)
                webSocket.send(connectPacket.toByteString())
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                synchronized(conn) {
                    if (conn.ws !== webSocket || activeTopic != topicAtStart) return
                    val incoming = bytes.toByteArray()
                    conn.recvBuffer = concatBytes(conn.recvBuffer, incoming)
                    conn.recvBuffer = parseMqttBuffer(conn, webSocket, topicAtStart, conn.recvBuffer)
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                handleBrokerClosed(conn, webSocket, topicAtStart)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.w(TAG, "Broker ${conn.spec.name} failure: ${t.message}")
                handleBrokerClosed(conn, webSocket, topicAtStart)
            }
        }

        synchronized(conn) {
            conn.ws = httpClient.newWebSocket(request, listener)
        }
    }

    private fun handleBrokerClosed(conn: BrokerConnection, webSocket: WebSocket, expectedTopic: String) {
        synchronized(conn) {
            if (conn.ws !== webSocket) return
            conn.ws = null
            conn.subscribed = false
            conn.pingJob?.cancel()
        }
        emitPeersAndStatus()

        if (activeTopic == expectedTopic) {
            conn.reconnectJob = ioScope.launch {
                delay(2_500)
                if (activeTopic == expectedTopic) {
                    openBroker(conn)
                }
            }
        }
    }

    private fun parseMqttBuffer(
        conn: BrokerConnection,
        ws: WebSocket,
        topic: String,
        buf: ByteArray
    ): ByteArray {
        var off = 0
        while (off < buf.size) {
            if (off + 2 > buf.size) break
            val header = buf[off].toInt() and 0xFF
            val type = header shr 4
            val flags = header and 0x0F

            var mult = 1
            var len = 0
            var idx = off + 1
            var b: Int
            var incomplete = false
            do {
                if (idx >= buf.size) {
                    incomplete = true
                    break
                }
                b = buf[idx++].toInt() and 0xFF
                len += (b and 127) * mult
                mult *= 128
            } while ((b and 128) != 0)

            if (incomplete || idx + len > buf.size) break
            val end = idx + len

            when (type) {
                2 -> {
                    val rc = if (idx + 1 < end) buf[idx + 1].toInt() and 0xFF else 1
                    if (rc != 0) {
                        Log.w(TAG, "Broker ${conn.spec.name} rejected CONNACK rc=$rc")
                        ws.close(1000, "connack_rc_$rc")
                        return ByteArray(0)
                    }
                    ws.send(buildMqttSubscribe(1, topic).toByteString())
                    ws.send(buildMqttSubscribe(2, "$topic/p/+").toByteString())
                    conn.pingJob?.cancel()
                    conn.pingJob = ioScope.launch {
                        while (isActive && conn.ws === ws) {
                            delay(22_000)
                            ws.send(byteArrayOf(0xC0.toByte(), 0x00).toByteString())
                        }
                    }
                }
                9 -> {
                    if (!conn.subscribed) {
                        conn.subscribed = true
                        emitPeersAndStatus()
                        ioScope.launch {
                            announceHello(null)
                            delay(1_200)
                            if (activeTopic == topic && peersMap.isEmpty()) announceHello(null)
                            delay(2_200)
                            if (activeTopic == topic && peersMap.isEmpty()) announceHello(null)
                        }
                    }
                }
                3 -> {
                    if (idx + 2 <= end) {
                        val tLen = ((buf[idx].toInt() and 0xFF) shl 8) or (buf[idx + 1].toInt() and 0xFF)
                        var pStart = idx + 2 + tLen
                        val qos = (flags shr 1) and 3
                        if (qos > 0) pStart += 2
                        if (pStart <= end) {
                            val payloadText = String(buf, pStart, end - pStart, Charsets.UTF_8)
                            handleSignalJson(payloadText)
                        }
                    }
                }
            }
            off = end
        }
        return if (off == 0) buf else buf.copyOfRange(off, buf.size)
    }

    private fun handleSignalJson(rawText: String) {
        val msg = runCatching { JSONObject(rawText) }.getOrNull() ?: return
        val peerId = msg.optString("from", "")
        if (peerId.isBlank() || peerId == clientId) return

        val target = if (!msg.isNull("target")) msg.optString("target", "") else ""
        if (target.isNotBlank() && target != clientId) return

        val type = msg.optString("type", "")
        val mid = msg.optString("mid", "")
        // File chunks are deduplicated per-transfer by sequence index so large files (>1000 chunks)
        // NEVER get corrupted by seenMsgIds wrap-around!
        if (type != "file-chunk" && mid.isNotBlank() && isDuplicateMsg(mid)) return

        when (type) {
            "hello", "hello-ack" -> {
                val incomingKey = msg.optString("deviceKey", "").trim().takeIf { it.isNotBlank() }
                val prev = peersMap[peerId]
                val resolvedName = msg.optString("name", "").trim().ifBlank { prev?.name ?: "PC Browser" }
                val resolvedPlatform = msg.optString("platform", "").trim().ifBlank { prev?.platform ?: "Browser" }

                // Never list self (including retained/replayed presence from a pre-update APK instance!)
                val isSelfEcho = incomingKey == stableDeviceKey ||
                    (peerId.startsWith("and-") &&
                        resolvedPlatform.equals("Android App", ignoreCase = true) &&
                        resolvedName.equals(localDeviceName, ignoreCase = true))
                if (isSelfEcho) return

                // Deduplicate restarted/refreshed browsers with same deviceKey or same name+platform
                val staleKeys = peersMap.entries.filter { (existingId, existingPeer) ->
                    existingId != peerId && (
                        (incomingKey != null && existingPeer.deviceKey == incomingKey) ||
                            (existingPeer.name.equals(resolvedName, ignoreCase = true) &&
                                existingPeer.platform.equals(resolvedPlatform, ignoreCase = true))
                        )
                }.map { it.key }
                staleKeys.forEach { peersMap.remove(it) }

                peersMap[peerId] = WebPeerDevice(
                    peerId = peerId,
                    name = resolvedName,
                    platform = resolvedPlatform,
                    transport = "Connected",
                    deviceKey = incomingKey ?: prev?.deviceKey,
                    lastSeen = System.currentTimeMillis()
                )
                emitPeersAndStatus()
                if (type == "hello") {
                    announceHello(peerId)
                }
                // If PC browser advertises a newer APK release inside hello/hello-ack, check/update immediately!
                val advCode = msg.optInt("latestVersionCode", 0)
                val advName = msg.optString("latestVersionName", "")
                val advApkUrl = msg.optString("apkUrl", "")
                val advRepo = msg.optString("githubRepo", "").takeIf { it.contains("/") }
                if (advCode > BuildConfig.VERSION_CODE && advApkUrl.startsWith("https://")) {
                    onUpdatePushReceived(advCode, advName, advApkUrl, advRepo)
                }
            }
            "leave" -> {
                if (peersMap.remove(peerId) != null) {
                    emitPeersAndStatus()
                }
            }
            "chat-msg" -> {
                val text = msg.optString("text", "").trim()
                if (text.isEmpty()) return
                val msgId = msg.optString("id", "").ifBlank {
                    "msg-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
                }
                val sender = msg.optString("senderName", "").trim()
                    .ifBlank { peersMap[peerId]?.name ?: "PC Browser" }
                val replySender = msg.optString("replyToSender", "").trim().takeIf { it.isNotEmpty() }
                val replyText = msg.optString("replyToText", "").trim().takeIf { it.isNotEmpty() }
                val isForwarded = msg.optBoolean("forwarded", false)
                touchPeer(peerId, sender)
                transferManager.recordMessage(
                    id = msgId,
                    text = text,
                    peerName = sender,
                    direction = TransferDirection.RECEIVED,
                    replyToSender = replySender,
                    replyToText = replyText,
                    isForwarded = isForwarded,
                    targetPeerId = peerId
                )
                onIncomingAlert(sender, "New Message", text, peerId)
            }
            "file-meta" -> {
                val meta = msg.optJSONObject("meta") ?: return
                val id = meta.optString("id", "")
                if (id.isBlank()) return
                val name = meta.optString("name", "received-file")
                val size = meta.optLong("size", 0L).coerceAtLeast(0L)
                val mime = meta.optString("mime", "application/octet-stream")
                val totalChunks = meta.optInt("totalChunks", -1)
                val caption = meta.optString("caption", "").trim().takeIf { it.isNotEmpty() }
                val replySender = meta.optString("replyToSender", "").trim().takeIf { it.isNotEmpty() }
                val replyText = meta.optString("replyToText", "").trim().takeIf { it.isNotEmpty() }
                val isForwarded = meta.optBoolean("forwarded", false)
                val sender = meta.optString("senderName", "").trim()
                    .ifBlank { peersMap[peerId]?.name ?: "PC Browser" }
                touchPeer(peerId, sender)

                incomingWriteScope.launch {
                    if (incomingSessions.containsKey(id)) return@launch
                    val handle = transferManager.beginExternalIncoming(
                        transferId = id,
                        rawFileName = name,
                        fileSize = size,
                        mimeType = mime,
                        peerName = sender,
                        caption = caption,
                        targetPeerId = peerId,
                        replyToSender = replySender,
                        replyToText = replyText,
                        isForwarded = isForwarded
                    )
                    if (handle != null) {
                        val session = IncomingFileSession(
                            id = id,
                            peerId = peerId,
                            senderName = sender,
                            fileName = name,
                            caption = caption,
                            expectedSize = size,
                            totalChunks = totalChunks,
                            handle = handle
                        )
                        incomingSessions[id] = session
                        armIncomingWatchdog(session)
                        onTransferStateChanged?.invoke()
                    }
                }
            }
            "file-chunk" -> {
                val id = msg.optString("id", "")
                val b64 = msg.optString("b64", "")
                if (id.isBlank() || b64.isBlank()) return
                val seq = msg.optInt("seq", -1)
                val total = msg.optInt("total", -1)
                touchPeer(peerId, null)

                incomingWriteScope.launch {
                    val session = incomingSessions[id] ?: return@launch
                    session.lastActivityMs = System.currentTimeMillis()
                    if (total > 0 && session.totalChunks <= 0) {
                        session.totalChunks = total
                    }
                    try {
                        if (seq >= 0) {
                            // Strictly ordered + duplicate-free indexed chunk handling
                            if (seq < session.nextExpectedSeq || session.pendingChunks.containsKey(seq)) {
                                return@launch
                            }
                            val bytes = Base64.decode(b64, Base64.DEFAULT)
                            if (seq == session.nextExpectedSeq) {
                                transferManager.writeExternalIncomingChunk(session.handle, bytes)
                                session.nextExpectedSeq++
                                session.chunksSinceLastAck++
                                drainOrderedChunks(session)
                            } else {
                                session.pendingChunks[seq] = bytes
                                // If gap grew large, proactively ask sender for missing chunks
                                if (session.pendingChunks.size >= 8 && session.pendingChunks.size % 8 == 0) {
                                    sendFileAck(session, done = false, includeNtfy = false)
                                }
                            }
                        } else {
                            // Legacy sender without seq index
                            if (mid.isNotBlank() && isDuplicateMsg(mid)) return@launch
                            val bytes = Base64.decode(b64, Base64.DEFAULT)
                            transferManager.writeExternalIncomingChunk(session.handle, bytes)
                            session.nextExpectedSeq++
                            session.chunksSinceLastAck++
                        }

                        if (session.doneReceived) {
                            tryFinalizeIncomingSession(session)
                        } else if (session.chunksSinceLastAck >= WINDOW_CHUNKS) {
                            session.chunksSinceLastAck = 0
                            sendFileAck(session, done = false, includeNtfy = false)
                        }
                    } catch (e: Exception) {
                        abortIncomingSession(session, e.message ?: "Chunk decode failed")
                    }
                }
            }
            "file-done" -> {
                val id = msg.optString("id", "")
                if (id.isBlank()) return
                val doneTotalChunks = msg.optInt("totalChunks", -1)
                val doneSize = msg.optLong("size", -1L)
                incomingWriteScope.launch {
                    val session = incomingSessions[id] ?: return@launch
                    session.lastActivityMs = System.currentTimeMillis()
                    if (doneTotalChunks > 0) session.totalChunks = doneTotalChunks
                    if (doneSize >= 0L) session.expectedSize = doneSize
                    session.doneReceived = true
                    drainOrderedChunks(session)
                    if (!tryFinalizeIncomingSession(session)) {
                        // Missing chunks detected! Immediately request ONLY missing sequence indices
                        sendFileAck(session, done = false, includeNtfy = true)
                    }
                }
            }
            "file-ack" -> {
                val id = msg.optString("id", "")
                if (id.isBlank()) return
                touchPeer(peerId, null)
                val outState = outgoingTransfers[id] ?: return
                val peerAck = outState.peerAcks[peerId] ?: return
                val ackSeq = msg.optInt("ackSeq", -1)
                val isDone = msg.optBoolean("done", false)
                val errMsg = msg.optString("error", "").takeIf { it.isNotBlank() }
                val missingArr = msg.optJSONArray("missing")
                val missingList = mutableListOf<Int>()
                if (missingArr != null) {
                    for (i in 0 until missingArr.length()) {
                        val s = missingArr.optInt(i, -1)
                        if (s >= 0) missingList.add(s)
                    }
                }
                if (ackSeq > peerAck.ackSeq) peerAck.ackSeq = ackSeq
                peerAck.receivedAnyAck = true
                peerAck.missingSeqs = missingList
                if (isDone) peerAck.done = true
                if (errMsg != null) peerAck.failedReason = errMsg
                peerAck.lastAckMs = System.currentTimeMillis()
                peerAck.ackSignalCounter++
            }
            "file-cancel" -> {
                val id = msg.optString("id", "")
                if (id.isBlank()) return
                val reason = msg.optString("reason", "Cancelled").ifBlank { "Cancelled" }
                cancelledTransferIds.add(id)
                outgoingTransfers[id]?.peerAcks?.get(peerId)?.let { ack ->
                    ack.failedReason = reason
                    ack.ackSignalCounter++
                }
                outgoingJobs.remove(id)?.cancel()
                incomingWriteScope.launch {
                    val session = incomingSessions[id]
                    if (session != null) {
                        abortIncomingSession(session, reason)
                    }
                }
            }
            "app-update" -> {
                val payload = msg.optJSONObject("payload") ?: return
                val vCode = payload.optInt("versionCode", 0)
                val vName = payload.optString("versionName", "")
                val apkUrl = payload.optString("apkUrl", "")
                val ghRepo = payload.optString("githubRepo", "").takeIf { it.contains("/") }
                if (apkUrl.startsWith("https://")) {
                    onUpdatePushReceived(vCode, vName, apkUrl, ghRepo)
                }
            }
        }
    }

    private fun drainOrderedChunks(session: IncomingFileSession) {
        while (true) {
            val nextBytes = session.pendingChunks.remove(session.nextExpectedSeq) ?: break
            transferManager.writeExternalIncomingChunk(session.handle, nextBytes)
            session.nextExpectedSeq++
            session.chunksSinceLastAck++
        }
    }

    private fun computeMissingSeqs(session: IncomingFileSession, limit: Int = 48): List<Int> {
        val total = session.totalChunks
        if (total <= 0) return emptyList()
        val missing = mutableListOf<Int>()
        var seq = session.nextExpectedSeq
        while (seq < total && missing.size < limit) {
            if (!session.pendingChunks.containsKey(seq)) {
                missing.add(seq)
            }
            seq++
        }
        return missing
    }

    private fun isIncomingSessionComplete(session: IncomingFileSession): Boolean {
        val byChunks = session.totalChunks > 0 && session.nextExpectedSeq >= session.totalChunks
        val byBytes = session.expectedSize == 0L || session.handle.receivedBytes >= session.expectedSize
        return if (session.totalChunks > 0) {
            byChunks && byBytes
        } else {
            byBytes
        }
    }

    private fun tryFinalizeIncomingSession(session: IncomingFileSession): Boolean {
        if (!isIncomingSessionComplete(session)) return false
        if (incomingSessions.remove(session.id) == null) return true
        session.watchdogJob?.cancel()
        val ok = transferManager.finishExternalIncoming(session.handle)
        sendFileAck(
            session,
            done = ok,
            includeNtfy = true,
            errorReason = if (ok) null else "Failed saving received file"
        )
        if (ok) {
            val body = if (!session.caption.isNullOrBlank()) {
                "${session.fileName}\n\"${session.caption}\""
            } else {
                session.fileName
            }
            onIncomingAlert(session.senderName, "File Received", body, session.peerId)
        }
        onTransferStateChanged?.invoke()
        return true
    }

    private fun abortIncomingSession(session: IncomingFileSession, reason: String) {
        if (incomingSessions.remove(session.id) == null) return
        session.watchdogJob?.cancel()
        session.pendingChunks.clear()
        transferManager.failExternalIncoming(session.handle, reason)
        sendFileAck(session, done = false, includeNtfy = true, errorReason = reason)
        onTransferStateChanged?.invoke()
    }

    private fun armIncomingWatchdog(session: IncomingFileSession) {
        session.watchdogJob?.cancel()
        session.watchdogJob = ioScope.launch {
            while (isActive && incomingSessions[session.id] === session) {
                delay(4_000)
                val idleMs = System.currentTimeMillis() - session.lastActivityMs
                if (idleMs >= INCOMING_IDLE_TIMEOUT_MS) {
                    incomingWriteScope.launch {
                        if (incomingSessions[session.id] === session) {
                            abortIncomingSession(
                                session,
                                "Incomplete file (${session.handle.receivedBytes}/${session.expectedSize} B) — tap to resend"
                            )
                        }
                    }
                    break
                } else if (session.doneReceived && idleMs >= 3_500L) {
                    incomingWriteScope.launch {
                        if (incomingSessions[session.id] === session) {
                            sendFileAck(session, done = false, includeNtfy = true)
                        }
                    }
                }
            }
        }
    }

    private fun sendFileAck(
        session: IncomingFileSession,
        done: Boolean,
        includeNtfy: Boolean,
        errorReason: String? = null
    ) {
        val missing = if (done) emptyList() else computeMissingSeqs(session)
        val payload = JSONObject().apply {
            put("type", "file-ack")
            put("target", session.peerId)
            put("id", session.id)
            put("ackSeq", session.nextExpectedSeq - 1)
            put("receivedBytes", session.handle.receivedBytes)
            put("done", done)
            if (missing.isNotEmpty()) {
                put("missing", JSONArray(missing))
            }
            if (!errorReason.isNullOrBlank()) {
                put("error", errorReason)
            }
        }
        if (includeNtfy || done || missing.isNotEmpty() || errorReason != null) {
            publishSignal(payload, includeNtfy = includeNtfy)
        } else {
            publishOnSingleBroker(payload, preferredBrokerIndex = 0, fallbackToNtfy = false)
        }
    }

    private fun touchPeer(peerId: String, fallbackName: String?) {
        val prev = peersMap[peerId]
        if (prev != null) {
            peersMap[peerId] = prev.copy(lastSeen = System.currentTimeMillis())
        } else if (!fallbackName.isNullOrBlank()) {
            peersMap[peerId] = WebPeerDevice(
                peerId = peerId,
                name = fallbackName,
                platform = "Browser",
                transport = "Connected",
                lastSeen = System.currentTimeMillis()
            )
            emitPeersAndStatus()
            announceHello(peerId)
        }
    }

    private fun isDuplicateMsg(mid: String): Boolean {
        synchronized(seenMsgIds) {
            if (seenMsgIds.contains(mid)) return true
            seenMsgIds.add(mid)
            if (seenMsgIds.size > 1000) {
                val it = seenMsgIds.iterator()
                if (it.hasNext()) {
                    it.next()
                    it.remove()
                }
            }
            return false
        }
    }

    private fun hasReadyMqttRelay(): Boolean {
        return synchronized(this) { brokerConnections.any { it.subscribed } }
    }

    private fun clearRetainedPresenceLocked() {
        val topic = activeTopic ?: return
        val clearPacket = buildMqttPublish("$topic/p/$clientId", "", retain = true).toByteString()
        for (conn in brokerConnections) {
            if (conn.subscribed) {
                conn.ws?.send(clearPacket)
            }
        }
    }

    private fun publishSignal(
        body: JSONObject,
        includeNtfy: Boolean = true,
        retainPresence: Boolean = false
    ) {
        val topic = activeTopic ?: return
        body.put("from", clientId)
        body.put("mid", "${clientId.takeLast(5)}-${System.currentTimeMillis().toString(36)}-${UUID.randomUUID().toString().take(4)}")
        val jsonText = body.toString()
        val packet = buildMqttPublish(topic, jsonText, retain = false).toByteString()
        val retainedPacket = if (retainPresence) {
            buildMqttPublish("$topic/p/$clientId", jsonText, retain = true).toByteString()
        } else {
            null
        }

        val snapshot = synchronized(this) { brokerConnections.toList() }
        for (conn in snapshot) {
            if (conn.subscribed) {
                conn.ws?.send(packet)
                if (retainedPacket != null) {
                    conn.ws?.send(retainedPacket)
                }
            }
        }
        if (includeNtfy) {
            postToNtfy(jsonText)
        }
    }

    private fun announceHello(targetId: String?) {
        val now = System.currentTimeMillis()
        val sendNtfy = if (targetId != null) {
            true
        } else if (now - lastNtfyHelloMillis >= 4_000L) {
            lastNtfyHelloMillis = now
            true
        } else {
            false
        }
        val payload = JSONObject().apply {
            put("type", if (targetId != null) "hello-ack" else "hello")
            if (targetId != null) put("target", targetId)
            put("name", localDeviceName)
            put("platform", "Android App")
            put("deviceKey", stableDeviceKey)
            put("versionCode", BuildConfig.VERSION_CODE)
            put("versionName", BuildConfig.VERSION_NAME)
            if (BuildConfig.GITHUB_REPO.contains("/")) {
                put("githubRepo", BuildConfig.GITHUB_REPO)
            }
        }
        publishSignal(payload, includeNtfy = sendNtfy, retainPresence = targetId == null)
    }

    private fun emitPeersAndStatus() {
        val list = peersMap.values.sortedBy { it.name.lowercase() }
        _webPeers.value = list

        val readyMqtt = synchronized(this) { brokerConnections.count { it.subscribed } }
        val totalRelays = BROKER_SPECS.size + 1
        val readyRelays = readyMqtt + if (ntfyConnected) 1 else 0
        val room = activeRoomId ?: ""

        _connectionState.value = when {
            list.isNotEmpty() -> {
                "Connected · ${list.size} ${if (list.size == 1) "browser" else "browsers"} paired"
            }
            readyRelays > 0 -> {
                "Room $room · Relay ready ($readyRelays/$totalRelays) · Waiting for browser..."
            }
            room.isNotBlank() -> {
                "Room $room · Connecting to relays..."
            }
            else -> "Idle"
        }
    }

    private fun pickReadyBroker(preferredIndex: Int = 0): BrokerConnection? {
        val ready = synchronized(this) { brokerConnections.filter { it.subscribed && it.ws != null } }
        if (ready.isEmpty()) return null
        return ready[preferredIndex.mod(ready.size)]
    }

    private fun publishOnSingleBroker(
        body: JSONObject,
        preferredBrokerIndex: Int,
        fallbackToNtfy: Boolean
    ): Boolean {
        val topic = activeTopic ?: return false
        body.put("from", clientId)
        body.put("mid", "${clientId.takeLast(5)}-${System.currentTimeMillis().toString(36)}-${UUID.randomUUID().toString().take(4)}")
        val jsonText = body.toString()
        val conn = pickReadyBroker(preferredBrokerIndex)
        if (conn != null) {
            val ws = conn.ws
            if (ws != null) {
                val packet = buildMqttPublish(topic, jsonText, retain = false).toByteString()
                return ws.send(packet)
            }
        }
        if (fallbackToNtfy) {
            postToNtfy(jsonText)
            return true
        }
        return false
    }

    private suspend fun waitForBrokerQueueDrain(preferredBrokerIndex: Int) {
        val start = System.currentTimeMillis()
        while (System.currentTimeMillis() - start < 15_000L) {
            val ws = pickReadyBroker(preferredBrokerIndex)?.ws ?: return
            if (ws.queueSize() < MAX_WS_QUEUE_BYTES) return
            delay(18)
        }
    }

    private fun readChunkAtSeq(uri: Uri, seq: Int, chunkSize: Int): ByteArray? {
        val offset = seq.toLong() * chunkSize.toLong()
        appContext.contentResolver.openInputStream(uri)?.use { stream ->
            var skipped = 0L
            while (skipped < offset) {
                val step = stream.skip(offset - skipped)
                if (step > 0L) {
                    skipped += step
                } else {
                    if (stream.read() == -1) return null
                    skipped++
                }
            }
            val buf = ByteArray(chunkSize)
            var readTotal = 0
            while (readTotal < chunkSize) {
                val r = stream.read(buf, readTotal, chunkSize - readTotal)
                if (r == -1) break
                readTotal += r
            }
            return if (readTotal > 0) buf.copyOf(readTotal) else null
        }
        return null
    }

    private suspend fun streamUriOverBridge(
        targetPeerId: String?,
        peerLabel: String,
        uri: Uri,
        caption: String? = null,
        replyToSender: String? = null,
        replyToText: String? = null,
        isForwarded: Boolean = false,
        overrideFileName: String? = null
    ) {
        var fileName = "file_${System.currentTimeMillis()}"
        var fileSize = 0L
        val mimeType = appContext.contentResolver.getType(uri) ?: "application/octet-stream"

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
                if (nIdx >= 0) cursor.getString(nIdx)?.takeIf { it.isNotBlank() }?.let { fileName = it }
                if (sIdx >= 0 && !cursor.isNull(sIdx)) fileSize = cursor.getLong(sIdx)
            }
        }
        if (!overrideFileName.isNullOrBlank()) {
            fileName = overrideFileName.trim()
        }
        if (fileSize <= 0L) {
            runCatching {
                appContext.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                    if (afd.length > 0L) fileSize = afd.length
                }
            }
        }

        val transferId = UUID.randomUUID().toString()
        activeOutgoingCount.incrementAndGet()
        kotlinx.coroutines.currentCoroutineContext()[Job]?.let { outgoingJobs[transferId] = it }
        transferManager.recordExternalOutgoingStart(
            transferId = transferId,
            fileName = fileName,
            fileSize = fileSize,
            mimeType = mimeType,
            peerName = peerLabel,
            caption = caption,
            sourceUri = uri.toString(),
            targetPeerId = targetPeerId,
            replyToSender = replyToSender,
            replyToText = replyToText,
            isForwarded = isForwarded
        )

        var outState: OutgoingTransferState? = null
        try {
            val targets = if (targetPeerId != null) listOf(targetPeerId) else peersMap.keys.toList()
            if (targets.isEmpty()) throw IllegalStateException("No connected browser")

            val useHttpsFallbackOnly = !hasReadyMqttRelay()
            val chunkBytesSize = if (useHttpsFallbackOnly) HTTPS_FALLBACK_CHUNK_BYTES else MQTT_CHUNK_BYTES
            val totalChunks = if (fileSize > 0L) {
                ((fileSize + chunkBytesSize - 1L) / chunkBytesSize).toInt().coerceAtLeast(1)
            } else {
                0
            }

            outState = OutgoingTransferState(targets)
            outgoingTransfers[transferId] = outState

            val metaObj = JSONObject().apply {
                put("id", transferId)
                put("name", fileName)
                put("size", fileSize)
                put("mime", mimeType)
                put("chunkSize", chunkBytesSize)
                if (totalChunks > 0) put("totalChunks", totalChunks)
                put("senderName", localDeviceName)
                if (!caption.isNullOrBlank()) put("caption", caption)
                if (!replyToSender.isNullOrBlank()) put("replyToSender", replyToSender)
                if (!replyToText.isNullOrBlank()) put("replyToText", replyToText)
                if (isForwarded) put("forwarded", true)
            }
            targets.forEach { tid ->
                publishSignal(
                    JSONObject().apply {
                        put("type", "file-meta")
                        put("target", tid)
                        put("meta", metaObj)
                    },
                    includeNtfy = true
                )
            }
            // Brief settle so receiver creates the file session before chunk 0 arrives
            delay(120)

            val inputStream = appContext.contentResolver.openInputStream(uri)
                ?: throw IllegalStateException("Cannot open selected file")

            val buffer = ByteArray(chunkBytesSize)
            var sentBytes = 0L
            var seq = 0
            var brokerIndex = 0
            val startedNanos = System.nanoTime()

            BufferedInputStream(inputStream, chunkBytesSize).use { stream ->
                while (true) {
                    if (cancelledTransferIds.contains(transferId)) {
                        throw IllegalStateException("Cancelled")
                    }
                    var readTotal = 0
                    while (readTotal < chunkBytesSize) {
                        val r = stream.read(buffer, readTotal, chunkBytesSize - readTotal)
                        if (r == -1) break
                        readTotal += r
                    }
                    if (readTotal == 0) break

                    val b64 = Base64.encodeToString(buffer, 0, readTotal, Base64.NO_WRAP)
                    waitForBrokerQueueDrain(brokerIndex)

                    for (tid in targets) {
                        val sentOk = publishOnSingleBroker(
                            JSONObject().apply {
                                put("type", "file-chunk")
                                put("target", tid)
                                put("id", transferId)
                                put("seq", seq)
                                if (totalChunks > 0) put("total", totalChunks)
                                put("b64", b64)
                            },
                            preferredBrokerIndex = brokerIndex,
                            fallbackToNtfy = useHttpsFallbackOnly
                        )
                        if (!sentOk) {
                            brokerIndex++
                            publishOnSingleBroker(
                                JSONObject().apply {
                                    put("type", "file-chunk")
                                    put("target", tid)
                                    put("id", transferId)
                                    put("seq", seq)
                                    if (totalChunks > 0) put("total", totalChunks)
                                    put("b64", b64)
                                },
                                preferredBrokerIndex = brokerIndex,
                                fallbackToNtfy = true
                            )
                        }
                    }

                    sentBytes += readTotal
                    val currentSeq = seq
                    seq++

                    val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                    val speedMbps = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
                    val pct = if (fileSize > 0L) ((sentBytes * 99) / fileSize).toInt().coerceIn(0, 99) else 99
                    transferManager.recordExternalOutgoingProgress(transferId, pct, speedMbps)

                    // Sliding-window flow control every WINDOW_CHUNKS chunks
                    if (seq % WINDOW_CHUNKS == 0) {
                        waitForBrokerQueueDrain(brokerIndex)
                        val anySupportsAck = outState.peerAcks.values.any { it.receivedAnyAck }
                        if (anySupportsAck) {
                            val waitStart = System.currentTimeMillis()
                            while (System.currentTimeMillis() - waitStart < 3_000L) {
                                val minAck = outState.peerAcks.values.minOf { it.ackSeq }
                                if (currentSeq - minAck <= WINDOW_CHUNKS * 2) break
                                delay(35)
                            }
                        } else {
                            delay(if (useHttpsFallbackOnly) 60 else 30)
                        }
                    } else {
                        delay(if (useHttpsFallbackOnly) 45 else 14)
                    }
                }
            }

            val actualTotalChunks = seq
            val actualSize = if (fileSize > 0L) fileSize else sentBytes

            fun sendDoneToPendingTargets() {
                targets.forEach { tid ->
                    val ack = outState.peerAcks[tid]
                    if (ack == null || !ack.done) {
                        publishSignal(
                            JSONObject().apply {
                                put("type", "file-done")
                                put("target", tid)
                                put("id", transferId)
                                put("totalChunks", actualTotalChunks)
                                put("size", actualSize)
                            },
                            includeNtfy = true
                        )
                    }
                }
            }

            waitForBrokerQueueDrain(brokerIndex)
            sendDoneToPendingTargets()

            // Verify receiver completion & automatically retransmit any dropped chunks!
            var round = 0
            while (round < MAX_RECOVERY_ROUNDS) {
                if (cancelledTransferIds.contains(transferId)) {
                    throw IllegalStateException("Cancelled")
                }
                val waitStart = System.currentTimeMillis()
                val snapshotCounters = outState.peerAcks.mapValues { it.value.ackSignalCounter }
                val waitBudgetMs = if (outState.peerAcks.values.any { it.receivedAnyAck }) 5_000L else 2_600L

                while (System.currentTimeMillis() - waitStart < waitBudgetMs) {
                    if (cancelledTransferIds.contains(transferId)) {
                        throw IllegalStateException("Cancelled")
                    }
                    if (outState.peerAcks.values.all { it.done }) break
                    val hasMissingNow = outState.peerAcks.values.any { !it.done && it.missingSeqs.isNotEmpty() }
                    val anyFailed = outState.peerAcks.values.any { it.failedReason != null }
                    if (hasMissingNow || anyFailed) break
                    val gotFreshAck = outState.peerAcks.any { (tid, ack) ->
                        ack.ackSignalCounter != (snapshotCounters[tid] ?: 0)
                    }
                    if (gotFreshAck && outState.peerAcks.values.all { it.done || it.missingSeqs.isNotEmpty() }) break
                    delay(80)
                }

                if (outState.peerAcks.values.all { it.done }) break
                val failureReason = outState.peerAcks.values.firstNotNullOfOrNull { it.failedReason }
                if (failureReason != null) {
                    throw IllegalStateException(failureReason)
                }

                // Collect missing chunks requested by any receiver
                val missingByPeer = outState.peerAcks.entries
                    .filter { !it.value.done && it.value.missingSeqs.isNotEmpty() }
                    .associate { it.key to it.value.missingSeqs.toList() }

                if (missingByPeer.isNotEmpty()) {
                    // Rotate broker on recovery in case primary broker was dropping frames
                    brokerIndex++
                    for ((tid, missingList) in missingByPeer) {
                        outState.peerAcks[tid]?.missingSeqs = emptyList()
                        for (mSeq in missingList) {
                            if (cancelledTransferIds.contains(transferId)) {
                                throw IllegalStateException("Cancelled")
                            }
                            val chunkBytes = readChunkAtSeq(uri, mSeq, chunkBytesSize) ?: continue
                            val b64 = Base64.encodeToString(chunkBytes, Base64.NO_WRAP)
                            waitForBrokerQueueDrain(brokerIndex)
                            publishOnSingleBroker(
                                JSONObject().apply {
                                    put("type", "file-chunk")
                                    put("target", tid)
                                    put("id", transferId)
                                    put("seq", mSeq)
                                    put("total", actualTotalChunks)
                                    put("b64", b64)
                                },
                                preferredBrokerIndex = brokerIndex,
                                fallbackToNtfy = useHttpsFallbackOnly
                            )
                            delay(24)
                        }
                    }
                    waitForBrokerQueueDrain(brokerIndex)
                    sendDoneToPendingTargets()
                    round++
                    continue
                }

                // If receiver never sent ANY ACK (older peer), allow clean completion once drained
                if (outState.peerAcks.values.none { it.receivedAnyAck }) {
                    break
                }

                // Receiver supports ACKs but hasn't sent final done yet -> re-ping file-done
                sendDoneToPendingTargets()
                round++
            }

            val anyAckCapableUnconfirmed = outState.peerAcks.values.any { it.receivedAnyAck && !it.done }
            if (anyAckCapableUnconfirmed) {
                throw IllegalStateException("Receiver incomplete — tap file to resend")
            }

            val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
            val finalSpeed = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
            transferManager.recordExternalOutgoingComplete(transferId, finalSpeed, peerLabel)
        } catch (e: Exception) {
            val wasCancelled = cancelledTransferIds.contains(transferId) || e is kotlinx.coroutines.CancellationException
            Log.e(TAG, "Native bridge file send failed for $fileName", e)
            transferManager.recordExternalOutgoingFailed(
                transferId,
                if (wasCancelled) "Cancelled" else (e.message ?: "Transfer failed — tap to resend")
            )
        } finally {
            outgoingJobs.remove(transferId)
            outgoingTransfers.remove(transferId)
            cancelledTransferIds.remove(transferId)
            activeOutgoingCount.decrementAndGet()
            onTransferStateChanged?.invoke()
        }
    }

    /* ===================== MINIMAL MQTT 3.1.1 BINARY CODEC ===================== */
    private fun encodeVarInt(value: Int): ByteArray {
        val out = ByteArrayOutputStream()
        var n = value
        do {
            var b = n % 128
            n /= 128
            if (n > 0) b = b or 128
            out.write(b)
        } while (n > 0)
        return out.toByteArray()
    }

    private fun encodeMqttStr(str: String): ByteArray {
        val bytes = str.toByteArray(Charsets.UTF_8)
        val out = ByteArray(2 + bytes.size)
        out[0] = ((bytes.size shr 8) and 0xFF).toByte()
        out[1] = (bytes.size and 0xFF).toByte()
        System.arraycopy(bytes, 0, out, 2, bytes.size)
        return out
    }

    private fun concatBytes(vararg parts: ByteArray): ByteArray {
        val total = parts.sumOf { it.size }
        val res = ByteArray(total)
        var off = 0
        for (p in parts) {
            System.arraycopy(p, 0, res, off, p.size)
            off += p.size
        }
        return res
    }

    private fun buildMqttConnect(cid: String, username: String?, password: String?): ByteArray {
        var flags = 0x02 // Clean session
        val payloadParts = mutableListOf(encodeMqttStr(cid))
        if (!username.isNullOrEmpty()) {
            flags = flags or 0x80
            payloadParts.add(encodeMqttStr(username))
        }
        if (!password.isNullOrEmpty()) {
            flags = flags or 0x40
            payloadParts.add(encodeMqttStr(password))
        }
        val vh = concatBytes(encodeMqttStr("MQTT"), byteArrayOf(0x04, flags.toByte(), 0x00, 0x3C))
        val pl = concatBytes(*payloadParts.toTypedArray())
        val rem = encodeVarInt(vh.size + pl.size)
        return concatBytes(byteArrayOf(0x10), rem, vh, pl)
    }

    private fun buildMqttSubscribe(packetId: Int, topic: String): ByteArray {
        val vh = byteArrayOf(((packetId shr 8) and 0xFF).toByte(), (packetId and 0xFF).toByte())
        val pl = concatBytes(encodeMqttStr(topic), byteArrayOf(0x00))
        val rem = encodeVarInt(vh.size + pl.size)
        return concatBytes(byteArrayOf(0x82.toByte()), rem, vh, pl)
    }

    private fun buildMqttPublish(topic: String, text: String, retain: Boolean = false): ByteArray {
        val vh = encodeMqttStr(topic)
        val pl = text.toByteArray(Charsets.UTF_8)
        val rem = encodeVarInt(vh.size + pl.size)
        val headerByte = if (retain) 0x31.toByte() else 0x30.toByte()
        return concatBytes(byteArrayOf(headerByte), rem, vh, pl)
    }
}
