# Keep ML Kit Barcode Scanner & CameraX classes intact
-keep class com.google.mlkit.** { *; }
-keep class androidx.camera.** { *; }
-dontwarn com.google.mlkit.**
