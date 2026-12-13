package com.lanbridge.share

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.UUID
import kotlin.coroutines.resume

data class LanDevice(
    val serviceName: String,
    val displayName: String,
    val hostAddress: String,
    val port: Int,
    val deviceKey: String? = null,
    val discoveredAtMillis: Long = System.currentTimeMillis()
)

class LanDiscoveryEngine(context: Context) {

    companion object {
        private const val TAG = "LanDiscoveryEngine"
        const val SERVICE_TYPE = "_lanbridge._tcp."
    }

    private val appContext = context.applicationContext
    private val nsdManager = appContext.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as WifiManager

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val resolveQueue = Channel<NsdServiceInfo>(capacity = Channel.UNLIMITED)

    private var multicastLock: WifiManager.MulticastLock? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    @Volatile
    private var registeredServiceName: String? = null
    @Volatile
    private var pendingServiceName: String? = null
    @Volatile
    private var activePort: Int = -1

    private val _devices = MutableStateFlow<List<LanDevice>>(emptyList())
    val devices: StateFlow<List<LanDevice>> = _devices.asStateFlow()

    private val _isScanning = MutableStateFlow(false)
    val isScanning: StateFlow<Boolean> = _isScanning.asStateFlow()

    private val _localIpAddress = MutableStateFlow<String?>(findLocalIpv4Address())
    val localIpAddress: StateFlow<String?> = _localIpAddress.asStateFlow()

    private val prefs = appContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)

    val stableDeviceKey: String = loadOrCreateStableDeviceKey()

    private val _deviceName = MutableStateFlow(loadDeviceName())
    val deviceName: StateFlow<String> = _deviceName.asStateFlow()

    val friendlyDeviceName: String
        get() = _deviceName.value

    private fun loadOrCreateStableDeviceKey(): String {
        val existing = prefs.getString("stable_device_key", null)?.trim()
        if (!existing.isNullOrBlank()) return existing
        val created = "dev-${UUID.randomUUID().toString().replace("-", "").take(12)}"
        prefs.edit().putString("stable_device_key", created).apply()
        return created
    }

    fun updateDeviceName(customName: String) {
        val cleaned = customName.trim().take(36)
        val resolved = cleaned.ifBlank { buildFriendlyDeviceName() }
        prefs.edit().putString("custom_device_name", resolved).apply()
        _deviceName.value = resolved
        if (activePort > 0) {
            registerService(activePort)
        }
    }

    private fun loadDeviceName(): String {
        val saved = prefs.getString("custom_device_name", null)?.trim()
        return if (!saved.isNullOrBlank()) saved else buildFriendlyDeviceName()
    }

    init {
        // Process NsdManager service resolution requests sequentially to prevent FAILURE_ALREADY_ACTIVE
        scope.launch {
            for (serviceInfo in resolveQueue) {
                resolveServiceSequentially(serviceInfo)
            }
        }
    }

    fun start(listenPort: Int) {
        if (listenPort <= 0) return
        activePort = listenPort
        _localIpAddress.value = findLocalIpv4Address()

        acquireMulticastLock()
        registerService(listenPort)
        startDiscovery()
    }

    fun refresh() {
        _localIpAddress.value = findLocalIpv4Address()
        stopDiscovery()
        _devices.value = emptyList()
        if (activePort > 0) {
            startDiscovery()
        }
    }

    fun stop() {
        stopDiscovery()
        unregisterService()
        releaseMulticastLock()
        _devices.value = emptyList()
        _isScanning.value = false
    }

    fun destroy() {
        stop()
        resolveQueue.close()
        scope.cancel()
    }

    private fun acquireMulticastLock() {
        try {
            if (multicastLock == null) {
                multicastLock = wifiManager.createMulticastLock("lanbridge_mdns_lock").apply {
                    setReferenceCounted(true)
                }
            }
            if (multicastLock?.isHeld == false) {
                multicastLock?.acquire()
                Log.d(TAG, "MulticastLock acquired")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to acquire MulticastLock", e)
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
                Log.d(TAG, "MulticastLock released")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to release MulticastLock", e)
        }
    }

    private fun registerService(port: Int) {
        unregisterService()

        val uniqueSuffix = stableDeviceKey.takeLast(6)
        val serviceName = "LANBridge-${friendlyDeviceName.replace(" ", "_")}-$uniqueSuffix"
        pendingServiceName = serviceName
        val ip = _localIpAddress.value ?: "0.0.0.0"

        val serviceInfo = NsdServiceInfo().apply {
            this.serviceName = serviceName
            this.serviceType = SERVICE_TYPE
            this.port = port
            setAttribute("device", friendlyDeviceName)
            setAttribute("deviceKey", stableDeviceKey)
            setAttribute("ip", ip)
            setAttribute("port", port.toString())
        }

        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {
                registeredServiceName = info.serviceName
                pendingServiceName = info.serviceName
                // Immediately scrub if our own service raced into the list before registration callback
                _devices.update { list ->
                    list.filterNot {
                        it.serviceName == info.serviceName || it.deviceKey == stableDeviceKey
                    }
                }
                Log.d(TAG, "Registered mDNS service: ${info.serviceName} on port $port")
            }

            override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
                Log.e(TAG, "Service registration failed: code=$errorCode")
            }

            override fun onServiceUnregistered(info: NsdServiceInfo) {
                Log.d(TAG, "Unregistered mDNS service: ${info.serviceName}")
            }

            override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) {
                Log.w(TAG, "Service unregistration failed: code=$errorCode")
            }
        }

        registrationListener = listener
        try {
            nsdManager.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to invoke registerService", e)
        }
    }

    private fun unregisterService() {
        val listener = registrationListener ?: return
        registrationListener = null
        try {
            nsdManager.unregisterService(listener)
        } catch (e: Exception) {
            Log.w(TAG, "Error unregistering NSD service", e)
        }
        registeredServiceName = null
        pendingServiceName = null
    }

    private fun startDiscovery() {
        stopDiscovery()

        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {
                _isScanning.value = true
                Log.d(TAG, "NSD discovery started for $regType")
            }

            override fun onServiceFound(service: NsdServiceInfo) {
                if (!service.serviceType.contains("_lanbridge")) return
                val foundName = service.serviceName ?: return
                if (foundName == registeredServiceName || foundName == pendingServiceName) return
                // Also ignore mDNS suffix variants of our own stable key (e.g. "LANBridge-Phone-abc123 (2)")
                val keySuffix = stableDeviceKey.takeLast(6)
                if (foundName.contains("-$keySuffix")) return
                resolveQueue.trySend(service)
            }

            override fun onServiceLost(service: NsdServiceInfo) {
                _devices.update { current ->
                    current.filterNot { it.serviceName == service.serviceName }
                }
            }

            override fun onDiscoveryStopped(serviceType: String) {
                _isScanning.value = false
            }

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                Log.e(TAG, "Discovery start failed: code=$errorCode")
                _isScanning.value = false
                stopDiscovery()
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                Log.w(TAG, "Discovery stop failed: code=$errorCode")
                _isScanning.value = false
            }
        }

        discoveryListener = listener
        try {
            nsdManager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start NSD discovery", e)
            _isScanning.value = false
        }
    }

    private fun stopDiscovery() {
        val listener = discoveryListener ?: return
        discoveryListener = null
        try {
            nsdManager.stopServiceDiscovery(listener)
        } catch (e: Exception) {
            Log.w(TAG, "Error stopping NSD discovery", e)
        }
        _isScanning.value = false
    }

    @Suppress("DEPRECATION")
    private suspend fun resolveServiceSequentially(service: NsdServiceInfo) {
        suspendCancellableCoroutine<Unit> { continuation ->
            val resolveListener = object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    Log.w(TAG, "Resolve failed for ${serviceInfo.serviceName}: code=$errorCode")
                    if (continuation.isActive) continuation.resume(Unit)
                }

                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                    val host = serviceInfo.host?.hostAddress?.substringBefore('%')
                    val port = serviceInfo.port
                    val allLocalIps = collectAllLocalIpAddresses()
                    val txtDeviceKey = serviceInfo.attributes["deviceKey"]
                        ?.toString(Charsets.UTF_8)
                        ?.trim()
                        ?.takeIf { it.isNotBlank() }

                    val isSelf = host.isNullOrBlank() ||
                        port <= 0 ||
                        host == "127.0.0.1" ||
                        host == "::1" ||
                        host == "0.0.0.0" ||
                        allLocalIps.contains(host) ||
                        serviceInfo.serviceName == registeredServiceName ||
                        serviceInfo.serviceName == pendingServiceName ||
                        txtDeviceKey == stableDeviceKey

                    if (!isSelf) {
                        val txtDevice = serviceInfo.attributes["device"]
                            ?.toString(Charsets.UTF_8)
                            ?.takeIf { it.isNotBlank() }

                        val displayName = txtDevice ?: serviceInfo.serviceName
                            .removePrefix("LANBridge-")
                            .replace("_", " ")

                        val discovered = LanDevice(
                            serviceName = serviceInfo.serviceName,
                            displayName = displayName,
                            hostAddress = host!!,
                            port = port,
                            deviceKey = txtDeviceKey
                        )

                        _devices.update { list ->
                            val filtered = list.filterNot { existing ->
                                existing.serviceName == discovered.serviceName ||
                                    existing.hostAddress == discovered.hostAddress ||
                                    (txtDeviceKey != null && existing.deviceKey == txtDeviceKey)
                            }
                            filtered + discovered
                        }
                    }

                    if (continuation.isActive) continuation.resume(Unit)
                }
            }

            try {
                nsdManager.resolveService(service, resolveListener)
            } catch (e: Exception) {
                Log.w(TAG, "Exception resolving ${service.serviceName}", e)
                if (continuation.isActive) continuation.resume(Unit)
            }
        }
    }

    private fun buildFriendlyDeviceName(): String {
        val manufacturer = Build.MANUFACTURER.orEmpty().trim()
        val model = Build.MODEL.orEmpty().trim()
        return if (model.startsWith(manufacturer, ignoreCase = true)) {
            model.replaceFirstChar { it.uppercase() }
        } else {
            "${manufacturer.replaceFirstChar { it.uppercase() }} $model".trim()
        }.ifBlank { "Android Device" }
    }

    private fun collectAllLocalIpAddresses(): Set<String> {
        val set = mutableSetOf<String>()
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return set
            for (iface in interfaces) {
                val addresses = iface.inetAddresses
                for (addr in addresses) {
                    val host = addr.hostAddress?.substringBefore('%')
                    if (!host.isNullOrBlank()) {
                        set.add(host)
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not enumerate local IP addresses", e)
        }
        return set
    }

    private fun findLocalIpv4Address(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            var fallback: String? = null
            for (iface in interfaces) {
                if (!iface.isUp || iface.isLoopback || iface.isVirtual) continue
                val name = iface.name.lowercase()
                val addresses = iface.inetAddresses
                for (addr in addresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        val hostAddress = addr.hostAddress
                        if (!hostAddress.isNullOrBlank()) {
                            if (name.contains("wlan") || name.contains("ap") || name.contains("swlan") || name.contains("wifi")) {
                                return hostAddress
                            }
                            if (fallback == null) fallback = hostAddress
                        }
                    }
                }
            }
            fallback
        } catch (e: Exception) {
            Log.w(TAG, "Could not resolve local IPv4 address", e)
            null
        }
    }
}
