package com.lanbridge.share

import android.Manifest
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.AddCircleOutline
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.BatteryChargingFull
import androidx.compose.material.icons.rounded.Cancel
import androidx.compose.material.icons.rounded.ChatBubble
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Computer
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.DoneAll
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Forward
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.InsertDriveFile
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.PermMedia
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Reply
import androidx.compose.material.icons.rounded.Router
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.lanbridge.share.ui.theme.AmberScanning
import com.lanbridge.share.ui.theme.ElectricCyan
import com.lanbridge.share.ui.theme.EmeraldSuccess
import com.lanbridge.share.ui.theme.LANBridgeTheme
import com.lanbridge.share.ui.theme.RoseError
import com.lanbridge.share.ui.theme.TextMuted
import com.lanbridge.share.ui.theme.TextPrimary
import com.lanbridge.share.ui.theme.TextSecondary
import kotlinx.coroutines.delay
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

// Modern Obsidian-Emerald Glassmorphism palette harmonized with WhatsApp/Telegram clarity
private val WaCanvas = Color(0xFF060A12)
private val WaHeader = Color(0xD60C1424)
private val WaSurface = Color(0x9E111B2E)
private val GlassDialogBg = Color(0xEC0E1729)
private val WaCardBorder = Color(0x24FFFFFF)
private val GlassBorderStrong = Color(0x4034D399)
private val WaOutgoingBubble = Color(0xCC0A4E44)
private val WaOutgoingFileBox = Color(0x8A052D28)
private val WaIncomingBubble = Color(0xB8142034)
private val WaIncomingFileBox = Color(0x880B1322)
private val WaAccent = Color(0xFF10B981)
private val TgBlue = Color(0xFF38BDF8)
private val WaTickBlue = Color(0xFF60D5FA)
private val WaSubText = Color(0xFF94A3B8)

private val GlassAmbientBrush = Brush.radialGradient(
    colors = listOf(Color(0x2610B981), Color(0x00060A12)),
    center = Offset(140f, 160f),
    radius = 920f
)

private val GlassAmbientBrushSecondary = Brush.radialGradient(
    colors = listOf(Color(0x2038BDF8), Color(0x00060A12)),
    center = Offset(980f, 1850f),
    radius = 1040f
)

data class RealtimePopupData(
    val id: String = UUID.randomUUID().toString(),
    val senderName: String,
    val kindLabel: String,
    val body: String,
    val peerId: String?,
    val timestampMillis: Long = System.currentTimeMillis()
)

private enum class MainTab(val label: String, val icon: ImageVector) {
    CHATS("Chats", Icons.Rounded.ChatBubble),
    HISTORY("Files", Icons.Rounded.History),
    SETTINGS("Settings", Icons.Rounded.Settings)
}

private enum class ChatTargetKind {
    WEB_PEER,
    OFFLINE_LAN,
    NEARBY_LAN
}

private data class ChatTarget(
    val id: String,
    val kind: ChatTargetKind,
    val title: String,
    val subtitle: String,
    val tag: String,
    val isOnline: Boolean,
    val webPeer: WebPeerDevice? = null,
    val lanDevice: LanDevice? = null,
    val offlineUrl: String? = null
)

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        LanBridgeRuntime.onUiAttached(this)
        handleIncomingIntent(intent)

        setContent {
            LANBridgeTheme {
                LanBridgeMessagingApp(
                    discoveryEngine = LanBridgeRuntime.discoveryEngine,
                    transferManager = LanBridgeRuntime.transferManager,
                    webBridgeEngine = LanBridgeRuntime.webBridgeEngine,
                    lanHttpServer = LanBridgeRuntime.lanHttpServer,
                    updateManager = LanBridgeRuntime.updateManager,
                    pairedRoomFlow = LanBridgeRuntime.pairedRoomCode,
                    stagedUrisFlow = LanBridgeRuntime.stagedShareUris,
                    realtimePopupFlow = LanBridgeRuntime.realtimePopup,
                    pendingOpenPeerFlow = LanBridgeRuntime.pendingOpenPeer,
                    showInNotificationPanelFlow = LanBridgeRuntime.showInNotificationPanel,
                    onConsumePendingOpenPeer = { LanBridgeRuntime.consumePendingOpenPeer() },
                    onDismissPopup = { LanBridgeRuntime.dismissPopup() },
                    onUpdateDeviceName = { newName -> LanBridgeRuntime.updateDeviceName(newName) },
                    onPairingScanned = { payload -> LanBridgeRuntime.activatePairedSession(this, payload) },
                    onCreateNewSession = { LanBridgeRuntime.createNewSession(this) },
                    onToggleShowInNotificationPanel = { show -> LanBridgeRuntime.setShowNotificationInPanel(this, show) },
                    onReconnectPairedRoom = { LanBridgeRuntime.webBridgeEngine.reconnectActiveRoom() },
                    onDisconnectPairedRoom = { LanBridgeRuntime.disconnectPairedRoom(this) },
                    onAddStagedUris = { added -> LanBridgeRuntime.addStagedUris(added) },
                    onRemoveStagedUri = { uri -> LanBridgeRuntime.removeStagedUri(uri) },
                    onClearStagedUris = { LanBridgeRuntime.clearStagedUris() }
                )
            }
        }
    }

    override fun onStart() {
        super.onStart()
        LanBridgeRuntime.setAppForeground(true)
    }

    override fun onStop() {
        LanBridgeRuntime.setAppForeground(false)
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        LanBridgeRuntime.lanHttpServer.refreshLanAddress()
        if (!LanBridgeRuntime.pairedRoomCode.value.isNullOrBlank()) {
            LanBridgeRuntime.webBridgeEngine.reconnectActiveRoom()
        }
    }

    override fun onDestroy() {
        // Keep persistent session & active transfers alive in LanBridgeSessionService
        // so incoming messages still pop up like WhatsApp even after closing the app.
        LanBridgeRuntime.onUiDestroyed(isFinishing)
        super.onDestroy()
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return

        // Handle tap on WhatsApp-style heads-up notification to jump directly into sender chat
        val notifPeerId = intent.getStringExtra(TransferNotificationHelper.EXTRA_OPEN_PEER_ID)
        val notifPeerName = intent.getStringExtra(TransferNotificationHelper.EXTRA_OPEN_PEER_NAME)
        if (!notifPeerId.isNullOrBlank() || !notifPeerName.isNullOrBlank()) {
            LanBridgeRuntime.requestOpenChatFromNotification(notifPeerId, notifPeerName)
            intent.removeExtra(TransferNotificationHelper.EXTRA_OPEN_PEER_ID)
            intent.removeExtra(TransferNotificationHelper.EXTRA_OPEN_PEER_NAME)
        }

        val dataUri: Uri? = intent.data
        if (dataUri != null && dataUri.scheme == "lanbridge" && dataUri.host == "pair") {
            val room = dataUri.getQueryParameter("room")
            if (!room.isNullOrBlank()) {
                val gh = dataUri.getQueryParameter("gh")?.takeIf { it.contains("/") }
                val latestCode = dataUri.getQueryParameter("latestCode")?.toIntOrNull()
                    ?: dataUri.getQueryParameter("v")?.toIntOrNull()
                val latestName = dataUri.getQueryParameter("latestName")?.takeIf { it.isNotBlank() }
                val apkUrl = dataUri.getQueryParameter("apkUrl")?.takeIf { it.startsWith("https://") }
                    ?: gh?.let { "https://github.com/$it/releases/latest/download/app-release.apk" }
                LanBridgeRuntime.activatePairedSession(
                    this,
                    ScannedPairingPayload(
                        roomCode = room.uppercase(),
                        githubRepo = gh,
                        latestVersionCode = latestCode,
                        latestVersionName = latestName,
                        apkUrl = apkUrl
                    )
                )
            }
        }

        val shared = extractSharedUris(intent)
        if (shared.isNotEmpty()) {
            LanBridgeRuntime.addStagedUris(shared)
        }
    }

    private fun extractSharedUris(intent: Intent): List<Uri> {
        return when (intent.action) {
            Intent.ACTION_SEND -> {
                val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                listOfNotNull(uri)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val uris = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                uris?.filterNotNull().orEmpty()
            }
            else -> emptyList()
        }
    }
}

@Composable
private fun LanBridgeMessagingApp(
    discoveryEngine: LanDiscoveryEngine,
    transferManager: SocketTransferManager,
    webBridgeEngine: WebBridgeEngine,
    lanHttpServer: LanHttpServer,
    updateManager: AppUpdateManager,
    pairedRoomFlow: kotlinx.coroutines.flow.StateFlow<String?>,
    stagedUrisFlow: kotlinx.coroutines.flow.StateFlow<List<Uri>>,
    realtimePopupFlow: kotlinx.coroutines.flow.StateFlow<RealtimePopupData?>,
    pendingOpenPeerFlow: kotlinx.coroutines.flow.StateFlow<Pair<String?, String?>?>,
    showInNotificationPanelFlow: kotlinx.coroutines.flow.StateFlow<Boolean>,
    onConsumePendingOpenPeer: () -> Unit,
    onDismissPopup: () -> Unit,
    onUpdateDeviceName: (String) -> Unit,
    onPairingScanned: (ScannedPairingPayload) -> Unit,
    onCreateNewSession: () -> String,
    onToggleShowInNotificationPanel: (Boolean) -> Unit,
    onReconnectPairedRoom: () -> Unit,
    onDisconnectPairedRoom: () -> Unit,
    onAddStagedUris: (List<Uri>) -> Unit,
    onRemoveStagedUri: (Uri) -> Unit,
    onClearStagedUris: () -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val rawLanDevices by discoveryEngine.devices.collectAsState()
    val deviceName by discoveryEngine.deviceName.collectAsState()
    val localIp by discoveryEngine.localIpAddress.collectAsState()
    val listeningPort by transferManager.listeningPort.collectAsState()
    val transfers by transferManager.transfers.collectAsState()
    val receiveFolderLabel by transferManager.receiveFolderLabel.collectAsState()
    val receiveFolderUri by transferManager.receiveFolderUri.collectAsState()
    val rawWebPeers by webBridgeEngine.webPeers.collectAsState()
    val webStatus by webBridgeEngine.connectionState.collectAsState()
    val offlineLanUrl by lanHttpServer.lanUrl.collectAsState()
    val offlinePcCount by lanHttpServer.connectedPcCount.collectAsState()
    val updateState by updateManager.state.collectAsState()
    val pairedRoom by pairedRoomFlow.collectAsState()
    val stagedUris by stagedUrisFlow.collectAsState()
    val activePopup by realtimePopupFlow.collectAsState()
    val pendingOpenPeer by pendingOpenPeerFlow.collectAsState()
    val showInNotificationPanel by showInNotificationPanelFlow.collectAsState()

    // Extra UI-level guarantee: never display self device
    val lanDevices = remember(rawLanDevices, localIp, discoveryEngine.stableDeviceKey) {
        rawLanDevices.filterNot {
            it.deviceKey == discoveryEngine.stableDeviceKey ||
                (localIp != null && it.hostAddress == localIp)
        }
    }
    val webPeers = remember(rawWebPeers, deviceName, discoveryEngine.stableDeviceKey) {
        rawWebPeers.filterNot {
            it.deviceKey == discoveryEngine.stableDeviceKey ||
                (it.peerId.startsWith("and-") &&
                    it.platform.equals("Android App", ignoreCase = true) &&
                    it.name.equals(deviceName, ignoreCase = true))
        }
    }

    var activeTab by remember { mutableStateOf(MainTab.CHATS) }
    var activeChatId by remember { mutableStateOf<String?>(null) }
    var selectedFileRecord by remember { mutableStateOf<TransferRecord?>(null) }
    var replyingToRecord by remember { mutableStateOf<TransferRecord?>(null) }
    var forwardRecord by remember { mutableStateOf<TransferRecord?>(null) }
    var renameRecord by remember { mutableStateOf<TransferRecord?>(null) }
    var renameDraft by remember { mutableStateOf("") }
    var showQrScanner by remember { mutableStateOf(false) }
    var showSessionQrDialog by remember { mutableStateOf(false) }
    var showRenameDialog by remember { mutableStateOf(false) }
    var showRoomCodeDialog by remember { mutableStateOf(false) }
    var isSearchingChats by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }
    var roomCodeDraft by remember { mutableStateOf("") }
    var deviceNameDraft by remember(deviceName) { mutableStateOf(deviceName) }
    var historyFilterIndex by remember { mutableIntStateOf(0) } // 0=All, 1=Files, 2=Messages, 3=Received, 4=Sent

    // Sync active chat window state to LanBridgeRuntime so popups/notifications are suppressed when chat is open
    LaunchedEffect(activeChatId) {
        LanBridgeRuntime.setActiveChatId(activeChatId)
        if (activeChatId == null) {
            replyingToRecord = null
        }
    }

    val requiredPermissions = remember { buildRequiredRuntimePermissions() }
    var missingPermissions by remember {
        mutableStateOf(
            requiredPermissions.filter { perm ->
                ContextCompat.checkSelfPermission(context, perm) != PackageManager.PERMISSION_GRANTED
            }
        )
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        missingPermissions = requiredPermissions.filter { perm ->
            results[perm] != true &&
                ContextCompat.checkSelfPermission(context, perm) != PackageManager.PERMISSION_GRANTED
        }
        discoveryEngine.refresh()
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) showQrScanner = true
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            uris.forEach { uri ->
                runCatching {
                    context.contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                }
            }
            onAddStagedUris(uris)
        }
    }

    val folderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri != null) {
            runCatching {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                context.contentResolver.takePersistableUriPermission(treeUri, flags)
            }
            transferManager.setReceiveFolder(treeUri)
        }
    }

    // Build unified WhatsApp / Telegram-style conversation list
    val allTargets = remember(webPeers, lanDevices, offlineLanUrl, offlinePcCount) {
        buildList {
            webPeers.forEach { peer ->
                add(
                    ChatTarget(
                        id = "web:${peer.peerId}",
                        kind = ChatTargetKind.WEB_PEER,
                        title = peer.name,
                        subtitle = "online · ${peer.platform} · 1h Hold",
                        tag = "QR PC",
                        isOnline = true,
                        webPeer = peer
                    )
                )
            }
            if (!offlineLanUrl.isNullOrBlank()) {
                add(
                    ChatTarget(
                        id = "offline-lan",
                        kind = ChatTargetKind.OFFLINE_LAN,
                        title = "Offline Wi-Fi Direct PC",
                        subtitle = if (offlinePcCount > 0) {
                            "$offlinePcCount PC connected · Zero internet"
                        } else {
                            "Open $offlineLanUrl on PC (No Internet)"
                        },
                        tag = if (offlinePcCount > 0) "Offline ($offlinePcCount)" else "Offline LAN",
                        isOnline = offlinePcCount > 0,
                        offlineUrl = offlineLanUrl
                    )
                )
            }
            lanDevices.forEach { dev ->
                add(
                    ChatTarget(
                        id = "lan:${dev.serviceName}",
                        kind = ChatTargetKind.NEARBY_LAN,
                        title = dev.displayName,
                        subtitle = "online · Wi-Fi LAN (${dev.hostAddress})",
                        tag = "Wi-Fi LAN",
                        isOnline = true,
                        lanDevice = dev
                    )
                )
            }
        }
    }

    val activeChatTarget = remember(allTargets, activeChatId) {
        allTargets.firstOrNull { it.id == activeChatId }
    }

    val sendRecordToTarget: (TransferRecord, ChatTarget, Boolean) -> Unit = { record, target, asForwarded ->
        if (record.isMessage) {
            val textBody = (record.messageText ?: record.fileName).trim()
            if (textBody.isNotEmpty()) {
                when (target.kind) {
                    ChatTargetKind.WEB_PEER -> {
                        val peer = target.webPeer
                        if (peer != null) {
                            webBridgeEngine.sendMessageToWebPeer(
                                targetPeerId = peer.peerId,
                                text = textBody,
                                isForwarded = asForwarded
                            )
                            Toast.makeText(
                                context,
                                if (asForwarded) "Forwarded message to ${peer.name}" else "Resent message to ${peer.name}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    ChatTargetKind.OFFLINE_LAN -> {
                        val msgId = "lan-out-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
                        lanHttpServer.broadcastMessage(
                            msgId = msgId,
                            text = textBody,
                            recordInDb = true,
                            isForwarded = asForwarded
                        )
                        Toast.makeText(
                            context,
                            if (asForwarded) "Forwarded message over Offline Wi-Fi" else "Resent message over Offline Wi-Fi",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    ChatTargetKind.NEARBY_LAN -> {
                        val dev = target.lanDevice
                        if (dev != null) {
                            val msgId = "lan-note-${System.currentTimeMillis()}"
                            transferManager.recordMessage(
                                id = msgId,
                                text = textBody,
                                peerName = dev.displayName,
                                direction = TransferDirection.SENT,
                                isForwarded = asForwarded,
                                targetPeerId = dev.serviceName
                            )
                            Toast.makeText(
                                context,
                                if (asForwarded) "Forwarded message to ${dev.displayName}" else "Resent message to ${dev.displayName}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
        } else {
            val fileUri = resolveTransferFileUri(context, record)
            if (fileUri == null) {
                Toast.makeText(
                    context,
                    "Original file is no longer accessible on disk. Please attach it again.",
                    Toast.LENGTH_SHORT
                ).show()
            } else {
                val caption = record.messageText?.takeIf { it.isNotBlank() }
                when (target.kind) {
                    ChatTargetKind.WEB_PEER -> {
                        val peer = target.webPeer
                        if (peer != null) {
                            webBridgeEngine.sendFilesToWebPeer(
                                targetPeerId = peer.peerId,
                                uris = listOf(fileUri),
                                caption = caption,
                                isForwarded = asForwarded,
                                overrideFileName = record.fileName
                            )
                            Toast.makeText(
                                context,
                                "${if (asForwarded) "Forwarding" else "Resending"} ${record.fileName} to ${peer.name}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    ChatTargetKind.OFFLINE_LAN -> {
                        lanHttpServer.shareUrisToOfflinePcs(
                            uris = listOf(fileUri),
                            caption = caption,
                            recordInDb = true,
                            isForwarded = asForwarded,
                            overrideFileName = record.fileName
                        )
                        Toast.makeText(
                            context,
                            "${if (asForwarded) "Forwarding" else "Resending"} ${record.fileName} over Offline Wi-Fi",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    ChatTargetKind.NEARBY_LAN -> {
                        val dev = target.lanDevice
                        if (dev != null) {
                            transferManager.sendFiles(dev, listOf(fileUri))
                            Toast.makeText(
                                context,
                                "${if (asForwarded) "Forwarding" else "Resending"} ${record.fileName} to ${dev.displayName}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
        }
    }

    val resendRecord: (TransferRecord) -> Unit = { record ->
        val target = activeChatTarget
            ?: allTargets.firstOrNull { t ->
                when (t.kind) {
                    ChatTargetKind.WEB_PEER ->
                        (!record.targetPeerId.isNullOrBlank() && t.webPeer?.peerId == record.targetPeerId) ||
                            t.title.equals(record.peerName, ignoreCase = true)
                    ChatTargetKind.OFFLINE_LAN ->
                        record.targetPeerId == "offline-lan" ||
                            record.peerName.contains("Offline", ignoreCase = true)
                    ChatTargetKind.NEARBY_LAN ->
                        (!record.targetPeerId.isNullOrBlank() && t.lanDevice?.serviceName == record.targetPeerId) ||
                            t.title.equals(record.peerName, ignoreCase = true)
                }
            }
            ?: allTargets.firstOrNull { it.isOnline }
            ?: allTargets.firstOrNull()

        if (target == null) {
            Toast.makeText(context, "No connected device available to resend to.", Toast.LENGTH_SHORT).show()
        } else {
            sendRecordToTarget(record, target, false)
        }
    }

    val cancelRecordAction: (TransferRecord) -> Unit = { record ->
        if (record.status == TransferStatus.IN_PROGRESS) {
            webBridgeEngine.cancelTransfer(record.id)
            transferManager.cancelTransfer(record.id)
            Toast.makeText(context, "Cancelled ${record.fileName}", Toast.LENGTH_SHORT).show()
        } else {
            if (replyingToRecord?.id == record.id) replyingToRecord = null
            Toast.makeText(context, "No active transfer to cancel", Toast.LENGTH_SHORT).show()
        }
    }

    val deleteRecordAction: (TransferRecord) -> Unit = { record ->
        if (record.status == TransferStatus.IN_PROGRESS) {
            webBridgeEngine.cancelTransfer(record.id)
        }
        transferManager.deleteTransfer(record.id)
        if (replyingToRecord?.id == record.id) replyingToRecord = null
        Toast.makeText(
            context,
            if (record.isMessage) "Message deleted" else "Deleted ${record.fileName}",
            Toast.LENGTH_SHORT
        ).show()
    }

    val replyRecordAction: (TransferRecord) -> Unit = { record ->
        if (activeChatTarget == null) {
            val match = allTargets.firstOrNull { t ->
                when (t.kind) {
                    ChatTargetKind.WEB_PEER ->
                        (!record.targetPeerId.isNullOrBlank() && t.webPeer?.peerId == record.targetPeerId) ||
                            t.title.equals(record.peerName, ignoreCase = true)
                    ChatTargetKind.OFFLINE_LAN ->
                        record.targetPeerId == "offline-lan" ||
                            record.peerName.contains("Offline", ignoreCase = true)
                    ChatTargetKind.NEARBY_LAN ->
                        (!record.targetPeerId.isNullOrBlank() && t.lanDevice?.serviceName == record.targetPeerId) ||
                            t.title.equals(record.peerName, ignoreCase = true)
                }
            } ?: allTargets.firstOrNull()
            if (match != null) {
                activeChatId = match.id
            } else {
                Toast.makeText(context, "Connect a device to reply", Toast.LENGTH_SHORT).show()
            }
        }
        replyingToRecord = record
    }

    val renameRecordAction: (TransferRecord) -> Unit = { record ->
        renameRecord = record
        renameDraft = if (record.isMessage) (record.messageText ?: record.fileName) else record.fileName
    }

    val saveRecordAction: (TransferRecord) -> Unit = { record ->
        val resolvedUri = if (record.isMessage) null else resolveTransferFileUri(context, record)
        val savedPath = transferManager.saveTransferCopy(record, resolvedUri)
        if (savedPath != null) {
            Toast.makeText(context, "Saved to $savedPath", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(context, "Could not access file to save", Toast.LENGTH_SHORT).show()
        }
    }

    val forwardRecordAction: (TransferRecord) -> Unit = { record ->
        if (allTargets.isEmpty()) {
            Toast.makeText(context, "No connected devices available to forward to.", Toast.LENGTH_SHORT).show()
        } else {
            forwardRecord = record
        }
    }

    val launchQrScanner = {
        val hasCamera = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (hasCamera) showQrScanner = true
        else cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
    }

    if (showQrScanner) {
        QrScannerScreen(
            onPairingScanned = { payload ->
                onPairingScanned(payload)
                showQrScanner = false
                activeTab = MainTab.CHATS
                activeChatId = null
            },
            onClose = { showQrScanner = false }
        )
        return
    }

    // Open target chat automatically when tapping a WhatsApp-style background notification
    LaunchedEffect(pendingOpenPeer, allTargets) {
        val pending = pendingOpenPeer ?: return@LaunchedEffect
        val (pId, pName) = pending
        val matched = when {
            pId == "offline-lan" -> allTargets.firstOrNull { it.id == "offline-lan" }
            !pId.isNullOrBlank() -> allTargets.firstOrNull {
                it.id == "web:$pId" || it.webPeer?.peerId == pId || it.lanDevice?.serviceName == pId
            }
            else -> null
        } ?: pName?.let { name ->
            allTargets.firstOrNull { it.title.equals(name, ignoreCase = true) }
        }
        if (matched != null) {
            activeTab = MainTab.CHATS
            activeChatId = matched.id
            onConsumePendingOpenPeer()
        }
    }

    if (activeChatTarget != null) {
        BackHandler { activeChatId = null }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(WaCanvas)
            .background(GlassAmbientBrush)
            .background(GlassAmbientBrushSecondary)
    ) {
        if (activeChatTarget != null) {
            WhatsAppChatConversationScreen(
                target = activeChatTarget,
                transfers = transfers,
                stagedUris = stagedUris,
                replyingTo = replyingToRecord,
                onCancelReply = { replyingToRecord = null },
                resolveDisplayName = { uri -> queryDisplayName(context, uri) },
                onBack = { activeChatId = null },
                onPickMedia = { filePickerLauncher.launch(arrayOf("image/*", "video/*")) },
                onPickDocuments = { filePickerLauncher.launch(arrayOf("application/pdf", "text/*", "application/*")) },
                onPickAnyFiles = { filePickerLauncher.launch(arrayOf("*/*")) },
                onRemoveStagedUri = onRemoveStagedUri,
                onCopyText = { txt -> clipboard.setText(AnnotatedString(txt)) },
                onFileClick = { rec -> if (!rec.isMessage) selectedFileRecord = rec },
                onCancelRecord = cancelRecordAction,
                onResendRecord = resendRecord,
                onForwardRecord = forwardRecordAction,
                onDeleteRecord = deleteRecordAction,
                onReplyRecord = replyRecordAction,
                onRenameRecord = renameRecordAction,
                onSaveRecord = saveRecordAction,
                onSendMessageOrFiles = { captionText ->
                    val cleanedCaption = captionText.trim().takeIf { it.isNotEmpty() }
                    val replyRec = replyingToRecord
                    val replySender = replyRec?.let {
                        if (it.direction == TransferDirection.SENT) deviceName else it.peerName
                    }
                    val replySnippet = replyRec?.let {
                        if (it.isMessage) (it.messageText ?: it.fileName).take(120)
                        else "File: ${it.fileName}"
                    }
                    replyingToRecord = null

                    when (activeChatTarget.kind) {
                        ChatTargetKind.WEB_PEER -> {
                            val peer = activeChatTarget.webPeer ?: return@WhatsAppChatConversationScreen
                            if (stagedUris.isNotEmpty()) {
                                webBridgeEngine.sendFilesToWebPeer(
                                    targetPeerId = peer.peerId,
                                    uris = stagedUris,
                                    caption = cleanedCaption,
                                    replyToSender = replySender,
                                    replyToText = replySnippet
                                )
                                onClearStagedUris()
                            } else if (cleanedCaption != null) {
                                webBridgeEngine.sendMessageToWebPeer(
                                    targetPeerId = peer.peerId,
                                    text = cleanedCaption,
                                    replyToSender = replySender,
                                    replyToText = replySnippet
                                )
                            }
                        }
                        ChatTargetKind.OFFLINE_LAN -> {
                            if (stagedUris.isNotEmpty()) {
                                lanHttpServer.shareUrisToOfflinePcs(
                                    uris = stagedUris,
                                    caption = cleanedCaption,
                                    recordInDb = true,
                                    replyToSender = replySender,
                                    replyToText = replySnippet
                                )
                                onClearStagedUris()
                            } else if (cleanedCaption != null) {
                                val msgId = "lan-out-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
                                lanHttpServer.broadcastMessage(
                                    msgId = msgId,
                                    text = cleanedCaption,
                                    recordInDb = true,
                                    replyToSender = replySender,
                                    replyToText = replySnippet
                                )
                            }
                        }
                        ChatTargetKind.NEARBY_LAN -> {
                            val dev = activeChatTarget.lanDevice ?: return@WhatsAppChatConversationScreen
                            if (stagedUris.isNotEmpty()) {
                                transferManager.sendFiles(dev, stagedUris)
                                onClearStagedUris()
                            } else if (cleanedCaption != null) {
                                val msgId = "lan-note-${System.currentTimeMillis()}"
                                transferManager.recordMessage(
                                    id = msgId,
                                    text = cleanedCaption,
                                    peerName = dev.displayName,
                                    direction = TransferDirection.SENT,
                                    replyToSender = replySender,
                                    replyToText = replySnippet,
                                    targetPeerId = dev.serviceName
                                )
                            }
                        }
                    }
                }
            )
        } else {
            val totalOnlineCount = webPeers.size + lanDevices.size + offlinePcCount
            Scaffold(
                containerColor = Color.Transparent,
                topBar = {
                    WhatsAppTopBar(
                        activeTab = activeTab,
                        deviceName = deviceName,
                        onlineCount = totalOnlineCount,
                        activeRoomCode = pairedRoom,
                        isSearching = isSearchingChats,
                        searchQuery = searchQuery,
                        onSearchQueryChange = { searchQuery = it },
                        onToggleSearch = {
                            isSearchingChats = !isSearchingChats
                            if (!isSearchingChats) searchQuery = ""
                        },
                        onScanQrClick = launchQrScanner,
                        onShowMySessionQr = {
                            if (pairedRoom.isNullOrBlank()) {
                                onCreateNewSession()
                            }
                            showSessionQrDialog = true
                        },
                        onCreateNewSessionClick = {
                            onCreateNewSession()
                            showSessionQrDialog = true
                            Toast.makeText(context, "New session created", Toast.LENGTH_SHORT).show()
                        },
                        onJoinCodeClick = {
                            roomCodeDraft = ""
                            showRoomCodeDialog = true
                        },
                        onDisconnectClick = {
                            onDisconnectPairedRoom()
                            Toast.makeText(context, "Session disconnected", Toast.LENGTH_SHORT).show()
                        },
                        onOpenSettings = { activeTab = MainTab.SETTINGS },
                        onClearHistory = { transferManager.clearCompletedHistory() },
                        hasClearableHistory = transfers.any { it.status != TransferStatus.IN_PROGRESS }
                    )
                },
                bottomBar = {
                    NavigationBar(
                        modifier = Modifier
                            .border(0.75.dp, WaCardBorder)
                            .navigationBarsPadding(),
                        containerColor = WaHeader,
                        tonalElevation = 0.dp
                    ) {
                        MainTab.entries.forEach { tab ->
                            val selected = activeTab == tab
                            NavigationBarItem(
                                selected = selected,
                                onClick = {
                                    activeTab = tab
                                    if (tab != MainTab.CHATS) {
                                        isSearchingChats = false
                                        searchQuery = ""
                                    }
                                },
                                icon = {
                                    Icon(
                                        imageVector = tab.icon,
                                        contentDescription = tab.label,
                                        modifier = Modifier.size(22.dp)
                                    )
                                },
                                label = {
                                    Text(
                                        text = when {
                                            tab == MainTab.CHATS && totalOnlineCount > 0 -> "Chats ($totalOnlineCount)"
                                            tab == MainTab.HISTORY && transfers.isNotEmpty() -> "Files (${transfers.size})"
                                            else -> tab.label
                                        },
                                        fontSize = 11.sp,
                                        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                        maxLines = 1
                                    )
                                },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = WaAccent,
                                    selectedTextColor = WaAccent,
                                    unselectedIconColor = WaSubText,
                                    unselectedTextColor = WaSubText,
                                    indicatorColor = WaAccent.copy(alpha = 0.16f)
                                )
                            )
                        }
                    }
                },
                floatingActionButton = {
                    if (activeTab == MainTab.CHATS) {
                        FloatingActionButton(
                            onClick = launchQrScanner,
                            containerColor = WaAccent,
                            contentColor = Color(0xFF041C16),
                            shape = RoundedCornerShape(16.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.QrCodeScanner,
                                contentDescription = "Scan PC QR Code",
                                modifier = Modifier.size(24.dp)
                            )
                        }
                    }
                }
            ) { innerPadding ->
                when (activeTab) {
                    MainTab.CHATS -> {
                        val filteredTargets = remember(allTargets, searchQuery) {
                            val q = searchQuery.trim().lowercase()
                            if (q.isEmpty()) allTargets
                            else allTargets.filter {
                                it.title.lowercase().contains(q) ||
                                    it.subtitle.lowercase().contains(q) ||
                                    it.tag.lowercase().contains(q)
                            }
                        }

                        LazyColumn(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(innerPadding),
                            contentPadding = PaddingValues(bottom = 88.dp)
                        ) {
                            if (updateState.status != UpdateStateStatus.IDLE && updateState.status != UpdateStateStatus.UP_TO_DATE) {
                                item {
                                    Box(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                                        AppUpdateBannerCard(
                                            state = updateState,
                                            onDownloadNow = { updateManager.startDownloadNow() },
                                            onInstallNow = { updateManager.launchApkInstaller() },
                                            onDismiss = { updateManager.dismissNotice() }
                                        )
                                    }
                                }
                            }

                            if (missingPermissions.isNotEmpty()) {
                                item {
                                    CompactActionBanner(
                                        icon = Icons.Rounded.Security,
                                        accent = AmberScanning,
                                        title = "Permissions needed (${missingPermissions.size})",
                                        subtitle = "Allow Camera, Wi-Fi & Notifications for QR and popups",
                                        actionLabel = "Allow",
                                        onAction = { permissionLauncher.launch(missingPermissions.toTypedArray()) }
                                    )
                                }
                            }

                            if (stagedUris.isNotEmpty()) {
                                item {
                                    CompactActionBanner(
                                        icon = Icons.Rounded.AttachFile,
                                        accent = WaAccent,
                                        title = "${stagedUris.size} ${if (stagedUris.size == 1) "file" else "files"} ready to send",
                                        subtitle = "Tap any chat below to send with an optional message",
                                        actionLabel = "Clear",
                                        onAction = onClearStagedUris
                                    )
                                }
                            }

                            // Active Session Strip (always accessible so phone can show QR or reconnect)
                            if (!pairedRoom.isNullOrBlank()) {
                                item {
                                    PairedRoomWaitingStrip(
                                        roomCode = pairedRoom!!,
                                        statusText = if (webPeers.isEmpty()) webStatus else "${webPeers.size} device${if (webPeers.size == 1) "" else "s"} online · Background active",
                                        onShowQr = { showSessionQrDialog = true },
                                        onReconnect = onReconnectPairedRoom,
                                        onLeave = onDisconnectPairedRoom
                                    )
                                }
                            }

                            // Quick Pair / Host Session Card when not linked to any session yet
                            if (pairedRoom.isNullOrBlank()) {
                                item {
                                    LinkPcQuickBanner(
                                        onScanQr = launchQrScanner,
                                        onCreateSession = {
                                            onCreateNewSession()
                                            showSessionQrDialog = true
                                        },
                                        onEnterCode = {
                                            roomCodeDraft = ""
                                            showRoomCodeDialog = true
                                        }
                                    )
                                }
                            }

                            // Conversation Rows (WhatsApp / Telegram style)
                            if (filteredTargets.isEmpty()) {
                                item {
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 28.dp, vertical = 40.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(64.dp)
                                                .clip(CircleShape)
                                                .background(WaHeader),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.Wifi,
                                                contentDescription = null,
                                                tint = WaAccent,
                                                modifier = Modifier.size(30.dp)
                                            )
                                        }
                                        Spacer(modifier = Modifier.height(14.dp))
                                        Text(
                                            text = "No Connected Devices Yet",
                                            style = MaterialTheme.typography.titleMedium,
                                            color = TextPrimary,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                        Spacer(modifier = Modifier.height(6.dp))
                                        Text(
                                            text = "Tap the green QR button to pair with your PC, or connect to Wi-Fi / Hotspot for Offline Direct mode.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = WaSubText
                                        )
                                    }
                                }
                            } else {
                                items(filteredTargets, key = { it.id }) { target ->
                                    val lastRecord = remember(transfers, target) {
                                        findTransfersForTarget(transfers, target).firstOrNull()
                                    }
                                    WhatsAppChatListRow(
                                        target = target,
                                        lastRecord = lastRecord,
                                        onClick = { activeChatId = target.id }
                                    )
                                    HorizontalDivider(
                                        modifier = Modifier.padding(start = 78.dp, end = 16.dp),
                                        thickness = 0.5.dp,
                                        color = WaCardBorder
                                    )
                                }
                            }

                            // Compact Rescan Footer
                            item {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp, vertical = 14.dp),
                                    horizontalArrangement = Arrangement.Center,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "Visible as $deviceName",
                                        fontSize = 12.sp,
                                        color = WaSubText
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    TextButton(
                                        onClick = {
                                            discoveryEngine.refresh()
                                            lanHttpServer.refreshLanAddress()
                                            if (!pairedRoom.isNullOrBlank()) onReconnectPairedRoom()
                                        },
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Refresh,
                                            contentDescription = null,
                                            tint = WaAccent,
                                            modifier = Modifier.size(14.dp)
                                        )
                                        Spacer(modifier = Modifier.width(4.dp))
                                        Text("Refresh", color = WaAccent, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }

                    MainTab.HISTORY -> {
                        val filteredHistory = remember(transfers, historyFilterIndex) {
                            when (historyFilterIndex) {
                                1 -> transfers.filter { !it.isMessage }
                                2 -> transfers.filter { it.isMessage || !it.messageText.isNullOrBlank() }
                                3 -> transfers.filter { it.direction == TransferDirection.RECEIVED }
                                4 -> transfers.filter { it.direction == TransferDirection.SENT }
                                else -> transfers
                            }
                        }
                        LazyColumn(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(innerPadding),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            item {
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    val labels = listOf("All", "Files", "Messages", "Received", "Sent")
                                    items(labels.indices.toList()) { idx ->
                                        val selected = historyFilterIndex == idx
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(if (selected) WaAccent else WaHeader)
                                                .clickable { historyFilterIndex = idx }
                                                .padding(horizontal = 14.dp, vertical = 7.dp)
                                        ) {
                                            Text(
                                                text = labels[idx],
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = if (selected) Color(0xFF041C16) else TextPrimary
                                            )
                                        }
                                    }
                                }
                            }

                            if (filteredHistory.isEmpty()) {
                                item {
                                    Surface(
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = RoundedCornerShape(16.dp),
                                        color = WaSurface
                                    ) {
                                        Text(
                                            text = "No items yet. Files save automatically to $receiveFolderLabel and all transfers & messages are saved in local SQLite DB.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = WaSubText,
                                            modifier = Modifier.padding(18.dp)
                                        )
                                    }
                                }
                            } else {
                                items(filteredHistory, key = { it.id }) { record ->
                                    HistoryArchiveRow(
                                        record = record,
                                        onCopyText = { txt -> clipboard.setText(AnnotatedString(txt)) },
                                        onFileClick = { rec -> if (!rec.isMessage) selectedFileRecord = rec },
                                        onCancel = { cancelRecordAction(record) },
                                        onResend = { resendRecord(record) },
                                        onForward = { forwardRecordAction(record) },
                                        onDelete = { deleteRecordAction(record) },
                                        onReply = { replyRecordAction(record) },
                                        onRename = { renameRecordAction(record) },
                                        onSave = { saveRecordAction(record) }
                                    )
                                }
                            }
                        }
                    }

                    MainTab.SETTINGS -> {
                        LazyColumn(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(innerPadding),
                            contentPadding = PaddingValues(bottom = 32.dp)
                        ) {
                            // WhatsApp / Telegram Profile Header Row
                            item {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            deviceNameDraft = deviceName
                                            showRenameDialog = true
                                        }
                                        .padding(horizontal = 16.dp, vertical = 18.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    DeviceAvatar(
                                        name = deviceName,
                                        kind = ChatTargetKind.NEARBY_LAN,
                                        isOnline = true,
                                        sizeDp = 56
                                    )
                                    Spacer(modifier = Modifier.width(14.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = deviceName,
                                            fontSize = 18.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = TextPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = "${localIp ?: "Wi-Fi not connected"}:$listeningPort · Tap to rename",
                                            fontSize = 13.sp,
                                            color = WaSubText
                                        )
                                    }
                                    Icon(
                                        imageVector = Icons.Rounded.Edit,
                                        contentDescription = "Rename device",
                                        tint = WaAccent,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                                HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
                            }

                            // Received Files Folder Setting
                            item {
                                SettingsActionRow(
                                    icon = Icons.Rounded.FolderOpen,
                                    title = "Received Files Folder",
                                    subtitle = receiveFolderLabel,
                                    actionLabel = "Choose",
                                    secondaryLabel = if (receiveFolderUri != null) "Reset" else null,
                                    onAction = { folderPickerLauncher.launch(receiveFolderUri) },
                                    onSecondary = { transferManager.setReceiveFolder(null) }
                                )
                            }

                            // Offline Local Wi-Fi / Hotspot Portal Setting
                            item {
                                SettingsActionRow(
                                    icon = Icons.Rounded.Router,
                                    title = "Offline Wi-Fi / Hotspot Direct",
                                    subtitle = offlineLanUrl?.let { "$it ($offlinePcCount PC connected · No Internet)" }
                                        ?: "Connect to Wi-Fi or turn on Phone Hotspot",
                                    actionLabel = if (offlineLanUrl != null) "Copy URL" else "Refresh",
                                    secondaryLabel = if (offlineLanUrl != null) "Refresh" else null,
                                    onAction = {
                                        val u = offlineLanUrl
                                        if (u != null) clipboard.setText(AnnotatedString(u))
                                        else lanHttpServer.refreshLanAddress()
                                    },
                                    onSecondary = { lanHttpServer.refreshLanAddress() }
                                )
                            }

                            // Persistent Session (Phone can create & host sessions like browsers!)
                            item {
                                SettingsActionRow(
                                    icon = Icons.Rounded.QrCode2,
                                    title = "Active Bridge Session (Always-On)",
                                    subtitle = if (!pairedRoom.isNullOrBlank()) {
                                        "Room $pairedRoom · $webStatus · Runs past 1 hr in background"
                                    } else {
                                        "No active session · Create a session on this phone or scan PC QR"
                                    },
                                    actionLabel = if (!pairedRoom.isNullOrBlank()) "Show QR" else "Create Session",
                                    secondaryLabel = if (!pairedRoom.isNullOrBlank()) "New Session" else "Scan QR",
                                    onAction = {
                                        if (!pairedRoom.isNullOrBlank()) {
                                            showSessionQrDialog = true
                                        } else {
                                            onCreateNewSession()
                                            showSessionQrDialog = true
                                        }
                                    },
                                    onSecondary = {
                                        if (!pairedRoom.isNullOrBlank()) {
                                            onCreateNewSession()
                                            showSessionQrDialog = true
                                            Toast.makeText(context, "Created new session", Toast.LENGTH_SHORT).show()
                                        } else {
                                            launchQrScanner()
                                        }
                                    }
                                )
                            }

                            // Show or Hide Ongoing Session in Android Notification Panel
                            item {
                                SettingsToggleRow(
                                    icon = Icons.Rounded.NotificationsActive,
                                    title = "Show in Notification Panel",
                                    subtitle = if (showInNotificationPanel) {
                                        "Active background status shown in notification panel · Incoming messages also pop up"
                                    } else {
                                        "Hidden from notification panel · Runs silently in background (incoming messages still pop up)"
                                    },
                                    checked = showInNotificationPanel,
                                    onCheckedChange = { enabled ->
                                        onToggleShowInNotificationPanel(enabled)
                                        Toast.makeText(
                                            context,
                                            if (enabled) "Shown in notification panel" else "Hidden from notification panel",
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    }
                                )
                            }

                            // Battery Optimization Exemption for reliable >1hr background operation
                            item {
                                val pm = remember(context) {
                                    context.getSystemService(android.content.Context.POWER_SERVICE) as? PowerManager
                                }
                                var isUnrestricted by remember {
                                    mutableStateOf(
                                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm != null) {
                                            pm.isIgnoringBatteryOptimizations(context.packageName)
                                        } else {
                                            true
                                        }
                                    )
                                }
                                SettingsActionRow(
                                    icon = Icons.Rounded.BatteryChargingFull,
                                    title = "Background Keep-Alive (Past 1 Hr)",
                                    subtitle = if (isUnrestricted) {
                                        "Unrestricted background active · Messages pop up like WhatsApp even when closed"
                                    } else {
                                        "Allow unrestricted battery so Android never sleeps LANBridge after 1 hour"
                                    },
                                    actionLabel = if (isUnrestricted) "Active" else "Allow Always",
                                    onAction = {
                                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                                            runCatching {
                                                val intent = Intent(
                                                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                                    Uri.parse("package:${context.packageName}")
                                                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                                context.startActivity(intent)
                                            }.onFailure {
                                                runCatching {
                                                    context.startActivity(
                                                        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                                                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                                    )
                                                }
                                            }
                                            isUnrestricted = pm?.isIgnoringBatteryOptimizations(context.packageName) ?: true
                                        }
                                    }
                                )
                            }

                            if (missingPermissions.isNotEmpty()) {
                                item {
                                    SettingsActionRow(
                                        icon = Icons.Rounded.Security,
                                        title = "App Permissions (${missingPermissions.size} missing)",
                                        subtitle = "Grant Camera, Wi-Fi, and Notification access",
                                        actionLabel = "Grant",
                                        onAction = { permissionLauncher.launch(missingPermissions.toTypedArray()) }
                                    )
                                }
                            }

                            // App Version & Update Check
                            item {
                                SettingsActionRow(
                                    icon = Icons.Rounded.SystemUpdate,
                                    title = "LANBridge v${BuildConfig.VERSION_NAME} (code ${BuildConfig.VERSION_CODE})",
                                    subtitle = "Local SQLite DB: ${transfers.size} items · Auto-checks updates on QR scan",
                                    actionLabel = "Check Update",
                                    onAction = {
                                        updateManager.checkAndPushUpdate(
                                            githubRepo = updateManager.getSavedGitHubRepo(),
                                            advertisedVersionCode = null,
                                            advertisedVersionName = null,
                                            advertisedApkUrl = null,
                                            autoDownload = true,
                                            forceRecheck = true
                                        )
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }

        // Rename Device Dialog
        if (showRenameDialog) {
            AlertDialog(
                onDismissRequest = { showRenameDialog = false },
                containerColor = WaHeader,
                title = { Text(text = "Your Device Name", color = TextPrimary) },
                text = {
                    OutlinedTextField(
                        value = deviceNameDraft,
                        onValueChange = { deviceNameDraft = it.take(36) },
                        singleLine = true,
                        label = { Text("Device Name") }
                    )
                },
                confirmButton = {
                    Button(
                        onClick = {
                            onUpdateDeviceName(deviceNameDraft)
                            showRenameDialog = false
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = WaAccent, contentColor = Color(0xFF041C16))
                    ) {
                        Text("Save", fontWeight = FontWeight.Bold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showRenameDialog = false }) {
                        Text("Cancel", color = WaSubText)
                    }
                }
            )
        }

        // Manual Room Code Dialog
        if (showRoomCodeDialog) {
            AlertDialog(
                onDismissRequest = { showRoomCodeDialog = false },
                containerColor = WaHeader,
                title = { Text(text = "Enter PC Room Code", color = TextPrimary) },
                text = {
                    OutlinedTextField(
                        value = roomCodeDraft,
                        onValueChange = { raw ->
                            roomCodeDraft = raw.uppercase().filter { it.isLetterOrDigit() || it == '_' || it == '-' }.take(16)
                        },
                        singleLine = true,
                        label = { Text("8-character Room Code") }
                    )
                },
                confirmButton = {
                    Button(
                        enabled = roomCodeDraft.length >= 4,
                        onClick = {
                            onPairingScanned(ScannedPairingPayload(roomCode = roomCodeDraft))
                            showRoomCodeDialog = false
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = WaAccent, contentColor = Color(0xFF041C16))
                    ) {
                        Text("Connect", fontWeight = FontWeight.Bold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showRoomCodeDialog = false }) {
                        Text("Cancel", color = WaSubText)
                    }
                }
            )
        }

        // Phone-Created Session QR & Share Dialog (Glassmorphism)
        if (showSessionQrDialog && !pairedRoom.isNullOrBlank()) {
            val activeRoom = pairedRoom!!
            val shareUrl = remember(activeRoom) { LanBridgeRuntime.buildSessionShareUrl(context, activeRoom) }
            val qrBitmap = remember(shareUrl) { QrCodeGenerator.generateQrBitmap(shareUrl, 520) }
            AlertDialog(
                onDismissRequest = { showSessionQrDialog = false },
                containerColor = GlassDialogBg,
                title = {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Phone Session QR",
                                color = TextPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 18.sp
                            )
                            Text(
                                text = "Scan from another phone or open link on PC",
                                color = WaSubText,
                                fontSize = 12.sp
                            )
                        }
                        IconButton(onClick = { showSessionQrDialog = false }, modifier = Modifier.size(30.dp)) {
                            Icon(Icons.Rounded.Close, contentDescription = "Close", tint = WaSubText)
                        }
                    }
                },
                text = {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        if (qrBitmap != null) {
                            Box(
                                modifier = Modifier
                                    .size(216.dp)
                                    .clip(RoundedCornerShape(20.dp))
                                    .background(Color.White)
                                    .padding(10.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Image(
                                    bitmap = qrBitmap,
                                    contentDescription = "LANBridge Session QR Code",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }
                        }
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, WaCardBorder, RoundedCornerShape(14.dp)),
                            shape = RoundedCornerShape(14.dp),
                            color = WaSurface
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Text("SESSION CODE", fontSize = 10.sp, color = WaSubText, fontWeight = FontWeight.SemiBold)
                                Spacer(modifier = Modifier.height(2.dp))
                                Text(
                                    text = activeRoom,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 20.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = WaAccent
                                )
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = shareUrl,
                                    fontSize = 11.sp,
                                    color = WaSubText,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Button(
                                onClick = {
                                    clipboard.setText(AnnotatedString(shareUrl))
                                    Toast.makeText(context, "Session link copied", Toast.LENGTH_SHORT).show()
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = WaAccent, contentColor = Color(0xFF041C16))
                            ) {
                                Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("Copy Link", fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            }
                            OutlinedButton(
                                onClick = {
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(Intent.EXTRA_SUBJECT, "Join my LANBridge session")
                                        putExtra(Intent.EXTRA_TEXT, "Join my LANBridge session ($activeRoom): $shareUrl")
                                    }
                                    runCatching {
                                        context.startActivity(Intent.createChooser(shareIntent, "Share LANBridge Session"))
                                    }
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Rounded.Share, contentDescription = null, tint = TgBlue, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("Share", color = TgBlue, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            onCreateNewSession()
                            Toast.makeText(context, "Created fresh session", Toast.LENGTH_SHORT).show()
                        }
                    ) {
                        Text("New Session", color = TgBlue, fontWeight = FontWeight.SemiBold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showSessionQrDialog = false }) {
                        Text("Done", color = WaSubText)
                    }
                }
            )
        }

        // File Actions Dialog (Tap on File -> Open File or Resend)
        selectedFileRecord?.let { rec ->
            AlertDialog(
                onDismissRequest = { selectedFileRecord = null },
                containerColor = GlassDialogBg,
                title = {
                    Text(
                        text = rec.fileName,
                        color = TextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold
                    )
                },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = buildString {
                                append(formatBytes(rec.fileSize))
                                append(" · ")
                                append(
                                    when (rec.status) {
                                        TransferStatus.COMPLETED -> rec.savedLocation ?: "Completed"
                                        TransferStatus.IN_PROGRESS -> "In progress (${rec.progressPercent}%)"
                                        TransferStatus.FAILED -> rec.errorMessage ?: "Transfer failed"
                                    }
                                )
                            },
                            fontSize = 13.sp,
                            color = if (rec.status == TransferStatus.FAILED) RoseError else WaSubText
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Button(
                            onClick = {
                                selectedFileRecord = null
                                openTransferFile(context, rec)
                            },
                            enabled = rec.status != TransferStatus.IN_PROGRESS,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = WaAccent,
                                contentColor = Color(0xFF041C16)
                            )
                        ) {
                            Icon(Icons.Rounded.FolderOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Open File", fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = {
                                selectedFileRecord = null
                                resendRecord(rec)
                            },
                            enabled = rec.status != TransferStatus.IN_PROGRESS,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Rounded.Refresh, contentDescription = null, tint = TgBlue, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Resend File", color = TgBlue, fontWeight = FontWeight.Bold)
                        }
                    }
                },
                confirmButton = {},
                dismissButton = {
                    TextButton(onClick = { selectedFileRecord = null }) {
                        Text("Close", color = WaSubText)
                    }
                }
            )
        }

        // Rename File or Message Dialog
        renameRecord?.let { rec ->
            AlertDialog(
                onDismissRequest = { renameRecord = null },
                containerColor = WaHeader,
                title = {
                    Text(
                        text = if (rec.isMessage) "Rename / Edit Message" else "Rename File",
                        color = TextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                },
                text = {
                    OutlinedTextField(
                        value = renameDraft,
                        onValueChange = { renameDraft = it.take(if (rec.isMessage) 500 else 160) },
                        singleLine = !rec.isMessage,
                        maxLines = if (rec.isMessage) 4 else 1,
                        label = { Text(if (rec.isMessage) "Message text" else "File name") }
                    )
                },
                confirmButton = {
                    Button(
                        enabled = renameDraft.trim().isNotEmpty(),
                        onClick = {
                            val ok = transferManager.renameTransfer(rec.id, renameDraft)
                            Toast.makeText(
                                context,
                                if (ok) "Renamed successfully" else "Rename failed",
                                Toast.LENGTH_SHORT
                            ).show()
                            renameRecord = null
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = WaAccent, contentColor = Color(0xFF041C16))
                    ) {
                        Text("Save", fontWeight = FontWeight.Bold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { renameRecord = null }) {
                        Text("Cancel", color = WaSubText)
                    }
                }
            )
        }

        // Forward To Device Dialog (WhatsApp / Telegram Style)
        forwardRecord?.let { rec ->
            AlertDialog(
                onDismissRequest = { forwardRecord = null },
                containerColor = WaHeader,
                title = {
                    Text(
                        text = if (rec.isMessage) "Forward Message To..." else "Forward File To...",
                        color = TextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = if (rec.isMessage) (rec.messageText ?: rec.fileName) else rec.fileName,
                            fontSize = 12.5.sp,
                            color = WaSubText,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
                        allTargets.forEach { target ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(WaSurface)
                                    .clickable {
                                        forwardRecord = null
                                        sendRecordToTarget(rec, target, true)
                                    }
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                DeviceAvatar(
                                    name = target.title,
                                    kind = target.kind,
                                    isOnline = target.isOnline,
                                    sizeDp = 34
                                )
                                Spacer(modifier = Modifier.width(10.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = target.title,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = TextPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = target.tag,
                                        fontSize = 11.5.sp,
                                        color = if (target.isOnline) WaAccent else WaSubText
                                    )
                                }
                                Icon(
                                    imageVector = Icons.Rounded.Forward,
                                    contentDescription = "Forward",
                                    tint = WaAccent,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                    }
                },
                confirmButton = {},
                dismissButton = {
                    TextButton(onClick = { forwardRecord = null }) {
                        Text("Cancel", color = WaSubText)
                    }
                }
            )
        }

        // Floating Real-Time Heads-Up Popup Notification Overlay (Suppressed when any chat window is open)
        AnimatedVisibility(
            visible = activePopup != null && activeChatTarget == null,
            enter = slideInVertically(initialOffsetY = { -it }) + fadeIn(),
            exit = slideOutVertically(targetOffsetY = { -it }) + fadeOut(),
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(horizontal = 12.dp, vertical = 8.dp)
        ) {
            activePopup?.let { popup ->
                RealtimeHeadsUpPopup(
                    popup = popup,
                    onOpenChat = {
                        val matchId = when {
                            popup.peerId == "offline-lan" -> "offline-lan"
                            !popup.peerId.isNullOrBlank() -> "web:${popup.peerId}"
                            else -> allTargets.firstOrNull { it.title.equals(popup.senderName, ignoreCase = true) }?.id
                        }
                        if (matchId != null && allTargets.any { it.id == matchId }) {
                            activeChatId = matchId
                        }
                        onDismissPopup()
                    },
                    onQuickReply = { replyText ->
                        val cleaned = replyText.trim()
                        if (cleaned.isNotEmpty()) {
                            val msgId = "reply-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
                            if (popup.peerId == "offline-lan") {
                                lanHttpServer.broadcastMessage(msgId, cleaned, recordInDb = true)
                            } else {
                                if (webPeers.isNotEmpty()) {
                                    webBridgeEngine.sendMessageToWebPeer(popup.peerId, cleaned)
                                }
                                if (offlinePcCount > 0) {
                                    lanHttpServer.broadcastMessage(msgId, cleaned, recordInDb = webPeers.isEmpty())
                                }
                            }
                        }
                        onDismissPopup()
                    },
                    onCopy = { clipboard.setText(AnnotatedString(popup.body)) },
                    onDismiss = onDismissPopup
                )
            }
        }
    }
}

/* =========================== WHATSAPP / TELEGRAM TOP BAR =========================== */

@Composable
private fun WhatsAppTopBar(
    activeTab: MainTab,
    deviceName: String,
    onlineCount: Int,
    activeRoomCode: String?,
    isSearching: Boolean,
    searchQuery: String,
    onSearchQueryChange: (String) -> Unit,
    onToggleSearch: () -> Unit,
    onScanQrClick: () -> Unit,
    onShowMySessionQr: () -> Unit,
    onCreateNewSessionClick: () -> Unit,
    onJoinCodeClick: () -> Unit,
    onDisconnectClick: () -> Unit,
    onOpenSettings: () -> Unit,
    onClearHistory: () -> Unit,
    hasClearableHistory: Boolean
) {
    var overflowExpanded by remember { mutableStateOf(false) }

    Surface(color = WaHeader, tonalElevation = 0.dp) {
        Column(modifier = Modifier.statusBarsPadding()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(60.dp)
                    .padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                if (activeTab == MainTab.CHATS && isSearching) {
                    IconButton(onClick = onToggleSearch) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Close search",
                            tint = TextPrimary
                        )
                    }
                    BasicTextField(
                        value = searchQuery,
                        onValueChange = onSearchQueryChange,
                        singleLine = true,
                        textStyle = TextStyle(color = TextPrimary, fontSize = 16.sp),
                        cursorBrush = SolidColor(WaAccent),
                        modifier = Modifier.weight(1f),
                        decorationBox = { inner ->
                            if (searchQuery.isEmpty()) {
                                Text("Search devices...", color = WaSubText, fontSize = 16.sp)
                            }
                            inner()
                        }
                    )
                    if (searchQuery.isNotEmpty()) {
                        IconButton(onClick = { onSearchQueryChange("") }) {
                            Icon(Icons.Rounded.Close, contentDescription = "Clear", tint = WaSubText)
                        }
                    }
                } else {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = when (activeTab) {
                                MainTab.CHATS -> "LANBridge"
                                MainTab.HISTORY -> "Files & History"
                                MainTab.SETTINGS -> "Settings"
                            },
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextPrimary
                        )
                        if (activeTab == MainTab.CHATS) {
                            Text(
                                text = buildString {
                                    append(deviceName)
                                    if (onlineCount > 0) append(" · $onlineCount online")
                                    if (!activeRoomCode.isNullOrBlank()) append(" · $activeRoomCode")
                                },
                                fontSize = 12.sp,
                                color = if (onlineCount > 0) WaAccent else WaSubText,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (activeTab == MainTab.CHATS) {
                            IconButton(onClick = onShowMySessionQr) {
                                Icon(
                                    imageVector = Icons.Rounded.QrCode2,
                                    contentDescription = "Session QR",
                                    tint = if (!activeRoomCode.isNullOrBlank()) WaAccent else TextPrimary,
                                    modifier = Modifier.size(22.dp)
                                )
                            }
                            IconButton(onClick = onToggleSearch) {
                                Icon(
                                    imageVector = Icons.Rounded.Search,
                                    contentDescription = "Search",
                                    tint = TextPrimary,
                                    modifier = Modifier.size(22.dp)
                                )
                            }
                            Box {
                                IconButton(onClick = { overflowExpanded = true }) {
                                    Icon(
                                        imageVector = Icons.Rounded.MoreVert,
                                        contentDescription = "Session Menu",
                                        tint = TextPrimary,
                                        modifier = Modifier.size(22.dp)
                                    )
                                }
                                DropdownMenu(
                                    expanded = overflowExpanded,
                                    onDismissRequest = { overflowExpanded = false },
                                    containerColor = GlassDialogBg
                                ) {
                                    if (!activeRoomCode.isNullOrBlank()) {
                                        DropdownMenuItem(
                                            text = { Text("Show Session QR ($activeRoomCode)", color = TextPrimary, fontSize = 14.sp) },
                                            leadingIcon = { Icon(Icons.Rounded.QrCode2, contentDescription = null, tint = WaAccent, modifier = Modifier.size(18.dp)) },
                                            onClick = {
                                                overflowExpanded = false
                                                onShowMySessionQr()
                                            }
                                        )
                                    }
                                    DropdownMenuItem(
                                        text = { Text("Create New Session", color = TextPrimary, fontSize = 14.sp) },
                                        leadingIcon = { Icon(Icons.Rounded.AddCircleOutline, contentDescription = null, tint = TgBlue, modifier = Modifier.size(18.dp)) },
                                        onClick = {
                                            overflowExpanded = false
                                            onCreateNewSessionClick()
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Scan QR to Join", color = TextPrimary, fontSize = 14.sp) },
                                        leadingIcon = { Icon(Icons.Rounded.QrCodeScanner, contentDescription = null, tint = WaAccent, modifier = Modifier.size(18.dp)) },
                                        onClick = {
                                            overflowExpanded = false
                                            onScanQrClick()
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Join by Room Code", color = TextPrimary, fontSize = 14.sp) },
                                        leadingIcon = { Icon(Icons.Rounded.Key, contentDescription = null, tint = TgBlue, modifier = Modifier.size(18.dp)) },
                                        onClick = {
                                            overflowExpanded = false
                                            onJoinCodeClick()
                                        }
                                    )
                                    if (!activeRoomCode.isNullOrBlank()) {
                                        HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
                                        DropdownMenuItem(
                                            text = { Text("Disconnect Session", color = RoseError, fontSize = 14.sp) },
                                            leadingIcon = { Icon(Icons.Rounded.Cancel, contentDescription = null, tint = RoseError, modifier = Modifier.size(18.dp)) },
                                            onClick = {
                                                overflowExpanded = false
                                                onDisconnectClick()
                                            }
                                        )
                                    }
                                    HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
                                    DropdownMenuItem(
                                        text = { Text("Settings", color = TextPrimary, fontSize = 14.sp) },
                                        leadingIcon = { Icon(Icons.Rounded.Settings, contentDescription = null, tint = WaSubText, modifier = Modifier.size(18.dp)) },
                                        onClick = {
                                            overflowExpanded = false
                                            onOpenSettings()
                                        }
                                    )
                                }
                            }
                        } else if (activeTab == MainTab.HISTORY && hasClearableHistory) {
                            IconButton(onClick = onClearHistory) {
                                Icon(
                                    imageVector = Icons.Rounded.DeleteOutline,
                                    contentDescription = "Clear History",
                                    tint = TextPrimary,
                                    modifier = Modifier.size(22.dp)
                                )
                            }
                        }
                    }
                }
            }
            HorizontalDivider(thickness = 0.75.dp, color = WaCardBorder)
        }
    }
}

/* =========================== WHATSAPP / TELEGRAM CHAT LIST ROW =========================== */

@Composable
private fun WhatsAppChatListRow(
    target: ChatTarget,
    lastRecord: TransferRecord?,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        DeviceAvatar(
            name = target.title,
            kind = target.kind,
            isOnline = target.isOnline,
            sizeDp = 50
        )
        Spacer(modifier = Modifier.width(14.dp))
        Column(modifier = Modifier.weight(1f)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = target.title,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = lastRecord?.let { formatShortTime(it.timestampMillis) } ?: target.tag,
                    fontSize = 11.sp,
                    color = if (target.isOnline) WaAccent else WaSubText,
                    fontWeight = if (lastRecord == null) FontWeight.SemiBold else FontWeight.Normal
                )
            }
            Spacer(modifier = Modifier.height(3.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (lastRecord != null && lastRecord.direction == TransferDirection.SENT) {
                        Icon(
                            imageVector = Icons.Rounded.DoneAll,
                            contentDescription = null,
                            tint = WaTickBlue,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                    }
                    val previewText = when {
                        lastRecord == null -> target.subtitle
                        lastRecord.isMessage -> lastRecord.messageText ?: lastRecord.fileName
                        !lastRecord.messageText.isNullOrBlank() -> "${lastRecord.fileName} · ${lastRecord.messageText}"
                        else -> "File · ${lastRecord.fileName}"
                    }
                    Text(
                        text = previewText,
                        fontSize = 13.5.sp,
                        color = WaSubText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                if (lastRecord != null) {
                    Spacer(modifier = Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(WaHeader)
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = target.tag,
                            fontSize = 10.sp,
                            color = if (target.isOnline) WaAccent else WaSubText,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
    }
}

/* =========================== WHATSAPP / TELEGRAM CHAT CONVERSATION SCREEN =========================== */

@Composable
private fun WhatsAppChatConversationScreen(
    target: ChatTarget,
    transfers: List<TransferRecord>,
    stagedUris: List<Uri>,
    replyingTo: TransferRecord?,
    onCancelReply: () -> Unit,
    resolveDisplayName: (Uri) -> String,
    onBack: () -> Unit,
    onPickMedia: () -> Unit,
    onPickDocuments: () -> Unit,
    onPickAnyFiles: () -> Unit,
    onRemoveStagedUri: (Uri) -> Unit,
    onCopyText: (String) -> Unit,
    onFileClick: (TransferRecord) -> Unit,
    onCancelRecord: (TransferRecord) -> Unit,
    onResendRecord: (TransferRecord) -> Unit,
    onForwardRecord: (TransferRecord) -> Unit,
    onDeleteRecord: (TransferRecord) -> Unit,
    onReplyRecord: (TransferRecord) -> Unit,
    onRenameRecord: (TransferRecord) -> Unit,
    onSaveRecord: (TransferRecord) -> Unit,
    onSendMessageOrFiles: (String) -> Unit
) {
    var messageDraft by remember { mutableStateOf("") }
    var showAttachTray by remember { mutableStateOf(false) }

    val threadItems = remember(transfers, target) {
        findTransfersForTarget(transfers, target).reversed() // oldest at top, newest at bottom
    }

    val listState = rememberLazyListState()
    LaunchedEffect(threadItems.size) {
        if (threadItems.isNotEmpty()) {
            listState.animateScrollToItem(threadItems.lastIndex)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Transparent)
            .imePadding()
    ) {
        // Chat Conversation Header (WhatsApp / Telegram Style)
        Surface(color = WaHeader, tonalElevation = 0.dp) {
            Column(modifier = Modifier.statusBarsPadding()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(58.dp)
                        .padding(horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    IconButton(onClick = onBack) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Back to Chats",
                            tint = TextPrimary
                        )
                    }
                    DeviceAvatar(
                        name = target.title,
                        kind = target.kind,
                        isOnline = target.isOnline,
                        sizeDp = 38
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = target.title,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = target.subtitle,
                            fontSize = 12.sp,
                            color = if (target.isOnline) WaAccent else WaSubText,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (!target.offlineUrl.isNullOrBlank()) {
                        IconButton(onClick = { onCopyText(target.offlineUrl) }) {
                            Icon(
                                imageVector = Icons.Rounded.ContentCopy,
                                contentDescription = "Copy Offline URL",
                                tint = TgBlue,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                    IconButton(onClick = { showAttachTray = !showAttachTray }) {
                        Icon(
                            imageVector = Icons.Rounded.AttachFile,
                            contentDescription = "Attach Files",
                            tint = TextPrimary,
                            modifier = Modifier.size(22.dp)
                        )
                    }
                }
                HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
            }
        }

        // Chat Bubble Feed
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(WaSurface)
                            .border(0.5.dp, WaCardBorder, RoundedCornerShape(10.dp))
                            .padding(horizontal = 12.dp, vertical = 5.dp)
                    ) {
                        Text(
                            text = if (target.kind == ChatTargetKind.OFFLINE_LAN) {
                                "Offline Wi-Fi Direct · Open ${target.offlineUrl ?: ""} on PC"
                            } else {
                                "Real-time messages & multi-file transfer · Saved in local DB"
                            },
                            fontSize = 11.sp,
                            color = WaSubText
                        )
                    }
                }
            }

            if (threadItems.isEmpty()) {
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 44.dp, horizontal = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ChatBubbleOutline,
                            contentDescription = null,
                            tint = WaSubText.copy(alpha = 0.6f),
                            modifier = Modifier.size(36.dp)
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = "Start sharing with ${target.title}",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = TextPrimary
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "Send a message below or tap the paperclip to send multiple files with a caption.",
                            fontSize = 13.sp,
                            color = WaSubText
                        )
                    }
                }
            } else {
                items(threadItems, key = { it.id }) { record ->
                    WhatsAppMessageBubble(
                        record = record,
                        onCopyText = onCopyText,
                        onFileClick = onFileClick,
                        onCancel = { onCancelRecord(record) },
                        onResend = { onResendRecord(record) },
                        onForward = { onForwardRecord(record) },
                        onDelete = { onDeleteRecord(record) },
                        onReply = { onReplyRecord(record) },
                        onRename = { onRenameRecord(record) },
                        onSave = { onSaveRecord(record) }
                    )
                }
            }
        }

        // Staged Attachments Preview Strip (WhatsApp / Telegram Style)
        if (stagedUris.isNotEmpty()) {
            Surface(color = WaSurface) {
                LazyRow(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(stagedUris, key = { it.toString() }) { uri ->
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(WaHeader)
                                .border(1.dp, WaAccent.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                                .padding(start = 10.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.InsertDriveFile,
                                contentDescription = null,
                                tint = WaAccent,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = resolveDisplayName(uri),
                                fontSize = 12.sp,
                                color = TextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.widthIn(max = 150.dp)
                            )
                            IconButton(
                                onClick = { onRemoveStagedUri(uri) },
                                modifier = Modifier.size(24.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Close,
                                    contentDescription = "Remove",
                                    tint = WaSubText,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }
                    }
                }
            }
        }

        // Slide-up Attachment Picker (WhatsApp / Telegram Colorful Circles)
        AnimatedVisibility(visible = showAttachTray) {
            Surface(color = WaSurface, tonalElevation = 0.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(0.5.dp, WaCardBorder)
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                    horizontalArrangement = Arrangement.SpaceEvenly
                ) {
                    AttachCircleOption(
                        icon = Icons.Rounded.PermMedia,
                        label = "Gallery",
                        bgColor = Color(0xFF9333EA),
                        onClick = {
                            showAttachTray = false
                            onPickMedia()
                        }
                    )
                    AttachCircleOption(
                        icon = Icons.Rounded.Description,
                        label = "Document",
                        bgColor = Color(0xFF4F46E5),
                        onClick = {
                            showAttachTray = false
                            onPickDocuments()
                        }
                    )
                    AttachCircleOption(
                        icon = Icons.Rounded.InsertDriveFile,
                        label = "Any File",
                        bgColor = WaAccent,
                        onClick = {
                            showAttachTray = false
                            onPickAnyFiles()
                        }
                    )
                }
            }
        }

        // WhatsApp / Telegram Reply Preview Strip above Composer
        if (replyingTo != null) {
            Surface(color = WaSurface) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(WaHeader)
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .width(3.dp)
                            .height(34.dp)
                            .clip(RoundedCornerShape(2.dp))
                            .background(WaAccent)
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (replyingTo.direction == TransferDirection.SENT) "Replying to You" else "Replying to ${replyingTo.peerName}",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Bold,
                            color = WaAccent,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (replyingTo.isMessage) {
                                replyingTo.messageText ?: replyingTo.fileName
                            } else {
                                "File · ${replyingTo.fileName}"
                            },
                            fontSize = 12.sp,
                            color = WaSubText,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(
                        onClick = onCancelReply,
                        modifier = Modifier.size(28.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "Cancel reply",
                            tint = WaSubText,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }
        }

        // Glassmorphism Floating Bottom Pill Composer + Circular Send FAB
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0x99080E1A))
                .navigationBarsPadding()
                .padding(horizontal = 10.dp, vertical = 9.dp),
            verticalAlignment = Alignment.Bottom
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(26.dp))
                    .background(WaHeader)
                    .border(0.75.dp, WaCardBorder, RoundedCornerShape(26.dp))
                    .padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.CenterStart
                ) {
                    if (messageDraft.isEmpty()) {
                        Text(
                            text = if (stagedUris.isNotEmpty()) {
                                "Add a caption for ${stagedUris.size} ${if (stagedUris.size == 1) "file" else "files"}..."
                            } else {
                                "Message"
                            },
                            color = WaSubText,
                            fontSize = 15.sp
                        )
                    }
                    BasicTextField(
                        value = messageDraft,
                        onValueChange = { messageDraft = it },
                        textStyle = TextStyle(color = TextPrimary, fontSize = 15.sp),
                        cursorBrush = SolidColor(WaAccent),
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                IconButton(
                    onClick = { showAttachTray = !showAttachTray },
                    modifier = Modifier.size(38.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AttachFile,
                        contentDescription = "Attach",
                        tint = if (showAttachTray) WaAccent else WaSubText,
                        modifier = Modifier.size(22.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.width(8.dp))

            val canSend = stagedUris.isNotEmpty() || messageDraft.isNotBlank()
            Box(
                modifier = Modifier
                    .size(48.dp)
                    .clip(CircleShape)
                    .background(if (canSend) WaAccent else WaHeader)
                    .clickable(enabled = canSend) {
                        val payload = messageDraft
                        messageDraft = ""
                        showAttachTray = false
                        onSendMessageOrFiles(payload)
                    },
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.Send,
                    contentDescription = "Send",
                    tint = if (canSend) Color(0xFF041C16) else WaSubText,
                    modifier = Modifier.size(22.dp)
                )
            }
        }
    }
}

@Composable
private fun BubbleActionDropdownMenu(
    record: TransferRecord,
    expanded: Boolean,
    onDismiss: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onResend: () -> Unit,
    onCancel: () -> Unit,
    onRename: () -> Unit,
    onSave: () -> Unit,
    onDelete: () -> Unit
) {
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        containerColor = WaHeader
    ) {
        DropdownMenuItem(
            text = { Text("Reply", color = TextPrimary, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.Reply, contentDescription = null, tint = WaAccent, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onReply()
            }
        )
        DropdownMenuItem(
            text = { Text("Forward", color = TextPrimary, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.Forward, contentDescription = null, tint = TgBlue, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onForward()
            }
        )
        DropdownMenuItem(
            text = { Text("Resend", color = TextPrimary, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.Refresh, contentDescription = null, tint = TgBlue, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onResend()
            }
        )
        DropdownMenuItem(
            text = {
                Text(
                    text = if (record.status == TransferStatus.IN_PROGRESS) "Cancel Transfer" else "Cancel",
                    color = if (record.status == TransferStatus.IN_PROGRESS) RoseError else TextPrimary,
                    fontSize = 14.sp
                )
            },
            leadingIcon = {
                Icon(
                    Icons.Rounded.Cancel,
                    contentDescription = null,
                    tint = if (record.status == TransferStatus.IN_PROGRESS) RoseError else AmberScanning,
                    modifier = Modifier.size(18.dp)
                )
            },
            onClick = {
                onDismiss()
                onCancel()
            }
        )
        DropdownMenuItem(
            text = { Text("Rename", color = TextPrimary, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.Edit, contentDescription = null, tint = TextSecondary, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onRename()
            }
        )
        DropdownMenuItem(
            text = { Text("Save", color = TextPrimary, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.Download, contentDescription = null, tint = WaAccent, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onSave()
            }
        )
        HorizontalDivider(thickness = 0.5.dp, color = WaCardBorder)
        DropdownMenuItem(
            text = { Text("Delete", color = RoseError, fontSize = 14.sp) },
            leadingIcon = { Icon(Icons.Rounded.DeleteOutline, contentDescription = null, tint = RoseError, modifier = Modifier.size(18.dp)) },
            onClick = {
                onDismiss()
                onDelete()
            }
        )
    }
}

@Composable
private fun WhatsAppMessageBubble(
    record: TransferRecord,
    onCopyText: (String) -> Unit,
    onFileClick: (TransferRecord) -> Unit,
    onCancel: () -> Unit,
    onResend: () -> Unit,
    onForward: () -> Unit,
    onDelete: () -> Unit,
    onReply: () -> Unit,
    onRename: () -> Unit,
    onSave: () -> Unit
) {
    val isOutgoing = record.direction == TransferDirection.SENT
    val bubbleColor = if (isOutgoing) WaOutgoingBubble else WaIncomingBubble
    val fileBoxColor = if (isOutgoing) WaOutgoingFileBox else WaIncomingFileBox
    val shape = if (isOutgoing) {
        RoundedCornerShape(topStart = 16.dp, topEnd = 4.dp, bottomEnd = 16.dp, bottomStart = 16.dp)
    } else {
        RoundedCornerShape(topStart = 4.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 16.dp)
    }
    var menuExpanded by remember(record.id) { mutableStateOf(false) }

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isOutgoing) Arrangement.End else Arrangement.Start
    ) {
        Surface(
            modifier = Modifier
                .widthIn(min = 128.dp, max = 308.dp)
                .border(
                    width = 0.75.dp,
                    color = if (isOutgoing) GlassBorderStrong else WaCardBorder,
                    shape = shape
                ),
            shape = shape,
            color = bubbleColor
        ) {
            Column(modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp)) {
                // Top Row: Sender / Forwarded Label + WhatsApp/Telegram Dropdown Chevron Symbol
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        if (!isOutgoing) {
                            Text(
                                text = record.peerName,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = TgBlue,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (record.isForwarded) {
                            Icon(
                                imageVector = Icons.Rounded.Forward,
                                contentDescription = null,
                                tint = TextSecondary.copy(alpha = 0.8f),
                                modifier = Modifier.size(12.dp)
                            )
                            Text(
                                text = "Forwarded",
                                fontSize = 10.5.sp,
                                fontStyle = FontStyle.Italic,
                                color = TextSecondary.copy(alpha = 0.85f)
                            )
                        }
                    }

                    Box {
                        Box(
                            modifier = Modifier
                                .size(24.dp)
                                .clip(CircleShape)
                                .clickable { menuExpanded = true },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.KeyboardArrowDown,
                                contentDescription = "Message options",
                                tint = if (isOutgoing) Color(0xFFB3DDD4) else WaSubText,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                        BubbleActionDropdownMenu(
                            record = record,
                            expanded = menuExpanded,
                            onDismiss = { menuExpanded = false },
                            onReply = onReply,
                            onForward = onForward,
                            onResend = onResend,
                            onCancel = onCancel,
                            onRename = onRename,
                            onSave = onSave,
                            onDelete = onDelete
                        )
                    }
                }

                // Quoted Reply Banner inside Bubble (WhatsApp / Telegram Style)
                if (!record.replyToText.isNullOrBlank()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 2.dp, bottom = 5.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Color.Black.copy(alpha = 0.22f))
                            .padding(horizontal = 8.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .width(3.dp)
                                .height(28.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(if (isOutgoing) WaAccent else TgBlue)
                        )
                        Spacer(modifier = Modifier.width(7.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = record.replyToSender ?: "Reply",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (isOutgoing) WaAccent else TgBlue,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = record.replyToText,
                                fontSize = 11.5.sp,
                                color = TextSecondary,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                if (!record.isMessage) {
                    // File Attachment Card inside Chat Bubble (Tap to open or resend)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(fileBoxColor)
                            .clickable(enabled = record.status != TransferStatus.IN_PROGRESS) {
                                onFileClick(record)
                            }
                            .padding(10.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(WaAccent.copy(alpha = 0.2f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = when (record.status) {
                                        TransferStatus.FAILED -> Icons.Rounded.ErrorOutline
                                        TransferStatus.COMPLETED -> Icons.Rounded.InsertDriveFile
                                        TransferStatus.IN_PROGRESS -> Icons.Rounded.Download
                                    },
                                    contentDescription = null,
                                    tint = if (record.status == TransferStatus.FAILED) RoseError else WaAccent,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(9.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = record.fileName,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = TextPrimary,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = when (record.status) {
                                        TransferStatus.IN_PROGRESS ->
                                            "${record.progressPercent}% · ${formatBytes(record.fileSize)} · ${String.format(Locale.US, "%.1f", record.speedMbps)} MB/s"
                                        TransferStatus.FAILED ->
                                            "${record.errorMessage ?: "Transfer failed"} · Tap to resend"
                                        TransferStatus.COMPLETED ->
                                            "${formatBytes(record.fileSize)} · ${record.savedLocation ?: "Completed"} · Tap to open/resend"
                                    },
                                    fontSize = 11.sp,
                                    color = if (record.status == TransferStatus.FAILED) RoseError else TextSecondary,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        if (record.status == TransferStatus.IN_PROGRESS) {
                            Spacer(modifier = Modifier.height(8.dp))
                            LinearProgressIndicator(
                                progress = { record.progressPercent / 100f },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(4.dp)
                                    .clip(RoundedCornerShape(999.dp)),
                                color = WaAccent,
                                trackColor = Color.Black.copy(alpha = 0.25f)
                            )
                        }
                    }
                }

                // Message text or attached file caption
                val bodyText = if (record.isMessage) {
                    record.messageText ?: record.fileName
                } else {
                    record.messageText?.takeIf { it.isNotBlank() }
                }

                if (!bodyText.isNullOrBlank()) {
                    if (!record.isMessage) Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = bodyText,
                        fontSize = 14.5.sp,
                        lineHeight = 20.sp,
                        color = TextPrimary
                    )
                }

                Spacer(modifier = Modifier.height(4.dp))

                // Timestamp + Copy + Double-Check Ticks
                Row(
                    modifier = Modifier.align(Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    if (!bodyText.isNullOrBlank()) {
                        Icon(
                            imageVector = Icons.Rounded.ContentCopy,
                            contentDescription = "Copy text",
                            tint = TextSecondary.copy(alpha = 0.75f),
                            modifier = Modifier
                                .size(13.dp)
                                .clickable { onCopyText(bodyText) }
                        )
                    }
                    Text(
                        text = formatShortTime(record.timestampMillis),
                        fontSize = 10.5.sp,
                        color = if (isOutgoing) Color(0xFFB3DDD4) else WaSubText
                    )
                    if (isOutgoing) {
                        Icon(
                            imageVector = Icons.Rounded.DoneAll,
                            contentDescription = null,
                            tint = if (record.status == TransferStatus.COMPLETED) WaTickBlue else Color(0xFFB3DDD4),
                            modifier = Modifier.size(15.dp)
                        )
                    }
                }
            }
        }
    }
}

/* =========================== SHARED COMPONENTS =========================== */

@Composable
private fun DeviceAvatar(
    name: String,
    kind: ChatTargetKind,
    isOnline: Boolean,
    sizeDp: Int
) {
    val gradient = when (kind) {
        ChatTargetKind.WEB_PEER -> Brush.linearGradient(listOf(Color(0xFF0EA5E9), Color(0xFF6366F1)))
        ChatTargetKind.OFFLINE_LAN -> Brush.linearGradient(listOf(Color(0xFF00A884), Color(0xFF06B6D4)))
        ChatTargetKind.NEARBY_LAN -> Brush.linearGradient(listOf(Color(0xFF10B981), Color(0xFF059669)))
    }
    val icon = when (kind) {
        ChatTargetKind.WEB_PEER -> Icons.Rounded.Computer
        ChatTargetKind.OFFLINE_LAN -> Icons.Rounded.Router
        ChatTargetKind.NEARBY_LAN -> Icons.Rounded.Smartphone
    }

    Box(modifier = Modifier.size(sizeDp.dp)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .clip(CircleShape)
                .background(gradient),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = name,
                tint = Color.White,
                modifier = Modifier.size((sizeDp * 0.48f).dp)
            )
        }
        if (isOnline) {
            Box(
                modifier = Modifier
                    .size((sizeDp * 0.28f).dp)
                    .align(Alignment.BottomEnd)
                    .clip(CircleShape)
                    .background(WaCanvas)
                    .padding(2.dp)
                    .clip(CircleShape)
                    .background(WaAccent)
            )
        }
    }
}

@Composable
private fun AttachCircleOption(
    icon: ImageVector,
    label: String,
    bgColor: Color,
    onClick: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.clickable { onClick() }
    ) {
        Box(
            modifier = Modifier
                .size(50.dp)
                .clip(CircleShape)
                .background(bgColor),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = Color.White,
                modifier = Modifier.size(24.dp)
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(text = label, fontSize = 12.sp, color = TextSecondary)
    }
}

@Composable
private fun LinkPcQuickBanner(
    onScanQr: () -> Unit,
    onCreateSession: () -> Unit,
    onEnterCode: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .border(1.dp, GlassBorderStrong, RoundedCornerShape(20.dp)),
        shape = RoundedCornerShape(20.dp),
        color = WaSurface
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column {
                Text(
                    text = "Connect PC or Host a Session",
                    fontSize = 15.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextPrimary
                )
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = "Scan a PC QR code, or create a session right on this phone so browsers & other phones can join.",
                    fontSize = 12.5.sp,
                    color = WaSubText
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = onCreateSession,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = WaAccent, contentColor = Color(0xFF041C16)),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)
                ) {
                    Icon(Icons.Rounded.QrCode2, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Create Session", fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1)
                }
                OutlinedButton(
                    onClick = onScanQr,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)
                ) {
                    Icon(Icons.Rounded.QrCodeScanner, contentDescription = null, tint = TgBlue, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Scan QR", color = TgBlue, fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1)
                }
            }
            TextButton(
                onClick = onEnterCode,
                modifier = Modifier.align(Alignment.End),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp)
            ) {
                Icon(Icons.Rounded.Key, contentDescription = null, tint = WaSubText, modifier = Modifier.size(13.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Join with room code", color = WaSubText, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun PairedRoomWaitingStrip(
    roomCode: String,
    statusText: String,
    onShowQr: () -> Unit,
    onReconnect: () -> Unit,
    onLeave: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 8.dp)
            .border(1.dp, WaCardBorder, RoundedCornerShape(18.dp)),
        shape = RoundedCornerShape(18.dp),
        color = WaSurface
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clickable { onShowQr() }
            ) {
                Text(
                    text = "Session $roomCode · Always-On",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = WaAccent
                )
                Text(
                    text = statusText,
                    fontSize = 12.sp,
                    color = WaSubText,
                    maxLines = 2
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onShowQr, modifier = Modifier.size(34.dp)) {
                    Icon(Icons.Rounded.QrCode2, contentDescription = "Show Session QR", tint = TgBlue, modifier = Modifier.size(19.dp))
                }
                IconButton(onClick = onReconnect, modifier = Modifier.size(34.dp)) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Reconnect", tint = WaAccent, modifier = Modifier.size(18.dp))
                }
                TextButton(onClick = onLeave, contentPadding = PaddingValues(horizontal = 6.dp)) {
                    Text("Leave", color = WaSubText, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun CompactActionBanner(
    icon: ImageVector,
    accent: Color,
    title: String,
    subtitle: String,
    actionLabel: String,
    onAction: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 6.dp)
            .border(1.dp, accent.copy(alpha = 0.4f), RoundedCornerShape(14.dp)),
        shape = RoundedCornerShape(14.dp),
        color = WaSurface
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(20.dp))
            Spacer(modifier = Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(text = title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
                Text(text = subtitle, fontSize = 12.sp, color = WaSubText, maxLines = 2)
            }
            TextButton(onClick = onAction) {
                Text(actionLabel, color = accent, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
            }
        }
    }
}

@Composable
private fun SettingsActionRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    actionLabel: String,
    secondaryLabel: String? = null,
    onAction: () -> Unit,
    onSecondary: (() -> Unit)? = null
) {
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onAction() }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(WaHeader),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = null, tint = WaAccent, modifier = Modifier.size(20.dp))
            }
            Spacer(modifier = Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(text = title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = subtitle,
                    fontSize = 12.5.sp,
                    color = WaSubText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = onAction,
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                    ) {
                        Text(actionLabel, color = WaAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    if (secondaryLabel != null && onSecondary != null) {
                        TextButton(
                            onClick = onSecondary,
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Text(secondaryLabel, color = WaSubText, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
        HorizontalDivider(
            modifier = Modifier.padding(start = 70.dp, end = 16.dp),
            thickness = 0.5.dp,
            color = WaCardBorder
        )
    }
}

@Composable
private fun SettingsToggleRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onCheckedChange(!checked) }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(WaHeader),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = null, tint = WaAccent, modifier = Modifier.size(20.dp))
            }
            Spacer(modifier = Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(text = title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = subtitle,
                    fontSize = 12.5.sp,
                    color = WaSubText,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(modifier = Modifier.width(10.dp))
            Switch(
                checked = checked,
                onCheckedChange = onCheckedChange,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Color(0xFF041C16),
                    checkedTrackColor = WaAccent,
                    uncheckedThumbColor = WaSubText,
                    uncheckedTrackColor = WaSurface,
                    uncheckedBorderColor = WaCardBorder
                )
            )
        }
        HorizontalDivider(
            modifier = Modifier.padding(start = 70.dp, end = 16.dp),
            thickness = 0.5.dp,
            color = WaCardBorder
        )
    }
}

@Composable
private fun HistoryArchiveRow(
    record: TransferRecord,
    onCopyText: (String) -> Unit,
    onFileClick: (TransferRecord) -> Unit,
    onCancel: () -> Unit,
    onResend: () -> Unit,
    onForward: () -> Unit,
    onDelete: () -> Unit,
    onReply: () -> Unit,
    onRename: () -> Unit,
    onSave: () -> Unit
) {
    var menuExpanded by remember(record.id) { mutableStateOf(false) }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(0.5.dp, WaCardBorder, RoundedCornerShape(14.dp))
            .then(
                if (!record.isMessage && record.status != TransferStatus.IN_PROGRESS) {
                    Modifier.clickable { onFileClick(record) }
                } else {
                    Modifier
                }
            ),
        shape = RoundedCornerShape(14.dp),
        color = WaSurface
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.Top
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(
                        if (record.isMessage) TgBlue.copy(alpha = 0.16f)
                        else if (record.status == TransferStatus.FAILED) RoseError.copy(alpha = 0.16f)
                        else WaAccent.copy(alpha = 0.16f)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = when {
                        record.isMessage -> Icons.Rounded.ChatBubbleOutline
                        record.status == TransferStatus.FAILED -> Icons.Rounded.ErrorOutline
                        else -> Icons.Rounded.CheckCircle
                    },
                    contentDescription = null,
                    tint = when {
                        record.isMessage -> TgBlue
                        record.status == TransferStatus.FAILED -> RoseError
                        else -> WaAccent
                    },
                    modifier = Modifier.size(19.dp)
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = if (record.isMessage) {
                            if (record.direction == TransferDirection.RECEIVED) "From ${record.peerName}"
                            else "To ${record.peerName}"
                        } else {
                            record.fileName
                        },
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = TextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = formatShortTime(record.timestampMillis),
                        fontSize = 11.sp,
                        color = WaSubText
                    )
                }
                if (record.isMessage) {
                    Spacer(modifier = Modifier.height(3.dp))
                    Text(
                        text = record.messageText ?: record.fileName,
                        fontSize = 13.5.sp,
                        color = TextPrimary
                    )
                } else {
                    Text(
                        text = if (record.direction == TransferDirection.RECEIVED) {
                            "From ${record.peerName} · ${formatBytes(record.fileSize)} · ${record.savedLocation ?: "Downloads/LANBridge"}"
                        } else {
                            "To ${record.peerName} · ${formatBytes(record.fileSize)}"
                        },
                        fontSize = 12.sp,
                        color = WaSubText,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (!record.messageText.isNullOrBlank()) {
                        Spacer(modifier = Modifier.height(5.dp))
                        Text(
                            text = "\"${record.messageText}\"",
                            fontSize = 12.5.sp,
                            color = TgBlue
                        )
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                val copyable = record.messageText?.takeIf { it.isNotBlank() }
                if (copyable != null) {
                    IconButton(onClick = { onCopyText(copyable) }, modifier = Modifier.size(30.dp)) {
                        Icon(
                            imageVector = Icons.Rounded.ContentCopy,
                            contentDescription = "Copy",
                            tint = WaAccent,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
                Box {
                    IconButton(onClick = { menuExpanded = true }, modifier = Modifier.size(30.dp)) {
                        Icon(
                            imageVector = Icons.Rounded.KeyboardArrowDown,
                            contentDescription = "Options",
                            tint = WaSubText,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    BubbleActionDropdownMenu(
                        record = record,
                        expanded = menuExpanded,
                        onDismiss = { menuExpanded = false },
                        onReply = onReply,
                        onForward = onForward,
                        onResend = onResend,
                        onCancel = onCancel,
                        onRename = onRename,
                        onSave = onSave,
                        onDelete = onDelete
                    )
                }
            }
        }
    }
}

@Composable
private fun RealtimeHeadsUpPopup(
    popup: RealtimePopupData,
    onOpenChat: () -> Unit,
    onQuickReply: (String) -> Unit,
    onCopy: () -> Unit,
    onDismiss: () -> Unit
) {
    var replyDraft by remember(popup.id) { mutableStateOf("") }

    LaunchedEffect(popup.id, replyDraft) {
        if (replyDraft.isEmpty()) {
            delay(9_000L)
            onDismiss()
        }
    }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, WaAccent.copy(alpha = 0.75f), RoundedCornerShape(18.dp))
            .clickable { onOpenChat() },
        shape = RoundedCornerShape(18.dp),
        color = Color(0xFF142129),
        shadowElevation = 18.dp
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(WaAccent),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.NotificationsActive,
                            contentDescription = null,
                            tint = Color(0xFF041C16),
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = popup.senderName,
                            fontSize = 14.5.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = popup.kindLabel,
                            fontSize = 11.5.sp,
                            color = WaAccent
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onCopy, modifier = Modifier.size(30.dp)) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = "Copy", tint = WaSubText, modifier = Modifier.size(16.dp))
                    }
                    IconButton(onClick = onDismiss, modifier = Modifier.size(30.dp)) {
                        Icon(Icons.Rounded.Close, contentDescription = "Dismiss", tint = WaSubText, modifier = Modifier.size(18.dp))
                    }
                }
            }

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = popup.body,
                fontSize = 13.5.sp,
                color = TextPrimary,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )

            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(22.dp))
                        .background(WaHeader)
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                ) {
                    if (replyDraft.isEmpty()) {
                        Text("Quick reply...", fontSize = 13.sp, color = WaSubText)
                    }
                    BasicTextField(
                        value = replyDraft,
                        onValueChange = { replyDraft = it },
                        singleLine = true,
                        textStyle = TextStyle(color = TextPrimary, fontSize = 13.sp),
                        cursorBrush = SolidColor(WaAccent),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(CircleShape)
                        .background(if (replyDraft.isNotBlank()) WaAccent else WaHeader)
                        .clickable(enabled = replyDraft.isNotBlank()) { onQuickReply(replyDraft) },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.Send,
                        contentDescription = "Reply",
                        tint = if (replyDraft.isNotBlank()) Color(0xFF041C16) else WaSubText,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun AppUpdateBannerCard(
    state: AppUpdateState,
    onDownloadNow: () -> Unit,
    onInstallNow: () -> Unit,
    onDismiss: () -> Unit
) {
    val accent = when (state.status) {
        UpdateStateStatus.ERROR -> RoseError
        UpdateStateStatus.READY_TO_INSTALL -> EmeraldSuccess
        else -> AmberScanning
    }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, accent.copy(alpha = 0.55f), RoundedCornerShape(16.dp)),
        shape = RoundedCornerShape(16.dp),
        color = WaSurface
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = when (state.status) {
                            UpdateStateStatus.CHECKING -> "Checking for App Updates..."
                            UpdateStateStatus.UPDATE_AVAILABLE -> "Update Available · v${state.latestVersionName}"
                            UpdateStateStatus.DOWNLOADING -> "Downloading Update v${state.latestVersionName} (${state.downloadProgress}%)"
                            UpdateStateStatus.READY_TO_INSTALL -> "Update Ready · v${state.latestVersionName}"
                            UpdateStateStatus.ERROR -> "Update Check Failed"
                            else -> "Up to date"
                        },
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = accent
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = state.message.orEmpty().ifBlank {
                            "Installed v${BuildConfig.VERSION_NAME} -> Latest v${state.latestVersionName}"
                        },
                        fontSize = 12.sp,
                        color = WaSubText
                    )
                }
                if (state.status != UpdateStateStatus.DOWNLOADING) {
                    IconButton(onClick = onDismiss, modifier = Modifier.size(30.dp)) {
                        Icon(Icons.Rounded.Close, contentDescription = "Dismiss", tint = WaSubText, modifier = Modifier.size(18.dp))
                    }
                }
            }

            if (state.status == UpdateStateStatus.DOWNLOADING) {
                Spacer(modifier = Modifier.height(8.dp))
                LinearProgressIndicator(
                    progress = { state.downloadProgress / 100f },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(999.dp)),
                    color = AmberScanning,
                    trackColor = WaHeader
                )
            }

            if (state.status == UpdateStateStatus.UPDATE_AVAILABLE || state.status == UpdateStateStatus.READY_TO_INSTALL) {
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = if (state.status == UpdateStateStatus.READY_TO_INSTALL) onInstallNow else onDownloadNow,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (state.status == UpdateStateStatus.READY_TO_INSTALL) WaAccent else AmberScanning,
                        contentColor = Color(0xFF041C16)
                    )
                ) {
                    Text(
                        text = if (state.status == UpdateStateStatus.READY_TO_INSTALL) {
                            "Install Update v${state.latestVersionName}"
                        } else {
                            "Download & Install v${state.latestVersionName}"
                        },
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

/* =========================== HELPERS =========================== */

private fun findTransfersForTarget(
    transfers: List<TransferRecord>,
    target: ChatTarget
): List<TransferRecord> {
    return when (target.kind) {
        ChatTargetKind.WEB_PEER -> {
            val peerName = target.title
            transfers.filter { rec ->
                rec.peerName.equals(peerName, ignoreCase = true) ||
                    rec.peerName.startsWith("All Web Devices", ignoreCase = true)
            }
        }
        ChatTargetKind.OFFLINE_LAN -> {
            transfers.filter { rec ->
                rec.peerName.contains("Offline", ignoreCase = true) ||
                    rec.peerName.equals("PC Browser", ignoreCase = true)
            }
        }
        ChatTargetKind.NEARBY_LAN -> {
            transfers.filter { rec ->
                rec.peerName.equals(target.title, ignoreCase = true)
            }
        }
    }
}

private fun formatShortTime(millis: Long): String {
    return runCatching {
        SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(millis))
    }.getOrDefault("")
}

private fun queryDisplayName(context: android.content.Context, uri: Uri): String {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0) {
                cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { return it }
            }
        }
    }
    return uri.lastPathSegment?.substringAfterLast('/') ?: "Selected file"
}

private fun buildRequiredRuntimePermissions(): List<String> {
    val list = mutableListOf(Manifest.permission.CAMERA)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        list.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        list.add(Manifest.permission.POST_NOTIFICATIONS)
    } else {
        list.add(Manifest.permission.ACCESS_FINE_LOCATION)
    }
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
        list.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }
    return list
}

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 B"
    val units = arrayOf("B", "KB", "MB", "GB", "TB")
    val digitGroups = (Math.log10(bytes.toDouble()) / Math.log10(1024.0)).toInt().coerceIn(0, units.lastIndex)
    val value = bytes / Math.pow(1024.0, digitGroups.toDouble())
    return String.format(Locale.US, "%.1f %s", value, units[digitGroups])
}

private fun resolveTransferFileUri(context: android.content.Context, record: TransferRecord): Uri? {
    val stored = record.fileUri?.takeIf { it.isNotBlank() }?.let { runCatching { Uri.parse(it) }.getOrNull() }
    if (stored != null) {
        val readable = runCatching {
            context.contentResolver.openAssetFileDescriptor(stored, "r")?.use { true } ?: false
        }.getOrDefault(false)
        if (readable) return stored
    }

    // Fallback: look up received file in MediaStore Downloads/LANBridge on Android 10+
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        runCatching {
            val projection = arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME)
            val selection = "${MediaStore.Downloads.DISPLAY_NAME} = ?"
            context.contentResolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                arrayOf(record.fileName),
                "${MediaStore.Downloads.DATE_MODIFIED} DESC"
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID))
                    return ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id)
                }
            }
        }
    } else {
        // Fallback: legacy Download/LANBridge directory via FileProvider
        @Suppress("DEPRECATION")
        val legacyFile = File(
            File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "LANBridge"),
            record.fileName
        )
        if (legacyFile.exists()) {
            return runCatching {
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", legacyFile)
            }.getOrNull()
        }
    }
    return null
}

private fun resolveMimeType(context: android.content.Context, uri: Uri, record: TransferRecord): String {
    record.mimeType?.takeIf { it.isNotBlank() && it != "*/*" && it != "application/octet-stream" }?.let { return it }
    context.contentResolver.getType(uri)?.takeIf { it.isNotBlank() && it != "application/octet-stream" }?.let { return it }
    val ext = record.fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
    if (ext.isNotEmpty()) {
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let { return it }
    }
    return "*/*"
}

private fun openTransferFile(context: android.content.Context, record: TransferRecord) {
    val uri = resolveTransferFileUri(context, record)
    if (uri == null) {
        Toast.makeText(
            context,
            "File not found on device. Tap Resend if you still have a copy.",
            Toast.LENGTH_SHORT
        ).show()
        return
    }
    val mime = resolveMimeType(context, uri, record)
    val viewIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val opened = runCatching {
        context.startActivity(Intent.createChooser(viewIntent, "Open ${record.fileName}").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
        true
    }.getOrDefault(false)

    if (!opened) {
        Toast.makeText(context, "No installed app can open this file type.", Toast.LENGTH_SHORT).show()
    }
}

