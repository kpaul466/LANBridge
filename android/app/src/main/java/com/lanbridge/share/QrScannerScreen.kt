package com.lanbridge.share

import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.FlashOff
import androidx.compose.material.icons.rounded.FlashOn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.lanbridge.share.ui.theme.ElectricCyan
import com.lanbridge.share.ui.theme.FrostedSlate
import com.lanbridge.share.ui.theme.HairlineBorder
import com.lanbridge.share.ui.theme.ObsidianCanvas
import com.lanbridge.share.ui.theme.TextPrimary
import com.lanbridge.share.ui.theme.TextSecondary
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

data class ScannedPairingPayload(
    val roomCode: String,
    val githubRepo: String? = null,
    val latestVersionCode: Int? = null,
    val latestVersionName: String? = null,
    val apkUrl: String? = null,
    val relayUrl: String? = null
)

@Composable
fun QrScannerScreen(
    onPairingScanned: (ScannedPairingPayload) -> Unit,
    onClose: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val cameraExecutor = remember { Executors.newSingleThreadExecutor() }
    val hasDeliveredResult = remember { AtomicBoolean(false) }

    var torchEnabled by remember { mutableStateOf(false) }
    var boundCamera by remember { mutableStateOf<androidx.camera.core.Camera?>(null) }

    val scanner = remember {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build()
        BarcodeScanning.getClient(options)
    }

    DisposableEffect(Unit) {
        onDispose {
            scanner.close()
            cameraExecutor.shutdown()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianCanvas)
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val previewView = PreviewView(ctx).apply {
                    scaleType = PreviewView.ScaleType.FILL_CENTER
                }

                val cameraProviderFuture = ProcessCameraProvider.getInstance(ctx)
                cameraProviderFuture.addListener(
                    {
                        try {
                            val cameraProvider = cameraProviderFuture.get()
                            val preview = Preview.Builder().build().also {
                                it.surfaceProvider = previewView.surfaceProvider
                            }

                            val imageAnalyzer = ImageAnalysis.Builder()
                                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                                .build()
                                .also { analysis ->
                                    analysis.setAnalyzer(cameraExecutor) { imageProxy ->
                                        processQrImageProxy(
                                            scanner = scanner,
                                            imageProxy = imageProxy,
                                            onRawValue = { raw ->
                                                val parsed = parseQrPairingPayload(raw)
                                                if (parsed != null && hasDeliveredResult.compareAndSet(false, true)) {
                                                    ContextCompat.getMainExecutor(ctx).execute {
                                                        onPairingScanned(parsed)
                                                    }
                                                }
                                            }
                                        )
                                    }
                                }

                            cameraProvider.unbindAll()
                            val camera = cameraProvider.bindToLifecycle(
                                lifecycleOwner,
                                CameraSelector.DEFAULT_BACK_CAMERA,
                                preview,
                                imageAnalyzer
                            )
                            boundCamera = camera
                        } catch (e: Exception) {
                            Log.e("QrScannerScreen", "Failed to bind CameraX use cases", e)
                        }
                    },
                    ContextCompat.getMainExecutor(ctx)
                )

                previewView
            }
        )

        // Framing overlay reticle
        Canvas(modifier = Modifier.fillMaxSize()) {
            val boxSize = size.minDimension * 0.66f
            val topLeft = Offset((size.width - boxSize) / 2f, (size.height - boxSize) / 2f)

            drawRect(color = Color(0x88090D16))
            drawRoundRect(
                color = ElectricCyan,
                topLeft = topLeft,
                size = Size(boxSize, boxSize),
                cornerRadius = CornerRadius(24.dp.toPx(), 24.dp.toPx()),
                style = Stroke(width = 3.dp.toPx())
            )
        }

        // Top Navigation Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 48.dp)
                .align(Alignment.TopCenter),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(
                onClick = onClose,
                modifier = Modifier
                    .size(44.dp)
                    .background(FrostedSlate.copy(alpha = 0.85f), CircleShape)
                    .border(1.dp, HairlineBorder, CircleShape)
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = "Back",
                    tint = TextPrimary
                )
            }

            IconButton(
                onClick = {
                    val next = !torchEnabled
                    torchEnabled = next
                    boundCamera?.cameraControl?.enableTorch(next)
                },
                modifier = Modifier
                    .size(44.dp)
                    .background(FrostedSlate.copy(alpha = 0.85f), CircleShape)
                    .border(1.dp, HairlineBorder, CircleShape)
            ) {
                Icon(
                    imageVector = if (torchEnabled) Icons.Rounded.FlashOn else Icons.Rounded.FlashOff,
                    contentDescription = "Toggle flashlight",
                    tint = if (torchEnabled) ElectricCyan else TextPrimary
                )
            }
        }

        // Bottom Instruction Glass Card
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .padding(24.dp)
                .align(Alignment.BottomCenter)
                .border(1.dp, HairlineBorder, RoundedCornerShape(20.dp)),
            shape = RoundedCornerShape(20.dp),
            color = FrostedSlate.copy(alpha = 0.92f)
        ) {
            Column(
                modifier = Modifier.padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = "Scan LANBridge QR Code",
                    style = MaterialTheme.typography.titleMedium,
                    color = TextPrimary
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Point your camera at the QR code shown on the LANBridge web portal to pair this session instantly.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = TextSecondary
                )
            }
        }
    }
}

@OptIn(ExperimentalGetImage::class)
private fun processQrImageProxy(
    scanner: com.google.mlkit.vision.barcode.BarcodeScanner,
    imageProxy: ImageProxy,
    onRawValue: (String) -> Unit
) {
    val mediaImage = imageProxy.image
    if (mediaImage == null) {
        imageProxy.close()
        return
    }

    val inputImage = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
    scanner.process(inputImage)
        .addOnSuccessListener { barcodes ->
            for (barcode in barcodes) {
                val raw = barcode.rawValue
                if (!raw.isNullOrBlank()) {
                    onRawValue(raw)
                    break
                }
            }
        }
        .addOnCompleteListener {
            imageProxy.close()
        }
}

fun parseQrPairingPayload(raw: String): ScannedPairingPayload? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null

    // Handle intent://pair?room=XXXX#Intent;... and lanbridge://pair?room=XXXX and https://user.github.io/repo/?room=XXXX
    val cleanedForUri = trimmed.substringBefore("#Intent;")
    val uri = runCatching { Uri.parse(cleanedForUri) }.getOrNull()
    val queryRoom = uri?.getQueryParameter("room")
    if (!queryRoom.isNullOrBlank()) {
        val cleanRoom = queryRoom.uppercase().filter { it.isLetterOrDigit() || it == '_' || it == '-' }.take(16)
        if (cleanRoom.length < 4) return null

        val ghParam = uri.getQueryParameter("gh")?.trim()
            ?.takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
            ?: inferGitHubRepoFromUrl(uri)
        val latestCode = uri.getQueryParameter("latestCode")?.toIntOrNull()
            ?: uri.getQueryParameter("v")?.toIntOrNull()
        val latestName = uri.getQueryParameter("latestName")?.takeIf { it.isNotBlank() }
        val explicitRelay = uri.getQueryParameter("relay")?.trim()?.takeIf {
            it.startsWith("wss://") || it.startsWith("ws://") || it.startsWith("https://") || it.startsWith("http://")
        }
        val uriHost = uri.host?.lowercase()?.takeIf { it.isNotBlank() }
        val isHttpsWorkerLikeHost = uriHost != null && (
            uriHost.endsWith(".workers.dev") ||
                (uri.scheme.equals("https", ignoreCase = true) &&
                    uri.getQueryParameter("pair") == "1" &&
                    !uriHost.endsWith(".github.io") &&
                    uriHost != "localhost")
            )
        val uriPortSuffix = if (uri.port > 0) ":${uri.port}" else ""
        val inferredCfRelay = if (isHttpsWorkerLikeHost && uriHost != null) {
            val wsScheme = if (uri.scheme.equals("http", ignoreCase = true)) "ws" else "wss"
            "$wsScheme://$uriHost$uriPortSuffix/ws"
        } else {
            null
        }
        val resolvedRelay = explicitRelay ?: inferredCfRelay
        val explicitApkUrl = uri.getQueryParameter("apkUrl")?.trim()?.takeIf {
            (it.startsWith("https://") || it.startsWith("http://")) &&
                !it.contains("lanbridge-dev/lanbridge-share")
        }
        val inferredWorkerOrigin = resolvedRelay?.let { relay ->
            runCatching {
                val httpRelay = relay
                    .replaceFirst("wss://", "https://", ignoreCase = true)
                    .replaceFirst("ws://", "http://", ignoreCase = true)
                val parsedRelay = Uri.parse(httpRelay)
                val host = parsedRelay.host?.takeIf { it.isNotBlank() } ?: return@runCatching null
                val scheme = parsedRelay.scheme ?: "https"
                val port = if (parsedRelay.port > 0) ":${parsedRelay.port}" else ""
                "$scheme://$host$port"
            }.getOrNull()
        }
        val apkUrl = explicitApkUrl
            ?: if (inferredWorkerOrigin != null && ghParam != null) {
                "$inferredWorkerOrigin/api/apk?repo=${Uri.encode(ghParam)}"
            } else {
                ghParam?.let { "https://github.com/$it/releases/latest/download/app-release.apk" }
            }

        return ScannedPairingPayload(
            roomCode = cleanRoom,
            githubRepo = ghParam,
            latestVersionCode = latestCode,
            latestVersionName = latestName,
            apkUrl = apkUrl,
            relayUrl = resolvedRelay
        )
    }

    // Fallback: direct 4–16 character room code
    val direct = trimmed.uppercase().filter { it.isLetterOrDigit() || it == '_' || it == '-' }
    return if (direct.length in 4..16 && direct == trimmed.uppercase()) {
        ScannedPairingPayload(roomCode = direct)
    } else {
        null
    }
}

private fun inferGitHubRepoFromUrl(uri: Uri): String? {
    val host = uri.host?.lowercase() ?: return null
    if (!host.endsWith(".github.io")) return null
    val user = host.removeSuffix(".github.io").trim()
    val repo = uri.pathSegments.firstOrNull()?.trim()
    return if (user.isNotBlank() && !repo.isNullOrBlank()) "$user/$repo" else null
}

