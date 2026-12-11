package com.lanbridge.share

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

data class WebPeerDevice(
    val peerId: String,
    val name: String,
    val platform: String
)

/**
 * Connects the native Android app directly into the exact same Trystero WebRTC room
 * as the LANBridge Web Portal so desktop browsers immediately list this phone in
 * Connected Devices, exchange multiple files bidirectionally, and push app updates.
 */
class WebBridgeEngine(
    context: Context,
    initialDeviceName: String,
    private val transferManager: SocketTransferManager,
    private val onUpdatePushReceived: (versionCode: Int, versionName: String, apkUrl: String) -> Unit
) {
    companion object {
        private const val TAG = "WebBridgeEngine"
        private const val TRYSTERO_APP_ID = "lanbridge-share-webrtc-v1"
        private const val OUTGOING_CHUNK_BYTES = 48 * 1024 // 48 KB -> ~64 KB base64 JS frame
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var localDeviceName: String = initialDeviceName

    private var webView: WebView? = null
    private var activeRoomId: String? = null
    private var bridgeReady = false

    private val incomingHandles = ConcurrentHashMap<String, SocketTransferManager.ExternalReceiveHandle>()

    private val _webPeers = MutableStateFlow<List<WebPeerDevice>>(emptyList())
    val webPeers: StateFlow<List<WebPeerDevice>> = _webPeers.asStateFlow()

    private val _connectionState = MutableStateFlow("Idle")
    val connectionState: StateFlow<String> = _connectionState.asStateFlow()

    @SuppressLint("SetJavaScriptEnabled")
    fun connectToRoom(roomId: String) {
        val cleanRoom = roomId.trim().uppercase()
        if (cleanRoom.isBlank()) return
        if (activeRoomId == cleanRoom && webView != null) return

        activeRoomId = cleanRoom
        _connectionState.value = "Connecting to room $cleanRoom..."
        _webPeers.value = emptyList()

        mainHandler.post {
            if (webView == null) {
                val wv = WebView(appContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = true
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                    webChromeClient = object : WebChromeClient() {
                        override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                            consoleMessage?.let {
                                Log.d(TAG, "JS [${it.messageLevel()}]: ${it.message()}")
                            }
                            return true
                        }
                    }
                    webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, url: String?) {
                            bridgeReady = true
                            activeRoomId?.let { joinRoomInJs(it) }
                        }
                    }
                    addJavascriptInterface(JsBridgeCallback(), "AndroidBridge")
                }
                webView = wv
                wv.loadDataWithBaseURL(
                    "https://lanbridge.local/",
                    buildBridgeHtml(),
                    "text/html",
                    "UTF-8",
                    null
                )
            } else if (bridgeReady) {
                joinRoomInJs(cleanRoom)
            }
        }
    }

    fun updateDeviceName(newName: String) {
        if (newName.isBlank()) return
        localDeviceName = newName.trim()
        evalJs("window.__lanbridgeSetName && window.__lanbridgeSetName(${JSONObject.quote(localDeviceName)});")
    }

    fun disconnect() {
        activeRoomId = null
        _webPeers.value = emptyList()
        _connectionState.value = "Idle"
        LanBridgeSessionService.stopSession(appContext)
        mainHandler.post {
            webView?.evaluateJavascript("window.__lanbridgeLeave && window.__lanbridgeLeave();", null)
        }
    }

    fun sendFilesToWebPeer(targetPeerId: String?, uris: List<Uri>) {
        if (uris.isEmpty()) return
        val peerLabel = if (targetPeerId != null) {
            _webPeers.value.firstOrNull { it.peerId == targetPeerId }?.name ?: "Web Browser"
        } else {
            "All Web Devices (${_webPeers.value.size})"
        }

        ioScope.launch {
            for (uri in uris) {
                streamUriOverWebRtc(targetPeerId, peerLabel, uri)
            }
        }
    }

    fun destroy() {
        incomingHandles.values.forEach { handle ->
            transferManager.failExternalIncoming(handle, "Bridge closed")
        }
        incomingHandles.clear()
        ioScope.cancel()
        mainHandler.post {
            webView?.apply {
                stopLoading()
                removeJavascriptInterface("AndroidBridge")
                destroy()
            }
            webView = null
        }
    }

    private fun joinRoomInJs(roomId: String) {
        val payload = JSONObject().apply {
            put("roomId", roomId)
            put("deviceName", localDeviceName)
            put("versionCode", BuildConfig.VERSION_CODE)
            put("versionName", BuildConfig.VERSION_NAME)
        }.toString()
        webView?.evaluateJavascript("window.__lanbridgeJoin(${JSONObject.quote(payload)});", null)
    }

    private suspend fun streamUriOverWebRtc(targetPeerId: String?, peerLabel: String, uri: Uri) {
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
        transferManager.recordExternalOutgoingStart(transferId, fileName, fileSize, mimeType, peerLabel)

        try {
            val metaJson = JSONObject().apply {
                put("id", transferId)
                put("name", fileName)
                put("size", fileSize)
                put("mime", mimeType)
                if (targetPeerId != null) put("target", targetPeerId)
            }.toString()
            evalJs("window.__lanbridgeSendMeta(${JSONObject.quote(metaJson)});")

            val inputStream = appContext.contentResolver.openInputStream(uri)
                ?: throw IllegalStateException("Cannot read selected file")

            val buffer = ByteArray(OUTGOING_CHUNK_BYTES)
            var sentBytes = 0L
            val startedNanos = System.nanoTime()

            BufferedInputStream(inputStream, OUTGOING_CHUNK_BYTES).use { stream ->
                while (true) {
                    val read = stream.read(buffer)
                    if (read == -1) break
                    val b64 = Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP)
                    val chunkJson = JSONObject().apply {
                        put("id", transferId)
                        put("offset", sentBytes)
                        put("b64", b64)
                        if (targetPeerId != null) put("target", targetPeerId)
                    }.toString()
                    evalJs("window.__lanbridgeSendChunk(${JSONObject.quote(chunkJson)});")

                    sentBytes += read
                    val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
                    val speedMbps = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
                    val pct = if (fileSize > 0L) ((sentBytes * 100) / fileSize).toInt().coerceIn(0, 100) else 100
                    transferManager.recordExternalOutgoingProgress(transferId, pct, speedMbps)

                    // Yield briefly so WebRTC DataChannel buffers stay smooth on large files
                    delay(8)
                }
            }

            val doneJson = JSONObject().apply {
                put("id", transferId)
                if (targetPeerId != null) put("target", targetPeerId)
            }.toString()
            evalJs("window.__lanbridgeSendDone(${JSONObject.quote(doneJson)});")

            val elapsedSec = ((System.nanoTime() - startedNanos) / 1_000_000_000.0).coerceAtLeast(0.05)
            val finalSpeed = (sentBytes / (1024.0 * 1024.0)) / elapsedSec
            transferManager.recordExternalOutgoingComplete(transferId, finalSpeed, peerLabel)
        } catch (e: Exception) {
            Log.e(TAG, "WebRTC file send failed for $fileName", e)
            transferManager.recordExternalOutgoingFailed(transferId, e.message ?: "WebRTC send failed")
        }
    }

    private fun evalJs(script: String) {
        mainHandler.post {
            webView?.evaluateJavascript(script, null)
        }
    }

    private inner class JsBridgeCallback {
        @JavascriptInterface
        fun onStatus(status: String) {
            _connectionState.value = status
        }

        @JavascriptInterface
        fun onPeersUpdated(peersJson: String) {
            runCatching {
                val arr = JSONArray(peersJson)
                val list = mutableListOf<WebPeerDevice>()
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    list.add(
                        WebPeerDevice(
                            peerId = o.optString("id"),
                            name = o.optString("name", "Web Browser"),
                            platform = o.optString("platform", "Browser")
                        )
                    )
                }
                _webPeers.value = list
                _connectionState.value = if (list.isNotEmpty()) {
                    "Connected to ${list.size} web ${if (list.size == 1) "device" else "devices"}"
                } else {
                    "Paired room ${activeRoomId ?: ""} · Waiting for browser"
                }
            }
        }

        @JavascriptInterface
        fun onIncomingFileStart(id: String, name: String, size: Long, mime: String, peerName: String) {
            ioScope.launch {
                val handle = transferManager.beginExternalIncoming(id, name, size, mime, peerName)
                if (handle != null) {
                    incomingHandles[id] = handle
                }
            }
        }

        @JavascriptInterface
        fun onIncomingFileChunk(id: String, base64Data: String) {
            ioScope.launch {
                val handle = incomingHandles[id] ?: return@launch
                try {
                    val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                    transferManager.writeExternalIncomingChunk(handle, bytes)
                } catch (e: Exception) {
                    incomingHandles.remove(id)
                    transferManager.failExternalIncoming(handle, e.message ?: "Chunk write failed")
                }
            }
        }

        @JavascriptInterface
        fun onIncomingFileDone(id: String) {
            ioScope.launch {
                val handle = incomingHandles.remove(id) ?: return@launch
                transferManager.finishExternalIncoming(handle)
            }
        }

        @JavascriptInterface
        fun onAppUpdatePush(versionCode: Int, versionName: String, apkUrl: String) {
            onUpdatePushReceived(versionCode, versionName, apkUrl)
        }
    }

    private fun buildBridgeHtml(): String = """
        <!doctype html>
        <html>
        <head><meta charset="utf-8" /></head>
        <body>
        <script type="module">
          import { joinRoom } from 'https://esm.sh/trystero@0.27.0';

          const APP_ID = '$TRYSTERO_APP_ID';
          let activeRoom = null;
          let actions = null;
          let keepAliveTimer = null;
          let localMeta = { name: 'Android Device', platform: 'Android App', versionCode: 2, versionName: '1.1.0' };
          const peers = new Map();
          let sendChain = Promise.resolve();

          function emitPeers() {
            const list = Array.from(peers.values());
            if (window.AndroidBridge) {
              window.AndroidBridge.onPeersUpdated(JSON.stringify(list));
            }
          }

          function bytesToBase64(bytes) {
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return btoa(binary);
          }

          function base64ToBytes(b64) {
            const binary = atob(b64);
            const len = binary.length;
            const out = new Uint8Array(len);
            for (let i = 0; i < len; i++) out[i] = binary.charCodeAt(i);
            return out;
          }

          window.__lanbridgeSetName = function(newName) {
            localMeta.name = newName || localMeta.name;
            if (actions && actions.helloAction) {
              actions.helloAction.send(localMeta).catch(() => {});
            }
          };

          window.__lanbridgeLeave = function() {
            if (keepAliveTimer) {
              clearInterval(keepAliveTimer);
              keepAliveTimer = null;
            }
            if (activeRoom) {
              try { activeRoom.leave(); } catch (e) {}
              activeRoom = null;
              actions = null;
            }
            peers.clear();
            emitPeers();
          };

          window.__lanbridgeJoin = function(jsonStr) {
            const cfg = JSON.parse(jsonStr);
            window.__lanbridgeLeave();
            localMeta = {
              name: cfg.deviceName || 'Android App',
              platform: 'Android App',
              versionCode: cfg.versionCode || 2,
              versionName: cfg.versionName || '1.1.0'
            };

            const room = joinRoom({
              appId: APP_ID,
              relayConfig: { redundancy: 6 },
              rtcConfig: {
                iceServers: [
                  { urls: 'stun:stun.l.google.com:19302' },
                  { urls: 'stun:stun1.l.google.com:19302' }
                ]
              }
            }, cfg.roomId);

            activeRoom = room;
            const helloAction = room.makeAction('peer-hello');
            const fileMetaAction = room.makeAction('file-meta');
            const fileChunkAction = room.makeAction('file-chunk');
            const fileDoneAction = room.makeAction('file-done');
            const appUpdateAction = room.makeAction('app-update');

            actions = { helloAction, fileMetaAction, fileChunkAction, fileDoneAction, appUpdateAction };

            room.onPeerJoin(({ peerId }) => {
              peers.set(peerId, { id: peerId, name: 'Desktop Browser', platform: 'Web' });
              emitPeers();
              helloAction.send(localMeta, { target: peerId }).catch(() => {});
            }, { replay: true });

            room.onPeerLeave(({ peerId }) => {
              peers.delete(peerId);
              emitPeers();
            });

            helloAction.onMessage((data, { peerId }) => {
              const prev = peers.get(peerId) || { id: peerId };
              peers.set(peerId, {
                id: peerId,
                name: (data && data.name) || prev.name || 'Desktop Browser',
                platform: (data && data.platform) || 'Web'
              });
              emitPeers();
            });

            // 15-second WebRTC keep-alive heartbeat so session stays connected 1+ hour
            keepAliveTimer = setInterval(() => {
              if (actions && actions.helloAction && peers.size > 0) {
                actions.helloAction.send(localMeta).catch(() => {});
              }
            }, 15000);

            fileMetaAction.onMessage((meta, { peerId }) => {
              if (!meta || !meta.id) return;
              const peerName = (peers.get(peerId) || { name: 'Desktop Browser' }).name;
              window.AndroidBridge?.onIncomingFileStart(
                String(meta.id),
                String(meta.name || 'file'),
                Number(meta.size || 0),
                String(meta.mime || 'application/octet-stream'),
                String(peerName)
              );
            });

            fileChunkAction.onMessage((chunkData, { metadata }) => {
              const id = metadata && metadata.id;
              if (!id) return;
              const bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData);
              window.AndroidBridge?.onIncomingFileChunk(String(id), bytesToBase64(bytes));
            });

            fileDoneAction.onMessage((payload) => {
              if (!payload || !payload.id) return;
              window.AndroidBridge?.onIncomingFileDone(String(payload.id));
            });

            appUpdateAction.onMessage((payload) => {
              if (!payload || !payload.apkUrl) return;
              window.AndroidBridge?.onAppUpdatePush(
                Number(payload.versionCode || 0),
                String(payload.versionName || ''),
                String(payload.apkUrl)
              );
            });

            window.AndroidBridge?.onStatus('Joined room ' + cfg.roomId + ' · Waiting for browser');
          };

          window.__lanbridgeSendMeta = function(jsonStr) {
            const m = JSON.parse(jsonStr);
            sendChain = sendChain.then(() => {
              if (!actions) return;
              const opts = m.target ? { target: m.target } : undefined;
              return actions.fileMetaAction.send({ id: m.id, name: m.name, size: m.size, mime: m.mime }, opts);
            }).catch(() => {});
          };

          window.__lanbridgeSendChunk = function(jsonStr) {
            const c = JSON.parse(jsonStr);
            sendChain = sendChain.then(() => {
              if (!actions) return;
              const bytes = base64ToBytes(c.b64);
              const opts = { metadata: { id: c.id, offset: c.offset } };
              if (c.target) opts.target = c.target;
              return actions.fileChunkAction.send(bytes, opts);
            }).catch(() => {});
          };

          window.__lanbridgeSendDone = function(jsonStr) {
            const d = JSON.parse(jsonStr);
            sendChain = sendChain.then(() => {
              if (!actions) return;
              const opts = d.target ? { target: d.target } : undefined;
              return actions.fileDoneAction.send({ id: d.id }, opts);
            }).catch(() => {});
          };
        </script>
        </body>
        </html>
    """.trimIndent()
}
