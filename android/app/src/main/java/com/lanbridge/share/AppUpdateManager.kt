package com.lanbridge.share

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

enum class UpdateStateStatus {
    IDLE,
    CHECKING,
    UPDATE_AVAILABLE,
    DOWNLOADING,
    READY_TO_INSTALL,
    UP_TO_DATE,
    ERROR
}

data class AppUpdateState(
    val status: UpdateStateStatus = UpdateStateStatus.IDLE,
    val installedVersionCode: Int = BuildConfig.VERSION_CODE,
    val installedVersionName: String = BuildConfig.VERSION_NAME,
    val latestVersionCode: Int = BuildConfig.VERSION_CODE,
    val latestVersionName: String = BuildConfig.VERSION_NAME,
    val apkUrl: String? = null,
    val downloadProgress: Int = 0,
    val downloadedApkPath: String? = null,
    val message: String? = null
)

class AppUpdateManager(context: Context) {

    companion object {
        private const val TAG = "AppUpdateManager"
        private const val CONNECT_TIMEOUT_MS = 10_000
        private const val READ_TIMEOUT_MS = 20_000
        private val VERSION_COMMENT_REGEX = Regex("""<!--\s*LANBRIDGE_VERSION:(\{.*?\})\s*-->""")
    }

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow(AppUpdateState())
    val state: StateFlow<AppUpdateState> = _state.asStateFlow()

    private var lastAutoPushedVersionCode: Int = -1

    fun getSavedGitHubRepo(): String? {
        val saved = prefs.getString("last_github_repo", null)
            ?.trim()
            ?.takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
        if (saved != null) return saved
        return BuildConfig.GITHUB_REPO
            .trim()
            .takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
    }

    /**
     * Triggered immediately after scanning a QR code or receiving a browser update push.
     * Checks installed BuildConfig.VERSION_CODE against both the scanned payload and GitHub Releases.
     */
    fun checkAndPushUpdate(
        githubRepo: String?,
        advertisedVersionCode: Int?,
        advertisedVersionName: String?,
        advertisedApkUrl: String?,
        autoDownload: Boolean = true,
        forceRecheck: Boolean = false
    ) {
        scope.launch {
            val cleanRepo = githubRepo?.trim()?.takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
            if (cleanRepo != null) {
                prefs.edit().putString("last_github_repo", cleanRepo).apply()
            }
            val effectiveRepo = cleanRepo ?: getSavedGitHubRepo()

            val installedCode = BuildConfig.VERSION_CODE
            var resolvedCode = advertisedVersionCode ?: installedCode
            var resolvedName = advertisedVersionName?.takeIf { it.isNotBlank() } ?: BuildConfig.VERSION_NAME
            var resolvedApkUrl = advertisedApkUrl?.takeIf { it.startsWith("https://") }
                ?: effectiveRepo?.let {
                    "https://github.com/$it/releases/latest/download/app-release.apk"
                }

            _state.value = _state.value.copy(
                status = UpdateStateStatus.CHECKING,
                message = "Checking installed v${BuildConfig.VERSION_NAME} against latest release..."
            )

            // Query GitHub Releases version.json & API if repo is known for authoritative version info
            if (!effectiveRepo.isNullOrBlank()) {
                val remote = fetchLatestReleaseFromGitHub(effectiveRepo)
                if (remote != null && remote.versionCode >= resolvedCode) {
                    resolvedCode = remote.versionCode
                    resolvedName = remote.versionName
                    resolvedApkUrl = remote.apkUrl
                }
            }

            if (resolvedCode > installedCode && !resolvedApkUrl.isNullOrBlank()) {
                val cachedApk = File(File(appContext.cacheDir, "updates"), "lanbridge-update-v$resolvedCode.apk")
                if (cachedApk.exists() && cachedApk.length() > 100_000L) {
                    _state.value = AppUpdateState(
                        status = UpdateStateStatus.READY_TO_INSTALL,
                        installedVersionCode = installedCode,
                        installedVersionName = BuildConfig.VERSION_NAME,
                        latestVersionCode = resolvedCode,
                        latestVersionName = resolvedName,
                        apkUrl = resolvedApkUrl,
                        downloadProgress = 100,
                        downloadedApkPath = cachedApk.absolutePath,
                        message = "LANBridge v$resolvedName ready to install (installed v${BuildConfig.VERSION_NAME})"
                    )
                    if (autoDownload && (forceRecheck || lastAutoPushedVersionCode != resolvedCode)) {
                        lastAutoPushedVersionCode = resolvedCode
                        launchApkInstaller(cachedApk.absolutePath)
                    }
                    return@launch
                }

                _state.value = AppUpdateState(
                    status = UpdateStateStatus.UPDATE_AVAILABLE,
                    installedVersionCode = installedCode,
                    installedVersionName = BuildConfig.VERSION_NAME,
                    latestVersionCode = resolvedCode,
                    latestVersionName = resolvedName,
                    apkUrl = resolvedApkUrl,
                    downloadProgress = 0,
                    message = "Update v$resolvedName available (installed v${BuildConfig.VERSION_NAME})"
                )

                if (autoDownload && (forceRecheck || lastAutoPushedVersionCode != resolvedCode)) {
                    lastAutoPushedVersionCode = resolvedCode
                    downloadAndInstallUpdate(resolvedApkUrl, resolvedCode, resolvedName)
                }
            } else {
                _state.value = AppUpdateState(
                    status = UpdateStateStatus.UP_TO_DATE,
                    installedVersionCode = installedCode,
                    installedVersionName = BuildConfig.VERSION_NAME,
                    latestVersionCode = resolvedCode,
                    latestVersionName = resolvedName,
                    apkUrl = resolvedApkUrl,
                    message = "LANBridge v${BuildConfig.VERSION_NAME} is up to date"
                )
            }
        }
    }

    fun startDownloadNow() {
        val current = _state.value
        val url = current.apkUrl ?: return
        scope.launch {
            downloadAndInstallUpdate(url, current.latestVersionCode, current.latestVersionName)
        }
    }

    fun dismissNotice() {
        _state.value = _state.value.copy(status = UpdateStateStatus.IDLE, message = null)
    }

    fun launchApkInstaller(apkFilePath: String? = _state.value.downloadedApkPath) {
        if (apkFilePath.isNullOrBlank()) return
        val apkFile = File(apkFilePath)
        if (!apkFile.exists()) return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appContext.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                data = Uri.parse("package:${appContext.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { appContext.startActivity(settingsIntent) }
            _state.value = _state.value.copy(
                status = UpdateStateStatus.READY_TO_INSTALL,
                message = "Allow \"Install unknown apps\" for LANBridge, then tap Install Update."
            )
            return
        }

        val apkUri = FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching {
            appContext.startActivity(installIntent)
        }.onFailure { err ->
            Log.e(TAG, "Failed to launch APK installer", err)
            _state.value = _state.value.copy(
                status = UpdateStateStatus.ERROR,
                message = "Installer could not start: ${err.message}"
            )
        }
    }

    fun destroy() {
        scope.cancel()
    }

    private data class RemoteReleaseInfo(
        val versionCode: Int,
        val versionName: String,
        val apkUrl: String
    )

    private fun fetchLatestReleaseFromGitHub(githubRepo: String): RemoteReleaseInfo? {
        // 1. Try direct version.json asset on latest release (fast and exact)
        val versionJsonUrl = "https://github.com/$githubRepo/releases/latest/download/version.json"
        runCatching {
            val jsonText = httpGetText(versionJsonUrl)
            val obj = JSONObject(jsonText)
            val code = obj.optInt("versionCode", -1)
            val name = obj.optString("versionName", "")
            val apk = obj.optString(
                "apkUrl",
                "https://github.com/$githubRepo/releases/latest/download/app-release.apk"
            )
            if (code > 0 && name.isNotBlank()) {
                return RemoteReleaseInfo(code, name, apk)
            }
        }

        // 2. Fallback to GitHub Releases API JSON
        val apiUrl = "https://api.github.com/repos/$githubRepo/releases/latest"
        return runCatching {
            val bodyText = httpGetText(apiUrl)
            val releaseObj = JSONObject(bodyText)
            val releaseBody = releaseObj.optString("body", "")
            val match = VERSION_COMMENT_REGEX.find(releaseBody)
            var code = -1
            var name = releaseObj.optString("name", "").substringAfter("v", "").trim()
            if (match != null) {
                val meta = JSONObject(match.groupValues[1])
                code = meta.optInt("versionCode", -1)
                name = meta.optString("versionName", name)
            }
            var apkUrl = "https://github.com/$githubRepo/releases/latest/download/app-release.apk"
            val assets = releaseObj.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val asset = assets.getJSONObject(i)
                    if (asset.optString("name").endsWith(".apk")) {
                        apkUrl = asset.optString("browser_download_url", apkUrl)
                        break
                    }
                }
            }
            if (code > 0) RemoteReleaseInfo(code, name.ifBlank { "1.$code.0" }, apkUrl) else null
        }.getOrNull()
    }

    private fun httpGetText(urlString: String): String {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "LANBridge-Android/${BuildConfig.VERSION_NAME}")
        }
        return try {
            if (conn.responseCode !in 200..299) {
                throw IllegalStateException("HTTP ${conn.responseCode}")
            }
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun downloadAndInstallUpdate(apkUrl: String, targetCode: Int, targetName: String) {
        _state.value = _state.value.copy(
            status = UpdateStateStatus.DOWNLOADING,
            latestVersionCode = targetCode,
            latestVersionName = targetName,
            apkUrl = apkUrl,
            downloadProgress = 0,
            message = "Downloading LANBridge v$targetName..."
        )

        val updatesDir = File(appContext.cacheDir, "updates").apply { if (!exists()) mkdirs() }
        val targetFile = File(updatesDir, "lanbridge-update-v$targetCode.apk")

        try {
            val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                setRequestProperty("User-Agent", "LANBridge-Android/${BuildConfig.VERSION_NAME}")
            }
            try {
                if (conn.responseCode !in 200..299) {
                    throw IllegalStateException("APK download HTTP ${conn.responseCode}")
                }
                val totalBytes = conn.contentLengthLong
                var downloaded = 0L
                val buffer = ByteArray(32 * 1024)
                var lastPct = -1

                BufferedInputStream(conn.inputStream, 32 * 1024).use { input ->
                    FileOutputStream(targetFile).use { output ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            if (totalBytes > 0) {
                                val pct = ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 100)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    _state.value = _state.value.copy(downloadProgress = pct)
                                }
                            }
                        }
                        output.flush()
                    }
                }
            } finally {
                conn.disconnect()
            }

            _state.value = _state.value.copy(
                status = UpdateStateStatus.READY_TO_INSTALL,
                downloadProgress = 100,
                downloadedApkPath = targetFile.absolutePath,
                message = "LANBridge v$targetName downloaded. Launching installer..."
            )
            launchApkInstaller(targetFile.absolutePath)
        } catch (e: Exception) {
            Log.e(TAG, "Failed downloading APK update", e)
            if (targetFile.exists()) targetFile.delete()
            _state.value = _state.value.copy(
                status = UpdateStateStatus.ERROR,
                message = "Update download failed: ${e.message ?: "network error"}"
            )
        }
    }
}
