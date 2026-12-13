package com.lanbridge.share

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.URLEncoder
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Resilient DNS resolver shared by AppUpdateManager and WebBridgeEngine.
 *
 * 1) Tries Android's system DNS first (fast path).
 * 2) If Android throws UnknownHostException ("No address associated with hostname" — common on
 *    flaky ISP DNS, Wi-Fi routers, or carrier IPv6 transitions), automatically resolves via
 *    DNS-over-HTTPS (DoH) using direct IP literals (1.1.1.1, 1.0.0.1, 8.8.8.8) which bypass
 *    Android's broken system DNS completely while preserving full HTTPS TLS SNI verification.
 */
object ResilientDns : Dns {
    private const val TAG = "ResilientDns"
    private const val CACHE_TTL_MS = 5 * 60 * 1000L

    private data class CacheEntry(val addresses: List<InetAddress>, val expiresAt: Long)

    private val dohCache = ConcurrentHashMap<String, CacheEntry>()

    // Uses numeric IP literals (1.1.1.1 / 1.0.0.1 / 8.8.8.8) so zero system DNS is invoked.
    private val dohClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .writeTimeout(5, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    private val ipv4Regex = Regex("""^\d{1,3}(\.\d{1,3}){3}$""")

    override fun lookup(hostname: String): List<InetAddress> {
        val cleanHost = hostname.trim()
        if (cleanHost.isEmpty()) throw UnknownHostException("Empty hostname")

        // Numeric IP literals resolve directly without DNS
        if (ipv4Regex.matches(cleanHost) || cleanHost.contains(":")) {
            return listOf(InetAddress.getByName(cleanHost))
        }

        // 1. Fast path: Android system DNS
        val systemResult = runCatching { Dns.SYSTEM.lookup(cleanHost) }.getOrNull()
        if (!systemResult.isNullOrEmpty()) {
            return systemResult
        }

        // 2. Check short-lived DoH cache
        val now = System.currentTimeMillis()
        val cached = dohCache[cleanHost]
        if (cached != null && cached.expiresAt > now && cached.addresses.isNotEmpty()) {
            return cached.addresses
        }

        // 3. Fallback to DNS-over-HTTPS via direct IP literals (bypasses system DNS!)
        val encoded = runCatching { URLEncoder.encode(cleanHost, "UTF-8") }.getOrDefault(cleanHost)
        val endpoints = listOf(
            "https://1.1.1.1/dns-query?name=$encoded&type=A" to "application/dns-json",
            "https://8.8.8.8/resolve?name=$encoded&type=A" to "application/json",
            "https://1.0.0.1/dns-query?name=$encoded&type=A" to "application/dns-json"
        )

        for ((url, acceptHeader) in endpoints) {
            val resolved = queryDohEndpoint(url, acceptHeader)
            if (resolved.isNotEmpty()) {
                dohCache[cleanHost] = CacheEntry(resolved, now + CACHE_TTL_MS)
                Log.i(TAG, "Resolved $cleanHost via DoH ($url) -> ${resolved.first().hostAddress}")
                return resolved
            }
        }

        throw UnknownHostException("Unable to resolve host \"$cleanHost\" (system DNS and DoH failed)")
    }

    private fun queryDohEndpoint(url: String, acceptHeader: String): List<InetAddress> {
        return runCatching {
            val req = Request.Builder()
                .url(url)
                .header("Accept", acceptHeader)
                .build()
            dohClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return emptyList()
                val body = resp.body?.string().orEmpty()
                if (body.isBlank()) return emptyList()
                val json = JSONObject(body)
                val answers = json.optJSONArray("Answer") ?: return emptyList()
                val out = ArrayList<InetAddress>()
                for (i in 0 until answers.length()) {
                    val ans = answers.optJSONObject(i) ?: continue
                    val type = ans.optInt("type", -1)
                    val data = ans.optString("data", "").trim()
                    if (type == 1 && ipv4Regex.matches(data)) {
                        runCatching { InetAddress.getByName(data) }.getOrNull()?.let { out.add(it) }
                    }
                }
                out
            }
        }.getOrDefault(emptyList())
    }
}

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
        private const val KEY_CF_RELAY_URL = "cloudflare_relay_url"
        private val VERSION_COMMENT_REGEX = Regex("""<!--\s*LANBRIDGE_VERSION:(\{.*?\})\s*-->""")
    }

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .dns(ResilientDns)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    private val _state = MutableStateFlow(AppUpdateState())
    val state: StateFlow<AppUpdateState> = _state.asStateFlow()

    private var lastAutoPushedVersionCode: Int = -1
    @Volatile private var lastRequestedRepo: String? = null

    fun getSavedGitHubRepo(): String? {
        val saved = prefs.getString("last_github_repo", null)?.trim()
            ?.takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
        if (saved != null) return saved
        return BuildConfig.GITHUB_REPO.trim()
            .takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
    }

    private fun getSavedCloudflareHttpOrigin(): String? {
        val raw = prefs.getString(KEY_CF_RELAY_URL, null)?.trim().orEmpty()
        if (raw.isEmpty()) return null
        val parsed = runCatching { Uri.parse(raw) }.getOrNull() ?: return null
        val host = parsed.host?.takeIf { it.isNotBlank() } ?: return null
        val scheme = if (parsed.scheme.equals("ws", ignoreCase = true) || parsed.scheme.equals("http", ignoreCase = true)) {
            "http"
        } else {
            "https"
        }
        val port = if (parsed.port > 0) ":${parsed.port}" else ""
        return "$scheme://$host$port"
    }

    private fun hasActiveInternet(): Boolean {
        return runCatching {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return true
            val net = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(net) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(true)
    }

    /**
     * Triggered immediately after scanning a QR code, tapping Check Update, or receiving a browser update push.
     * Checks installed BuildConfig.VERSION_CODE against both the scanned payload and GitHub Releases
     * (using DoH DNS fallback and optional Cloudflare Worker proxy fallback).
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
            lastRequestedRepo = effectiveRepo

            val installedCode = BuildConfig.VERSION_CODE
            var resolvedCode = advertisedVersionCode ?: installedCode
            var resolvedName = advertisedVersionName?.takeIf { it.isNotBlank() } ?: BuildConfig.VERSION_NAME
            val cfOrigin = getSavedCloudflareHttpOrigin()
            var resolvedApkUrl = advertisedApkUrl?.trim()?.takeIf {
                (it.startsWith("https://") || it.startsWith("http://")) &&
                    !it.contains("lanbridge-dev/lanbridge-share")
            } ?: effectiveRepo?.let { repo ->
                if (!cfOrigin.isNullOrBlank()) {
                    val encoded = runCatching { URLEncoder.encode(repo, "UTF-8") }.getOrDefault(repo)
                    "$cfOrigin/api/apk?repo=$encoded"
                } else {
                    "https://github.com/$repo/releases/latest/download/app-release.apk"
                }
            }

            if (!hasActiveInternet()) {
                _state.value = AppUpdateState(
                    status = UpdateStateStatus.ERROR,
                    installedVersionCode = installedCode,
                    installedVersionName = BuildConfig.VERSION_NAME,
                    latestVersionCode = resolvedCode,
                    latestVersionName = resolvedName,
                    apkUrl = resolvedApkUrl,
                    message = "No internet connection. Connect to Wi-Fi or mobile data, then tap Retry."
                )
                return@launch
            }

            if (effectiveRepo.isNullOrBlank() && advertisedVersionCode == null && resolvedApkUrl.isNullOrBlank()) {
                _state.value = AppUpdateState(
                    status = UpdateStateStatus.ERROR,
                    installedVersionCode = installedCode,
                    installedVersionName = BuildConfig.VERSION_NAME,
                    message = "Scan your PC QR code first so LANBridge knows where to fetch updates."
                )
                return@launch
            }

            _state.value = _state.value.copy(
                status = UpdateStateStatus.CHECKING,
                apkUrl = resolvedApkUrl,
                message = "Checking installed v${BuildConfig.VERSION_NAME} against latest release..."
            )

            // Query GitHub Releases version.json & API (with DoH + optional Cloudflare Worker proxy)
            var fetchError: String? = null
            if (!effectiveRepo.isNullOrBlank()) {
                val (remote, err) = fetchLatestReleaseWithFallbacks(effectiveRepo)
                if (remote != null && remote.versionCode >= resolvedCode) {
                    resolvedCode = remote.versionCode
                    resolvedName = remote.versionName
                    resolvedApkUrl = remote.apkUrl
                } else if (remote == null && advertisedVersionCode == null) {
                    fetchError = err
                }
            }

            if (fetchError != null && resolvedCode <= installedCode) {
                _state.value = AppUpdateState(
                    status = UpdateStateStatus.ERROR,
                    installedVersionCode = installedCode,
                    installedVersionName = BuildConfig.VERSION_NAME,
                    latestVersionCode = resolvedCode,
                    latestVersionName = resolvedName,
                    apkUrl = resolvedApkUrl,
                    message = "Could not reach GitHub ($fetchError). Tap Retry or download in browser."
                )
                return@launch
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
                    downloadAndInstallUpdate(resolvedApkUrl, effectiveRepo, resolvedCode, resolvedName)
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
        val repo = lastRequestedRepo ?: getSavedGitHubRepo()
        val url = current.apkUrl
            ?: repo?.let { "https://github.com/$it/releases/latest/download/app-release.apk" }
        if (url != null && current.latestVersionCode > BuildConfig.VERSION_CODE) {
            scope.launch {
                downloadAndInstallUpdate(url, repo, current.latestVersionCode, current.latestVersionName)
            }
        } else {
            checkAndPushUpdate(
                githubRepo = repo,
                advertisedVersionCode = current.latestVersionCode.takeIf { it > BuildConfig.VERSION_CODE },
                advertisedVersionName = current.latestVersionName,
                advertisedApkUrl = current.apkUrl,
                autoDownload = true,
                forceRecheck = true
            )
        }
    }

    fun openDownloadInBrowser() {
        val repo = lastRequestedRepo ?: getSavedGitHubRepo()
        val cfOrigin = getSavedCloudflareHttpOrigin()
        val stateUrl = _state.value.apkUrl?.takeIf { !it.contains("lanbridge-dev/lanbridge-share") }
        val targetUrl = stateUrl
            ?: (if (cfOrigin != null && !repo.isNullOrBlank()) "$cfOrigin/api/apk?repo=${URLEncoder.encode(repo, "UTF-8")}" else null)
            ?: repo?.let { "https://github.com/$it/releases/latest/download/app-release.apk" }
            ?: return
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            appContext.startActivity(intent)
        }.onFailure { err ->
            Log.e(TAG, "Failed to open APK URL in browser", err)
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

    private fun fetchLatestReleaseWithFallbacks(githubRepo: String): Pair<RemoteReleaseInfo?, String?> {
        var lastErr: String? = null

        // 1. Cloudflare Worker edge proxy FIRST when configured (bypasses ISP GitHub DNS blocks completely)
        val cfOrigin = getSavedCloudflareHttpOrigin()
        if (!cfOrigin.isNullOrBlank()) {
            val encodedRepo = runCatching { URLEncoder.encode(githubRepo, "UTF-8") }.getOrDefault(githubRepo)
            val proxyUrl = "$cfOrigin/api/release?repo=$encodedRepo"
            runCatching {
                val jsonText = httpGetText(proxyUrl)
                parseVersionJson(jsonText, githubRepo)?.let { info ->
                    val proxiedApk = "$cfOrigin/api/apk?repo=$encodedRepo"
                    return info.copy(apkUrl = proxiedApk) to null
                }
            }.onFailure { err ->
                lastErr = err.message
                Log.w(TAG, "Cloudflare Worker release proxy failed: ${err.message}")
            }
        }

        // 2. Direct GitHub Actions version.json (uses OkHttp + ResilientDns DoH fallback)
        val versionJsonUrl = "https://github.com/$githubRepo/releases/latest/download/version.json"
        runCatching {
            val jsonText = httpGetText(versionJsonUrl)
            parseVersionJson(jsonText, githubRepo)?.let { return it to null }
        }.onFailure { err ->
            lastErr = err.message
            Log.w(TAG, "Direct version.json check failed: ${err.message}")
        }

        // 3. Direct GitHub Releases API JSON (uses OkHttp + ResilientDns DoH fallback)
        val apiUrl = "https://api.github.com/repos/$githubRepo/releases/latest"
        runCatching {
            val bodyText = httpGetText(apiUrl)
            parseGitHubApiRelease(bodyText, githubRepo)?.let { return it to null }
        }.onFailure { err ->
            lastErr = err.message
            Log.w(TAG, "Direct GitHub API check failed: ${err.message}")
        }

        return null to (lastErr ?: "network error")
    }

    private fun parseVersionJson(jsonText: String, githubRepo: String): RemoteReleaseInfo? {
        val obj = JSONObject(jsonText)
        val code = obj.optInt("versionCode", -1)
        val name = obj.optString("versionName", "")
        val apk = obj.optString(
            "apkUrl",
            "https://github.com/$githubRepo/releases/latest/download/app-release.apk"
        )
        return if (code > 0 && name.isNotBlank()) RemoteReleaseInfo(code, name, apk) else null
    }

    private fun parseGitHubApiRelease(bodyText: String, githubRepo: String): RemoteReleaseInfo? {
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
        return if (code > 0) RemoteReleaseInfo(code, name.ifBlank { "1.$code.0" }, apkUrl) else null
    }

    private fun httpGetText(urlString: String): String {
        val req = Request.Builder()
            .url(urlString)
            .header("Accept", "application/json")
            .header("User-Agent", "LANBridge-Android/${BuildConfig.VERSION_NAME}")
            .build()
        httpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("HTTP ${resp.code}")
            }
            return resp.body?.string().orEmpty()
        }
    }

    private suspend fun downloadAndInstallUpdate(
        primaryApkUrl: String,
        githubRepo: String?,
        targetCode: Int,
        targetName: String
    ) {
        _state.value = _state.value.copy(
            status = UpdateStateStatus.DOWNLOADING,
            latestVersionCode = targetCode,
            latestVersionName = targetName,
            apkUrl = primaryApkUrl,
            downloadProgress = 0,
            message = "Downloading LANBridge v$targetName..."
        )

        val updatesDir = File(appContext.cacheDir, "updates").apply { if (!exists()) mkdirs() }
        val targetFile = File(updatesDir, "lanbridge-update-v$targetCode.apk")

        val candidateUrls = ArrayList<String>()
        if (primaryApkUrl.isNotBlank() && !primaryApkUrl.contains("lanbridge-dev/lanbridge-share")) {
            candidateUrls.add(primaryApkUrl)
        }
        val cfOrigin = getSavedCloudflareHttpOrigin()
        val effectiveRepo = githubRepo?.takeIf { it.contains("/") && it != "lanbridge-dev/lanbridge-share" }
            ?: getSavedGitHubRepo()
        if (!cfOrigin.isNullOrBlank() && !effectiveRepo.isNullOrBlank()) {
            val encodedRepo = runCatching { URLEncoder.encode(effectiveRepo, "UTF-8") }.getOrDefault(effectiveRepo)
            val proxyApkUrl = "$cfOrigin/api/apk?repo=$encodedRepo"
            if (!candidateUrls.contains(proxyApkUrl)) {
                candidateUrls.add(proxyApkUrl)
            }
        }
        if (!effectiveRepo.isNullOrBlank()) {
            val directGitHubApkUrl = "https://github.com/$effectiveRepo/releases/latest/download/app-release.apk"
            if (!candidateUrls.contains(directGitHubApkUrl)) {
                candidateUrls.add(directGitHubApkUrl)
            }
        }

        var lastError: Exception? = null
        for ((index, candidateUrl) in candidateUrls.withIndex()) {
            for (attempt in 1..2) {
                try {
                    if (index > 0) {
                        val viaLabel = if (candidateUrl.contains("/api/apk")) {
                            "Cloudflare Worker"
                        } else {
                            "GitHub Releases (DoH)"
                        }
                        _state.value = _state.value.copy(
                            downloadProgress = 0,
                            message = "Retrying download via $viaLabel..."
                        )
                    } else if (attempt > 1) {
                        _state.value = _state.value.copy(
                            downloadProgress = 0,
                            message = "Retrying download with DoH DNS..."
                        )
                        delay(700)
                    }

                    streamApkToFile(candidateUrl, targetFile)

                    _state.value = _state.value.copy(
                        status = UpdateStateStatus.READY_TO_INSTALL,
                        downloadProgress = 100,
                        downloadedApkPath = targetFile.absolutePath,
                        message = "LANBridge v$targetName downloaded. Launching installer..."
                    )
                    launchApkInstaller(targetFile.absolutePath)
                    return
                } catch (e: Exception) {
                    lastError = e
                    Log.w(TAG, "APK download attempt $attempt failed for $candidateUrl: ${e.message}")
                    if (targetFile.exists()) targetFile.delete()
                }
            }
        }

        val errMsg = lastError?.message ?: "network error"
        Log.e(TAG, "All APK download attempts failed", lastError)
        _state.value = _state.value.copy(
            status = UpdateStateStatus.ERROR,
            message = "Update download failed ($errMsg). Tap Retry or Open in Browser."
        )
    }

    private fun streamApkToFile(urlString: String, targetFile: File) {
        val req = Request.Builder()
            .url(urlString)
            .header("User-Agent", "LANBridge-Android/${BuildConfig.VERSION_NAME}")
            .build()
        httpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("APK download HTTP ${resp.code}")
            }
            val body = resp.body ?: throw IllegalStateException("Empty APK response body")
            val totalBytes = body.contentLength()
            var downloaded = 0L
            val buffer = ByteArray(32 * 1024)
            var lastPct = -1

            BufferedInputStream(body.byteStream(), 32 * 1024).use { input ->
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

            if (targetFile.length() < 50_000L) {
                throw IllegalStateException("Downloaded APK file is incomplete (${targetFile.length()} bytes)")
            }
        }
    }
}
