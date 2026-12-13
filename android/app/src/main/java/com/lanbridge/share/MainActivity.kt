package com.lanbridge.share

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Devices
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.InsertDriveFile
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.PermMedia
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Router
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Upload
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.lanbridge.share.ui.theme.AccentGradientBrush
import com.lanbridge.share.ui.theme.AmberScanning
import com.lanbridge.share.ui.theme.CyanBorderGlow
import com.lanbridge.share.ui.theme.ElectricCyan
import com.lanbridge.share.ui.theme.EmeraldSuccess
import com.lanbridge.share.ui.theme.FrostedSlate
import com.lanbridge.share.ui.theme.HairlineBorder
import com.lanbridge.share.ui.theme.LANBridgeTheme
import com.lanbridge.share.ui.theme.ObsidianCanvas
import com.lanbridge.share.ui.theme.RoseError
import com.lanbridge.share.ui.theme.TextMuted
import com.lanbridge.share.ui.theme.TextPrimary
import com.lanbridge.share.ui.theme.TextSecondary
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.Locale
import java.util.UUID

private data class RealtimePopupData(
    val id: String = UUID.randomUUID().toString(),
    val senderName: String,
    val kindLabel: String,
    val body: String,
    val peerId: String?,
    val timestampMillis: Long = System.currentTimeMillis()
)

private enum class AppNavTab(val label: String, val icon: ImageVector) {
    DEVICES("Devices", Icons.Rounded.Devices),
    SEND("Send", Icons.Rounded.Send),
    HISTORY("History", Icons.Rounded.History),
    SETTINGS("Settings", Icons.Rounded.Settings)
}

class MainActivity : ComponentActivity() {

    private lateinit var discoveryEngine: LanDiscoveryEngine
    private lateinit var transferManager: SocketTransferManager
    private lateinit var updateManager: AppUpdateManager
    private lateinit var webBridgeEngine: WebBridgeEngine
    private lateinit var lanHttpServer: LanHttpServer

    private val _pairedRoomCode = MutableStateFlow<String?>(null)
    private val pairedRoomCode = _pairedRoomCode.asStateFlow()

    private val _stagedShareUris = MutableStateFlow<List<Uri>>(emptyList())
    private val stagedShareUris = _stagedShareUris.asStateFlow()

    private val _realtimePopup = MutableStateFlow<RealtimePopupData?>(null)
    private val realtimePopup = _realtimePopup.asStateFlow()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        discoveryEngine = LanDiscoveryEngine(this)
        transferManager = SocketTransferManager(this, discoveryEngine.friendlyDeviceName)
        updateManager = AppUpdateManager(this)
        webBridgeEngine = WebBridgeEngine(
            context = this,
            initialDeviceName = discoveryEngine.friendlyDeviceName,
            transferManager = transferManager,
            onUpdatePushReceived = { versionCode, versionName, apkUrl, githubRepo ->
                updateManager.checkAndPushUpdate(
                    githubRepo = githubRepo ?: updateManager.getSavedGitHubRepo(),
                    advertisedVersionCode = versionCode,
                    advertisedVersionName = versionName,
                    advertisedApkUrl = apkUrl,
                    autoDownload = true,
                    forceRecheck = false
                )
            },
            onIncomingAlert = { senderName, kindLabel, body, peerId ->
                _realtimePopup.value = RealtimePopupData(
                    senderName = senderName,
                    kindLabel = kindLabel,
                    body = body,
                    peerId = peerId
                )
            }
        )
        lanHttpServer = LanHttpServer(
            context = this,
            initialDeviceName = discoveryEngine.friendlyDeviceName,
            transferManager = transferManager,
            onIncomingAlert = { senderName, kindLabel, body, peerId ->
                _realtimePopup.value = RealtimePopupData(
                    senderName = senderName,
                    kindLabel = kindLabel,
                    body = body,
                    peerId = peerId
                )
            }
        )
        lanHttpServer.start()

        restoreActiveOneHourSessionIfValid()
        handleIncomingIntent(intent)

        transferManager.startServer { boundPort ->
            discoveryEngine.start(boundPort)
        }

        setContent {
            LANBridgeTheme {
                LanBridgeRootScreen(
                    discoveryEngine = discoveryEngine,
                    transferManager = transferManager,
                    webBridgeEngine = webBridgeEngine,
                    lanHttpServer = lanHttpServer,
                    updateManager = updateManager,
                    pairedRoomFlow = pairedRoomCode,
                    stagedUrisFlow = stagedShareUris,
                    realtimePopupFlow = realtimePopup,
                    onDismissPopup = { _realtimePopup.value = null },
                    onUpdateDeviceName = { newName ->
                        discoveryEngine.updateDeviceName(newName)
                        val resolved = discoveryEngine.friendlyDeviceName
                        transferManager.updateLocalDeviceName(resolved)
                        webBridgeEngine.updateDeviceName(resolved)
                        lanHttpServer.updateDeviceName(resolved)
                    },
                    onPairingScanned = { payload ->
                        activatePairedSession(payload)
                    },
                    onReconnectPairedRoom = {
                        webBridgeEngine.reconnectActiveRoom()
                    },
                    onDisconnectPairedRoom = {
                        clearSavedSession()
                        _pairedRoomCode.value = null
                        webBridgeEngine.disconnect()
                    },
                    onAddStagedUris = { added ->
                        _stagedShareUris.update { existing -> (existing + added).distinct() }
                    },
                    onRemoveStagedUri = { uri ->
                        _stagedShareUris.update { existing -> existing.filterNot { it == uri } }
                    },
                    onClearStagedUris = { _stagedShareUris.value = emptyList() }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        lanHttpServer.refreshLanAddress()
        if (!pairedRoomCode.value.isNullOrBlank()) {
            webBridgeEngine.reconnectActiveRoom()
        }
    }

    override fun onDestroy() {
        lanHttpServer.destroy()
        webBridgeEngine.destroy()
        updateManager.destroy()
        discoveryEngine.destroy()
        transferManager.destroy()
        super.onDestroy()
    }

    private fun restoreActiveOneHourSessionIfValid() {
        val prefs = getSharedPreferences("lanbridge_prefs", MODE_PRIVATE)
        val savedRoom = prefs.getString("paired_room_code", null)
        val expiresAt = prefs.getLong("paired_room_expires_at", 0L)
        if (!savedRoom.isNullOrBlank() && System.currentTimeMillis() < expiresAt) {
            _pairedRoomCode.value = savedRoom
            webBridgeEngine.connectToRoom(savedRoom)
            LanBridgeSessionService.startSession(this, savedRoom)
        }
    }

    private fun clearSavedSession() {
        getSharedPreferences("lanbridge_prefs", MODE_PRIVATE)
            .edit()
            .remove("paired_room_code")
            .remove("paired_room_expires_at")
            .apply()
    }

    private fun activatePairedSession(payload: ScannedPairingPayload) {
        val room = payload.roomCode.uppercase()
        val expiresAt = System.currentTimeMillis() + LanBridgeSessionService.SESSION_DURATION_MS
        getSharedPreferences("lanbridge_prefs", MODE_PRIVATE)
            .edit()
            .putString("paired_room_code", room)
            .putLong("paired_room_expires_at", expiresAt)
            .apply()
        _pairedRoomCode.value = room
        webBridgeEngine.connectToRoom(room, forceReconnect = true)
        LanBridgeSessionService.startSession(this, room)
        updateManager.checkAndPushUpdate(
            githubRepo = payload.githubRepo ?: updateManager.getSavedGitHubRepo(),
            advertisedVersionCode = payload.latestVersionCode,
            advertisedVersionName = payload.latestVersionName,
            advertisedApkUrl = payload.apkUrl,
            autoDownload = true,
            forceRecheck = true
        )
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return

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
                activatePairedSession(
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
            _stagedShareUris.update { existing -> (existing + shared).distinct() }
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
private fun LanBridgeRootScreen(
    discoveryEngine: LanDiscoveryEngine,
    transferManager: SocketTransferManager,
    webBridgeEngine: WebBridgeEngine,
    lanHttpServer: LanHttpServer,
    updateManager: AppUpdateManager,
    pairedRoomFlow: kotlinx.coroutines.flow.StateFlow<String?>,
    stagedUrisFlow: kotlinx.coroutines.flow.StateFlow<List<Uri>>,
    realtimePopupFlow: kotlinx.coroutines.flow.StateFlow<RealtimePopupData?>,
    onDismissPopup: () -> Unit,
    onUpdateDeviceName: (String) -> Unit,
    onPairingScanned: (ScannedPairingPayload) -> Unit,
    onReconnectPairedRoom: () -> Unit,
    onDisconnectPairedRoom: () -> Unit,
    onAddStagedUris: (List<Uri>) -> Unit,
    onRemoveStagedUri: (Uri) -> Unit,
    onClearStagedUris: () -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val devices by discoveryEngine.devices.collectAsState()
    val deviceName by discoveryEngine.deviceName.collectAsState()
    val isScanning by discoveryEngine.isScanning.collectAsState()
    val localIp by discoveryEngine.localIpAddress.collectAsState()
    val listeningPort by transferManager.listeningPort.collectAsState()
    val transfers by transferManager.transfers.collectAsState()
    val receiveFolderLabel by transferManager.receiveFolderLabel.collectAsState()
    val receiveFolderUri by transferManager.receiveFolderUri.collectAsState()
    val webPeers by webBridgeEngine.webPeers.collectAsState()
    val webStatus by webBridgeEngine.connectionState.collectAsState()
    val offlineLanUrl by lanHttpServer.lanUrl.collectAsState()
    val offlinePcCount by lanHttpServer.connectedPcCount.collectAsState()
    val updateState by updateManager.state.collectAsState()
    val pairedRoom by pairedRoomFlow.collectAsState()
    val stagedUris by stagedUrisFlow.collectAsState()
    val activePopup by realtimePopupFlow.collectAsState()

    var activeTab by remember { mutableStateOf(AppNavTab.DEVICES) }
    var showQrScanner by remember { mutableStateOf(false) }
    var showRenameDialog by remember { mutableStateOf(false) }
    var showRoomCodeDialog by remember { mutableStateOf(false) }
    var roomCodeDraft by remember { mutableStateOf("") }
    var deviceNameDraft by remember(deviceName) { mutableStateOf(deviceName) }
    var messageDraft by remember { mutableStateOf("") }
    var directSendTarget by remember { mutableStateOf<LanDevice?>(null) }
    var directWebPeerTarget by remember { mutableStateOf<WebPeerDevice?>(null) }
    var historyTabIndex by remember { mutableIntStateOf(0) } // 0 = Received, 1 = Sent, 2 = Messages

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
        if (granted) {
            showQrScanner = true
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            val lanTarget = directSendTarget
            val webTarget = directWebPeerTarget
            val caption = messageDraft.trim().takeIf { it.isNotEmpty() }
            when {
                lanTarget != null -> transferManager.sendFiles(lanTarget, uris)
                webTarget != null -> {
                    webBridgeEngine.sendFilesToWebPeer(webTarget.peerId, uris, caption)
                    if (caption != null) messageDraft = ""
                }
                else -> {
                    onAddStagedUris(uris)
                    activeTab = AppNavTab.SEND
                }
            }
        }
        directSendTarget = null
        directWebPeerTarget = null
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

    if (showQrScanner) {
        QrScannerScreen(
            onPairingScanned = { payload ->
                onPairingScanned(payload)
                showQrScanner = false
                activeTab = AppNavTab.DEVICES
            },
            onClose = { showQrScanner = false }
        )
        return
    }

    val activeTransfer = transfers.firstOrNull { it.status == TransferStatus.IN_PROGRESS }
    val filteredHistory = transfers.filter {
        when (historyTabIndex) {
            0 -> it.direction == TransferDirection.RECEIVED
            1 -> it.direction == TransferDirection.SENT
            else -> it.isMessage || !it.messageText.isNullOrBlank()
        }
    }
    val totalConnected = devices.size + webPeers.size + offlinePcCount

    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
            containerColor = ObsidianCanvas,
            topBar = {
                AppHeaderBar(
                    deviceName = deviceName,
                    subtitle = if (totalConnected > 0) {
                        "$totalConnected connected · ${localIp ?: "LAN"}:$listeningPort"
                    } else {
                        "${localIp ?: "Waiting for Wi-Fi"}:$listeningPort"
                    },
                    isConnected = totalConnected > 0,
                onScanQrClick = {
                    val hasCamera = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasCamera) {
                        showQrScanner = true
                    } else {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                },
                onSettingsMenuClick = { activeTab = AppNavTab.SETTINGS }
            )
        },
        bottomBar = {
            NavigationBar(
                modifier = Modifier
                    .border(1.dp, HairlineBorder)
                    .navigationBarsPadding(),
                containerColor = FrostedSlate,
                tonalElevation = 0.dp
            ) {
                AppNavTab.entries.forEach { tab ->
                    val selected = activeTab == tab
                    NavigationBarItem(
                        selected = selected,
                        onClick = { activeTab = tab },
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
                                    tab == AppNavTab.SEND && stagedUris.isNotEmpty() -> "Send (${stagedUris.size})"
                                    tab == AppNavTab.DEVICES && totalConnected > 0 -> "Devices ($totalConnected)"
                                    else -> tab.label
                                },
                                fontSize = 11.sp,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1
                            )
                        },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = ElectricCyan,
                            selectedTextColor = ElectricCyan,
                            unselectedIconColor = TextSecondary,
                            unselectedTextColor = TextSecondary,
                            indicatorColor = ElectricCyan.copy(alpha = 0.14f)
                        )
                    )
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // App Update Push Banner (visible across all tabs when an update is available)
            if (updateState.status != UpdateStateStatus.IDLE && updateState.status != UpdateStateStatus.UP_TO_DATE) {
                item {
                    AppUpdateBannerCard(
                        state = updateState,
                        onDownloadNow = { updateManager.startDownloadNow() },
                        onInstallNow = { updateManager.launchApkInstaller() },
                        onDismiss = { updateManager.dismissNotice() }
                    )
                }
            }

            // Live Active Transfer Progress Card (always visible while transferring)
            if (activeTransfer != null) {
                item {
                    ActiveTransferCard(record = activeTransfer)
                }
            }

            when (activeTab) {
                AppNavTab.DEVICES -> {
                    if (missingPermissions.isNotEmpty()) {
                        item {
                            PermissionOnboardingCard(
                                missingCount = missingPermissions.size,
                                onGrantClick = {
                                    permissionLauncher.launch(missingPermissions.toTypedArray())
                                }
                            )
                        }
                    }

                    // Paired Web / QR Session Card
                    if (!pairedRoom.isNullOrBlank()) {
                        item {
                            PairedRoomCard(
                                roomCode = pairedRoom!!,
                                connectionStatus = webStatus,
                                webPeers = webPeers,
                                stagedCount = stagedUris.size,
                                onReconnect = onReconnectPairedRoom,
                                onSendToWebPeer = { peer ->
                                    if (stagedUris.isNotEmpty()) {
                                        webBridgeEngine.sendFilesToWebPeer(peer.peerId, stagedUris)
                                        onClearStagedUris()
                                    } else {
                                        directSendTarget = null
                                        directWebPeerTarget = peer
                                        filePickerLauncher.launch(arrayOf("*/*"))
                                    }
                                },
                                onClear = onDisconnectPairedRoom
                            )
                        }
                    } else {
                        item {
                            GlassCard(borderColor = CyanBorderGlow) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = "Pair with PC Browser",
                                            style = MaterialTheme.typography.titleMedium,
                                            color = TextPrimary
                                        )
                                        Text(
                                            text = "Scan the QR code on your PC screen for instant P2P transfer & 1-hour persistent hold.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = TextSecondary
                                        )
                                    }
                                    Spacer(modifier = Modifier.width(12.dp))
                                    Column(
                                        horizontalAlignment = Alignment.End,
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Button(
                                            onClick = {
                                                val hasCamera = ContextCompat.checkSelfPermission(
                                                    context,
                                                    Manifest.permission.CAMERA
                                                ) == PackageManager.PERMISSION_GRANTED
                                                if (hasCamera) showQrScanner = true
                                                else cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                            },
                                            shape = RoundedCornerShape(12.dp),
                                            colors = ButtonDefaults.buttonColors(
                                                containerColor = ElectricCyan,
                                                contentColor = Color(0xFF06131F)
                                            )
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.QrCodeScanner,
                                                contentDescription = null,
                                                modifier = Modifier.size(16.dp)
                                            )
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("Scan QR", fontWeight = FontWeight.Bold)
                                        }
                                        TextButton(
                                            onClick = {
                                                roomCodeDraft = ""
                                                showRoomCodeDialog = true
                                            },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                        ) {
                                            Text("Enter Code", color = ElectricCyan, fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Offline Wi-Fi / Hotspot Direct PC Portal Card (Zero Internet Required)
                    item {
                        OfflineLanPortalCard(
                            lanUrl = offlineLanUrl,
                            connectedPcCount = offlinePcCount,
                            onCopyUrl = { url ->
                                clipboard.setText(AnnotatedString(url))
                            },
                            onRefreshIp = { lanHttpServer.refreshLanAddress() }
                        )
                    }

                    // Nearby LAN Devices Discovery Section
                    item {
                        GlassCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "Nearby Wi-Fi Devices",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = TextPrimary
                                    )
                                    Text(
                                        text = if (isScanning) "Broadcasting _lanbridge._tcp. on local LAN" else "Discovery idle",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = TextSecondary
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        text = "${devices.size} found",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = if (devices.isNotEmpty()) EmeraldSuccess else AmberScanning
                                    )
                                    IconButton(
                                        onClick = { discoveryEngine.refresh() },
                                        modifier = Modifier.size(34.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Refresh,
                                            contentDescription = "Rescan LAN",
                                            tint = ElectricCyan,
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                }
                            }

                            Spacer(modifier = Modifier.height(14.dp))

                            if (devices.isEmpty()) {
                                RadarScanningPlaceholder(deviceName = deviceName)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    devices.forEach { device ->
                                        DiscoveredDeviceRow(
                                            device = device,
                                            stagedCount = stagedUris.size,
                                            onSendClick = {
                                                if (stagedUris.isNotEmpty()) {
                                                    transferManager.sendFiles(device, stagedUris)
                                                    onClearStagedUris()
                                                } else {
                                                    directSendTarget = device
                                                    directWebPeerTarget = null
                                                    filePickerLauncher.launch(arrayOf("*/*"))
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                AppNavTab.SEND -> {
                    item {
                        SelectFilesCard(
                            stagedUris = stagedUris,
                            messageDraft = messageDraft,
                            onMessageDraftChange = { messageDraft = it },
                            totalConnectedCount = totalConnected,
                            canSendMessage = webPeers.isNotEmpty() || offlinePcCount > 0 || !offlineLanUrl.isNullOrBlank(),
                            resolveDisplayName = { uri -> queryDisplayName(context, uri) },
                            onPickMedia = {
                                directSendTarget = null
                                directWebPeerTarget = null
                                filePickerLauncher.launch(arrayOf("image/*", "video/*"))
                            },
                            onPickDocuments = {
                                directSendTarget = null
                                directWebPeerTarget = null
                                filePickerLauncher.launch(arrayOf("application/pdf", "text/*", "application/*"))
                            },
                            onPickAnyFiles = {
                                directSendTarget = null
                                directWebPeerTarget = null
                                filePickerLauncher.launch(arrayOf("*/*"))
                            },
                            onRemoveUri = onRemoveStagedUri,
                            onClearAll = onClearStagedUris,
                            onSendToAllDevices = {
                                val caption = messageDraft.trim().takeIf { it.isNotEmpty() }
                                if (stagedUris.isNotEmpty()) {
                                    if (devices.isNotEmpty()) {
                                        transferManager.sendFilesToMultipleDevices(devices, stagedUris)
                                    }
                                    if (webPeers.isNotEmpty()) {
                                        webBridgeEngine.sendFilesToWebPeer(null, stagedUris, caption)
                                    }
                                    if (offlinePcCount > 0 || (webPeers.isEmpty() && devices.isEmpty() && !offlineLanUrl.isNullOrBlank())) {
                                        lanHttpServer.shareUrisToOfflinePcs(
                                            uris = stagedUris,
                                            caption = caption,
                                            recordInDb = webPeers.isEmpty() && devices.isEmpty()
                                        )
                                    }
                                    onClearStagedUris()
                                    if (caption != null) messageDraft = ""
                                } else if (caption != null) {
                                    val msgId = "msg-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(5)}"
                                    if (webPeers.isNotEmpty()) {
                                        webBridgeEngine.sendMessageToWebPeer(null, caption)
                                    }
                                    if (offlinePcCount > 0 || webPeers.isEmpty()) {
                                        lanHttpServer.broadcastMessage(
                                            msgId = msgId,
                                            text = caption,
                                            recordInDb = webPeers.isEmpty()
                                        )
                                    }
                                    messageDraft = ""
                                }
                            }
                        )
                    }

                    if (webPeers.isNotEmpty()) {
                        item {
                            GlassCard {
                                Text(
                                    text = "Connected Browsers (${webPeers.size})",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = TextPrimary
                                )
                                Spacer(modifier = Modifier.height(10.dp))
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    webPeers.forEach { peer ->
                                        WebPeerRow(
                                            peer = peer,
                                            stagedCount = stagedUris.size,
                                            onSendClick = {
                                                if (stagedUris.isNotEmpty()) {
                                                    webBridgeEngine.sendFilesToWebPeer(peer.peerId, stagedUris)
                                                    onClearStagedUris()
                                                } else {
                                                    directSendTarget = null
                                                    directWebPeerTarget = peer
                                                    filePickerLauncher.launch(arrayOf("*/*"))
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                AppNavTab.HISTORY -> {
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    text = "Local DB History",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = TextPrimary
                                )
                                if (transfers.any { it.status != TransferStatus.IN_PROGRESS }) {
                                    IconButton(
                                        onClick = { transferManager.clearCompletedHistory() },
                                        modifier = Modifier.size(32.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.DeleteOutline,
                                            contentDescription = "Clear history",
                                            tint = TextMuted,
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(FrostedSlate)
                                    .border(1.dp, HairlineBorder, RoundedCornerShape(12.dp))
                                    .padding(4.dp),
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                HistoryTabButton(
                                    label = "Received",
                                    selected = historyTabIndex == 0,
                                    onClick = { historyTabIndex = 0 }
                                )
                                HistoryTabButton(
                                    label = "Sent",
                                    selected = historyTabIndex == 1,
                                    onClick = { historyTabIndex = 1 }
                                )
                                HistoryTabButton(
                                    label = "Messages",
                                    selected = historyTabIndex == 2,
                                    onClick = { historyTabIndex = 2 }
                                )
                            }
                        }
                    }

                    if (filteredHistory.isEmpty()) {
                        item {
                            GlassCard {
                                Text(
                                    text = when (historyTabIndex) {
                                        0 -> "Incoming files & messages save directly to $receiveFolderLabel and local SQLite with the sender’s device name."
                                        1 -> "Sent files & messages will appear here along with recipient name and transfer speed."
                                        else -> "Messages and file captions exchanged with your PC or phone appear here with one-tap copy."
                                    },
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = TextMuted
                                )
                            }
                        }
                    } else {
                        items(filteredHistory, key = { it.id }) { record ->
                            TransferHistoryRow(
                                record = record,
                                onCopyText = { textToCopy ->
                                    clipboard.setText(AnnotatedString(textToCopy))
                                }
                            )
                        }
                    }
                }

                AppNavTab.SETTINGS -> {
                    // Manual Device Name Setting
                    item {
                        GlassCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "This Device Name",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = TextPrimary
                                    )
                                    Text(
                                        text = deviceName,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = ElectricCyan,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                OutlinedButton(
                                    onClick = {
                                        deviceNameDraft = deviceName
                                        showRenameDialog = true
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Edit,
                                        contentDescription = null,
                                        tint = ElectricCyan,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Rename", color = ElectricCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }

                    // Manual Receive Folder Setting
                    item {
                        ReceiveFolderCard(
                            folderLabel = receiveFolderLabel,
                            isCustomFolder = receiveFolderUri != null,
                            onChooseFolder = { folderPickerLauncher.launch(receiveFolderUri) },
                            onResetDefault = { transferManager.setReceiveFolder(null) }
                        )
                    }

                    // Offline Local Wi-Fi / Hotspot Direct Portal
                    item {
                        OfflineLanPortalCard(
                            lanUrl = offlineLanUrl,
                            connectedPcCount = offlinePcCount,
                            onCopyUrl = { url ->
                                clipboard.setText(AnnotatedString(url))
                            },
                            onRefreshIp = { lanHttpServer.refreshLanAddress() }
                        )
                    }

                    // Connection & 1-Hour Session Status Card
                    item {
                        GlassCard {
                            Text(
                                text = "Connection & Session",
                                style = MaterialTheme.typography.titleMedium,
                                color = TextPrimary
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(
                                text = if (!pairedRoom.isNullOrBlank()) {
                                    "Active Room: $pairedRoom · $webStatus (1-hour keep-alive service active)"
                                } else {
                                    "No QR session active. Scan a PC QR code to establish a 1-hour persistent P2P link."
                                },
                                style = MaterialTheme.typography.bodyMedium,
                                color = TextSecondary
                            )
                            if (!pairedRoom.isNullOrBlank()) {
                                Spacer(modifier = Modifier.height(10.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(
                                        onClick = onReconnectPairedRoom,
                                        shape = RoundedCornerShape(10.dp)
                                    ) {
                                        Text("Reconnect Now", color = ElectricCyan, fontSize = 12.sp)
                                    }
                                    OutlinedButton(
                                        onClick = onDisconnectPairedRoom,
                                        shape = RoundedCornerShape(10.dp)
                                    ) {
                                        Text("Disconnect", color = RoseError, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }

                    // Permissions Card
                    if (missingPermissions.isNotEmpty()) {
                        item {
                            PermissionOnboardingCard(
                                missingCount = missingPermissions.size,
                                onGrantClick = {
                                    permissionLauncher.launch(missingPermissions.toTypedArray())
                                }
                            )
                        }
                    }

                    // App Version & Update Check Card
                    item {
                        GlassCard {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "LANBridge App",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = TextPrimary
                                    )
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = "Version v${BuildConfig.VERSION_NAME} (code ${BuildConfig.VERSION_CODE}) · Local SQLite DB: ${transfers.size} records · Auto-checks updates on QR scan.",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = TextSecondary
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = {
                                    updateManager.checkAndPushUpdate(
                                        githubRepo = updateManager.getSavedGitHubRepo(),
                                        advertisedVersionCode = null,
                                        advertisedVersionName = null,
                                        advertisedApkUrl = null,
                                        autoDownload = true,
                                        forceRecheck = true
                                    )
                                },
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Check for App Update", color = ElectricCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }

            item { Spacer(modifier = Modifier.height(12.dp)) }
        }

        if (showRenameDialog) {
            AlertDialog(
                onDismissRequest = { showRenameDialog = false },
                containerColor = FrostedSlate,
                title = { Text(text = "Set Device Name", color = TextPrimary) },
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
                        colors = ButtonDefaults.buttonColors(
                            containerColor = ElectricCyan,
                            contentColor = Color(0xFF06131F)
                        )
                    ) {
                        Text("Save", fontWeight = FontWeight.SemiBold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showRenameDialog = false }) {
                        Text("Cancel", color = TextSecondary)
                    }
                }
            )
        }

        if (showRoomCodeDialog) {
            AlertDialog(
                onDismissRequest = { showRoomCodeDialog = false },
                containerColor = FrostedSlate,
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
                        colors = ButtonDefaults.buttonColors(
                            containerColor = ElectricCyan,
                            contentColor = Color(0xFF06131F)
                        )
                    ) {
                        Text("Connect", fontWeight = FontWeight.SemiBold)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showRoomCodeDialog = false }) {
                        Text("Cancel", color = TextSecondary)
                    }
                }
            )
        }
        }

        // Floating Real-Time Heads-Up Popup Notification Overlay (WhatsApp/Telegram style)
        AnimatedVisibility(
            visible = activePopup != null,
            enter = slideInVertically(initialOffsetY = { -it }) + fadeIn(),
            exit = slideOutVertically(targetOffsetY = { -it }) + fadeOut(),
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp)
        ) {
            activePopup?.let { popup ->
                RealtimeHeadsUpPopup(
                    popup = popup,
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
                    onCopy = {
                        clipboard.setText(AnnotatedString(popup.body))
                    },
                    onDismiss = onDismissPopup
                )
            }
        }
    }
}

@Composable
private fun AppHeaderBar(
    deviceName: String,
    subtitle: String,
    isConnected: Boolean,
    onScanQrClick: () -> Unit,
    onSettingsMenuClick: () -> Unit
) {
    Surface(
        color = FrostedSlate,
        tonalElevation = 0.dp
    ) {
        Column(modifier = Modifier.statusBarsPadding()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(11.dp))
                            .background(AccentGradientBrush),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Wifi,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(11.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "LANBridge",
                            style = MaterialTheme.typography.titleMedium,
                            color = TextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "$deviceName · $subtitle",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (isConnected) EmeraldSuccess else ElectricCyan,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Spacer(modifier = Modifier.width(8.dp))

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    IconButton(
                        onClick = onScanQrClick,
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(11.dp))
                            .background(AccentGradientBrush)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.QrCodeScanner,
                            contentDescription = "Scan QR Code",
                            tint = Color.White,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    IconButton(
                        onClick = onSettingsMenuClick,
                        modifier = Modifier
                            .size(40.dp)
                            .background(ObsidianCanvas, RoundedCornerShape(11.dp))
                            .border(1.dp, HairlineBorder, RoundedCornerShape(11.dp))
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Menu,
                            contentDescription = "Settings Menu",
                            tint = TextPrimary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
            HorizontalDivider(color = HairlineBorder)
        }
    }
}

@Composable
private fun GlassCard(
    borderColor: Color = HairlineBorder,
    content: @Composable () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, borderColor, RoundedCornerShape(20.dp)),
        shape = RoundedCornerShape(20.dp),
        color = FrostedSlate
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
            content()
        }
    }
}

@Composable
private fun ReceiveFolderCard(
    folderLabel: String,
    isCustomFolder: Boolean,
    onChooseFolder: () -> Unit,
    onResetDefault: () -> Unit
) {
    GlassCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(ElectricCyan.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.FolderOpen,
                        contentDescription = null,
                        tint = ElectricCyan,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                Column {
                    Text(
                        text = "Received Files Folder",
                        style = MaterialTheme.typography.titleMedium,
                        color = TextPrimary
                    )
                    Text(
                        text = folderLabel,
                        style = MaterialTheme.typography.labelMedium,
                        color = ElectricCyan,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                if (isCustomFolder) {
                    TextButton(onClick = onResetDefault) {
                        Text(text = "Reset", color = TextSecondary, fontSize = 12.sp)
                    }
                }
                OutlinedButton(
                    onClick = onChooseFolder,
                    shape = RoundedCornerShape(10.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                ) {
                    Text(text = "Choose", color = ElectricCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun OfflineLanPortalCard(
    lanUrl: String?,
    connectedPcCount: Int,
    onCopyUrl: (String) -> Unit,
    onRefreshIp: () -> Unit
) {
    GlassCard(borderColor = if (connectedPcCount > 0) EmeraldSuccess.copy(alpha = 0.5f) else HairlineBorder) {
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
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(EmeraldSuccess.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Router,
                        contentDescription = null,
                        tint = EmeraldSuccess,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                Column {
                    Text(
                        text = "Offline Wi-Fi / Hotspot Direct",
                        style = MaterialTheme.typography.titleMedium,
                        color = TextPrimary
                    )
                    Text(
                        text = if (connectedPcCount > 0) {
                            "$connectedPcCount offline PC ${if (connectedPcCount == 1) "browser" else "browsers"} connected · Zero internet"
                        } else {
                            "Open this URL on PC with zero internet needed"
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (connectedPcCount > 0) EmeraldSuccess else TextSecondary
                    )
                }
            }
            IconButton(
                onClick = onRefreshIp,
                modifier = Modifier.size(34.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Refresh,
                    contentDescription = "Refresh Local IP",
                    tint = ElectricCyan,
                    modifier = Modifier.size(18.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(ObsidianCanvas.copy(alpha = 0.85f))
                .border(1.dp, HairlineBorder, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = lanUrl ?: "Connect to Wi-Fi or turn on Phone Hotspot",
                fontFamily = FontFamily.Monospace,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (lanUrl != null) ElectricCyan else TextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (lanUrl != null) {
                Spacer(modifier = Modifier.width(8.dp))
                OutlinedButton(
                    onClick = { onCopyUrl(lanUrl) },
                    shape = RoundedCornerShape(10.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ContentCopy,
                        contentDescription = null,
                        tint = ElectricCyan,
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Copy", color = ElectricCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun RealtimeHeadsUpPopup(
    popup: RealtimePopupData,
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
            .border(1.5.dp, ElectricCyan.copy(alpha = 0.75f), RoundedCornerShape(18.dp)),
        shape = RoundedCornerShape(18.dp),
        color = Color(0xFF0E1729),
        shadowElevation = 16.dp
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
                            .background(AccentGradientBrush),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.NotificationsActive,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = popup.senderName,
                            style = MaterialTheme.typography.titleMedium,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = popup.kindLabel,
                            style = MaterialTheme.typography.labelMedium,
                            color = ElectricCyan
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = onCopy,
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ContentCopy,
                            contentDescription = "Copy",
                            tint = TextSecondary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.size(32.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "Dismiss",
                            tint = TextSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            Text(
                text = popup.body,
                style = MaterialTheme.typography.bodyMedium,
                color = TextPrimary,
                maxLines = 4,
                overflow = TextOverflow.Ellipsis
            )

            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = replyDraft,
                    onValueChange = { replyDraft = it },
                    placeholder = { Text("Quick reply...", fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp)
                )
                Button(
                    onClick = { onQuickReply(replyDraft) },
                    enabled = replyDraft.isNotBlank(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = ElectricCyan,
                        contentColor = Color(0xFF06131F)
                    ),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Send,
                        contentDescription = "Reply",
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun SelectFilesCard(
    stagedUris: List<Uri>,
    messageDraft: String,
    onMessageDraftChange: (String) -> Unit,
    totalConnectedCount: Int,
    canSendMessage: Boolean,
    resolveDisplayName: (Uri) -> String,
    onPickMedia: () -> Unit,
    onPickDocuments: () -> Unit,
    onPickAnyFiles: () -> Unit,
    onRemoveUri: (Uri) -> Unit,
    onClearAll: () -> Unit,
    onSendToAllDevices: () -> Unit
) {
    GlassCard(borderColor = if (stagedUris.isNotEmpty() || messageDraft.isNotBlank()) CyanBorderGlow else HairlineBorder) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Send Messages & Files",
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary
                )
                Text(
                    text = "Type a live message or attach a caption along with multiple files",
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
            if (stagedUris.isNotEmpty()) {
                TextButton(onClick = onClearAll) {
                    Text(text = "Clear", color = TextSecondary, fontSize = 12.sp)
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        OutlinedTextField(
            value = messageDraft,
            onValueChange = onMessageDraftChange,
            modifier = Modifier.fillMaxWidth(),
            label = {
                Text(
                    if (stagedUris.isNotEmpty()) "Message / Caption with files (optional)"
                    else "Type a message to send in real time..."
                )
            },
            maxLines = 4,
            shape = RoundedCornerShape(14.dp)
        )

        Spacer(modifier = Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            FileCategoryOption(
                modifier = Modifier.weight(1f),
                icon = Icons.Rounded.PermMedia,
                label = "Photos & Video",
                onClick = onPickMedia
            )
            FileCategoryOption(
                modifier = Modifier.weight(1f),
                icon = Icons.Rounded.Description,
                label = "Documents",
                onClick = onPickDocuments
            )
            FileCategoryOption(
                modifier = Modifier.weight(1f),
                icon = Icons.Rounded.InsertDriveFile,
                label = "Any Files",
                onClick = onPickAnyFiles
            )
        }

        if (stagedUris.isNotEmpty()) {
            Spacer(modifier = Modifier.height(14.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                stagedUris.forEach { uri ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(ObsidianCanvas.copy(alpha = 0.72f))
                            .border(1.dp, HairlineBorder, RoundedCornerShape(12.dp))
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = resolveDisplayName(uri),
                            style = MaterialTheme.typography.labelMedium,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(
                            onClick = { onRemoveUri(uri) },
                            modifier = Modifier.size(28.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Close,
                                contentDescription = "Remove file",
                                tint = TextSecondary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        val hasPayload = stagedUris.isNotEmpty() || messageDraft.isNotBlank()
        val canDeliver = if (stagedUris.isNotEmpty()) {
            totalConnectedCount > 0 || canSendMessage
        } else {
            canSendMessage
        }

        Button(
            onClick = onSendToAllDevices,
            enabled = hasPayload && canDeliver,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = ElectricCyan,
                contentColor = Color(0xFF06131F)
            )
        ) {
            Icon(
                imageVector = Icons.Rounded.Send,
                contentDescription = null,
                modifier = Modifier.size(16.dp)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = when {
                    stagedUris.isNotEmpty() && messageDraft.isNotBlank() ->
                        "Send ${stagedUris.size} ${if (stagedUris.size == 1) "File" else "Files"} + Message"
                    stagedUris.isNotEmpty() ->
                        "Send ${stagedUris.size} ${if (stagedUris.size == 1) "File" else "Files"} Now"
                    messageDraft.isNotBlank() ->
                        "Send Real-Time Message"
                    else ->
                        "Type a Message or Pick Files"
                },
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

@Composable
private fun FileCategoryOption(
    modifier: Modifier = Modifier,
    icon: ImageVector,
    label: String,
    onClick: () -> Unit
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(ObsidianCanvas.copy(alpha = 0.72f))
            .border(1.dp, HairlineBorder, RoundedCornerShape(14.dp))
            .clickable { onClick() }
            .padding(vertical = 12.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = ElectricCyan,
            modifier = Modifier.size(20.dp)
        )
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = TextPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun PermissionOnboardingCard(
    missingCount: Int,
    onGrantClick: () -> Unit
) {
    GlassCard(borderColor = AmberScanning.copy(alpha = 0.45f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = Icons.Rounded.Security,
                contentDescription = null,
                tint = AmberScanning,
                modifier = Modifier.size(22.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = "Permissions Needed ($missingCount)",
                style = MaterialTheme.typography.titleMedium,
                color = TextPrimary
            )
        }
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Grant Camera, Nearby Wi-Fi Devices, and Notification access so LANBridge can scan QR codes, discover peers, and notify when transfers finish.",
            style = MaterialTheme.typography.bodyMedium,
            color = TextSecondary
        )
        Spacer(modifier = Modifier.height(14.dp))
        Button(
            onClick = onGrantClick,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = ElectricCyan,
                contentColor = Color(0xFF06131F)
            )
        ) {
            Text(text = "Grant Permissions", fontWeight = FontWeight.SemiBold)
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

    GlassCard(borderColor = accent.copy(alpha = 0.55f)) {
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
                    style = MaterialTheme.typography.titleMedium,
                    color = accent
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = state.message.orEmpty().ifBlank {
                        "Installed v${BuildConfig.VERSION_NAME} (code ${BuildConfig.VERSION_CODE}) -> Latest v${state.latestVersionName}"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
            if (state.status != UpdateStateStatus.DOWNLOADING) {
                IconButton(onClick = onDismiss) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Dismiss update",
                        tint = TextSecondary,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }

        if (state.status == UpdateStateStatus.DOWNLOADING) {
            Spacer(modifier = Modifier.height(10.dp))
            LinearProgressIndicator(
                progress = { state.downloadProgress / 100f },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp)
                    .clip(RoundedCornerShape(999.dp)),
                color = AmberScanning,
                trackColor = ObsidianCanvas
            )
        }

        if (state.status == UpdateStateStatus.UPDATE_AVAILABLE || state.status == UpdateStateStatus.READY_TO_INSTALL) {
            Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = if (state.status == UpdateStateStatus.READY_TO_INSTALL) onInstallNow else onDownloadNow,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (state.status == UpdateStateStatus.READY_TO_INSTALL) EmeraldSuccess else AmberScanning,
                    contentColor = Color(0xFF06131F)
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

@Composable
private fun PairedRoomCard(
    roomCode: String,
    connectionStatus: String,
    webPeers: List<WebPeerDevice>,
    stagedCount: Int,
    onReconnect: () -> Unit,
    onSendToWebPeer: (WebPeerDevice) -> Unit,
    onClear: () -> Unit
) {
    GlassCard(borderColor = if (webPeers.isNotEmpty()) EmeraldSuccess.copy(alpha = 0.55f) else CyanBorderGlow) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Paired QR Session · 1h Hold",
                    style = MaterialTheme.typography.labelMedium,
                    color = if (webPeers.isNotEmpty()) EmeraldSuccess else ElectricCyan
                )
                Text(
                    text = roomCode,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 2.sp,
                    color = TextPrimary
                )
                Text(
                    text = connectionStatus,
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onReconnect) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Reconnect",
                        tint = ElectricCyan,
                        modifier = Modifier.size(20.dp)
                    )
                }
                TextButton(onClick = onClear) {
                    Text(text = "Leave", color = TextSecondary)
                }
            }
        }

        if (webPeers.isNotEmpty()) {
            Spacer(modifier = Modifier.height(12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                webPeers.forEach { peer ->
                    WebPeerRow(
                        peer = peer,
                        stagedCount = stagedCount,
                        onSendClick = { onSendToWebPeer(peer) }
                    )
                }
            }
        }
    }
}

@Composable
private fun WebPeerRow(
    peer: WebPeerDevice,
    stagedCount: Int,
    onSendClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(ObsidianCanvas.copy(alpha = 0.72f))
            .border(1.dp, EmeraldSuccess.copy(alpha = 0.35f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = peer.name,
                style = MaterialTheme.typography.titleMedium,
                color = TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = "${peer.platform} · ${peer.transport}",
                style = MaterialTheme.typography.labelMedium,
                color = EmeraldSuccess
            )
        }
        Spacer(modifier = Modifier.width(8.dp))
        Button(
            onClick = onSendClick,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = ElectricCyan,
                contentColor = Color(0xFF06131F)
            ),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
        ) {
            Text(
                text = if (stagedCount > 0) "Send ($stagedCount)" else "Send Files",
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.sp
            )
        }
    }
}

@Composable
private fun ActiveTransferCard(record: TransferRecord) {
    GlassCard(borderColor = CyanBorderGlow) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (record.direction == TransferDirection.SENT) "Sending to ${record.peerName}" else "Receiving from ${record.peerName}",
                    style = MaterialTheme.typography.labelMedium,
                    color = ElectricCyan
                )
                Text(
                    text = record.fileName,
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${formatBytes(record.fileSize)} · ${String.format(Locale.US, "%.2f", record.speedMbps)} MB/s",
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Box(contentAlignment = Alignment.Center, modifier = Modifier.size(48.dp)) {
                CircularProgressIndicator(
                    progress = { record.progressPercent / 100f },
                    color = ElectricCyan,
                    trackColor = ObsidianCanvas,
                    strokeWidth = 4.dp
                )
                Text(
                    text = "${record.progressPercent}%",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextPrimary
                )
            }
        }
        Spacer(modifier = Modifier.height(12.dp))
        LinearProgressIndicator(
            progress = { record.progressPercent / 100f },
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(RoundedCornerShape(999.dp)),
            color = ElectricCyan,
            trackColor = ObsidianCanvas
        )
    }
}

@Composable
private fun RadarScanningPlaceholder(deviceName: String) {
    val transition = rememberInfiniteTransition(label = "radar")
    val ring1 by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2200, easing = LinearEasing), RepeatMode.Restart),
        label = "ring1"
    )
    val ring2 by transition.animateFloat(
        initialValue = 0.6f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2200, easing = LinearEasing), RepeatMode.Restart),
        label = "ring2"
    )

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(modifier = Modifier.size(110.dp), contentAlignment = Alignment.Center) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val maxR = size.minDimension / 2f
                drawCircle(
                    color = ElectricCyan.copy(alpha = (1f - ring1) * 0.55f),
                    radius = maxR * ring1,
                    style = Stroke(width = 3f)
                )
                drawCircle(
                    color = ElectricCyan.copy(alpha = (1f - ring2) * 0.45f),
                    radius = maxR * ring2,
                    style = Stroke(width = 3f)
                )
            }
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(ElectricCyan.copy(alpha = 0.16f))
                    .border(1.dp, ElectricCyan, CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Devices,
                    contentDescription = null,
                    tint = ElectricCyan,
                    modifier = Modifier.size(22.dp)
                )
            }
        }
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Visible on Wi-Fi as $deviceName",
            style = MaterialTheme.typography.titleMedium,
            color = TextPrimary
        )
        Text(
            text = "Open LANBridge on another phone on the same Wi-Fi to discover automatically.",
            style = MaterialTheme.typography.bodyMedium,
            color = TextMuted
        )
    }
}

@Composable
private fun DiscoveredDeviceRow(
    device: LanDevice,
    stagedCount: Int,
    onSendClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(ObsidianCanvas.copy(alpha = 0.72f))
            .border(1.dp, HairlineBorder, RoundedCornerShape(16.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(EmeraldSuccess.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Devices,
                    contentDescription = null,
                    tint = EmeraldSuccess,
                    modifier = Modifier.size(20.dp)
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column {
                Text(
                    text = device.displayName,
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${device.hostAddress}:${device.port}",
                    style = MaterialTheme.typography.labelMedium,
                    color = TextSecondary
                )
            }
        }
        Spacer(modifier = Modifier.width(8.dp))
        Button(
            onClick = onSendClick,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = ElectricCyan,
                contentColor = Color(0xFF06131F)
            ),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
        ) {
            Text(
                text = if (stagedCount > 0) "Send ($stagedCount)" else "Send Files",
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.sp
            )
        }
    }
}

@Composable
private fun HistoryTabButton(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) ElectricCyan else Color.Transparent)
            .clickable { onClick() }
            .padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) Color(0xFF06131F) else TextSecondary
        )
    }
}

@Composable
private fun TransferHistoryRow(
    record: TransferRecord,
    onCopyText: (String) -> Unit
) {
    GlassCard(borderColor = if (record.isMessage) ElectricCyan.copy(alpha = 0.32f) else HairlineBorder) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.Top
            ) {
                val icon = when {
                    record.isMessage -> Icons.Rounded.ChatBubbleOutline
                    record.status == TransferStatus.COMPLETED -> Icons.Rounded.CheckCircle
                    record.status == TransferStatus.FAILED -> Icons.Rounded.ErrorOutline
                    record.direction == TransferDirection.SENT -> Icons.Rounded.Upload
                    else -> Icons.Rounded.Download
                }
                val tint = when {
                    record.isMessage -> ElectricCyan
                    record.status == TransferStatus.COMPLETED -> EmeraldSuccess
                    record.status == TransferStatus.FAILED -> RoseError
                    else -> ElectricCyan
                }
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier
                        .padding(top = 2.dp)
                        .size(22.dp)
                )
                Spacer(modifier = Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    if (record.isMessage) {
                        Text(
                            text = if (record.direction == TransferDirection.RECEIVED) {
                                "Message from ${record.peerName}"
                            } else {
                                "Message to ${record.peerName}"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = ElectricCyan
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = record.messageText ?: record.fileName,
                            style = MaterialTheme.typography.bodyMedium,
                            color = TextPrimary
                        )
                    } else {
                        Text(
                            text = record.fileName,
                            style = MaterialTheme.typography.titleMedium,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (record.direction == TransferDirection.RECEIVED) {
                                "From: ${record.peerName} · ${formatBytes(record.fileSize)} · ${record.savedLocation ?: "Downloads/LANBridge"}"
                            } else {
                                "To: ${record.peerName} · ${formatBytes(record.fileSize)} · ${String.format(Locale.US, "%.2f", record.speedMbps)} MB/s"
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = TextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (!record.messageText.isNullOrBlank()) {
                            Spacer(modifier = Modifier.height(6.dp))
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(ElectricCyan.copy(alpha = 0.1f))
                                    .border(1.dp, ElectricCyan.copy(alpha = 0.28f), RoundedCornerShape(10.dp))
                                    .padding(horizontal = 10.dp, vertical = 6.dp)
                            ) {
                                Text(
                                    text = record.messageText,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = TextPrimary
                                )
                            }
                        }
                    }
                }
            }

            val copyable = record.messageText?.takeIf { it.isNotBlank() }
            if (copyable != null) {
                IconButton(
                    onClick = { onCopyText(copyable) },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ContentCopy,
                        contentDescription = "Copy message",
                        tint = ElectricCyan,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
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
