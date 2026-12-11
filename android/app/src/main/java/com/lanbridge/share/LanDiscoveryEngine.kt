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
import kotlin.coroutines.resume

data class LanDevice(
    val serviceName: String,
    val displayName: String,
    val hostAddress: String,
    val port: Int,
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
    private var registeredServiceName: String? = null
    private var activePort: Int = -1

    private val _devices = MutableStateFlow<List<LanDevice>>(emptyList())
    val devices: StateFlow<List<LanDevice>> = _devices.asStateFlow()

    private val _isScanning = MutableStateFlow(false)
    val isScanning: StateFlow<Boolean> = _isScanning.asStateFlow()

    private val _localIpAddress = MutableStateFlow<String?>(findLocalIpv4Address())
    val localIpAddress: StateFlow<String?> = _localIpAddress.asStateFlow()

    private val prefs = appContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)

    private val _deviceName = MutableStateFlow(loadDeviceName())
    val deviceName: StateFlow<String> = _deviceName.asStateFlow()

    val friendlyDeviceName: String
        get() = _deviceName.value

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

        val uniqueSuffix = (System.currentTimeMillis() % 10000).toString().padStart(4, '0')
        val serviceName = "LANBridge-${friendlyDeviceName.replace(" ", "_")}-$uniqueSuffix"
        val ip = _localIpAddress.value ?: "0.0.0.0"

        val serviceInfo = NsdServiceInfo().apply {
            this.serviceName = serviceName
            this.serviceType = SERVICE_TYPE
            this.port = port
            setAttribute("device", friendlyDeviceName)
            setAttribute("ip", ip)
            setAttribute("port", port.toString())
        }

        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {
                registeredServiceName = info.serviceName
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
                if (service.serviceName == registeredServiceName) return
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
                    val host = serviceInfo.host?.hostAddress
                    val port = serviceInfo.port
                    val myIp = _localIpAddress.value

                    if (!host.isNullOrBlank() && port > 0 && !(host == myIp && port == activePort)) {
                        val txtDevice = serviceInfo.attributes["device"]
                            ?.toString(Charsets.UTF_8)
                            ?.takeIf { it.isNotBlank() }

                        val displayName = txtDevice ?: serviceInfo.serviceName
                            .removePrefix("LANBridge-")
                            .replace("_", " ")

                        val discovered = LanDevice(
                            serviceName = serviceInfo.serviceName,
                            displayName = displayName,
                            hostAddress = host,
                            port = port
                        )

                        _devices.update { list ->
                            val filtered = list.filterNot {
                                it.serviceName == discovered.serviceName ||
                                    (it.hostAddress == discovered.hostAddress && it.port == discovered.port)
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

    private fun findLocalIpv4Address(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            for (iface in interfaces) {
                if (!iface.isUp || iface.isLoopback || iface.isVirtual) continue
                val addresses = iface.inetAddresses
                for (addr in addresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        val hostAddress = addr.hostAddress
                        if (!hostAddress.isNullOrBlank()) {
                            return hostAddress
                        }
                    }
                }
            }
            null
        } catch (e: Exception) {
            Log.w(TAG, "Could not resolve local IPv4 address", e)
            null
        }
    }
}
