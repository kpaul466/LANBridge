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
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Devices
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.InsertDriveFile
import androidx.compose.material.icons.rounded.PermMedia
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Upload
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.platform.LocalContext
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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.Locale

class MainActivity : ComponentActivity() {

    private lateinit var discoveryEngine: LanDiscoveryEngine
    private lateinit var transferManager: SocketTransferManager
    private lateinit var updateManager: AppUpdateManager
    private lateinit var webBridgeEngine: WebBridgeEngine

    private val _pairedRoomCode = MutableStateFlow<String?>(null)
    private val pairedRoomCode = _pairedRoomCode.asStateFlow()

    private val _stagedShareUris = MutableStateFlow<List<Uri>>(emptyList())
    private val stagedShareUris = _stagedShareUris.asStateFlow()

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
            onUpdatePushReceived = { versionCode, versionName, apkUrl ->
                updateManager.checkAndPushUpdate(
                    githubRepo = null,
                    advertisedVersionCode = versionCode,
                    advertisedVersionName = versionName,
                    advertisedApkUrl = apkUrl,
                    autoDownload = true
                )
            }
        )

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
                    updateManager = updateManager,
                    pairedRoomFlow = pairedRoomCode,
                    stagedUrisFlow = stagedShareUris,
                    onUpdateDeviceName = { newName ->
                        discoveryEngine.updateDeviceName(newName)
                        val resolved = discoveryEngine.friendlyDeviceName
                        transferManager.updateLocalDeviceName(resolved)
                        webBridgeEngine.updateDeviceName(resolved)
                    },
                    onPairingScanned = { payload ->
                        activatePairedSession(payload)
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

    override fun onDestroy() {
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
        webBridgeEngine.connectToRoom(room)
        LanBridgeSessionService.startSession(this, room)
        updateManager.checkAndPushUpdate(
            githubRepo = payload.githubRepo,
            advertisedVersionCode = payload.latestVersionCode,
            advertisedVersionName = payload.latestVersionName,
            advertisedApkUrl = payload.apkUrl,
            autoDownload = true
        )
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return

        // 1. Handle lanbridge://pair?room=<ROOM_ID>&gh=<USER/REPO>&latestCode=<N>&latestName=<VER> deep link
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

        // 2. Handle Android system Share Sheet intents (ACTION_SEND / ACTION_SEND_MULTIPLE)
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
    updateManager: AppUpdateManager,
    pairedRoomFlow: kotlinx.coroutines.flow.StateFlow<String?>,
    stagedUrisFlow: kotlinx.coroutines.flow.StateFlow<List<Uri>>,
    onUpdateDeviceName: (String) -> Unit,
    onPairingScanned: (ScannedPairingPayload) -> Unit,
    onDisconnectPairedRoom: () -> Unit,
    onAddStagedUris: (List<Uri>) -> Unit,
    onRemoveStagedUri: (Uri) -> Unit,
    onClearStagedUris: () -> Unit
) {
    val context = LocalContext.current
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
    val updateState by updateManager.state.collectAsState()
    val pairedRoom by pairedRoomFlow.collectAsState()
    val stagedUris by stagedUrisFlow.collectAsState()

    var showQrScanner by remember { mutableStateOf(false) }
    var showRenameDialog by remember { mutableStateOf(false) }
    var deviceNameDraft by remember(deviceName) { mutableStateOf(deviceName) }
    var directSendTarget by remember { mutableStateOf<LanDevice?>(null) }
    var directWebPeerTarget by remember { mutableStateOf<WebPeerDevice?>(null) }
    var historyTabIndex by remember { mutableIntStateOf(0) } // 0 = Received, 1 = Sent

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

    // Multi-file picker (stages files or sends immediately if invoked from a device row)
    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            val lanTarget = directSendTarget
            val webTarget = directWebPeerTarget
            when {
                lanTarget != null -> transferManager.sendFiles(lanTarget, uris)
                webTarget != null -> webBridgeEngine.sendFilesToWebPeer(webTarget.peerId, uris)
                else -> onAddStagedUris(uris)
            }
        }
        directSendTarget = null
        directWebPeerTarget = null
    }

    // Manual Receive Folder Picker via Storage Access Framework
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
            },
            onClose = { showQrScanner = false }
        )
        return
    }

    val activeTransfer = transfers.firstOrNull { it.status == TransferStatus.IN_PROGRESS }
    val filteredHistory = transfers.filter {
        if (historyTabIndex == 0) it.direction == TransferDirection.RECEIVED
        else it.direction == TransferDirection.SENT
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = ObsidianCanvas
    ) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding(),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 18.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // Header Row
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(AccentGradientBrush),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Wifi,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Column {
                            Text(
                                text = "LANBridge",
                                style = MaterialTheme.typography.titleLarge,
                                color = TextPrimary
                            )
                            Text(
                                text = "${localIp ?: "Waiting for Wi-Fi"} : $listeningPort",
                                style = MaterialTheme.typography.labelMedium,
                                color = ElectricCyan
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        IconButton(
                            onClick = { discoveryEngine.refresh() },
                            modifier = Modifier
                                .size(44.dp)
                                .background(FrostedSlate, RoundedCornerShape(12.dp))
                                .border(1.dp, HairlineBorder, RoundedCornerShape(12.dp))
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Refresh,
                                contentDescription = "Rescan LAN",
                                tint = TextPrimary
                            )
                        }
                        IconButton(
                            onClick = {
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
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(AccentGradientBrush)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.QrCodeScanner,
                                contentDescription = "Scan QR Code",
                                tint = Color.White
                            )
                        }
                    }
                }
            }

            // Editable Device Name Card (Manual Device Naming)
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
                                style = MaterialTheme.typography.labelMedium,
                                color = TextSecondary
                            )
                            Text(
                                text = deviceName,
                                style = MaterialTheme.typography.titleMedium,
                                color = TextPrimary,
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
                            Text(text = "Rename", color = ElectricCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            // Permissions Onboarding Card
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

            // App Update Push Banner (auto-checked after scanning QR or pushed from Web Portal)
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

            // Paired Web/QR Session Banner & Connected Web Peers
            if (!pairedRoom.isNullOrBlank()) {
                item {
                    PairedRoomCard(
                        roomCode = pairedRoom!!,
                        connectionStatus = webStatus,
                        webPeers = webPeers,
                        stagedCount = stagedUris.size,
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
            }

            // Manual Receive Folder Configuration Card
            item {
                ReceiveFolderCard(
                    folderLabel = receiveFolderLabel,
                    isCustomFolder = receiveFolderUri != null,
                    onChooseFolder = { folderPickerLauncher.launch(receiveFolderUri) },
                    onResetDefault = { transferManager.setReceiveFolder(null) }
                )
            }

            // In-App File Selection Options Card (Select Photos/Videos, Documents, or Any Files)
            item {
                SelectFilesCard(
                    stagedUris = stagedUris,
                    totalConnectedCount = devices.size + webPeers.size,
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
                        if (stagedUris.isNotEmpty()) {
                            if (devices.isNotEmpty()) {
                                transferManager.sendFilesToMultipleDevices(devices, stagedUris)
                            }
                            if (webPeers.isNotEmpty()) {
                                webBridgeEngine.sendFilesToWebPeer(null, stagedUris)
                            }
                            if (devices.isNotEmpty() || webPeers.isNotEmpty()) {
                                onClearStagedUris()
                            }
                        }
                    }
                )
            }

            // Live Active Transfer Progress Card
            if (activeTransfer != null) {
                item {
                    ActiveTransferCard(record = activeTransfer)
                }
            }

            // Nearby LAN Devices Discovery Section
            item {
                GlassCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(
                                text = "Nearby LAN Devices",
                                style = MaterialTheme.typography.titleMedium,
                                color = TextPrimary
                            )
                            Text(
                                text = if (isScanning) "Broadcasting _lanbridge._tcp. on local Wi-Fi" else "Discovery idle",
                                style = MaterialTheme.typography.bodyMedium,
                                color = TextSecondary
                            )
                        }
                        Text(
                            text = "${devices.size} found",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (devices.isNotEmpty()) EmeraldSuccess else AmberScanning
                        )
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    if (devices.isEmpty()) {
                        RadarScanningPlaceholder(
                            deviceName = discoveryEngine.friendlyDeviceName
                        )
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
                                            filePickerLauncher.launch(arrayOf("*/*"))
                                        }
                                    }
                                )
                            }
                        }
                    }
                }
            }

            // Saved Transfer History Tabs (Received / Sent)
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "Saved History",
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
                    }
                }
            }

            if (filteredHistory.isEmpty()) {
                item {
                    GlassCard {
                        Text(
                            text = if (historyTabIndex == 0) {
                                "Incoming files save directly to $receiveFolderLabel."
                            } else {
                                "Select files above or share from any Android app to send over local Wi-Fi."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = TextMuted
                        )
                    }
                }
            } else {
                items(filteredHistory, key = { it.id }) { record ->
                    TransferHistoryRow(record = record)
                }
            }

            item { Spacer(modifier = Modifier.height(24.dp)) }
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
        Column(modifier = Modifier.padding(20.dp)) {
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
private fun SelectFilesCard(
    stagedUris: List<Uri>,
    totalConnectedCount: Int,
    resolveDisplayName: (Uri) -> String,
    onPickMedia: () -> Unit,
    onPickDocuments: () -> Unit,
    onPickAnyFiles: () -> Unit,
    onRemoveUri: (Uri) -> Unit,
    onClearAll: () -> Unit,
    onSendToAllDevices: () -> Unit
) {
    GlassCard(borderColor = if (stagedUris.isNotEmpty()) CyanBorderGlow else HairlineBorder) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "Select Files to Send",
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary
                )
                Text(
                    text = "Pick multiple files or share to LANBridge from any app",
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

            Spacer(modifier = Modifier.height(12.dp))

            Button(
                onClick = onSendToAllDevices,
                enabled = totalConnectedCount > 0,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = ElectricCyan,
                    contentColor = Color(0xFF06131F)
                )
            ) {
                Text(
                    text = if (totalConnectedCount == 0) {
                        "Scan QR or open LANBridge on another device (${stagedUris.size} queued)"
                    } else {
                        "Send ${stagedUris.size} ${if (stagedUris.size == 1) "File" else "Files"} to All ($totalConnectedCount)"
                    },
                    fontWeight = FontWeight.SemiBold
                )
            }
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
            text = "Grant Camera, Nearby Wi-Fi Devices, and Notification access so LANBridge can scan pairing QR codes and discover peers automatically.",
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

    GlassCard(borderColor = accent.copy(alpha = 0.45f)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = when (state.status) {
                        UpdateStateStatus.CHECKING -> "Checking App Version"
                        UpdateStateStatus.DOWNLOADING -> "Downloading Update v${state.latestVersionName}"
                        UpdateStateStatus.READY_TO_INSTALL -> "Update v${state.latestVersionName} Ready"
                        UpdateStateStatus.ERROR -> "Update Notice"
                        else -> "Update v${state.latestVersionName} Available"
                    },
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary
                )
                Spacer(modifier = Modifier.height(3.dp))
                Text(
                    text = state.message ?: "Installed v${state.installedVersionName} (Build ${state.installedVersionCode})",
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
            if (state.status != UpdateStateStatus.DOWNLOADING) {
                IconButton(onClick = onDismiss) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Dismiss update notice",
                        tint = TextSecondary
                    )
                }
            }
        }

        if (state.status == UpdateStateStatus.DOWNLOADING) {
            Spacer(modifier = Modifier.height(12.dp))
            LinearProgressIndicator(
                progress = { state.downloadProgress / 100f },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(6.dp)
                    .clip(CircleShape),
                color = ElectricCyan,
                trackColor = HairlineBorder
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "${state.downloadProgress}% downloaded",
                style = MaterialTheme.typography.labelMedium,
                color = ElectricCyan
            )
        } else if (state.status == UpdateStateStatus.UPDATE_AVAILABLE || state.status == UpdateStateStatus.ERROR) {
            Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = onDownloadNow,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = ElectricCyan,
                    contentColor = Color(0xFF06131F)
                )
            ) {
                Text(text = "Download & Install v${state.latestVersionName}", fontWeight = FontWeight.SemiBold)
            }
        } else if (state.status == UpdateStateStatus.READY_TO_INSTALL) {
            Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = onInstallNow,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = EmeraldSuccess,
                    contentColor = Color(0xFF041A12)
                )
            ) {
                Text(text = "Install Update Now", fontWeight = FontWeight.SemiBold)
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
    onSendToWebPeer: (WebPeerDevice) -> Unit,
    onClear: () -> Unit
) {
    GlassCard(borderColor = if (webPeers.isNotEmpty()) EmeraldSuccess.copy(alpha = 0.45f) else CyanBorderGlow) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = connectionStatus,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (webPeers.isNotEmpty()) EmeraldSuccess else ElectricCyan
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "ROOM $roomCode · v${BuildConfig.VERSION_NAME}",
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    fontSize = 18.sp,
                    letterSpacing = 1.5.sp,
                    color = TextPrimary
                )
            }
            IconButton(onClick = onClear) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "Disconnect paired room",
                    tint = TextSecondary
                )
            }
        }

        if (webPeers.isNotEmpty()) {
            Spacer(modifier = Modifier.height(12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                webPeers.forEach { peer ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(ObsidianCanvas.copy(alpha = 0.72f))
                            .border(1.dp, EmeraldSuccess.copy(alpha = 0.35f), RoundedCornerShape(14.dp))
                            .clickable { onSendToWebPeer(peer) }
                            .padding(12.dp),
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
                                text = "${peer.platform} · WebRTC Connected",
                                style = MaterialTheme.typography.labelMedium,
                                color = EmeraldSuccess
                            )
                        }
                        OutlinedButton(
                            onClick = { onSendToWebPeer(peer) },
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                        ) {
                            Text(
                                text = if (stagedCount > 0) "Send ($stagedCount)" else "Send",
                                color = ElectricCyan,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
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
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = record.fileName,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "${formatFileSize(record.fileSize)} · ${String.format(Locale.US, "%.2f", record.speedMbps)} MB/s",
                    style = MaterialTheme.typography.labelMedium,
                    color = TextSecondary
                )
            }
            Spacer(modifier = Modifier.width(16.dp))
            Box(contentAlignment = Alignment.Center) {
                CircularProgressIndicator(
                    progress = { record.progressPercent / 100f },
                    modifier = Modifier.size(54.dp),
                    color = ElectricCyan,
                    trackColor = HairlineBorder,
                    strokeWidth = 5.dp
                )
                Text(
                    text = "${record.progressPercent}%",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextPrimary
                )
            }
        }
        Spacer(modifier = Modifier.height(14.dp))
        LinearProgressIndicator(
            progress = { record.progressPercent / 100f },
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(CircleShape),
            color = ElectricCyan,
            trackColor = HairlineBorder
        )
    }
}

@Composable
private fun RadarScanningPlaceholder(deviceName: String) {
    val transition = rememberInfiniteTransition(label = "lan_radar")
    val pulse1 by transition.animateFloat(
        initialValue = 0.15f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(2200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "pulse1"
    )
    val pulse2 by transition.animateFloat(
        initialValue = 0.15f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(2200, delayMillis = 1100, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "pulse2"
    )

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = Modifier.size(116.dp),
            contentAlignment = Alignment.Center
        ) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val maxRadius = size.minDimension / 2f
                drawCircle(
                    color = ElectricCyan.copy(alpha = (1f - pulse1) * 0.55f),
                    radius = maxRadius * pulse1,
                    style = Stroke(width = 2.dp.toPx())
                )
                drawCircle(
                    color = ElectricCyan.copy(alpha = (1f - pulse2) * 0.55f),
                    radius = maxRadius * pulse2,
                    style = Stroke(width = 2.dp.toPx())
                )
                drawCircle(
                    color = ElectricCyan,
                    radius = 8.dp.toPx()
                )
            }
        }
        Spacer(modifier = Modifier.height(10.dp))
        Text(
            text = "Visible as $deviceName",
            style = MaterialTheme.typography.titleMedium,
            color = TextPrimary
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "Open LANBridge on another device connected to the same Wi-Fi network.",
            style = MaterialTheme.typography.bodyMedium,
            color = TextSecondary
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
            .border(1.dp, EmeraldSuccess.copy(alpha = 0.3f), RoundedCornerShape(16.dp))
            .clickable { onSendClick() }
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(ElectricCyan.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Devices,
                    contentDescription = null,
                    tint = ElectricCyan,
                    modifier = Modifier.size(20.dp)
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Column {
                Text(
                    text = device.displayName,
                    style = MaterialTheme.typography.titleMedium,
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
        OutlinedButton(
            onClick = onSendClick,
            shape = RoundedCornerShape(10.dp),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
        ) {
            Text(
                text = if (stagedCount > 0) "Send ($stagedCount)" else "Send",
                color = ElectricCyan,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

@Composable
private fun HistoryTabButton(
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    val bg = if (selected) ElectricCyan else Color.Transparent
    val fg = if (selected) Color(0xFF06131F) else TextSecondary

    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(9.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(horizontal = 14.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = fg
        )
    }
}

@Composable
private fun TransferHistoryRow(record: TransferRecord) {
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
                Icon(
                    imageVector = when {
                        record.status == TransferStatus.FAILED -> Icons.Rounded.ErrorOutline
                        record.status == TransferStatus.COMPLETED -> Icons.Rounded.CheckCircle
                        record.direction == TransferDirection.SENT -> Icons.Rounded.Upload
                        else -> Icons.Rounded.Download
                    },
                    contentDescription = null,
                    tint = when (record.status) {
                        TransferStatus.COMPLETED -> EmeraldSuccess
                        TransferStatus.FAILED -> RoseError
                        TransferStatus.IN_PROGRESS -> ElectricCyan
                    },
                    modifier = Modifier.size(22.dp)
                )
                Spacer(modifier = Modifier.width(12.dp))
                Column {
                    Text(
                        text = record.fileName,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${formatFileSize(record.fileSize)} · ${String.format(Locale.US, "%.2f", record.speedMbps)} MB/s · ${record.peerName}",
                        style = MaterialTheme.typography.labelMedium,
                        color = TextSecondary
                    )
                    if (!record.savedLocation.isNullOrBlank()) {
                        Text(
                            text = record.savedLocation,
                            style = MaterialTheme.typography.labelMedium,
                            color = TextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (!record.errorMessage.isNullOrBlank()) {
                        Text(
                            text = record.errorMessage,
                            style = MaterialTheme.typography.labelMedium,
                            color = RoseError
                        )
                    }
                }
            }
            Text(
                text = "${record.progressPercent}%",
                style = MaterialTheme.typography.labelMedium,
                color = if (record.status == TransferStatus.COMPLETED) EmeraldSuccess else ElectricCyan
            )
        }
    }
}

private fun queryDisplayName(context: android.content.Context, uri: Uri): String {
    var name = uri.lastPathSegment?.substringAfterLast('/') ?: "Selected file"
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { name = it }
                }
            }
        }
    return name
}

private fun buildRequiredRuntimePermissions(): List<String> {
    val permissions = mutableListOf(Manifest.permission.CAMERA)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        permissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        permissions.add(Manifest.permission.POST_NOTIFICATIONS)
    }
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
        permissions.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }
    return permissions
}

private fun formatFileSize(bytes: Long): String {
    if (bytes <= 0L) return "0 B"
    val units = arrayOf("B", "KB", "MB", "GB", "TB")
    val digitGroups = (Math.log10(bytes.toDouble()) / Math.log10(1024.0)).toInt()
        .coerceIn(0, units.lastIndex)
    val value = bytes / Math.pow(1024.0, digitGroups.toDouble())
    return String.format(Locale.US, "%.1f %s", value, units[digitGroups])
}
