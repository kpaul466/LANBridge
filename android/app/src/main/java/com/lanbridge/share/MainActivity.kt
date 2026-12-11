package com.lanbridge.share

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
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
import androidx.compose.material.icons.rounded.Devices
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Upload
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import java.util.Locale

class MainActivity : ComponentActivity() {

    private lateinit var discoveryEngine: LanDiscoveryEngine
    private lateinit var transferManager: SocketTransferManager

    private val _pairedRoomCode = MutableStateFlow<String?>(null)
    private val pairedRoomCode = _pairedRoomCode.asStateFlow()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        discoveryEngine = LanDiscoveryEngine(this)
        transferManager = SocketTransferManager(this, discoveryEngine.friendlyDeviceName)

        handleDeepLinkIntent(intent)

        // Start embedded TCP file server and register mDNS service once bound
        transferManager.startServer { boundPort ->
            discoveryEngine.start(boundPort)
        }

        setContent {
            LANBridgeTheme {
                LanBridgeRootScreen(
                    discoveryEngine = discoveryEngine,
                    transferManager = transferManager,
                    pairedRoomFlow = pairedRoomCode,
                    onUpdatePairedRoom = { _pairedRoomCode.value = it }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLinkIntent(intent)
    }

    override fun onDestroy() {
        discoveryEngine.destroy()
        transferManager.destroy()
        super.onDestroy()
    }

    private fun handleDeepLinkIntent(intent: Intent?) {
        val dataUri: Uri = intent?.data ?: return
        if (dataUri.scheme == "lanbridge" && dataUri.host == "pair") {
            val room = dataUri.getQueryParameter("room")
            if (!room.isNullOrBlank()) {
                _pairedRoomCode.value = room.uppercase()
            }
        }
    }
}

@Composable
private fun LanBridgeRootScreen(
    discoveryEngine: LanDiscoveryEngine,
    transferManager: SocketTransferManager,
    pairedRoomFlow: kotlinx.coroutines.flow.StateFlow<String?>,
    onUpdatePairedRoom: (String?) -> Unit
) {
    val context = LocalContext.current
    val devices by discoveryEngine.devices.collectAsState()
    val isScanning by discoveryEngine.isScanning.collectAsState()
    val localIp by discoveryEngine.localIpAddress.collectAsState()
    val listeningPort by transferManager.listeningPort.collectAsState()
    val transfers by transferManager.transfers.collectAsState()
    val pairedRoom by pairedRoomFlow.collectAsState()

    var showQrScanner by remember { mutableStateOf(false) }
    var selectedDeviceForSend by remember { mutableStateOf<LanDevice?>(null) }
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

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        val target = selectedDeviceForSend
        if (target != null && uris.isNotEmpty()) {
            transferManager.sendFiles(target, uris)
        }
        selectedDeviceForSend = null
    }

    if (showQrScanner) {
        QrScannerScreen(
            onRoomCodeScanned = { code ->
                onUpdatePairedRoom(code)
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
            verticalArrangement = Arrangement.spacedBy(18.dp)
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

            // Permissions Onboarding Card (Material 3 Rationale)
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

            // Paired Web/QR Session Banner
            if (!pairedRoom.isNullOrBlank()) {
                item {
                    PairedRoomCard(
                        roomCode = pairedRoom!!,
                        onClear = { onUpdatePairedRoom(null) }
                    )
                }
            }

            // Live Transfer Progress Card
            if (activeTransfer != null) {
                item {
                    ActiveTransferCard(record = activeTransfer)
                }
            }

            // Radar & Local LAN Device Discovery Section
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
                                    onSendClick = {
                                        selectedDeviceForSend = device
                                        filePickerLauncher.launch(arrayOf("*/*"))
                                    }
                                )
                            }
                        }
                    }
                }
            }

            // Transfer History Tabs (Received / Sent)
            item {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Transfer History",
                            style = MaterialTheme.typography.titleMedium,
                            color = TextPrimary
                        )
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
            }

            if (filteredHistory.isEmpty()) {
                item {
                    GlassCard {
                        Text(
                            text = if (historyTabIndex == 0) {
                                "Incoming files save directly to Downloads/LANBridge with zero memory limits."
                            } else {
                                "Tap any discovered device above to pick files and stream at full Wi-Fi speed."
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
private fun PairedRoomCard(
    roomCode: String,
    onClear: () -> Unit
) {
    GlassCard(borderColor = CyanBorderGlow) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "Paired QR Session Active",
                    style = MaterialTheme.typography.bodyMedium,
                    color = ElectricCyan
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "ROOM $roomCode",
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    fontSize = 20.sp,
                    letterSpacing = 2.sp,
                    color = TextPrimary
                )
            }
            IconButton(onClick = onClear) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "Clear paired room",
                    tint = TextSecondary
                )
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
            Text(text = "Send", color = ElectricCyan, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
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
