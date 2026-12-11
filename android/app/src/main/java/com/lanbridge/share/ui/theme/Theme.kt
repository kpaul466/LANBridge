package com.lanbridge.share.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Cyber-Minimalist Glass & Slate Palette
val ObsidianCanvas = Color(0xFF090D16)
val FrostedSlate = Color(0xFF111827)
val SlateElevated = Color(0xFF1E293B)
val HairlineBorder = Color(0x14FFFFFF) // rgba(255, 255, 255, 0.08)
val CyanBorderGlow = Color(0x5938BDF8)

val ElectricCyan = Color(0xFF38BDF8)
val IndigoStart = Color(0xFF6366F1)
val CyanEnd = Color(0xFF06B6D4)
val EmeraldSuccess = Color(0xFF10B981)
val AmberScanning = Color(0xFFF59E0B)
val RoseError = Color(0xFFF43F5E)

val TextPrimary = Color(0xFFF8FAFC)
val TextSecondary = Color(0xFF94A3B8)
val TextMuted = Color(0xFF64748B)

val AccentGradientBrush = Brush.linearGradient(
    colors = listOf(IndigoStart, CyanEnd)
)

private val LanBridgeDarkColorScheme = darkColorScheme(
    primary = ElectricCyan,
    onPrimary = Color(0xFF06131F),
    secondary = IndigoStart,
    onSecondary = Color.White,
    tertiary = CyanEnd,
    onTertiary = Color(0xFF06131F),
    background = ObsidianCanvas,
    onBackground = TextPrimary,
    surface = FrostedSlate,
    onSurface = TextPrimary,
    surfaceVariant = SlateElevated,
    onSurfaceVariant = TextSecondary,
    outline = HairlineBorder,
    error = RoseError,
    onError = Color.White
)

private val LanBridgeTypography = Typography(
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.5).sp,
        color = TextPrimary
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 24.sp,
        letterSpacing = (-0.25).sp,
        color = TextPrimary
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 21.sp,
        color = TextPrimary
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = TextSecondary
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = TextSecondary
    )
)

private val LanBridgeShapes = Shapes(
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

@Composable
fun LANBridgeTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LanBridgeDarkColorScheme,
        typography = LanBridgeTypography,
        shapes = LanBridgeShapes,
        content = content
    )
}
