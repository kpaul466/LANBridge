plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.lanbridge.share"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.lanbridge.share"
        minSdk = 26
        targetSdk = 35
        versionCode = System.getenv("LANBRIDGE_VERSION_CODE")?.toIntOrNull() ?: 2
        versionName = System.getenv("LANBRIDGE_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "1.1.0"
        val githubRepo = (System.getenv("LANBRIDGE_GITHUB_REPO")
            ?: System.getenv("GITHUB_REPOSITORY")
            ?: "").trim().replace("\"", "")
        buildConfigField("String", "GITHUB_REPO", "\"$githubRepo\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("LANBRIDGE_KEYSTORE_PATH")
            if (!keystorePath.isNullOrBlank()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("LANBRIDGE_KEYSTORE_PASSWORD") ?: "lanbridge-release"
                keyAlias = System.getenv("LANBRIDGE_KEY_ALIAS") ?: "lanbridge"
                keyPassword = System.getenv("LANBRIDGE_KEY_PASSWORD") ?: "lanbridge-release"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (!System.getenv("LANBRIDGE_KEYSTORE_PATH").isNullOrBlank()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.documentfile:documentfile:1.0.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")

    // Jetpack Compose + Material 3
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Native OkHttp WebSocket for instant zero-WebView MQTT-over-WSS pairing & relay
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // CameraX for in-app QR scanning
    val cameraXVersion = "1.4.1"
    implementation("androidx.camera:camera-core:$cameraXVersion")
    implementation("androidx.camera:camera-camera2:$cameraXVersion")
    implementation("androidx.camera:camera-lifecycle:$cameraXVersion")
    implementation("androidx.camera:camera-view:$cameraXVersion")
    implementation("com.google.guava:guava:33.3.1-android")

    // Google ML Kit Barcode Scanning (bundled on-device model)
    implementation("com.google.mlkit:barcode-scanning:17.3.0")

    // Pure-Java QR code generator so phones can create & display pairing QR sessions
    implementation("com.google.zxing:core:3.5.3")

    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
