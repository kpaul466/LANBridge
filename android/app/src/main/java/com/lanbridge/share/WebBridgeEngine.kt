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
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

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
        private const val MQTT_CHUNK_BYTES = 24 * 1024
        private const val HTTPS_FALLBACK_CHUNK_BYTES = 2048
        private val PLAIN_TEXT = "text/plain; charset=utf-8".toMediaType()

        // Identical broker list shared with docs/app.js and src/utils/lanBridgeTransport.ts
        private val BROKER_SPECS = listOf(
            MqttBrokerSpec("shiftr-443", "wss://public.cloud.shiftr.io", "public", "public"),
            MqttBrokerSpec("emqx-8084", "wss://broker.emqx.io:8084/mqtt", null, null),
            MqttBrokerSpec("hivemq-8884", "wss://broker.hivemq.com:8884/mqtt", null, null)
        )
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
    private val incomingHandles = ConcurrentHashMap<String, SocketTransferManager.ExternalReceiveHandle>()
    private val incomingMetaInfo = ConcurrentHashMap<String, Triple<String, String, String?>>()
    private val seenMsgIds = Collections.synchronizedSet(LinkedHashSet<String>())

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

    fun sendMessageToWebPeer(targetPeerId: String?, text: String) {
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
                    },
                    includeNtfy = true
                )
            }
            if (targets.isNotEmpty()) {
                transferManager.recordMessage(msgId, cleaned, peerLabel, TransferDirection.SENT)
            }
        }
    }

    fun sendFilesToWebPeer(targetPeerId: String?, uris: List<Uri>, caption: String? = null) {
        if (uris.isEmpty()) return
        val peerLabel = if (targetPeerId != null) {
            peersMap[targetPeerId]?.name ?: "PC Browser"
        } else {
            "All Web Devices (${peersMap.size})"
        }

        ioScope.launch {
            uris.forEachIndexed { index, uri ->
                val itemCaption = if (index == 0) caption?.trim()?.takeIf { it.isNotEmpty() } else null
                streamUriOverBridge(targetPeerId, peerLabel, uri, itemCaption)
            }
        }
    }

    fun destroy() {
        incomingHandles.values.forEach { handle ->
            transferManager.failExternalIncoming(handle, "Bridge closed")
        }
        incomingHandles.clear()
        incomingMetaInfo.clear()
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

        val mid = msg.optString("mid", "")
        if (mid.isNotBlank() && isDuplicateMsg(mid)) return

        val type = msg.optString("type", "")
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
                touchPeer(peerId, sender)
                transferManager.recordMessage(msgId, text, sender, TransferDirection.RECEIVED)
                onIncomingAlert(sender, "New Message", text, peerId)
            }
            "file-meta" -> {
                val meta = msg.optJSONObject("meta") ?: return
                val id = meta.optString("id", "")
                if (id.isBlank()) return
                val name = meta.optString("name", "received-file")
                val size = meta.optLong("size", 0L)
                val mime = meta.optString("mime", "application/octet-stream")
                val caption = meta.optString("caption", "").trim().takeIf { it.isNotEmpty() }
                val sender = meta.optString("senderName", "").trim()
                    .ifBlank { peersMap[peerId]?.name ?: "PC Browser" }
                touchPeer(peerId, sender)

                incomingWriteScope.launch {
                    val handle = transferManager.beginExternalIncoming(id, name, size, mime, sender, caption)
                    if (handle != null) {
                        incomingHandles[id] = handle
                        incomingMetaInfo[id] = Triple(sender, name, caption)
                    }
                }
            }
            "file-chunk" -> {
                val id = msg.optString("id", "")
                val b64 = msg.optString("b64", "")
                if (id.isBlank() || b64.isBlank()) return
                touchPeer(peerId, null)

                incomingWriteScope.launch {
                    val handle = incomingHandles[id] ?: return@launch
                    try {
                        val bytes = Base64.decode(b64, Base64.DEFAULT)
                        transferManager.writeExternalIncomingChunk(handle, bytes)
                    } catch (e: Exception) {
                        incomingHandles.remove(id)
                        incomingMetaInfo.remove(id)
                        transferManager.failExternalIncoming(handle, e.message ?: "Chunk decode failed")
                    }
                }
            }
            "file-done" -> {
                val id = msg.optString("id", "")
                if (id.isBlank()) return
                incomingWriteScope.launch {
                    val handle = incomingHandles.remove(id) ?: return@launch
                    val info = incomingMetaInfo.remove(id)
                    transferManager.finishExternalIncoming(handle)
                    if (info != null) {
                        val (sender, fileName, caption) = info
                        val body = if (!caption.isNullOrBlank()) "$fileName\n\"$caption\"" else fileName
                        onIncomingAlert(sender, "File Received", body, peerId)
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

    private suspend fun streamUriOverBridge(
        targetPeerId: String?,
        peerLabel: String,
        uri: Uri,
        caption: String? = null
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

        val transferId = UUID.randomUUID().toString()
        transferManager.recordExternalOutgoingStart(transferId, fileName, fileSize, mimeType, peerLabel, caption)

        try {
            val targets = if (targetPeerId != null) listOf(targetPeerId) else peersMap.keys.toList()
            if (targets.isEmpty()) throw IllegalStateException("No connected browser")

            val useHttpsFallbackOnly = !hasReadyMqttRelay()
            val chunkBytesSize = if (useHttpsFallbackOnly) HTTPS_FALLBACK_CHUNK_BYTES else MQTT_CHUNK_BYTES

            val metaObj = JSONObject().apply {
                put("id", transferId)
                put("name", fileName)
                put("size", fileSize)
                put("mime", mimeType)
                put("senderName", localDeviceName)
                if (!caption.isNullOrBlank()) put("caption", caption)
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

            val inputStream = appContext.contentResolver.openInputStream(uri)
                ?: throw IllegalStateException("Cannot open selected file")

            val buffer = ByteArray(chunkBytesSize)
            var sentBytes = 0L
            val startedNanos = System.nanoTime()

            BufferedInputStream(inputStream, chunkBytesSize).use { stream ->
                while (true) {
                    val read = stream.read(buffer)
                    if (read == -1) break
                    val b64 = Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP)
                    targets.forEach { tid ->
                        publishSignal(
                            JSONObject().apply {
                                put("type", "file-chunk")
                                put("target", tid)
                                put("id", transferId)
                                put("b64", b64)
                            },
                            includeNtfy = useHttpsFallbackOnly
                        )
                    }

                    sentBytes += read
                    val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                    val speedMbps = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
                    val pct = if (fileSize > 0L) ((sentBytes * 100) / fileSize).toInt().coerceIn(0, 100) else 100
                    transferManager.recordExternalOutgoingProgress(transferId, pct, speedMbps)

                    delay(if (useHttpsFallbackOnly) 45 else 18)
                }
            }

            targets.forEach { tid ->
                publishSignal(
                    JSONObject().apply {
                        put("type", "file-done")
                        put("target", tid)
                        put("id", transferId)
                    },
                    includeNtfy = true
                )
            }

            val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
            val finalSpeed = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
            transferManager.recordExternalOutgoingComplete(transferId, finalSpeed, peerLabel)
        } catch (e: Exception) {
            Log.e(TAG, "Native bridge file send failed for $fileName", e)
            transferManager.recordExternalOutgoingFailed(transferId, e.message ?: "Transfer failed")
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
