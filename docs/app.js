/**
 * LANBridge Static GitHub Pages Portal — Zero-Dependency Multi-Channel Instant P2P Bridge (v2.2)
 * - 4 Parallel Relays: Plain HTTPS SSE (ntfy.sh with 60s replay) + 3 MQTT-over-WSS brokers (shiftr, emqx, hivemq)
 * - Automatic Native WebRTC P2P upgrade (RTCPeerConnection + RTCDataChannel) + seamless MQTT/HTTPS relay fallback
 * - Immediate "1 device detected" browser response & auto-hide of right-side big QR
 * - PC Settings menu drawer (Device Name, PC Output Folder / Auto Downloads, Join Room, Connection, IndexedDB, APK)
 * - 1-hour persistent session hold + 8s keep-alive heartbeat + WakeLock
 */

(function () {
  'use strict';

  var FALLBACK_GITHUB_USER = 'lanbridge-dev';
  var FALLBACK_GITHUB_REPO = 'lanbridge-share';
  var ANDROID_PACKAGE_ID = 'com.lanbridge.share';
  var LEGACY_HISTORY_KEY = 'lanbridge_file_history_v1';
  var DEVICE_NAME_KEY = 'lanbridge_device_name_v1';
  var SESSION_STORAGE_KEY = 'lanbridge_active_session_v1';
  var CF_RELAY_STORAGE_KEY = 'lanbridge_cf_relay_v1';
  var GITHUB_REPO_STORAGE_KEY = 'lanbridge_github_repo_v1';
  var ONE_HOUR_MS = 60 * 60 * 1000;
  var DEFAULT_LATEST_VERSION = { versionCode: 2, versionName: '1.1.0' };
  var DB_NAME = 'LANBridgeLocalDB';
  var DB_VERSION = 1;

  var MQTT_BROKERS = [
    { url: 'wss://public.cloud.shiftr.io', username: 'public', password: 'public' },
    { url: 'wss://broker.emqx.io:8084/mqtt' },
    { url: 'wss://broker.hivemq.com:8884/mqtt' },
  ];
  var ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ];

  var textEncoder = new TextEncoder();
  var textDecoder = new TextDecoder();

  var el = {
    appShell: document.getElementById('appShell'),
    statusText: document.getElementById('statusText'),
    toggleQrBtn: document.getElementById('toggleQrBtn'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    headerSettingsBtn: document.getElementById('headerSettingsBtn'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    settingsFolderText: document.getElementById('settingsFolderText'),
    settingsChooseFolderBtn: document.getElementById('settingsChooseFolderBtn'),
    settingsResetFolderBtn: document.getElementById('settingsResetFolderBtn'),
    settingsConnectionText: document.getElementById('settingsConnectionText'),
    joinRoomForm: document.getElementById('joinRoomForm'),
    joinRoomInput: document.getElementById('joinRoomInput'),
    settingsReconnectBtn: document.getElementById('settingsReconnectBtn'),
    settingsNewRoomBtn: document.getElementById('settingsNewRoomBtn'),
    cfRelayStatus: document.getElementById('cfRelayStatus'),
    cfRelayForm: document.getElementById('cfRelayForm'),
    cfRelayInput: document.getElementById('cfRelayInput'),
    cfRelayClearBtn: document.getElementById('cfRelayClearBtn'),
    settingsDbText: document.getElementById('settingsDbText'),
    qrPanel: document.getElementById('qrPanel'),
    qrCanvasSidebar: document.getElementById('qrCanvasSidebar'),
    qrCanvasHero: document.getElementById('qrCanvasHero'),
    bigQrHero: document.getElementById('bigQrHero'),
    detectedBanner: document.getElementById('detectedBanner'),
    detectedBannerText: document.getElementById('detectedBannerText'),
    roomCode: document.getElementById('roomCode'),
    heroRoomCode: document.getElementById('heroRoomCode'),
    sessionTimerBadge: document.getElementById('sessionTimerBadge'),
    copyLinkBtn: document.getElementById('copyLinkBtn'),
    heroCopyBtn: document.getElementById('heroCopyBtn'),
    regenerateBtn: document.getElementById('regenerateBtn'),
    heroNewQrBtn: document.getElementById('heroNewQrBtn'),
    apkLink: document.getElementById('apkLink'),
    apkVersionLabel: document.getElementById('apkVersionLabel'),
    githubRepoHint: document.getElementById('githubRepoHint'),
    githubRepoForm: document.getElementById('githubRepoForm'),
    githubRepoInput: document.getElementById('githubRepoInput'),
    githubRepoClearBtn: document.getElementById('githubRepoClearBtn'),
    deviceNameForm: document.getElementById('deviceNameForm'),
    deviceNameInput: document.getElementById('deviceNameInput'),
    androidHandoff: document.getElementById('androidHandoff'),
    androidIntentBtn: document.getElementById('androidIntentBtn'),
    androidDirectApkBtn: document.getElementById('androidDirectApkBtn'),
    androidPairOverlay: document.getElementById('androidPairOverlay'),
    androidPairRoomCode: document.getElementById('androidPairRoomCode'),
    androidPairSourceStatus: document.getElementById('androidPairSourceStatus'),
    androidPairRepoForm: document.getElementById('androidPairRepoForm'),
    androidPairRepoInput: document.getElementById('androidPairRepoInput'),
    androidPairOpenAppBtn: document.getElementById('androidPairOpenAppBtn'),
    androidPairApkBtn: document.getElementById('androidPairApkBtn'),
    androidPairApkVersion: document.getElementById('androidPairApkVersion'),
    androidPairWebBtn: document.getElementById('androidPairWebBtn'),
    deviceSearchInput: document.getElementById('deviceSearchInput'),
    peerCountMeta: document.getElementById('peerCountMeta'),
    allCountLabel: document.getElementById('allCountLabel'),
    targetAllBtn: document.getElementById('targetAllBtn'),
    devicesList: document.getElementById('devicesList'),
    emptyDevicesHint: document.getElementById('emptyDevicesHint'),
    dropPane: document.getElementById('dropPane'),
    dropOverlay: document.getElementById('dropOverlay'),
    mobileBackBtn: document.getElementById('mobileBackBtn'),
    activeAvatar: document.getElementById('activeAvatar'),
    activeChatTitle: document.getElementById('activeChatTitle'),
    activeChatSub: document.getElementById('activeChatSub'),
    chooseFolderBtn: document.getElementById('chooseFolderBtn'),
    outputFolderLabel: document.getElementById('outputFolderLabel'),
    pushUpdateBtn: document.getElementById('pushUpdateBtn'),
    speedLabel: document.getElementById('speedLabel'),
    downloadAllBtn: document.getElementById('downloadAllBtn'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    dbCountLabel: document.getElementById('dbCountLabel'),
    chatStream: document.getElementById('chatStream'),
    emptyStreamState: document.getElementById('emptyStreamState'),
    historyList: document.getElementById('historyList'),
    stagedTray: document.getElementById('stagedTray'),
    queueMeta: document.getElementById('queueMeta'),
    clearQueueBtn: document.getElementById('clearQueueBtn'),
    queueList: document.getElementById('queueList'),
    fileInput: document.getElementById('fileInput'),
    mediaInput: document.getElementById('mediaInput'),
    attachMediaBtn: document.getElementById('attachMediaBtn'),
    attachFileBtn: document.getElementById('attachFileBtn'),
    messageInput: document.getElementById('messageInput'),
    sendQueueBtn: document.getElementById('sendQueueBtn'),
    installPwaBtn: document.getElementById('installPwaBtn'),
    offlineBanner: document.getElementById('offlineBanner'),
    offlineOpenSettingsBtn: document.getElementById('offlineOpenSettingsBtn'),
    apkConfigBanner: document.getElementById('apkConfigBanner'),
    apkConfigOpenBtn: document.getElementById('apkConfigOpenBtn'),
    settingsPopupStatus: document.getElementById('settingsPopupStatus'),
    settingsDesktopNotifBtn: document.getElementById('settingsDesktopNotifBtn'),
    settingsSoundToggle: document.getElementById('settingsSoundToggle'),
    settingsPwaStatus: document.getElementById('settingsPwaStatus'),
    settingsInstallPwaBtn: document.getElementById('settingsInstallPwaBtn'),
    offlineLanForm: document.getElementById('offlineLanForm'),
    offlineLanInput: document.getElementById('offlineLanInput'),
    realtimePopupStack: document.getElementById('realtimePopupStack'),
    toast: document.getElementById('toast'),
  };

  function loadOrCreateTabClientId() {
    try {
      var saved = sessionStorage.getItem('lanbridge_tab_client_id');
      if (saved) return saved;
      var created = 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem('lanbridge_tab_client_id', created);
      return created;
    } catch (e) {
      return 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    }
  }

  var localClientId = loadOrCreateTabClientId();

  var state = {
    roomId: '',
    topic: '',
    ntfyTopic: '',
    sessionExpiresAt: 0,
    deviceName: loadDeviceName(),
    latestRelease: loadInitialReleaseFromQuery(),
    db: null,
    outputDirHandle: null,
    brokers: [],
    cfRelayUrl: loadSavedCfRelayUrl(),
    cfHttpOrigin: detectInitialCfHttpOrigin(),
    workerGithubRepo: '',
    workerProbed: false,
    cfWs: null,
    cfReady: false,
    cfPingTimer: null,
    cfReconnectTimer: null,
    ntfySource: null,
    ntfyReady: false,
    lastNtfyHelloAt: 0,
    androidPairDeferred: false,
    androidAutoLaunchAttempted: false,
    bc: null,
    peers: new Map(),
    rtcSessions: new Map(),
    seenIds: new Set(),
    seenQueue: [],
    selectedTargetId: null,
    searchQuery: '',
    queue: [],
    history: [],
    historyTab: 'all',
    incomingBuffers: new Map(),
    toastTimer: null,
    keepAliveTimer: null,
    pruneTimer: null,
    sessionClockTimer: null,
    wakeLock: null,
    deferredInstallPrompt: null,
    isStandalone: false,
    soundEnabled: loadSoundPreference(),
    savedLanHost: loadSavedLanHost(),
  };

  /* ===================== MQTT 3.1.1 + BINARY CODEC ===================== */
  function encodeVarInt(n) {
    var out = [];
    do {
      var b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 128;
      out.push(b);
    } while (n > 0);
    return out;
  }

  function encodeMqttStr(str) {
    var bytes = textEncoder.encode(str);
    var out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) total += parts[i].length;
    var res = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < parts.length; j++) {
      res.set(parts[j], off);
      off += parts[j].length;
    }
    return res;
  }

  function buildMqttConnect(cid, username, password) {
    var flags = 2;
    var plParts = [encodeMqttStr(cid)];
    if (username) {
      flags |= 0x80;
      plParts.push(encodeMqttStr(username));
    }
    if (password) {
      flags |= 0x40;
      plParts.push(encodeMqttStr(password));
    }
    var vh = concatBytes([encodeMqttStr('MQTT'), new Uint8Array([4, flags, 0, 60])]);
    var pl = concatBytes(plParts);
    var rem = encodeVarInt(vh.length + pl.length);
    return concatBytes([new Uint8Array([0x10].concat(rem)), vh, pl]);
  }

  function buildMqttSubscribe(pid, topic) {
    var vh = new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]);
    var pl = concatBytes([encodeMqttStr(topic), new Uint8Array([0])]);
    var rem = encodeVarInt(vh.length + pl.length);
    return concatBytes([new Uint8Array([0x82].concat(rem)), vh, pl]);
  }

  function buildMqttPublish(topic, text, retain) {
    var vh = encodeMqttStr(topic);
    var pl = textEncoder.encode(text);
    var rem = encodeVarInt(vh.length + pl.length);
    return concatBytes([new Uint8Array([retain ? 0x31 : 0x30].concat(rem)), vh, pl]);
  }

  function bytesToBase64(bytes) {
    var binary = '';
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    var binary = atob(b64);
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function packBinaryChunk(id, chunkBytes) {
    var idBytes = textEncoder.encode(id);
    var out = new Uint8Array(2 + idBytes.length + chunkBytes.byteLength);
    out[0] = (idBytes.length >> 8) & 0xff;
    out[1] = idBytes.length & 0xff;
    out.set(idBytes, 2);
    out.set(chunkBytes, 2 + idBytes.length);
    return out;
  }

  function unpackBinaryChunk(ab) {
    var view = new Uint8Array(ab);
    if (view.byteLength < 3) return null;
    var idLen = (view[0] << 8) | view[1];
    if (2 + idLen > view.byteLength) return null;
    return {
      id: textDecoder.decode(view.subarray(2, 2 + idLen)),
      chunk: view.subarray(2 + idLen),
    };
  }

  function markSeen(mid) {
    if (!mid) return false;
    if (state.seenIds.has(mid)) return true;
    state.seenIds.add(mid);
    state.seenQueue.push(mid);
    if (state.seenQueue.length > 600) {
      var old = state.seenQueue.shift();
      if (old) state.seenIds.delete(old);
    }
    return false;
  }

  /* ===================== DEVICE NAME ===================== */
  function detectDefaultDeviceName() {
    var ua = navigator.userAgent;
    if (/Android/i.test(ua)) return 'Android Browser';
    if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
    if (/Mac/i.test(ua)) return 'Mac PC';
    if (/Win/i.test(ua)) return 'Windows PC';
    if (/Linux/i.test(ua)) return 'Linux PC';
    return 'Desktop Browser';
  }

  function loadDeviceName() {
    try {
      var saved = localStorage.getItem(DEVICE_NAME_KEY);
      if (saved && saved.trim()) return saved.trim().slice(0, 32);
    } catch (e) {}
    return detectDefaultDeviceName();
  }

  function loadSoundPreference() {
    try {
      return localStorage.getItem('lanbridge_popup_sound') !== 'off';
    } catch (e) {
      return true;
    }
  }

  function loadSavedLanHost() {
    try {
      return localStorage.getItem('lanbridge_offline_lan_host') || '';
    } catch (e) {
      return '';
    }
  }

  function normalizeCfRelayUrl(raw) {
    var trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    var url = trimmed;
    if (/^https:\/\//i.test(url)) {
      url = 'wss://' + url.slice(8);
    } else if (/^http:\/\//i.test(url)) {
      url = 'ws://' + url.slice(7);
    } else if (!/^wss?:\/\//i.test(url)) {
      url = 'wss://' + url;
    }
    url = url.split('#')[0].split('?')[0].replace(/\/+$/, '');
    if (!/\/ws$/i.test(url) && !/\/api\/ws$/i.test(url)) {
      url = url + '/ws';
    }
    return url;
  }

  function loadSavedCfRelayUrl() {
    try {
      var fromQuery = new URLSearchParams(window.location.search).get('relay');
      if (fromQuery) {
        var normQuery = normalizeCfRelayUrl(fromQuery);
        if (normQuery) {
          localStorage.setItem(CF_RELAY_STORAGE_KEY, normQuery);
          return normQuery;
        }
      }
    } catch (e) {}
    try {
      var saved = localStorage.getItem(CF_RELAY_STORAGE_KEY);
      if (saved) return normalizeCfRelayUrl(saved);
    } catch (e) {}
    try {
      if (window.location.hostname && window.location.hostname.endsWith('.workers.dev')) {
        return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host + '/ws';
      }
    } catch (e) {}
    return '';
  }

  function detectInitialCfHttpOrigin() {
    try {
      if (window.location.hostname && window.location.hostname.endsWith('.workers.dev')) {
        return window.location.origin;
      }
    } catch (e) {}
    return '';
  }

  function cfRelayToHttpOrigin(relayUrl) {
    if (!relayUrl) return '';
    try {
      var httpUrl = String(relayUrl).replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
      return new URL(httpUrl).origin;
    } catch (e) {
      return '';
    }
  }

  function getCfHttpOrigin() {
    if (state && state.cfHttpOrigin) return state.cfHttpOrigin;
    if (state && state.cfRelayUrl) return cfRelayToHttpOrigin(state.cfRelayUrl);
    return detectInitialCfHttpOrigin();
  }

  function parseRepoSlug(raw) {
    var cleaned = String(raw || '')
      .trim()
      .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    if (!cleaned) return null;
    var parts = cleaned.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    var user = parts[0].trim();
    var repo = parts[1].trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(user) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    return { user: user, repo: repo };
  }

  function isPlaceholderRepo(info) {
    return !info || (info.user === FALLBACK_GITHUB_USER && info.repo === FALLBACK_GITHUB_REPO);
  }

  function loadInitialReleaseFromQuery() {
    var versionCode = DEFAULT_LATEST_VERSION.versionCode;
    var versionName = DEFAULT_LATEST_VERSION.versionName;
    var apkUrl = '';
    try {
      var q = new URLSearchParams(window.location.search);
      var qv = Number(q.get('v') || q.get('latestCode') || 0);
      if (Number.isFinite(qv) && qv > versionCode) versionCode = qv;
      var qn = String(q.get('latestName') || '').trim();
      if (qn) versionName = qn;
      var qa = String(q.get('apkUrl') || '').trim();
      if (
        qa &&
        /^https?:\/\//i.test(qa) &&
        qa.indexOf(FALLBACK_GITHUB_USER + '/' + FALLBACK_GITHUB_REPO) === -1
      ) {
        apkUrl = qa;
      }
    } catch (e) {}
    return {
      versionCode: versionCode,
      versionName: versionName,
      apkUrl: apkUrl,
    };
  }

  function updateCfRelayUi() {
    if (!el.cfRelayStatus) return;
    if (state.cfRelayUrl) {
      el.cfRelayStatus.textContent = (state.cfReady ? 'Connected · ' : 'Connecting · ') + state.cfRelayUrl;
      if (el.cfRelayClearBtn) el.cfRelayClearBtn.hidden = false;
    } else {
      el.cfRelayStatus.textContent = 'Public relays active · Optional CF Worker';
      if (el.cfRelayClearBtn) el.cfRelayClearBtn.hidden = true;
    }
    if (el.cfRelayInput && document.activeElement !== el.cfRelayInput) {
      el.cfRelayInput.value = state.cfRelayUrl || '';
    }
  }

  function refreshApkLinksAndQr() {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isPlaceholderRepo(repo);
    var apkUrl = hasRealRepo ? getEffectiveApkDownloadUrl() : '#';
    if (el.apkLink) el.apkLink.href = apkUrl;
    if (el.apkVersionLabel) el.apkVersionLabel.textContent = 'v' + state.latestRelease.versionName;
    if (el.androidPairApkVersion) el.androidPairApkVersion.textContent = 'v' + state.latestRelease.versionName;
    if (el.androidDirectApkBtn) el.androidDirectApkBtn.href = apkUrl;
    if (el.androidPairApkBtn) el.androidPairApkBtn.href = apkUrl;

    if (el.apkConfigBanner) {
      el.apkConfigBanner.hidden = hasRealRepo || !state.workerProbed;
    }
    if (el.androidPairSourceStatus) {
      if (hasRealRepo) {
        var viaLabel = getCfHttpOrigin() ? ' via Cloudflare Edge' : ' via GitHub Releases';
        el.androidPairSourceStatus.textContent = 'APK ready · ' + repo.user + '/' + repo.repo + viaLabel;
        el.androidPairSourceStatus.className = 'android-pair-status mono';
      } else {
        el.androidPairSourceStatus.textContent = 'Link your GitHub Actions repo (owner/repo) once to enable direct APK download';
        el.androidPairSourceStatus.className = 'android-pair-status android-pair-status--warn mono';
      }
    }
    if (el.androidPairRepoForm) {
      el.androidPairRepoForm.hidden = hasRealRepo;
    }

    if (state.roomId) {
      drawAllQrCanvases(buildQrScanUrl(state.roomId));
      var updatedIntent = buildAndroidIntentUri(state.roomId);
      if (el.androidIntentBtn) el.androidIntentBtn.href = updatedIntent;
      if (el.androidPairOpenAppBtn) el.androidPairOpenAppBtn.href = updatedIntent;
    }
  }

  function updateGitHubRepoUi() {
    var repo = detectGitHubRepo();
    var saved = '';
    try {
      saved = localStorage.getItem(GITHUB_REPO_STORAGE_KEY) || '';
    } catch (e) {}
    if (el.githubRepoClearBtn) el.githubRepoClearBtn.hidden = !saved;
    if (el.githubRepoInput && document.activeElement !== el.githubRepoInput) {
      el.githubRepoInput.value = isPlaceholderRepo(repo) ? '' : repo.user + '/' + repo.repo;
    }
    if (el.githubRepoHint) {
      if (isPlaceholderRepo(repo)) {
        el.githubRepoHint.textContent = 'Set your GitHub repo (user/repo) or GITHUB_REPO in Cloudflare Variables';
      } else {
        var viaCf = getCfHttpOrigin() ? ' · Cloudflare Edge Proxy ON' : ' · GitHub Releases';
        el.githubRepoHint.textContent = repo.user + '/' + repo.repo + viaCf;
      }
    }
  }

  function saveManualGitHubRepo(raw, silent) {
    var parsed = parseRepoSlug(raw);
    try {
      if (parsed && !isPlaceholderRepo(parsed)) {
        localStorage.setItem(GITHUB_REPO_STORAGE_KEY, parsed.user + '/' + parsed.repo);
      } else {
        localStorage.removeItem(GITHUB_REPO_STORAGE_KEY);
      }
    } catch (e) {}
    state.latestRelease.apkUrl = '';
    updateGitHubRepoUi();
    refreshApkLinksAndQr();
    fetchLatestReleaseInfo();
    if (!silent) {
      showToast(
        parsed && !isPlaceholderRepo(parsed)
          ? 'GitHub Actions APK source set to ' + parsed.user + '/' + parsed.repo
          : 'Reset GitHub repo setting'
      );
    }
  }

  function saveCfRelayUrl(raw, silent) {
    var normalized = normalizeCfRelayUrl(raw);
    state.cfRelayUrl = normalized;
    try {
      if (normalized) localStorage.setItem(CF_RELAY_STORAGE_KEY, normalized);
      else localStorage.removeItem(CF_RELAY_STORAGE_KEY);
    } catch (e) {}
    closeCloudflareRelay();
    if (normalized && state.topic) {
      openCloudflareRelay();
    }
    state.latestRelease.apkUrl = '';
    updateCfRelayUi();
    updateGitHubRepoUi();
    refreshApkLinksAndQr();
    fetchLatestReleaseInfo();
    renderSidebarAndHeader();
    if (!silent) {
      showToast(normalized ? 'Cloudflare Worker relay saved' : 'Cloudflare Worker relay cleared');
    }
  }

  function probeSameOriginCloudflareWorker() {
    var healthCheck = fetch('./api/health', { cache: 'no-store' })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .catch(function () {
        return null;
      });

    var repoConfigCheck = fetch('./repo-config.json', { cache: 'no-store' })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .catch(function () {
        return null;
      });

    var work = Promise.all([healthCheck, repoConfigCheck]).then(function (results) {
      var healthData = results[0];
      var staticConfig = results[1];

      if (healthData && healthData.relay === 'durable-objects-ws') {
        state.cfHttpOrigin = window.location.origin;
        if (!state.cfRelayUrl) {
          var wsProto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
          state.cfRelayUrl = wsProto + window.location.host + '/ws';
          try {
            localStorage.setItem(CF_RELAY_STORAGE_KEY, state.cfRelayUrl);
          } catch (e) {}
        }
      }

      var candidateRepo = (healthData && healthData.githubRepo) || (staticConfig && staticConfig.githubRepo) || '';
      if (candidateRepo) {
        var parsed = parseRepoSlug(candidateRepo);
        if (parsed && !isPlaceholderRepo(parsed)) {
          state.workerGithubRepo = parsed.user + '/' + parsed.repo;
        }
      }

      state.workerProbed = true;
      updateCfRelayUi();
      updateGitHubRepoUi();
      refreshApkLinksAndQr();
      fetchLatestReleaseInfo();
      if (state.roomId && state.androidPairDeferred && !state.androidAutoLaunchAttempted) {
        maybeAutoLaunchAndroidIntent(state.roomId);
      }
    });

    var timeout = new Promise(function (resolve) {
      setTimeout(resolve, 1800);
    });
    return Promise.race([work, timeout]);
  }

  function playNotificationChime() {
    if (!state.soundEnabled) return;
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      var ctx = new AudioCtx();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.11);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch (e) {}
  }

  function triggerDesktopNotification(title, body) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    try {
      var n = new Notification(title, {
        body: body,
        icon: './icons/pwa-192x192.png',
        badge: './icons/pwa-192x192.png',
        silent: !state.soundEnabled,
      });
      n.onclick = function () {
        try {
          window.focus();
        } catch (e) {}
        n.close();
      };
    } catch (e) {}
  }

  function showRealtimePopup(opts) {
    if (!el.realtimePopupStack) return;
    playNotificationChime();
    triggerDesktopNotification(
      (opts.senderName || 'LANBridge') + ' · ' + (opts.kindLabel || 'New Message'),
      opts.body || ''
    );

    var card = document.createElement('div');
    card.className = 'popup-card';

    var head = document.createElement('div');
    head.className = 'popup-card__head';

    var sender = document.createElement('div');
    sender.className = 'popup-card__sender';
    var av = document.createElement('span');
    av.className = 'popup-card__avatar';
    av.textContent = initials(opts.senderName || 'LB');
    var meta = document.createElement('div');
    meta.className = 'popup-card__meta';
    var nameEl = document.createElement('span');
    nameEl.className = 'popup-card__name';
    nameEl.textContent = opts.senderName || 'Connected Device';
    var kindEl = document.createElement('span');
    kindEl.className = 'popup-card__kind';
    kindEl.textContent = opts.kindLabel || 'New Message';
    meta.appendChild(nameEl);
    meta.appendChild(kindEl);
    sender.appendChild(av);
    sender.appendChild(meta);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'popup-card__close';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', 'Dismiss popup');

    head.appendChild(sender);
    head.appendChild(closeBtn);
    card.appendChild(head);

    var bodyEl = document.createElement('div');
    bodyEl.className = 'popup-card__body';
    bodyEl.textContent = opts.body || '';
    card.appendChild(bodyEl);

    var replyForm = document.createElement('form');
    replyForm.className = 'popup-card__reply-form';
    var replyInput = document.createElement('input');
    replyInput.type = 'text';
    replyInput.className = 'popup-card__reply-input';
    replyInput.placeholder = 'Quick reply to ' + (opts.senderName || 'device') + '...';
    var replyBtn = document.createElement('button');
    replyBtn.type = 'submit';
    replyBtn.className = 'btn btn--primary btn--sm';
    replyBtn.textContent = 'Reply';
    replyForm.appendChild(replyInput);
    replyForm.appendChild(replyBtn);
    card.appendChild(replyForm);

    var dismissTimer = setTimeout(dismiss, 9500);
    function dismiss() {
      clearTimeout(dismissTimer);
      if (card.parentNode) card.parentNode.removeChild(card);
    }

    replyInput.addEventListener('focus', function () {
      clearTimeout(dismissTimer);
    });
    closeBtn.addEventListener('click', dismiss);
    replyForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var txt = replyInput.value.trim();
      if (!txt) return;
      sendChatMessage(txt, opts.peerId || null, []);
      dismiss();
    });

    el.realtimePopupStack.insertBefore(card, el.realtimePopupStack.firstChild);
    while (el.realtimePopupStack.children.length > 3) {
      el.realtimePopupStack.removeChild(el.realtimePopupStack.lastChild);
    }
  }

  function updatePwaInstallUi() {
    var standalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    state.isStandalone = standalone;
    if (standalone) {
      el.installPwaBtn.hidden = true;
      el.settingsInstallPwaBtn.hidden = true;
      el.settingsPwaStatus.textContent = 'Installed PC App (Offline-ready standalone mode)';
    } else if (state.deferredInstallPrompt) {
      el.installPwaBtn.hidden = false;
      el.settingsInstallPwaBtn.hidden = false;
      el.settingsPwaStatus.textContent = 'Ready to install as standalone PC app';
    } else {
      el.installPwaBtn.hidden = false;
      el.settingsInstallPwaBtn.hidden = false;
      el.settingsPwaStatus.textContent = 'Install via button or browser menu (works offline)';
    }
  }

  async function triggerPwaInstall() {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      try {
        var choice = await state.deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          state.deferredInstallPrompt = null;
          showToast('LANBridge PC App installed!');
        }
      } catch (e) {}
      updatePwaInstallUi();
      return;
    }
    var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) {
      showToast('Safari: Tap Share -> Add to Home Screen');
    } else {
      showToast('In Chrome/Edge: Click the Install icon in the address bar or menu -> Install LANBridge');
    }
  }

  function updateOnlineOfflineUi() {
    var online = navigator.onLine !== false;
    el.offlineBanner.hidden = online;
    if (!online) {
      el.statusText.textContent = 'Offline Mode · Local LAN Ready';
    }
  }

  function updateDesktopNotifUi() {
    if (typeof Notification === 'undefined') {
      el.settingsPopupStatus.textContent = 'In-app real-time popups active';
      el.settingsDesktopNotifBtn.hidden = true;
      return;
    }
    if (Notification.permission === 'granted') {
      el.settingsPopupStatus.textContent = 'In-app + OS Desktop popups enabled';
      el.settingsDesktopNotifBtn.textContent = 'Desktop Popups: ON';
    } else if (Notification.permission === 'denied') {
      el.settingsPopupStatus.textContent = 'OS notifications blocked in browser settings';
      el.settingsDesktopNotifBtn.textContent = 'Notifications Blocked';
    } else {
      el.settingsPopupStatus.textContent = 'In-app popups active · Enable OS popups below';
      el.settingsDesktopNotifBtn.textContent = 'Enable Desktop Popups';
    }
  }

  function saveDeviceName(raw) {
    var cleaned = String(raw || '').trim().slice(0, 32) || detectDefaultDeviceName();
    state.deviceName = cleaned;
    el.deviceNameInput.value = cleaned;
    try {
      localStorage.setItem(DEVICE_NAME_KEY, cleaned);
    } catch (e) {}
    announceHello(null);
    showToast('Device name set to "' + cleaned + '"');
  }

  /* ===================== 1-HOUR PERSISTENT SESSION ===================== */
  function loadValidSavedSession() {
    try {
      var raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.roomId && Number(parsed.expiresAt) > Date.now()) return parsed;
    } catch (e) {}
    return null;
  }

  function persistOneHourSession(roomId, extendFromNow) {
    var now = Date.now();
    var existing = loadValidSavedSession();
    var expiresAt =
      !extendFromNow && existing && existing.roomId === roomId
        ? Math.max(existing.expiresAt, now + ONE_HOUR_MS)
        : now + ONE_HOUR_MS;
    state.sessionExpiresAt = expiresAt;
    try {
      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          roomId: roomId,
          startedAt: existing && existing.roomId === roomId ? existing.startedAt : now,
          expiresAt: expiresAt,
        })
      );
    } catch (e) {}
    updateSessionTimerUi();
  }

  function getOpenRelayCount() {
    var openMqtt = state.brokers.filter(function (b) {
      return b.ready;
    }).length;
    return openMqtt + (state.ntfyReady ? 1 : 0) + (state.cfReady ? 1 : 0);
  }

  function getTotalRelayCount() {
    return MQTT_BROKERS.length + 1 + (state.cfRelayUrl ? 1 : 0);
  }

  function updateSessionTimerUi() {
    var openRelays = getOpenRelayCount();
    var totalRelays = getTotalRelayCount();
    var remainingMs = Math.max(0, state.sessionExpiresAt - Date.now());
    var mins = Math.max(1, Math.ceil(remainingMs / 60000));

    el.settingsConnectionText.textContent =
      'Room ' +
      state.roomId +
      ' · ' +
      openRelays +
      '/' +
      totalRelays +
      ' relays' +
      (state.cfReady ? ' (CF Worker)' : '') +
      ' · ' +
      state.peers.size +
      ' connected' +
      (state.peers.size > 0 ? ' · 1h hold (' + mins + 'm left)' : '');

    if (state.peers.size === 0 || state.sessionExpiresAt <= Date.now()) {
      el.sessionTimerBadge.hidden = true;
      return;
    }
    el.sessionTimerBadge.textContent = '1h hold · ' + mins + 'm';
    el.sessionTimerBadge.hidden = false;
  }

  function requestScreenWakeLock() {
    if (!('wakeLock' in navigator) || !navigator.wakeLock || state.peers.size === 0) return;
    navigator.wakeLock
      .request('screen')
      .then(function (sentinel) {
        state.wakeLock = sentinel;
      })
      .catch(function () {});
  }

  function releaseScreenWakeLock() {
    if (state.wakeLock) {
      try {
        state.wakeLock.release();
      } catch (e) {}
      state.wakeLock = null;
    }
  }

  /* ===================== INDEXEDDB LOCAL DATABASE ===================== */
  function openLocalDb() {
    return new Promise(function (resolve) {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains('transfers')) {
          var store = db.createObjectStore('transfers', { keyPath: 'id' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = function (ev) {
        state.db = ev.target.result;
        resolve(state.db);
      };
      req.onerror = function () {
        resolve(null);
      };
    });
  }

  function dbPutTransfer(record) {
    if (!state.db) return Promise.resolve();
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('transfers', 'readwrite');
        tx.objectStore('transfers').put({
          id: record.id,
          kind: record.kind || 'file',
          name: record.name,
          text: record.text || '',
          caption: record.caption || '',
          size: record.size,
          direction: record.direction,
          peerId: record.peerId || null,
          peerName: record.peerName || 'Connected Device',
          savedTo: record.savedTo || 'Auto Downloads',
          speedMbps: Number(record.speedMbps) || 0,
          progress: 100,
          status: 'completed',
          timestamp: record.timestamp || Date.now(),
        });
        tx.oncomplete = function () {
          resolve();
        };
        tx.onerror = function () {
          resolve();
        };
      } catch (e) {
        resolve();
      }
    });
  }

  function dbGetAllTransfers() {
    if (!state.db) return Promise.resolve([]);
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('transfers', 'readonly');
        var req = tx.objectStore('transfers').getAll();
        req.onsuccess = function () {
          var rows = Array.isArray(req.result) ? req.result : [];
          rows.sort(function (a, b) {
            return (b.timestamp || 0) - (a.timestamp || 0);
          });
          resolve(rows);
        };
        req.onerror = function () {
          resolve([]);
        };
      } catch (e) {
        resolve([]);
      }
    });
  }

  function dbClearTransfers() {
    if (!state.db) return Promise.resolve();
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('transfers', 'readwrite');
        tx.objectStore('transfers').clear();
        tx.oncomplete = function () {
          resolve();
        };
        tx.onerror = function () {
          resolve();
        };
      } catch (e) {
        resolve();
      }
    });
  }

  function dbSaveSetting(key, value) {
    if (!state.db) return Promise.resolve();
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('settings', 'readwrite');
        if (value === null || value === undefined) {
          tx.objectStore('settings').delete(key);
        } else {
          tx.objectStore('settings').put({ key: key, value: value });
        }
        tx.oncomplete = function () {
          resolve();
        };
        tx.onerror = function () {
          resolve();
        };
      } catch (e) {
        resolve();
      }
    });
  }

  function dbLoadSetting(key) {
    if (!state.db) return Promise.resolve(null);
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('settings', 'readonly');
        var req = tx.objectStore('settings').get(key);
        req.onsuccess = function () {
          resolve(req.result ? req.result.value : null);
        };
        req.onerror = function () {
          resolve(null);
        };
      } catch (e) {
        resolve(null);
      }
    });
  }

  function migrateLegacyLocalStorageHistory() {
    try {
      var raw = localStorage.getItem(LEGACY_HISTORY_KEY);
      if (!raw) return Promise.resolve();
      var items = JSON.parse(raw);
      if (!Array.isArray(items) || items.length === 0) return Promise.resolve();
      return Promise.all(
        items.map(function (item) {
          return dbPutTransfer(item);
        })
      ).then(function () {
        localStorage.removeItem(LEGACY_HISTORY_KEY);
      });
    } catch (e) {
      return Promise.resolve();
    }
  }

  /* ===================== PC OUTPUT FOLDER / AUTO DOWNLOADS ===================== */
  function updateOutputFolderUi() {
    if (state.outputDirHandle) {
      el.outputFolderLabel.textContent = 'Folder: ' + state.outputDirHandle.name;
      el.settingsFolderText.textContent = 'Custom PC Folder: ' + state.outputDirHandle.name;
      el.settingsResetFolderBtn.hidden = false;
    } else {
      el.outputFolderLabel.textContent = 'Auto Downloads';
      el.settingsFolderText.textContent = 'Automatic PC Downloads Folder';
      el.settingsResetFolderBtn.hidden = true;
    }
  }

  async function chooseOutputFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      showToast('Auto-saving directly to PC Downloads folder (folder picker requires Chrome/Edge)');
      return;
    }
    try {
      var handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      state.outputDirHandle = handle;
      await dbSaveSetting('outputDirHandle', handle);
      updateOutputFolderUi();
      showToast('Incoming files will auto-save into "' + handle.name + '"');
    } catch (err) {
      if (err && err.name !== 'AbortError') showToast('Using automatic Downloads folder');
    }
  }

  async function resetToAutoDownloads() {
    state.outputDirHandle = null;
    await dbSaveSetting('outputDirHandle', null);
    updateOutputFolderUi();
    showToast('Switched to automatic PC Downloads folder');
  }

  function triggerAutoBrowserDownload(blobUrl, fileName) {
    var a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      a.remove();
    }, 100);
  }

  async function saveBlobToPcDestination(blob, blobUrl, fileName) {
    if (state.outputDirHandle) {
      try {
        var perm = await state.outputDirHandle.queryPermission({ mode: 'readwrite' });
        if (perm !== 'granted') perm = await state.outputDirHandle.requestPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          var safeName = String(fileName || 'file').replace(/[\\/:*?"<>|]/g, '_');
          var finalName = safeName;
          var dot = safeName.lastIndexOf('.');
          var base = dot > 0 ? safeName.slice(0, dot) : safeName;
          var ext = dot > 0 ? safeName.slice(dot) : '';
          for (var attempt = 1; attempt <= 50; attempt++) {
            try {
              await state.outputDirHandle.getFileHandle(finalName, { create: false });
              finalName = base + ' (' + attempt + ')' + ext;
            } catch (notFound) {
              break;
            }
          }
          var fileHandle = await state.outputDirHandle.getFileHandle(finalName, { create: true });
          var writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          return 'Folder: ' + state.outputDirHandle.name;
        }
      } catch (err) {
        console.warn('Direct folder write fell back to Downloads:', err);
      }
    }
    triggerAutoBrowserDownload(blobUrl, fileName);
    return 'Auto Downloads';
  }

  /* ===================== GITHUB REPO & QR HELPERS ===================== */
  function detectGitHubRepo() {
    try {
      var ghParam = new URLSearchParams(window.location.search).get('gh');
      var parsedQuery = parseRepoSlug(ghParam);
      if (parsedQuery && !isPlaceholderRepo(parsedQuery)) {
        try {
          localStorage.setItem(GITHUB_REPO_STORAGE_KEY, parsedQuery.user + '/' + parsedQuery.repo);
        } catch (e) {}
        return parsedQuery;
      }
    } catch (e) {}

    try {
      var saved = parseRepoSlug(localStorage.getItem(GITHUB_REPO_STORAGE_KEY));
      if (saved && !isPlaceholderRepo(saved)) return saved;
    } catch (e) {}

    if (state && state.workerGithubRepo) {
      var fromWorker = parseRepoSlug(state.workerGithubRepo);
      if (fromWorker && !isPlaceholderRepo(fromWorker)) return fromWorker;
    }

    var host = window.location.hostname;
    var path = window.location.pathname;
    if (host.endsWith('.github.io')) {
      var user = host.replace('.github.io', '').trim();
      var segments = path.split('/').filter(Boolean);
      var repo = segments[0] || FALLBACK_GITHUB_REPO;
      if (user && repo) return { user: user, repo: repo };
    }
    return { user: FALLBACK_GITHUB_USER, repo: FALLBACK_GITHUB_REPO };
  }

  function getApkDownloadUrl() {
    var info = detectGitHubRepo();
    return 'https://github.com/' + info.user + '/' + info.repo + '/releases/latest/download/app-release.apk';
  }

  function getEffectiveApkDownloadUrl() {
    var repo = detectGitHubRepo();
    var cfOrigin = getCfHttpOrigin();
    if (cfOrigin && !isPlaceholderRepo(repo)) {
      return cfOrigin + '/api/apk?repo=' + encodeURIComponent(repo.user + '/' + repo.repo);
    }
    if (
      state &&
      state.latestRelease &&
      state.latestRelease.apkUrl &&
      state.latestRelease.apkUrl.indexOf(FALLBACK_GITHUB_USER + '/' + FALLBACK_GITHUB_REPO) === -1
    ) {
      return state.latestRelease.apkUrl;
    }
    return getApkDownloadUrl();
  }

  function applyResolvedReleaseInfo(vCode, vName, directUrl) {
    var effectiveUrl = getCfHttpOrigin() && !isPlaceholderRepo(detectGitHubRepo())
      ? getEffectiveApkDownloadUrl()
      : directUrl || getEffectiveApkDownloadUrl();
    state.latestRelease = {
      versionCode: Math.max(Number(vCode) || DEFAULT_LATEST_VERSION.versionCode, state.latestRelease.versionCode),
      versionName: String(vName || state.latestRelease.versionName || DEFAULT_LATEST_VERSION.versionName),
      apkUrl: effectiveUrl,
    };
    refreshApkLinksAndQr();
    checkAllConnectedPeersForUpdates();
    if (state.topic && !state.androidPairDeferred) {
      announceHello(null);
    }
    return state.latestRelease;
  }

  function fetchLatestReleaseInfo() {
    var repo = detectGitHubRepo();
    refreshApkLinksAndQr();
    if (isPlaceholderRepo(repo)) {
      return Promise.resolve(state.latestRelease);
    }

    var slug = repo.user + '/' + repo.repo;
    var cfOrigin = getCfHttpOrigin();
    var cfPromise = cfOrigin
      ? fetch(cfOrigin + '/api/release?repo=' + encodeURIComponent(slug), { cache: 'no-store' })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(function (data) {
            if (!data || !Number(data.versionCode)) throw new Error('No versionCode');
            return applyResolvedReleaseInfo(
              Number(data.versionCode),
              data.versionName || state.latestRelease.versionName,
              data.apkUrl || getEffectiveApkDownloadUrl()
            );
          })
      : Promise.reject(new Error('No CF origin'));

    return cfPromise.catch(function () {
      return fetch('https://api.github.com/repos/' + repo.user + '/' + repo.repo + '/releases/latest', {
        headers: { Accept: 'application/vnd.github+json' },
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          var body = String(data.body || '');
          var match = body.match(/<!--\s*LANBRIDGE_VERSION:(\{.*?\})\s*-->/);
          var vCode = state.latestRelease.versionCode;
          var vName = state.latestRelease.versionName;
          if (match && match[1]) {
            try {
              var meta = JSON.parse(match[1]);
              if (Number(meta.versionCode) > 0) vCode = Number(meta.versionCode);
              if (meta.versionName) vName = String(meta.versionName);
            } catch (e) {}
          }
          var apkUrl = getApkDownloadUrl();
          if (Array.isArray(data.assets)) {
            for (var i = 0; i < data.assets.length; i++) {
              if (data.assets[i].name && data.assets[i].name.endsWith('.apk')) {
                apkUrl = data.assets[i].browser_download_url || apkUrl;
                break;
              }
            }
          }
          return applyResolvedReleaseInfo(vCode, vName, apkUrl);
        })
        .catch(function () {
          return state.latestRelease;
        });
    });
  }

  function buildAndroidIntentUri(roomId) {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isPlaceholderRepo(repo);
    var apkUrl = getEffectiveApkDownloadUrl();
    var params = new URLSearchParams();
    params.set('room', roomId);
    if (hasRealRepo) {
      params.set('gh', repo.user + '/' + repo.repo);
      params.set('apkUrl', apkUrl);
    }
    params.set('latestCode', String(state.latestRelease.versionCode));
    params.set('latestName', state.latestRelease.versionName);
    if (state.cfRelayUrl) params.set('relay', state.cfRelayUrl);
    var fallbackUrl = hasRealRepo ? apkUrl : window.location.href;
    return (
      'intent://pair?' +
      params.toString() +
      '#Intent;scheme=lanbridge;package=' +
      ANDROID_PACKAGE_ID +
      ';S.browser_fallback_url=' +
      encodeURIComponent(fallbackUrl) +
      ';end'
    );
  }

  function isSameOriginCfRelay() {
    if (!state.cfRelayUrl) return false;
    var relayOrigin = cfRelayToHttpOrigin(state.cfRelayUrl);
    return Boolean(relayOrigin && relayOrigin === window.location.origin);
  }

  function buildQrScanUrl(roomId) {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isPlaceholderRepo(repo);
    var url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', roomId);
    url.searchParams.set('pair', '1');
    if (hasRealRepo) {
      url.searchParams.set('gh', repo.user + '/' + repo.repo);
    }
    url.searchParams.set('v', String(state.latestRelease.versionCode));
    if (state.latestRelease.versionName) {
      url.searchParams.set('latestName', state.latestRelease.versionName);
    }
    // Keep QR crisp & compact: omit redundant same-origin relay/apkUrl when page itself IS the Cloudflare Worker
    if (state.cfRelayUrl && !isSameOriginCfRelay()) {
      url.searchParams.set('relay', state.cfRelayUrl);
    }
    return url.toString();
  }

  function buildCleanPairingUrl(roomId) {
    var repo = detectGitHubRepo();
    var url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', roomId);
    if (!isPlaceholderRepo(repo)) url.searchParams.set('gh', repo.user + '/' + repo.repo);
    if (state.cfRelayUrl && !isSameOriginCfRelay()) url.searchParams.set('relay', state.cfRelayUrl);
    return url.toString();
  }

  function generateRoomCode(length) {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var bytes = new Uint8Array(length || 8);
    crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function sanitizeRoomCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    var val = bytes / Math.pow(1024, i);
    return (val >= 100 ? val.toFixed(0) : val.toFixed(1)) + ' ' + units[i];
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function initials(name) {
    var parts = String(name || 'D').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(name || 'DV').slice(0, 2).toUpperCase();
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.toast.hidden = true;
    }, 3000);
  }

  function drawQrOnSingleCanvas(canvas, payload, targetSize) {
    if (!canvas) return;
    var size = Number(targetSize) || 220;
    if (window.LANBridgeQR && typeof window.LANBridgeQR.toCanvas === 'function') {
      window.LANBridgeQR.toCanvas(canvas, payload, {
        width: size,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#090D16', light: '#FFFFFF' },
      }).catch(function () {});
      return;
    }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (typeof window.qrcode === 'function') {
      canvas.width = size;
      canvas.height = size;
      var qr = window.qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      var count = qr.getModuleCount();
      var quiet = 10;
      var cell = (size - quiet * 2) / count;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#090D16';
      for (var r = 0; r < count; r++) {
        for (var c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect(
              Math.floor(quiet + c * cell),
              Math.floor(quiet + r * cell),
              Math.ceil(cell),
              Math.ceil(cell)
            );
          }
        }
      }
      return;
    }
  }

  function drawAllQrCanvases(payload) {
    drawQrOnSingleCanvas(el.qrCanvasSidebar, payload, 210);
    drawQrOnSingleCanvas(el.qrCanvasHero, payload, 280);
  }

  function maybeAutoLaunchAndroidIntent(roomId) {
    if (state.androidAutoLaunchAttempted) return;
    if (isPlaceholderRepo(detectGitHubRepo())) return;
    state.androidAutoLaunchAttempted = true;
    setTimeout(function () {
      try {
        window.location.href = buildAndroidIntentUri(roomId);
      } catch (e) {}
    }, 450);
  }

  function handleAndroidHandoff(roomId) {
    var params = new URLSearchParams(window.location.search);
    var isAndroid = /Android/i.test(navigator.userAgent);
    var isPairScan = params.get('pair') === '1';
    var hasRealRepo = !isPlaceholderRepo(detectGitHubRepo());
    var intentUri = buildAndroidIntentUri(roomId);
    var apkUrl = hasRealRepo ? getEffectiveApkDownloadUrl() : '#';
    el.androidIntentBtn.href = intentUri;
    el.androidDirectApkBtn.href = apkUrl;
    el.androidPairRoomCode.textContent = roomId;
    el.androidPairOpenAppBtn.href = intentUri;
    el.androidPairApkBtn.href = apkUrl;
    el.androidPairApkVersion.textContent = 'v' + state.latestRelease.versionName;
    refreshApkLinksAndQr();

    if (isAndroid) {
      el.androidHandoff.hidden = false;
      if (isPairScan) {
        state.androidPairDeferred = true;
        el.androidPairOverlay.hidden = false;
        maybeAutoLaunchAndroidIntent(roomId);
        return true;
      }
    }
    state.androidPairDeferred = false;
    el.androidPairOverlay.hidden = true;
    return false;
  }

  /* ===================== UPDATE PUSH ===================== */
  function isPeerOutdated(peer) {
    if (!peer || !peer.versionCode) return false;
    return Number(peer.versionCode) < Number(state.latestRelease.versionCode);
  }

  function pushUpdateToPeer(peer, silent) {
    if (!peer || peer.transport === 'local') return;
    var repo = detectGitHubRepo();
    var hasRealRepo = !isPlaceholderRepo(repo);
    var payload = {
      versionCode: state.latestRelease.versionCode,
      versionName: state.latestRelease.versionName,
      apkUrl: hasRealRepo ? getEffectiveApkDownloadUrl() : '',
      githubRepo: hasRealRepo ? repo.user + '/' + repo.repo : '',
    };
    var rtc = state.rtcSessions.get(peer.id);
    if (rtc && rtc.dc && rtc.dc.readyState === 'open') {
      try {
        rtc.dc.send(JSON.stringify(Object.assign({ t: 'app-update' }, payload)));
      } catch (e) {}
    }
    publishSignal({ type: 'app-update', target: peer.id, payload: payload }, true, false);
    peer.updatePushed = true;
    if (!silent) showToast('Update v' + payload.versionName + ' pushed to ' + peer.name);
    renderSidebarAndHeader();
  }

  function checkAllConnectedPeersForUpdates() {
    state.peers.forEach(function (peer) {
      if (isPeerOutdated(peer) && !peer.updatePushed) pushUpdateToPeer(peer, false);
    });
  }

  /* ===================== MQTT + HTTPS SSE + WEBRTC P2P + RELAY ENGINE ===================== */
  function clearRetainedPresence() {
    if (!state.topic) return;
    var clearPacket = buildMqttPublish(state.topic + '/p/' + localClientId, '', true);
    for (var i = 0; i < state.brokers.length; i++) {
      var b = state.brokers[i];
      if (b.ready && b.ws && b.ws.readyState === 1) {
        try {
          b.ws.send(clearPacket);
        } catch (e) {}
      }
    }
  }

  function publishSignal(body, includeNtfy, retainPresence) {
    if (!state.topic) return;
    var sendOverNtfy = includeNtfy !== false;
    var packet = JSON.stringify(
      Object.assign({}, body, {
        from: localClientId,
        mid: localClientId.slice(-5) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      })
    );
    if (state.cfReady && state.cfWs && state.cfWs.readyState === 1) {
      try {
        state.cfWs.send(packet);
      } catch (e) {}
    }
    var encoded = buildMqttPublish(state.topic, packet, false);
    var retainedEncoded = retainPresence ? buildMqttPublish(state.topic + '/p/' + localClientId, packet, true) : null;
    for (var i = 0; i < state.brokers.length; i++) {
      var b = state.brokers[i];
      if (b.ready && b.ws && b.ws.readyState === 1) {
        try {
          b.ws.send(encoded);
          if (retainedEncoded) b.ws.send(retainedEncoded);
        } catch (e) {}
      }
    }
    // Simple CORS POST to ntfy.sh (NO custom headers -> zero preflight, works over port 443)
    if (sendOverNtfy && state.ntfyTopic && textEncoder.encode(packet).byteLength <= 3800) {
      try {
        fetch('https://ntfy.sh/' + state.ntfyTopic, {
          method: 'POST',
          body: packet,
        }).catch(function () {});
      } catch (e) {}
    }
  }

  function announceHello(targetId) {
    var now = Date.now();
    var sendNtfy = Boolean(targetId);
    if (!targetId && now - state.lastNtfyHelloAt >= 4000) {
      state.lastNtfyHelloAt = now;
      sendNtfy = true;
    }
    var repo = detectGitHubRepo();
    var hasRealRepo = !isPlaceholderRepo(repo);
    publishSignal(
      {
        type: targetId ? 'hello-ack' : 'hello',
        target: targetId || null,
        name: state.deviceName,
        platform: navigator.platform || 'PC Browser',
        deviceKey: localClientId,
        latestVersionCode: state.latestRelease.versionCode,
        latestVersionName: state.latestRelease.versionName,
        apkUrl: hasRealRepo ? getEffectiveApkDownloadUrl() : '',
        githubRepo: hasRealRepo ? repo.user + '/' + repo.repo : '',
      },
      sendNtfy,
      !targetId
    );
    if (state.bc) {
      try {
        state.bc.postMessage({
          type: targetId ? 'hello-ack' : 'hello',
          from: localClientId,
          target: targetId || null,
          name: state.deviceName,
          platform: navigator.platform || 'PC Browser',
          deviceKey: localClientId,
        });
      } catch (e) {}
    }
  }

  function closeRtcSession(peerId) {
    var s = state.rtcSessions.get(peerId);
    if (!s) return;
    state.rtcSessions.delete(peerId);
    try {
      if (s.dc) s.dc.close();
    } catch (e) {}
    try {
      s.pc.close();
    } catch (e) {}
  }

  function wireDataChannel(peerId, session, dc) {
    dc.binaryType = 'arraybuffer';
    session.dc = dc;

    dc.onopen = function () {
      var peer = state.peers.get(peerId);
      if (peer) {
        peer.transport = 'p2p';
        peer.lastSeen = Date.now();
        renderSidebarAndHeader();
      }
    };

    dc.onclose = function () {
      var peer = state.peers.get(peerId);
      if (peer && peer.transport === 'p2p') {
        peer.transport = 'relay';
        renderSidebarAndHeader();
      }
    };

    dc.onmessage = function (ev) {
      var peer = state.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      if (typeof ev.data === 'string') {
        try {
          var m = JSON.parse(ev.data);
          if (m.t === 'file-meta' && m.meta) {
            registerIncomingFileMeta(m.meta, peerId, peer ? peer.name : 'Connected Device');
          } else if (m.t === 'file-done' && m.id) {
            registerIncomingFileDone(String(m.id));
          } else if (m.t === 'chat-msg' && m.text) {
            registerIncomingMessage(m, peerId, peer ? peer.name : 'Connected Device');
          }
        } catch (e) {}
      } else if (ev.data instanceof ArrayBuffer) {
        var unpacked = unpackBinaryChunk(ev.data);
        if (unpacked) registerIncomingFileChunk(unpacked.id, unpacked.chunk);
      }
    };
  }

  function createRtcSession(peerId) {
    closeRtcSession(peerId);
    var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    var session = { pc: pc, dc: null, pendingIce: [], remoteSet: false };
    state.rtcSessions.set(peerId, session);

    pc.onicecandidate = function (ev) {
      if (ev.candidate && state.topic) {
        publishSignal({
          type: 'rtc-ice',
          target: peerId,
          candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
        });
      }
    };

    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        var peer = state.peers.get(peerId);
        if (peer && peer.transport === 'p2p') {
          peer.transport = 'relay';
          renderSidebarAndHeader();
        }
      }
    };
    return session;
  }

  function initiateWebRtc(peerId) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      var session = createRtcSession(peerId);
      var dc = session.pc.createDataChannel('lanbridge', { ordered: true });
      wireDataChannel(peerId, session, dc);
      session.pc
        .createOffer()
        .then(function (offer) {
          return session.pc.setLocalDescription(offer).then(function () {
            publishSignal({ type: 'rtc-offer', target: peerId, sdp: { type: offer.type, sdp: offer.sdp } });
          });
        })
        .catch(function () {});
    } catch (e) {}
  }

  function handleRtcOffer(peerId, sdp) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      var session = createRtcSession(peerId);
      session.pc.ondatachannel = function (ev) {
        wireDataChannel(peerId, session, ev.channel);
      };
      session.pc
        .setRemoteDescription(new RTCSessionDescription(sdp))
        .then(function () {
          session.remoteSet = true;
          while (session.pendingIce.length > 0) {
            session.pc.addIceCandidate(new RTCIceCandidate(session.pendingIce.shift())).catch(function () {});
          }
          return session.pc.createAnswer();
        })
        .then(function (answer) {
          return session.pc.setLocalDescription(answer).then(function () {
            publishSignal({ type: 'rtc-answer', target: peerId, sdp: { type: answer.type, sdp: answer.sdp } });
          });
        })
        .catch(function () {});
    } catch (e) {}
  }

  function handleRtcAnswer(peerId, sdp) {
    var session = state.rtcSessions.get(peerId);
    if (!session || session.pc.signalingState !== 'have-local-offer') return;
    session.pc
      .setRemoteDescription(new RTCSessionDescription(sdp))
      .then(function () {
        session.remoteSet = true;
        while (session.pendingIce.length > 0) {
          session.pc.addIceCandidate(new RTCIceCandidate(session.pendingIce.shift())).catch(function () {});
        }
      })
      .catch(function () {});
  }

  function handleRtcIce(peerId, candidate) {
    var session = state.rtcSessions.get(peerId);
    if (!session) return;
    if (!session.remoteSet) {
      session.pendingIce.push(candidate);
      return;
    }
    session.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(function () {});
  }

  function handleSignalPayload(raw) {
    var msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!msg || !msg.from || msg.from === localClientId) return;
    if (msg.target && msg.target !== localClientId) return;
    if (msg.mid && markSeen(msg.mid)) return;

    var peerId = String(msg.from);
    var t = String(msg.type || '');

    if (t === 'hello' || t === 'hello-ack') {
      var prev = state.peers.get(peerId);
      var resolvedName = (msg.name && String(msg.name).trim()) || (prev ? prev.name : 'Device ' + peerId.slice(-5));
      var resolvedPlatform = (msg.platform && String(msg.platform).trim()) || (prev ? prev.platform : 'Android App');
      var incomingKey = msg.deviceKey ? String(msg.deviceKey).trim() : (prev ? prev.deviceKey : '');
      var incomingVersionCode = msg.versionCode ? Number(msg.versionCode) : prev ? prev.versionCode : null;

      // Deduplicate phone after app update/restart: replace stale entry with same deviceKey or same name+platform
      var replacedExisting = false;
      var ignoreStaleOldReplay = false;
      state.peers.forEach(function (existingPeer, existingId) {
        if (existingId === peerId) return;
        var sameKey = incomingKey && existingPeer.deviceKey && existingPeer.deviceKey === incomingKey;
        var sameIdentity =
          existingPeer.name.trim().toLowerCase() === resolvedName.toLowerCase() &&
          existingPeer.platform.trim().toLowerCase() === resolvedPlatform.toLowerCase();
        if (sameKey || sameIdentity) {
          // If an old retained/replayed pre-update packet arrives AFTER the updated phone already joined, ignore it!
          if (
            existingPeer.versionCode &&
            incomingVersionCode &&
            incomingVersionCode < existingPeer.versionCode
          ) {
            ignoreStaleOldReplay = true;
            return;
          }
          state.peers.delete(existingId);
          closeRtcSession(existingId);
          if (state.selectedTargetId === existingId) {
            state.selectedTargetId = peerId;
          }
          replacedExisting = true;
        }
      });
      if (ignoreStaleOldReplay) return;

      var isNew = !prev && !replacedExisting;
      var rtc = state.rtcSessions.get(peerId);
      var dcOpen = rtc && rtc.dc && rtc.dc.readyState === 'open';
      var updated = {
        id: peerId,
        deviceKey: incomingKey || '',
        name: resolvedName,
        platform: resolvedPlatform,
        transport: dcOpen ? 'p2p' : 'relay',
        versionCode: incomingVersionCode,
        versionName: msg.versionName ? String(msg.versionName) : prev ? prev.versionName : null,
        updatePushed: Boolean(prev && prev.updatePushed),
        lastSeen: Date.now(),
      };
      state.peers.set(peerId, updated);
      persistOneHourSession(state.roomId, true);

      // Auto-learn the real GitHub Actions repo baked into a connected Android app if portal isn't configured yet
      if (msg.githubRepo && isPlaceholderRepo(detectGitHubRepo())) {
        var learned = parseRepoSlug(msg.githubRepo);
        if (learned && !isPlaceholderRepo(learned)) {
          saveManualGitHubRepo(learned.user + '/' + learned.repo, true);
        }
      }

      if (t === 'hello') announceHello(peerId);
      renderSidebarAndHeader();

      if (isNew) {
        var count = state.peers.size;
        showToast(count + (count === 1 ? ' device detected' : ' devices detected') + ' · ' + updated.name);
      }

      if (isPeerOutdated(updated) && !updated.updatePushed) {
        pushUpdateToPeer(updated, false);
      }

      if (localClientId < peerId) {
        if (!rtc || rtc.pc.connectionState === 'failed' || rtc.pc.connectionState === 'closed') {
          initiateWebRtc(peerId);
        }
      }
    } else if (t === 'leave') {
      state.peers.delete(peerId);
      closeRtcSession(peerId);
      renderSidebarAndHeader();
    } else if (t === 'rtc-offer' && msg.sdp) {
      handleRtcOffer(peerId, msg.sdp);
    } else if (t === 'rtc-answer' && msg.sdp) {
      handleRtcAnswer(peerId, msg.sdp);
    } else if (t === 'rtc-ice' && msg.candidate) {
      handleRtcIce(peerId, msg.candidate);
    } else if (t === 'file-meta' && msg.meta) {
      var p = state.peers.get(peerId);
      if (p) p.lastSeen = Date.now();
      registerIncomingFileMeta(msg.meta, peerId, p ? p.name : 'Connected Device');
    } else if (t === 'file-chunk' && msg.id && msg.b64) {
      var p2 = state.peers.get(peerId);
      if (p2) p2.lastSeen = Date.now();
      registerIncomingFileChunk(String(msg.id), base64ToBytes(String(msg.b64)));
    } else if (t === 'file-done' && msg.id) {
      registerIncomingFileDone(String(msg.id));
    } else if (t === 'chat-msg' && msg.text) {
      var p3 = state.peers.get(peerId);
      if (p3) p3.lastSeen = Date.now();
      registerIncomingMessage(msg, peerId, p3 ? p3.name : 'Connected Device');
    }
  }

  function parseMqttBuffer(broker, buf) {
    var off = 0;
    while (off < buf.length) {
      if (off + 2 > buf.length) break;
      var type = buf[off] >> 4;
      var flags = buf[off] & 0x0f;
      var mult = 1;
      var len = 0;
      var idx = off + 1;
      var b = 0;
      var incomplete = false;
      do {
        if (idx >= buf.length) {
          incomplete = true;
          break;
        }
        b = buf[idx++];
        len += (b & 127) * mult;
        mult *= 128;
      } while ((b & 128) !== 0);
      if (incomplete || idx + len > buf.length) break;

      var end = idx + len;
      if (type === 2) {
        var rc = idx + 1 < end ? buf[idx + 1] : 1;
        if (rc !== 0) {
          try {
            if (broker.ws) broker.ws.close();
          } catch (e) {}
          return new Uint8Array(0);
        }
        if (broker.ws && broker.ws.readyState === 1 && state.topic) {
          broker.ws.send(buildMqttSubscribe(1, state.topic));
          broker.ws.send(buildMqttSubscribe(2, state.topic + '/p/+'));
          broker.pingTimer = setInterval(function () {
            if (broker.ws && broker.ws.readyState === 1) {
              broker.ws.send(new Uint8Array([0xc0, 0x00]));
            }
          }, 22000);
        }
      } else if (type === 9) {
        if (!broker.ready) {
          broker.ready = true;
          renderSidebarAndHeader();
          announceHello(null);
          setTimeout(function () {
            if (state.topic && state.peers.size === 0) announceHello(null);
          }, 1200);
          setTimeout(function () {
            if (state.topic && state.peers.size === 0) announceHello(null);
          }, 3200);
        }
      } else if (type === 3) {
        var tLen = (buf[idx] << 8) | buf[idx + 1];
        var pStart = idx + 2 + tLen;
        var qos = (flags >> 1) & 3;
        if (qos > 0) pStart += 2;
        if (pStart <= end) {
          handleSignalPayload(textDecoder.decode(buf.subarray(pStart, end)));
        }
      }
      off = end;
    }
    return buf.subarray(off);
  }

  function openBroker(broker) {
    if (!state.topic) return;
    clearTimeout(broker.reconnectTimer);
    clearInterval(broker.pingTimer);
    try {
      if (broker.ws) broker.ws.close();
    } catch (e) {}
    broker.ready = false;
    broker.buffer = new Uint8Array(0);

    try {
      var ws = new WebSocket(broker.spec.url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      broker.ws = ws;
      ws.onopen = function () {
        if (broker.ws !== ws) return;
        var cid = 'lbw-' + localClientId.slice(-8) + '-' + Math.random().toString(36).slice(2, 6);
        ws.send(buildMqttConnect(cid, broker.spec.username, broker.spec.password));
      };
      ws.onmessage = function (ev) {
        if (broker.ws !== ws) return;
        broker.buffer = concatBytes([broker.buffer, new Uint8Array(ev.data)]);
        broker.buffer = parseMqttBuffer(broker, broker.buffer);
      };
      ws.onclose = function () {
        if (broker.ws !== ws) return;
        broker.ready = false;
        clearInterval(broker.pingTimer);
        renderSidebarAndHeader();
        if (state.topic) {
          broker.reconnectTimer = setTimeout(function () {
            openBroker(broker);
          }, 2500);
        }
      };
      ws.onerror = function () {
        try {
          ws.close();
        } catch (e) {}
      };
    } catch (e) {
      if (state.topic) {
        broker.reconnectTimer = setTimeout(function () {
          openBroker(broker);
        }, 3000);
      }
    }
  }

  function connectLocalBroadcastBridge(roomId) {
    if (state.bc) {
      try {
        state.bc.postMessage({ type: 'leave', from: localClientId });
        state.bc.close();
      } catch (e) {}
      state.bc = null;
    }
    if (typeof BroadcastChannel === 'undefined') return;
    var bc = new BroadcastChannel('lanbridge-room-' + roomId);
    state.bc = bc;
    bc.onmessage = function (ev) {
      var msg = ev.data;
      if (!msg || msg.from === localClientId) return;
      if (msg.target && msg.target !== localClientId) return;
      if (msg.type === 'hello' || msg.type === 'hello-ack') {
        var existed = state.peers.has(msg.from);
        state.peers.set(msg.from, {
          id: msg.from,
          name: msg.name || 'Browser Tab',
          platform: msg.platform || 'Browser',
          transport: 'local',
          versionCode: null,
          versionName: null,
          updatePushed: false,
          lastSeen: Date.now(),
        });
        persistOneHourSession(roomId, true);
        if (msg.type === 'hello') {
          bc.postMessage({
            type: 'hello-ack',
            from: localClientId,
            target: msg.from,
            name: state.deviceName,
            platform: navigator.platform || 'Browser',
          });
        }
        renderSidebarAndHeader();
        if (!existed) {
          var count = state.peers.size;
          showToast(count + (count === 1 ? ' device detected' : ' devices detected') + ' · ' + (msg.name || 'Browser Tab'));
        }
      } else if (msg.type === 'leave') {
        state.peers.delete(msg.from);
        renderSidebarAndHeader();
      } else if (msg.type === 'file-meta') {
        var peer = state.peers.get(msg.from);
        registerIncomingFileMeta(msg.meta, msg.from, peer ? peer.name : 'Browser Tab');
      } else if (msg.type === 'file-chunk') {
        registerIncomingFileChunk(msg.id, msg.chunk);
      } else if (msg.type === 'file-done') {
        registerIncomingFileDone(msg.id);
      } else if (msg.type === 'chat-msg' && msg.text) {
        var peerMsg = state.peers.get(msg.from);
        registerIncomingMessage(msg, msg.from, peerMsg ? peerMsg.name : 'Browser Tab');
      }
    };
    bc.postMessage({
      type: 'hello',
      from: localClientId,
      name: state.deviceName,
      platform: navigator.platform || 'Browser',
    });
  }

  function connectNtfySse() {
    if (state.ntfySource) {
      try {
        state.ntfySource.close();
      } catch (e) {}
      state.ntfySource = null;
    }
    state.ntfyReady = false;
    if (!state.ntfyTopic || typeof EventSource === 'undefined') return;

    try {
      // ?since=60s immediately replays recent Android hello packets so neither side waits!
      var es = new EventSource('https://ntfy.sh/' + state.ntfyTopic + '/sse?since=60s');
      state.ntfySource = es;

      es.onopen = function () {
        if (state.ntfySource !== es) return;
        state.ntfyReady = true;
        renderSidebarAndHeader();
        announceHello(null);
        setTimeout(function () {
          if (state.topic) announceHello(null);
        }, 1200);
      };

      es.onmessage = function (ev) {
        if (state.ntfySource !== es) return;
        try {
          var envelope = JSON.parse(String(ev.data || ''));
          if (envelope && envelope.event === 'message' && typeof envelope.message === 'string') {
            handleSignalPayload(envelope.message);
          }
        } catch (e) {}
      };

      es.onerror = function () {
        if (state.ntfySource !== es) return;
        state.ntfyReady = false;
        renderSidebarAndHeader();
      };
    } catch (e) {
      state.ntfyReady = false;
    }
  }

  function closeCloudflareRelay() {
    clearTimeout(state.cfReconnectTimer);
    clearInterval(state.cfPingTimer);
    state.cfReconnectTimer = null;
    state.cfPingTimer = null;
    try {
      if (state.cfWs) state.cfWs.close();
    } catch (e) {}
    state.cfWs = null;
    state.cfReady = false;
  }

  function openCloudflareRelay() {
    if (!state.topic || !state.cfRelayUrl || !state.roomId) return;
    closeCloudflareRelay();
    try {
      var sep = state.cfRelayUrl.indexOf('?') === -1 ? '?' : '&';
      var ws = new WebSocket(state.cfRelayUrl + sep + 'room=' + encodeURIComponent(state.roomId));
      state.cfWs = ws;
      ws.onopen = function () {
        if (state.cfWs !== ws) return;
        state.cfReady = true;
        updateCfRelayUi();
        renderSidebarAndHeader();
        announceHello(null);
        setTimeout(function () {
          if (state.topic && state.peers.size === 0) announceHello(null);
        }, 1200);
        state.cfPingTimer = setInterval(function () {
          if (state.cfWs === ws && ws.readyState === 1) {
            try {
              ws.send('ping');
            } catch (e) {}
          }
        }, 20000);
      };
      ws.onmessage = function (ev) {
        if (state.cfWs !== ws) return;
        if (typeof ev.data === 'string') {
          if (ev.data === 'pong') return;
          handleSignalPayload(ev.data);
        }
      };
      ws.onclose = function () {
        if (state.cfWs !== ws) return;
        state.cfReady = false;
        clearInterval(state.cfPingTimer);
        state.cfPingTimer = null;
        updateCfRelayUi();
        renderSidebarAndHeader();
        if (state.topic && state.cfRelayUrl) {
          state.cfReconnectTimer = setTimeout(openCloudflareRelay, 2000);
        }
      };
      ws.onerror = function () {
        try {
          ws.close();
        } catch (e) {}
      };
    } catch (e) {
      if (state.topic && state.cfRelayUrl) {
        state.cfReconnectTimer = setTimeout(openCloudflareRelay, 2500);
      }
    }
  }

  function connectRoomBridge(roomId) {
    clearInterval(state.keepAliveTimer);
    clearInterval(state.pruneTimer);
    if (state.topic) {
      clearRetainedPresence();
      publishSignal({ type: 'leave' });
    }
    closeCloudflareRelay();
    if (state.ntfySource) {
      try {
        state.ntfySource.close();
      } catch (e) {}
      state.ntfySource = null;
      state.ntfyReady = false;
    }
    state.rtcSessions.forEach(function (_, id) {
      closeRtcSession(id);
    });
    for (var i = 0; i < state.brokers.length; i++) {
      clearTimeout(state.brokers[i].reconnectTimer);
      clearInterval(state.brokers[i].pingTimer);
      try {
        if (state.brokers[i].ws) state.brokers[i].ws.close();
      } catch (e) {}
    }
    state.peers.clear();
    state.lastNtfyHelloAt = 0;
    state.topic = 'lanbridge/v2/' + roomId;
    state.ntfyTopic = 'lanbridge-v2-' + roomId;
    state.brokers = MQTT_BROKERS.map(function (spec) {
      return { spec: spec, ws: null, ready: false, buffer: new Uint8Array(0), reconnectTimer: null, pingTimer: null };
    });

    connectLocalBroadcastBridge(roomId);
    if (state.cfRelayUrl) openCloudflareRelay();
    connectNtfySse();
    for (var j = 0; j < state.brokers.length; j++) openBroker(state.brokers[j]);

    var tickCount = 0;
    state.keepAliveTimer = setInterval(function () {
      if (!state.topic) return;
      tickCount++;
      if (state.peers.size === 0 || tickCount % 2 === 0) {
        announceHello(null);
      }
    }, 4500);

    state.pruneTimer = setInterval(function () {
      var now = Date.now();
      var changed = false;
      state.peers.forEach(function (p, id) {
        if (p.transport === 'local') return;
        var rtc = state.rtcSessions.get(id);
        var dcOpen = rtc && rtc.dc && rtc.dc.readyState === 'open';
        if (!dcOpen && now - p.lastSeen > 45000) {
          state.peers.delete(id);
          closeRtcSession(id);
          changed = true;
        }
      });
      if (changed) renderSidebarAndHeader();
    }, 10000);

    renderSidebarAndHeader();
  }

  /* ===================== UI RENDERING ===================== */
  function renderSidebarAndHeader() {
    var count = state.peers.size;
    if (state.selectedTargetId && !state.peers.has(state.selectedTargetId)) {
      state.selectedTargetId = null;
    }

    var openRelays = getOpenRelayCount();
    var totalRelays = getTotalRelayCount();

    el.peerCountMeta.textContent = count + (count === 1 ? ' detected' : ' detected');
    el.allCountLabel.textContent = count + ' online';

    if (count > 0) {
      var firstPeer = Array.from(state.peers.values())[0];
      var detectedMsg =
        count === 1
          ? '1 device detected · ' + firstPeer.name + (firstPeer.transport === 'p2p' ? ' (P2P Direct)' : ' (Connected)')
          : count + ' devices detected · Ready to transfer';
      el.statusText.textContent = count + (count === 1 ? ' device detected' : ' devices detected');
      el.statusText.className = 'wa-status wa-status--connected';
      el.emptyDevicesHint.hidden = true;
      // IMMEDIATELY hide right-side big QR when any device is detected!
      el.bigQrHero.hidden = true;
      el.detectedBanner.hidden = false;
      el.detectedBannerText.textContent = detectedMsg;
      requestScreenWakeLock();
    } else {
      el.statusText.textContent =
        openRelays > 0
          ? 'Room ' + state.roomId + ' · Ready (' + openRelays + '/' + totalRelays + (state.cfReady ? ' · CF' : '') + ')'
          : 'Connecting signaling...';
      el.statusText.className = 'wa-status';
      el.emptyDevicesHint.hidden = false;
      el.bigQrHero.hidden = false;
      el.detectedBanner.hidden = true;
      releaseScreenWakeLock();
    }

    updateSessionTimerUi();

    el.targetAllBtn.className =
      state.selectedTargetId === null ? 'wa-chat-row wa-chat-row--active' : 'wa-chat-row';

    var query = state.searchQuery.trim().toLowerCase();
    el.devicesList.innerHTML = '';

    state.peers.forEach(function (peer) {
      if (
        query &&
        peer.name.toLowerCase().indexOf(query) === -1 &&
        peer.platform.toLowerCase().indexOf(query) === -1
      ) {
        return;
      }
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        state.selectedTargetId === peer.id ? 'wa-chat-row wa-chat-row--active' : 'wa-chat-row';
      btn.addEventListener('click', function () {
        state.selectedTargetId = peer.id;
        el.appShell.classList.add('wa-shell--chat-open');
        renderSidebarAndHeader();
      });

      var avatar = document.createElement('span');
      avatar.className = 'wa-avatar wa-avatar--device wa-avatar--online';
      avatar.textContent = initials(peer.name);

      var body = document.createElement('span');
      body.className = 'wa-chat-row__body';

      var top = document.createElement('span');
      top.className = 'wa-chat-row__top';
      var nameEl = document.createElement('span');
      nameEl.className = 'wa-chat-row__name';
      nameEl.textContent = peer.name;
      var timeEl = document.createElement('span');
      timeEl.className = 'wa-chat-row__time';
      timeEl.textContent = peer.transport === 'p2p' ? 'P2P' : peer.transport === 'local' ? 'Local' : 'Online';
      top.appendChild(nameEl);
      top.appendChild(timeEl);

      var subEl = document.createElement('span');
      if (isPeerOutdated(peer)) {
        subEl.className = 'wa-chat-row__update';
        subEl.textContent =
          'v' +
          (peer.versionName || '1.0') +
          ' -> Update v' +
          state.latestRelease.versionName +
          (peer.updatePushed ? ' pushed' : ' ready');
      } else {
        var modeLabel =
          peer.transport === 'p2p' ? 'P2P Direct' : peer.transport === 'local' ? 'Local Tab' : 'Connected (Relay)';
        subEl.className = 'wa-chat-row__sub';
        subEl.textContent = peer.platform + (peer.versionName ? ' · v' + peer.versionName : '') + ' · ' + modeLabel;
      }

      body.appendChild(top);
      body.appendChild(subEl);
      btn.appendChild(avatar);
      btn.appendChild(body);
      li.appendChild(btn);
      el.devicesList.appendChild(li);
    });

    if (state.selectedTargetId) {
      var peer = state.peers.get(state.selectedTargetId);
      el.activeAvatar.className = 'wa-avatar wa-avatar--device wa-avatar--online';
      el.activeAvatar.textContent = initials(peer.name);
      el.activeChatTitle.textContent = peer.name;
      el.activeChatSub.textContent =
        peer.platform +
        (peer.versionName ? ' · v' + peer.versionName : '') +
        ' · ' +
        (peer.transport === 'p2p' ? 'P2P Direct' : 'Connected') +
        ' · 1h hold';
      el.pushUpdateBtn.hidden = !isPeerOutdated(peer);
      el.messageInput.placeholder = 'Type a message or caption to send to ' + peer.name + '...';
    } else {
      el.activeAvatar.className = 'wa-avatar wa-avatar--all';
      el.activeAvatar.textContent = 'ALL';
      el.activeChatTitle.textContent = 'All Connected Devices';
      el.activeChatSub.textContent =
        count > 0
          ? count + (count === 1 ? ' device detected' : ' devices detected') + ' · 1h keep-alive active'
          : 'Scan the big QR code below with your Android phone';
      el.pushUpdateBtn.hidden = true;
      el.messageInput.placeholder =
        count > 0
          ? 'Type a message or caption to send along with files...'
          : 'Type a message or pick files — sends as soon as a device connects...';
    }

    renderQueueList();
    renderHistoryList();
  }

  function renderQueueList() {
    var pending = state.queue.filter(function (i) {
      return i.status === 'queued' || i.status === 'sending';
    });
    var totalBytes = pending.reduce(function (sum, i) {
      return sum + i.file.size;
    }, 0);
    el.stagedTray.hidden = pending.length === 0;
    el.queueMeta.textContent =
      pending.length +
      (pending.length === 1 ? ' file selected' : ' files selected') +
      (totalBytes > 0 ? ' · ' + formatBytes(totalBytes) : '');

    var readyCount = state.queue.filter(function (i) {
      return i.status === 'queued';
    }).length;
    var hasMessageText = Boolean(el.messageInput && el.messageInput.value.trim().length > 0);
    el.sendQueueBtn.disabled = (readyCount === 0 && !hasMessageText) || state.peers.size === 0;

    el.queueList.innerHTML = '';
    pending.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'wa-chip';
      var span = document.createElement('span');
      span.className = 'wa-chip__name';
      span.textContent =
        item.file.name +
        (item.status === 'sending' ? ' (' + item.progress + '%)' : ' · ' + formatBytes(item.file.size));
      li.appendChild(span);

      if (item.status === 'queued') {
        var rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'wa-chip__rm';
        rm.textContent = '×';
        rm.setAttribute('aria-label', 'Remove ' + item.file.name);
        rm.addEventListener('click', function () {
          state.queue = state.queue.filter(function (row) {
            return row.id !== item.id;
          });
          renderQueueList();
        });
        li.appendChild(rm);
      }
      el.queueList.appendChild(li);
    });
  }

  function renderHistoryList() {
    var filtered = state.history.filter(function (item) {
      if (state.historyTab === 'messages') {
        if (item.kind !== 'message' && !item.caption) return false;
      } else if (state.historyTab !== 'all' && item.direction !== state.historyTab) {
        return false;
      }
      if (state.selectedTargetId && item.peerId && item.peerId !== state.selectedTargetId) return false;
      return true;
    });

    var completedCount = state.history.filter(function (i) {
      return i.status === 'completed';
    }).length;
    el.dbCountLabel.textContent =
      'Local DB · ' + completedCount + (completedCount === 1 ? ' record' : ' records');
    el.settingsDbText.textContent = completedCount + (completedCount === 1 ? ' saved record' : ' saved records');

    var downloadableCount = state.history.filter(function (i) {
      return i.direction === 'received' && i.blobUrl;
    }).length;
    el.downloadAllBtn.hidden = downloadableCount < 2;

    el.emptyStreamState.hidden = filtered.length > 0 || state.peers.size === 0;
    el.historyList.innerHTML = '';

    var chronological = filtered.slice().reverse();
    chronological.forEach(function (item) {
      var li = document.createElement('li');
      li.className =
        item.direction === 'sent'
          ? 'wa-bubble-row wa-bubble-row--sent'
          : 'wa-bubble-row wa-bubble-row--received';

      var bubble = document.createElement('div');
      bubble.className = item.kind === 'message' ? 'wa-bubble wa-bubble--message' : 'wa-bubble';

      var peerHeader = document.createElement('div');
      peerHeader.className = 'wa-bubble__peer';
      peerHeader.textContent =
        item.direction === 'received'
          ? 'From: ' + (item.peerName || 'Connected Device')
          : 'Sent to: ' + (item.peerName || 'Connected Device');
      bubble.appendChild(peerHeader);

      if (item.kind === 'message') {
        var msgBody = document.createElement('div');
        msgBody.className = 'wa-bubble__msg';
        msgBody.textContent = item.text || item.name || '';
        bubble.appendChild(msgBody);

        var actionsRow = document.createElement('div');
        actionsRow.className = 'wa-bubble__actions-row';
        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'wa-bubble__copy';
        copyBtn.textContent = 'Copy message';
        copyBtn.addEventListener('click', function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(item.text || item.name || '').then(function () {
              showToast('Message copied');
            });
          }
        });
        actionsRow.appendChild(copyBtn);
        bubble.appendChild(actionsRow);
      } else {
        var main = document.createElement('div');
        main.className = 'wa-bubble__main';

        var info = document.createElement('div');
        info.className = 'wa-bubble__info';
        var name = document.createElement('span');
        name.className = 'wa-bubble__name';
        name.textContent = item.name;
        var meta = document.createElement('div');
        meta.className = 'wa-bubble__meta';
        meta.textContent =
          formatBytes(item.size) +
          (item.status === 'completed'
            ? ' · ' + (item.speedMbps || 0).toFixed(2) + ' MB/s'
            : ' · ' + item.progress + '%');
        info.appendChild(name);
        info.appendChild(meta);

        if (item.direction === 'received' && item.savedTo && item.status === 'completed') {
          var saved = document.createElement('div');
          saved.className = 'wa-bubble__saved';
          saved.textContent = 'Saved to ' + item.savedTo;
          info.appendChild(saved);
        }
        main.appendChild(info);

        if (item.direction === 'received' && item.blobUrl) {
          var dl = document.createElement('a');
          dl.className = 'btn btn--cyan btn--sm';
          dl.href = item.blobUrl;
          dl.download = item.name;
          dl.textContent = 'Save Copy';
          main.appendChild(dl);
        }

        bubble.appendChild(main);

        if (item.caption) {
          var cap = document.createElement('div');
          cap.className = 'wa-bubble__caption';
          cap.textContent = item.caption;
          bubble.appendChild(cap);
        }

        if (item.status !== 'completed') {
          var track = document.createElement('div');
          track.className = 'progress-track';
          var fill = document.createElement('div');
          fill.className = 'progress-fill';
          fill.style.width = item.progress + '%';
          track.appendChild(fill);
          bubble.appendChild(track);
        }
      }

      var foot = document.createElement('div');
      foot.className = 'wa-bubble__foot';
      var timeSpan = document.createElement('span');
      timeSpan.textContent = formatTime(item.timestamp);
      var statusSpan = document.createElement('span');
      statusSpan.className = 'wa-bubble__check';
      statusSpan.textContent =
        item.status === 'completed'
          ? item.direction === 'sent'
            ? '✓✓ Sent'
            : item.kind === 'message'
            ? '✓ Received'
            : '✓ Saved in Local DB'
          : 'Transferring...';
      foot.appendChild(timeSpan);
      foot.appendChild(statusSpan);
      bubble.appendChild(foot);

      li.appendChild(bubble);
      el.historyList.appendChild(li);
    });

    if (filtered.length > 0) {
      el.chatStream.scrollTop = el.chatStream.scrollHeight;
    }
  }

  /* ===================== REAL-TIME MESSAGES & FILE TRANSFERS ===================== */
  function registerIncomingMessage(msg, peerId, peerName) {
    var text = String(msg.text || '').trim();
    if (!text) return;
    var msgId = String(msg.id || 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
    if (state.history.some(function (h) { return h.id === msgId; })) return;
    persistOneHourSession(state.roomId, true);
    var senderName = (msg.senderName && String(msg.senderName).trim()) || peerName || 'Connected Device';
    var rec = {
      id: msgId,
      kind: 'message',
      name: text.slice(0, 60),
      text: text,
      size: text.length,
      direction: 'received',
      peerId: peerId,
      peerName: senderName,
      savedTo: 'Local DB',
      speedMbps: 0,
      progress: 100,
      status: 'completed',
      timestamp: Number(msg.timestamp) || Date.now(),
      blobUrl: null,
    };
    state.history.unshift(rec);
    dbPutTransfer(rec);
    renderHistoryList();
    showRealtimePopup({
      peerId: peerId,
      senderName: senderName,
      kindLabel: 'New Message',
      body: text,
    });
  }

  function sendChatMessage(text, overrideTargetId, attachedFiles) {
    var cleaned = String(text || '').trim();
    if (!cleaned || state.peers.size === 0) return;
    persistOneHourSession(state.roomId, true);

    var targetId = overrideTargetId !== undefined ? overrideTargetId : state.selectedTargetId;
    var selectedPeer = targetId ? state.peers.get(targetId) : null;
    var targets = selectedPeer ? [selectedPeer] : Array.from(state.peers.values());
    var targetName = selectedPeer ? selectedPeer.name : 'All Connected (' + state.peers.size + ')';
    var msgId = 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    var ts = Date.now();

    targets.forEach(function (p) {
      if (p.transport === 'local') {
        state.bc && state.bc.postMessage({
          type: 'chat-msg',
          id: msgId,
          from: localClientId,
          target: p.id,
          senderName: state.deviceName,
          text: cleaned,
          attachedFiles: attachedFiles || [],
          timestamp: ts,
        });
      } else {
        var rtc = state.rtcSessions.get(p.id);
        if (rtc && rtc.dc && rtc.dc.readyState === 'open') {
          try {
            rtc.dc.send(JSON.stringify({
              t: 'chat-msg',
              id: msgId,
              senderName: state.deviceName,
              text: cleaned,
              attachedFiles: attachedFiles || [],
              timestamp: ts,
            }));
          } catch (e) {}
        }
        publishSignal({
          type: 'chat-msg',
          id: msgId,
          target: p.id,
          senderName: state.deviceName,
          text: cleaned,
          attachedFiles: attachedFiles || [],
          timestamp: ts,
        }, true, false);
      }
    });

    var rec = {
      id: msgId,
      kind: 'message',
      name: cleaned.slice(0, 60),
      text: cleaned,
      size: cleaned.length,
      direction: 'sent',
      peerId: selectedPeer ? selectedPeer.id : null,
      peerName: targetName,
      savedTo: 'Sent',
      speedMbps: 0,
      progress: 100,
      status: 'completed',
      timestamp: ts,
      blobUrl: null,
    };
    state.history.unshift(rec);
    dbPutTransfer(rec);
    renderHistoryList();
  }

  function registerIncomingFileMeta(meta, peerId, peerName) {
    if (!meta || !meta.id) return;
    persistOneHourSession(state.roomId, true);
    var senderName = (meta.senderName && String(meta.senderName).trim()) || peerName || 'Connected Device';
    var caption = meta.caption ? String(meta.caption).trim() : '';
    state.incomingBuffers.set(meta.id, {
      chunks: [],
      name: meta.name || 'file',
      size: Number(meta.size) || 0,
      mime: meta.mime || 'application/octet-stream',
      caption: caption,
      received: 0,
      startedAt: performance.now(),
    });
    state.history.unshift({
      id: meta.id,
      kind: 'file',
      name: meta.name || 'file',
      caption: caption,
      size: Number(meta.size) || 0,
      direction: 'received',
      peerId: peerId,
      peerName: senderName,
      savedTo: state.outputDirHandle ? 'Folder: ' + state.outputDirHandle.name : 'Auto Downloads',
      speedMbps: 0,
      progress: 0,
      status: 'receiving',
      timestamp: Date.now(),
      blobUrl: null,
    });
    renderHistoryList();
  }

  function registerIncomingFileChunk(id, chunkData) {
    var bucket = state.incomingBuffers.get(id);
    if (!bucket) return;
    var bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData);
    bucket.chunks.push(bytes);
    bucket.received += bytes.byteLength;
    var elapsed = Math.max((performance.now() - bucket.startedAt) / 1000, 0.05);
    var speed = bucket.received / (1024 * 1024) / elapsed;
    el.speedLabel.textContent = speed.toFixed(2) + ' MB/s';
    var pct = bucket.size > 0 ? Math.min(100, Math.round((bucket.received / bucket.size) * 100)) : 100;
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === id) {
        state.history[i].progress = pct;
        state.history[i].speedMbps = speed;
      }
    }
    renderHistoryList();
  }

  async function registerIncomingFileDone(id) {
    var bucket = state.incomingBuffers.get(id);
    if (!bucket) return;
    var blob = new Blob(bucket.chunks, { type: bucket.mime });
    var url = URL.createObjectURL(blob);
    state.incomingBuffers.delete(id);

    var savedTo = await saveBlobToPcDestination(blob, url, bucket.name);
    var completedItem = null;
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === id) {
        state.history[i].progress = 100;
        state.history[i].status = 'completed';
        state.history[i].blobUrl = url;
        state.history[i].savedTo = savedTo;
        completedItem = state.history[i];
        break;
      }
    }
    if (completedItem) {
      await dbPutTransfer(completedItem);
      showRealtimePopup({
        peerId: completedItem.peerId,
        senderName: completedItem.peerName,
        kindLabel: 'File Received · ' + formatBytes(completedItem.size),
        body:
          completedItem.name +
          (completedItem.caption ? '\n"' + completedItem.caption + '"' : '') +
          '\nSaved to ' + savedTo,
      });
    }
    renderHistoryList();
  }

  function enqueueFiles(fileList) {
    var files = Array.from(fileList || []);
    files.forEach(function (file) {
      state.queue.push({
        id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        file: file,
        status: 'queued',
        progress: 0,
        speedMbps: 0,
      });
    });
    renderQueueList();
  }

  function waitForDcDrain(dc) {
    if (dc.bufferedAmount < 512 * 1024) return Promise.resolve();
    return new Promise(function (resolve) {
      function check() {
        if (dc.readyState !== 'open' || dc.bufferedAmount < 256 * 1024) resolve();
        else setTimeout(check, 12);
      }
      check();
    });
  }

  async function sendQueuedFiles() {
    if (state.peers.size === 0) return;
    persistOneHourSession(state.roomId, true);

    var captionText = el.messageInput ? el.messageInput.value.trim() : '';
    var pending = state.queue.filter(function (item) {
      return item.status === 'queued';
    });

    if (pending.length === 0) {
      if (captionText) {
        sendChatMessage(captionText, undefined, []);
        el.messageInput.value = '';
        renderQueueList();
      }
      return;
    }

    if (el.messageInput) el.messageInput.value = '';
    var selectedPeer = state.selectedTargetId ? state.peers.get(state.selectedTargetId) : null;
    var targets = selectedPeer ? [selectedPeer] : Array.from(state.peers.values());
    var targetName = selectedPeer ? selectedPeer.name : 'All Connected (' + state.peers.size + ')';
    var targetPeerId = selectedPeer ? selectedPeer.id : null;

    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      item.status = 'sending';
      renderQueueList();

      var itemCaption = i === 0 ? captionText : '';
      var metaPayload = {
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        mime: item.file.type || 'application/octet-stream',
        senderName: state.deviceName,
        caption: itemCaption,
      };

      var p2pTargets = [];
      var localTargets = [];
      var relayTargets = [];

      targets.forEach(function (p) {
        if (p.transport === 'local') localTargets.push(p);
        else {
          var rtc = state.rtcSessions.get(p.id);
          if (rtc && rtc.dc && rtc.dc.readyState === 'open') p2pTargets.push(p);
          else relayTargets.push(p);
        }
      });

      p2pTargets.forEach(function (p) {
        var dc = state.rtcSessions.get(p.id).dc;
        if (dc && dc.readyState === 'open') dc.send(JSON.stringify({ t: 'file-meta', meta: metaPayload }));
      });
      localTargets.forEach(function (p) {
        state.bc && state.bc.postMessage({ type: 'file-meta', from: localClientId, target: p.id, meta: metaPayload });
      });
      relayTargets.forEach(function (p) {
        publishSignal({ type: 'file-meta', target: p.id, meta: metaPayload });
      });

      var hasWsRelay =
        state.cfReady ||
        state.brokers.some(function (b) {
          return b.ready;
        });
      var useHttpsChunkFallback = relayTargets.length > 0 && !hasWsRelay;
      var chunkSize = useHttpsChunkFallback
        ? 2048
        : state.cfReady && relayTargets.length > 0
          ? 48 * 1024
          : relayTargets.length > 0
            ? 24 * 1024
            : 64 * 1024;
      var startedAt = performance.now();
      var offset = 0;
      while (offset < item.file.size) {
        var buf = await item.file.slice(offset, offset + chunkSize).arrayBuffer();
        var chunk = new Uint8Array(buf);

        if (p2pTargets.length > 0) {
          var packed = packBinaryChunk(item.id, chunk);
          for (var j = 0; j < p2pTargets.length; j++) {
            var dc = state.rtcSessions.get(p2pTargets[j].id).dc;
            if (dc && dc.readyState === 'open') {
              await waitForDcDrain(dc);
              dc.send(packed);
            }
          }
        }
        if (localTargets.length > 0 && state.bc) {
          localTargets.forEach(function (p) {
            state.bc.postMessage({ type: 'file-chunk', from: localClientId, target: p.id, id: item.id, chunk: chunk });
          });
        }
        if (relayTargets.length > 0) {
          var b64 = bytesToBase64(chunk);
          relayTargets.forEach(function (p) {
            publishSignal({ type: 'file-chunk', target: p.id, id: item.id, b64: b64 }, useHttpsChunkFallback);
          });
          await new Promise(function (r) {
            setTimeout(r, useHttpsChunkFallback ? 45 : state.cfReady ? 8 : 18);
          });
        }

        offset += chunk.byteLength;
        var elapsed = Math.max((performance.now() - startedAt) / 1000, 0.05);
        item.speedMbps = offset / (1024 * 1024) / elapsed;
        item.progress = Math.min(100, Math.round((offset / item.file.size) * 100));
        el.speedLabel.textContent = item.speedMbps.toFixed(2) + ' MB/s';
        renderQueueList();
      }

      for (var k = 0; k < p2pTargets.length; k++) {
        var dcDone = state.rtcSessions.get(p2pTargets[k].id).dc;
        if (dcDone && dcDone.readyState === 'open') {
          await waitForDcDrain(dcDone);
          dcDone.send(JSON.stringify({ t: 'file-done', id: item.id }));
        }
      }
      localTargets.forEach(function (p) {
        state.bc && state.bc.postMessage({ type: 'file-done', from: localClientId, target: p.id, id: item.id });
      });
      relayTargets.forEach(function (p) {
        publishSignal({ type: 'file-done', target: p.id, id: item.id });
      });

      item.status = 'completed';
      item.progress = 100;

      var sentRecord = {
        id: item.id,
        kind: 'file',
        name: item.file.name,
        caption: itemCaption,
        size: item.file.size,
        direction: 'sent',
        peerId: targetPeerId,
        peerName: targetName,
        savedTo: 'Sent',
        speedMbps: item.speedMbps,
        progress: 100,
        status: 'completed',
        timestamp: Date.now(),
        blobUrl: null,
      };
      state.history.unshift(sentRecord);
      await dbPutTransfer(sentRecord);
      renderQueueList();
      renderHistoryList();
    }

    state.queue = state.queue.filter(function (row) {
      return row.status !== 'completed';
    });
    renderQueueList();
    showToast(captionText ? 'Files + message sent to ' + targetName : 'Files sent to ' + targetName);
  }

  /* ===================== ROOM & SETTINGS LIFECYCLE ===================== */
  function setRoom(roomId, resetSessionClock) {
    state.roomId = roomId;
    el.roomCode.textContent = roomId;
    el.heroRoomCode.textContent = roomId;
    persistOneHourSession(roomId, Boolean(resetSessionClock));

    try {
      var cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.set('room', roomId);
      window.history.replaceState({}, '', cleanUrl.toString());
    } catch (e) {}

    drawAllQrCanvases(buildQrScanUrl(roomId));
    var deferredForAndroidApp = handleAndroidHandoff(roomId);
    if (!deferredForAndroidApp) {
      connectRoomBridge(roomId);
    }
  }

  function copyPairingLink() {
    var link = buildCleanPairingUrl(state.roomId);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () {
        showToast('Pairing link copied');
      });
    }
  }

  function setSettingsOpen(open) {
    el.settingsBackdrop.hidden = !open;
  }

  async function init() {
    el.deviceNameInput.value = state.deviceName;
    el.apkLink.href = getEffectiveApkDownloadUrl();
    el.apkVersionLabel.textContent = 'v' + state.latestRelease.versionName;
    updateGitHubRepoUi();

    await openLocalDb();
    await migrateLegacyLocalStorageHistory();
    state.history = await dbGetAllTransfers();
    var savedFolderHandle = await dbLoadSetting('outputDirHandle');
    if (savedFolderHandle) state.outputDirHandle = savedFolderHandle;
    updateOutputFolderUi();
    fetchLatestReleaseInfo();

    el.openSettingsBtn.addEventListener('click', function () {
      setSettingsOpen(true);
    });
    el.androidPairWebBtn.addEventListener('click', function () {
      state.androidPairDeferred = false;
      el.androidPairOverlay.hidden = true;
      connectRoomBridge(state.roomId);
    });
    el.headerSettingsBtn.addEventListener('click', function () {
      setSettingsOpen(true);
    });
    el.closeSettingsBtn.addEventListener('click', function () {
      setSettingsOpen(false);
    });
    el.settingsBackdrop.addEventListener('click', function (e) {
      if (e.target === el.settingsBackdrop) setSettingsOpen(false);
    });

    el.deviceNameForm.addEventListener('submit', function (e) {
      e.preventDefault();
      saveDeviceName(el.deviceNameInput.value);
    });

    el.toggleQrBtn.addEventListener('click', function () {
      el.qrPanel.hidden = !el.qrPanel.hidden;
      el.toggleQrBtn.classList.toggle('icon-btn--active', !el.qrPanel.hidden);
    });

    el.regenerateBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8), true);
      showToast('New QR room generated');
    });
    el.heroNewQrBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8), true);
      showToast('New QR room generated');
    });
    el.settingsNewRoomBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8), true);
      setSettingsOpen(false);
      showToast('New QR room generated');
    });
    el.joinRoomForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var cleaned = sanitizeRoomCode(el.joinRoomInput.value);
      if (cleaned.length < 4) {
        showToast('Enter at least 4 characters for the room code');
        return;
      }
      el.joinRoomInput.value = '';
      setRoom(cleaned, true);
      setSettingsOpen(false);
      showToast('Joined room ' + cleaned);
    });
    el.settingsReconnectBtn.addEventListener('click', function () {
      if (state.cfRelayUrl && (!state.cfWs || state.cfWs.readyState >= 2)) {
        openCloudflareRelay();
      }
      if (!state.ntfySource || state.ntfySource.readyState === 2) {
        connectNtfySse();
      }
      for (var i = 0; i < state.brokers.length; i++) {
        if (!state.brokers[i].ready) openBroker(state.brokers[i]);
      }
      announceHello(null);
      showToast('Reconnecting signaling & P2P...');
    });

    if (el.cfRelayForm) {
      el.cfRelayForm.addEventListener('submit', function (e) {
        e.preventDefault();
        saveCfRelayUrl(el.cfRelayInput ? el.cfRelayInput.value : '', false);
      });
    }
    if (el.cfRelayClearBtn) {
      el.cfRelayClearBtn.addEventListener('click', function () {
        saveCfRelayUrl('', false);
      });
    }
    if (el.githubRepoForm) {
      el.githubRepoForm.addEventListener('submit', function (e) {
        e.preventDefault();
        saveManualGitHubRepo(el.githubRepoInput ? el.githubRepoInput.value : '', false);
      });
    }
    if (el.githubRepoClearBtn) {
      el.githubRepoClearBtn.addEventListener('click', function () {
        saveManualGitHubRepo('', false);
      });
    }
    if (el.apkConfigOpenBtn) {
      el.apkConfigOpenBtn.addEventListener('click', function () {
        setSettingsOpen(true);
        setTimeout(function () {
          el.githubRepoInput && el.githubRepoInput.focus();
        }, 80);
      });
    }
    if (el.androidPairRepoForm) {
      el.androidPairRepoForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var raw = el.androidPairRepoInput ? el.androidPairRepoInput.value : '';
        var parsed = parseRepoSlug(raw);
        if (!parsed || isPlaceholderRepo(parsed)) {
          showToast('Enter a valid GitHub repo like username/repo');
          return;
        }
        saveManualGitHubRepo(parsed.user + '/' + parsed.repo, false);
      });
    }
    function guardApkDownloadClick(e) {
      if (isPlaceholderRepo(detectGitHubRepo())) {
        e.preventDefault();
        if (el.androidPairOverlay && !el.androidPairOverlay.hidden && el.androidPairRepoInput) {
          el.androidPairRepoInput.focus();
          showToast('Enter your GitHub repo (owner/repo) above to download the APK');
        } else {
          setSettingsOpen(true);
          setTimeout(function () {
            el.githubRepoInput && el.githubRepoInput.focus();
          }, 80);
          showToast('Link your GitHub Actions repo (owner/repo) in Settings to download the APK');
        }
      }
    }
    if (el.apkLink) el.apkLink.addEventListener('click', guardApkDownloadClick);
    if (el.androidDirectApkBtn) el.androidDirectApkBtn.addEventListener('click', guardApkDownloadClick);
    if (el.androidPairApkBtn) el.androidPairApkBtn.addEventListener('click', guardApkDownloadClick);

    el.copyLinkBtn.addEventListener('click', copyPairingLink);
    el.heroCopyBtn.addEventListener('click', copyPairingLink);

    el.chooseFolderBtn.addEventListener('click', chooseOutputFolder);
    el.settingsChooseFolderBtn.addEventListener('click', chooseOutputFolder);
    el.settingsResetFolderBtn.addEventListener('click', resetToAutoDownloads);

    el.deviceSearchInput.addEventListener('input', function () {
      state.searchQuery = el.deviceSearchInput.value || '';
      renderSidebarAndHeader();
    });

    el.targetAllBtn.addEventListener('click', function () {
      state.selectedTargetId = null;
      el.appShell.classList.add('wa-shell--chat-open');
      renderSidebarAndHeader();
    });

    el.mobileBackBtn.addEventListener('click', function () {
      el.appShell.classList.remove('wa-shell--chat-open');
    });

    el.pushUpdateBtn.addEventListener('click', function () {
      if (!state.selectedTargetId) return;
      var peer = state.peers.get(state.selectedTargetId);
      if (peer) pushUpdateToPeer(peer, false);
    });

    el.attachFileBtn.addEventListener('click', function () {
      el.fileInput.click();
    });
    el.attachMediaBtn.addEventListener('click', function () {
      el.mediaInput.click();
    });
    el.messageInput.addEventListener('input', renderQueueList);
    el.messageInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendQueuedFiles();
      }
    });
    el.fileInput.addEventListener('change', function () {
      enqueueFiles(el.fileInput.files);
      el.fileInput.value = '';
    });
    el.mediaInput.addEventListener('change', function () {
      enqueueFiles(el.mediaInput.files);
      el.mediaInput.value = '';
    });

    var dragDepth = 0;
    el.dropPane.addEventListener('dragenter', function (e) {
      e.preventDefault();
      dragDepth++;
      el.dropOverlay.hidden = false;
    });
    el.dropPane.addEventListener('dragover', function (e) {
      e.preventDefault();
    });
    el.dropPane.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) el.dropOverlay.hidden = true;
    });
    el.dropPane.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      el.dropOverlay.hidden = true;
      enqueueFiles(e.dataTransfer && e.dataTransfer.files);
    });

    el.clearQueueBtn.addEventListener('click', function () {
      state.queue = state.queue.filter(function (i) {
        return i.status === 'sending';
      });
      renderQueueList();
    });

    el.sendQueueBtn.addEventListener('click', sendQueuedFiles);

    el.downloadAllBtn.addEventListener('click', function () {
      state.history.forEach(function (item) {
        if (item.direction === 'received' && item.blobUrl) {
          triggerAutoBrowserDownload(item.blobUrl, item.name);
        }
      });
    });

    el.clearHistoryBtn.addEventListener('click', async function () {
      state.history = state.history.filter(function (i) {
        return i.status !== 'completed';
      });
      await dbClearTransfers();
      renderHistoryList();
      showToast('Local DB history cleared');
    });

    document.querySelectorAll('[data-history-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.historyTab = btn.getAttribute('data-history-tab') || 'all';
        document.querySelectorAll('[data-history-tab]').forEach(function (b) {
          b.className =
            b.getAttribute('data-history-tab') === state.historyTab ? 'tab-btn tab-btn--active' : 'tab-btn';
        });
        renderHistoryList();
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        announceHello(null);
        requestScreenWakeLock();
      }
    });
    // PWA Service Worker + Install Prompt + Offline Mode + Desktop Popups + Offline LAN
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      updatePwaInstallUi();
    });
    window.addEventListener('appinstalled', function () {
      state.deferredInstallPrompt = null;
      updatePwaInstallUi();
      showToast('LANBridge installed on this PC!');
    });
    el.installPwaBtn.addEventListener('click', triggerPwaInstall);
    el.settingsInstallPwaBtn.addEventListener('click', triggerPwaInstall);
    el.offlineOpenSettingsBtn.addEventListener('click', function () {
      setSettingsOpen(true);
      setTimeout(function () {
        el.offlineLanInput && el.offlineLanInput.focus();
      }, 80);
    });
    el.settingsSoundToggle.textContent = state.soundEnabled ? 'Sound: ON' : 'Sound: OFF';
    el.settingsSoundToggle.addEventListener('click', function () {
      state.soundEnabled = !state.soundEnabled;
      try {
        localStorage.setItem('lanbridge_popup_sound', state.soundEnabled ? 'on' : 'off');
      } catch (e) {}
      el.settingsSoundToggle.textContent = state.soundEnabled ? 'Sound: ON' : 'Sound: OFF';
      if (state.soundEnabled) playNotificationChime();
    });
    el.settingsDesktopNotifBtn.addEventListener('click', function () {
      if (typeof Notification === 'undefined') return;
      Notification.requestPermission().then(function () {
        updateDesktopNotifUi();
        if (Notification.permission === 'granted') {
          showToast('Desktop popup notifications enabled!');
        }
      });
    });
    if (state.savedLanHost) {
      el.offlineLanInput.value = state.savedLanHost;
    }
    el.offlineLanForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var raw = el.offlineLanInput.value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      if (!raw) {
        showToast('Enter the Phone Wi-Fi IP shown in the Android app (e.g. 192.168.1.24:8765)');
        return;
      }
      var hostWithPort = raw.indexOf(':') === -1 ? raw + ':8765' : raw;
      try {
        localStorage.setItem('lanbridge_offline_lan_host', hostWithPort);
      } catch (err) {}
      window.location.href = 'http://' + hostWithPort + '/';
    });

    updatePwaInstallUi();
    updateDesktopNotifUi();
    updateOnlineOfflineUi();
    updateCfRelayUi();
    window.addEventListener('offline', updateOnlineOfflineUi);

    window.addEventListener('online', function () {
      updateOnlineOfflineUi();
      if (state.cfRelayUrl && (!state.cfWs || state.cfWs.readyState >= 2)) {
        openCloudflareRelay();
      }
      if (!state.ntfySource || state.ntfySource.readyState === 2) {
        connectNtfySse();
      }
      for (var i = 0; i < state.brokers.length; i++) {
        if (!state.brokers[i].ready) openBroker(state.brokers[i]);
      }
      announceHello(null);
    });
    window.addEventListener('beforeunload', function () {
      clearRetainedPresence();
      publishSignal({ type: 'leave' });
      if (state.bc) {
        try {
          state.bc.postMessage({ type: 'leave', from: localClientId });
        } catch (e) {}
      }
    });

    state.sessionClockTimer = setInterval(updateSessionTimerUi, 30000);

    // Wait briefly for same-origin Cloudflare Worker /api/health & repo-config.json before drawing initial QR / Android handoff
    await probeSameOriginCloudflareWorker();

    var fromUrl = sanitizeRoomCode(new URLSearchParams(window.location.search).get('room'));
    var savedSession = loadValidSavedSession();
    var initialRoom =
      fromUrl.length >= 4 ? fromUrl : savedSession ? savedSession.roomId : generateRoomCode(8);

    setRoom(initialRoom, false);
    renderHistoryList();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
