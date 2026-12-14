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

  var MQTT_CHUNK_BYTES = 16 * 1024;
  var P2P_CHUNK_BYTES = 64 * 1024;
  var HTTPS_FALLBACK_CHUNK_BYTES = 2048;
  var WINDOW_CHUNKS = 16;
  var MAX_WS_BUFFERED_BYTES = 256 * 1024;
  var MAX_RECOVERY_ROUNDS = 6;
  var INCOMING_IDLE_TIMEOUT_MS = 28000;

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
    heroMenuBtn: document.getElementById('heroMenuBtn'),
    sessionMenuDropdown: document.getElementById('sessionMenuDropdown'),
    menuRoomCode: document.getElementById('menuRoomCode'),
    menuToggleQrBtn: document.getElementById('menuToggleQrBtn'),
    menuCopyLinkBtn: document.getElementById('menuCopyLinkBtn'),
    menuNewSessionBtn: document.getElementById('menuNewSessionBtn'),
    menuOpenSettingsBtn: document.getElementById('menuOpenSettingsBtn'),
    apkLink: document.getElementById('apkLink'),
    apkVersionLabel: document.getElementById('apkVersionLabel'),
    githubRepoForm: document.getElementById('githubRepoForm'),
    githubRepoInput: document.getElementById('githubRepoInput'),
    deviceNameForm: document.getElementById('deviceNameForm'),
    deviceNameInput: document.getElementById('deviceNameInput'),
    androidHandoff: document.getElementById('androidHandoff'),
    androidIntentBtn: document.getElementById('androidIntentBtn'),
    androidDirectApkBtn: document.getElementById('androidDirectApkBtn'),
    androidPairOverlay: document.getElementById('androidPairOverlay'),
    androidPairStatus: document.getElementById('androidPairStatus'),
    androidPairRoomCode: document.getElementById('androidPairRoomCode'),
    androidPairOpenAppBtn: document.getElementById('androidPairOpenAppBtn'),
    androidPairApkBtn: document.getElementById('androidPairApkBtn'),
    androidPairApkVersion: document.getElementById('androidPairApkVersion'),
    androidPairRepoForm: document.getElementById('androidPairRepoForm'),
    androidPairRepoInput: document.getElementById('androidPairRepoInput'),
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
    settingsPopupStatus: document.getElementById('settingsPopupStatus'),
    settingsDesktopNotifBtn: document.getElementById('settingsDesktopNotifBtn'),
    settingsSoundToggle: document.getElementById('settingsSoundToggle'),
    settingsPwaStatus: document.getElementById('settingsPwaStatus'),
    settingsInstallPwaBtn: document.getElementById('settingsInstallPwaBtn'),
    offlineLanForm: document.getElementById('offlineLanForm'),
    offlineLanInput: document.getElementById('offlineLanInput'),
    realtimePopupStack: document.getElementById('realtimePopupStack'),
    fileModalBackdrop: document.getElementById('fileModalBackdrop'),
    fileModalTitle: document.getElementById('fileModalTitle'),
    fileModalMeta: document.getElementById('fileModalMeta'),
    fileModalBody: document.getElementById('fileModalBody'),
    fileModalResendBtn: document.getElementById('fileModalResendBtn'),
    fileModalDownloadBtn: document.getElementById('fileModalDownloadBtn'),
    closeFileModalBtn: document.getElementById('closeFileModalBtn'),
    fileModalCloseFootBtn: document.getElementById('fileModalCloseFootBtn'),
    resendFileInput: document.getElementById('resendFileInput'),
    replyPreviewBar: document.getElementById('replyPreviewBar'),
    replyPreviewSender: document.getElementById('replyPreviewSender'),
    replyPreviewText: document.getElementById('replyPreviewText'),
    cancelReplyBtn: document.getElementById('cancelReplyBtn'),
    forwardModalBackdrop: document.getElementById('forwardModalBackdrop'),
    closeForwardModalBtn: document.getElementById('closeForwardModalBtn'),
    forwardModalPreview: document.getElementById('forwardModalPreview'),
    forwardTargetList: document.getElementById('forwardTargetList'),
    renameModalBackdrop: document.getElementById('renameModalBackdrop'),
    renameModalForm: document.getElementById('renameModalForm'),
    renameModalTitle: document.getElementById('renameModalTitle'),
    renameModalLabel: document.getElementById('renameModalLabel'),
    renameModalInput: document.getElementById('renameModalInput'),
    closeRenameModalBtn: document.getElementById('closeRenameModalBtn'),
    cancelRenameModalBtn: document.getElementById('cancelRenameModalBtn'),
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
    configuredGitHubRepo: null,
    latestRelease: {
      versionCode: DEFAULT_LATEST_VERSION.versionCode,
      versionName: DEFAULT_LATEST_VERSION.versionName,
      apkUrl: getApkDownloadUrl(),
    },
    db: null,
    outputDirHandle: null,
    brokers: [],
    ntfySource: null,
    ntfyReady: false,
    lastNtfyHelloAt: 0,
    androidPairDeferred: false,
    userChoseMobileWeb: false,
    androidHandoffAttemptedRoom: null,
    androidFallbackTimers: [],
    autoApkDownloadTriggered: false,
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
    incomingSessions: new Map(),
    outgoingTransfers: new Map(),
    outgoingTargets: new Map(),
    cancelledTransfers: new Set(),
    fileStore: new Map(),
    preferredBrokerIndex: 0,
    activeOutgoingCount: 0,
    activeFileModalRecord: null,
    resendPickerContext: null,
    openMenuId: null,
    replyingTo: null,
    forwardModalRecord: null,
    renameModalRecord: null,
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

  function isChatWindowOpen(peerId) {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return false;
    if (el.settingsBackdrop && !el.settingsBackdrop.hidden) return false;
    if (state.peers.size === 0) return false;
    var chatPaneVisible =
      window.innerWidth > 860 ||
      Boolean(el.appShell && el.appShell.classList.contains('wa-shell--chat-open'));
    if (!chatPaneVisible) return false;
    return state.selectedTargetId === null || !peerId || state.selectedTargetId === peerId;
  }

  function showRealtimePopup(opts) {
    if (!el.realtimePopupStack) return;
    // Requirement #2: Suppress floating popups & desktop alerts when chat window is already open
    if (isChatWindowOpen(opts && opts.peerId)) return;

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

  /* ===================== SINGLE PERSISTENT SESSION ===================== */
  function loadValidSavedSession() {
    try {
      var raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.roomId && sanitizeRoomCode(parsed.roomId).length >= 4) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function persistOneHourSession(roomId) {
    var now = Date.now();
    var existing = loadValidSavedSession();
    state.sessionExpiresAt = Number.MAX_SAFE_INTEGER;
    try {
      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          roomId: roomId,
          startedAt: existing && existing.roomId === roomId ? existing.startedAt : now,
          updatedAt: now,
          persistent: true,
        })
      );
    } catch (e) {}
    updateSessionTimerUi();
  }

  function getOpenRelayCount() {
    var openMqtt = state.brokers.filter(function (b) {
      return b.ready;
    }).length;
    return openMqtt + (state.ntfyReady ? 1 : 0);
  }

  function updateSessionTimerUi() {
    var openRelays = getOpenRelayCount();
    var totalRelays = MQTT_BROKERS.length + 1;

    el.settingsConnectionText.textContent =
      'Session ' +
      state.roomId +
      ' · ' +
      openRelays +
      '/' +
      totalRelays +
      ' relays · ' +
      state.peers.size +
      ' online · Always-On';

    if (el.menuRoomCode && state.roomId) {
      el.menuRoomCode.textContent = state.roomId;
    }

    if (state.peers.size === 0) {
      el.sessionTimerBadge.hidden = true;
      return;
    }
    el.sessionTimerBadge.textContent = 'Always-On';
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
          text: record.text || undefined,
          caption: record.caption || undefined,
          mime: record.mime || undefined,
          size: record.size,
          direction: record.direction,
          peerId: record.peerId || null,
          peerName: record.peerName || 'Connected Device',
          savedTo: record.savedTo || 'Auto Downloads',
          speedMbps: Number(record.speedMbps) || 0,
          progress: record.status === 'failed' ? Number(record.progress) || 0 : 100,
          status: record.status === 'failed' ? 'failed' : 'completed',
          errorMessage: record.errorMessage || undefined,
          replyToSender: record.replyToSender || undefined,
          replyToText: record.replyToText || undefined,
          forwarded: record.forwarded ? true : undefined,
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

  function dbDeleteTransfer(id) {
    if (!state.db || !id) return Promise.resolve();
    return new Promise(function (resolve) {
      try {
        var tx = state.db.transaction('transfers', 'readwrite');
        tx.objectStore('transfers').delete(id);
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
  function parseGitHubRepoSpec(raw) {
    if (!raw) return null;
    var cleaned = String(raw).trim();
    if (!cleaned) return null;
    var urlMatch = cleaned.match(/github\.com[:/]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i);
    if (urlMatch) {
      cleaned = urlMatch[1].trim() + '/' + urlMatch[2].trim();
    }
    var parts = cleaned.split('/');
    if (parts.length !== 2) return null;
    var user = parts[0].trim();
    var repo = parts[1].replace(/\.git$/i, '').trim();
    if (!user || !repo) return null;
    if (user.toLowerCase() === FALLBACK_GITHUB_USER && repo.toLowerCase() === FALLBACK_GITHUB_REPO) {
      return null;
    }
    return { user: user, repo: repo };
  }

  function saveConfiguredGitHubRepo(spec) {
    if (!spec) return;
    state.configuredGitHubRepo = spec;
    try {
      localStorage.setItem(GITHUB_REPO_STORAGE_KEY, spec.user + '/' + spec.repo);
    } catch (e) {}
  }

  function detectGitHubRepo() {
    var ghParam = parseGitHubRepoSpec(new URLSearchParams(window.location.search).get('gh'));
    if (ghParam) {
      saveConfiguredGitHubRepo(ghParam);
      return ghParam;
    }
    var host = window.location.hostname;
    var path = window.location.pathname;
    if (host.endsWith('.github.io')) {
      var user = host.replace('.github.io', '').trim();
      var segments = path.split('/').filter(Boolean);
      var repo = segments[0] || FALLBACK_GITHUB_REPO;
      if (user && repo) return { user: user, repo: repo };
    }
    var metaEl = document.querySelector('meta[name="lanbridge-github-repo"]');
    var fromMeta = parseGitHubRepoSpec(metaEl && metaEl.getAttribute('content'));
    if (fromMeta) return fromMeta;
    if (state.configuredGitHubRepo) return state.configuredGitHubRepo;
    try {
      var fromStorage = parseGitHubRepoSpec(localStorage.getItem(GITHUB_REPO_STORAGE_KEY));
      if (fromStorage) return fromStorage;
    } catch (e) {}
    return { user: FALLBACK_GITHUB_USER, repo: FALLBACK_GITHUB_REPO };
  }

  function getBrowserApkDownloadUrl() {
    return state.latestRelease.apkUrl || getApkDownloadUrl();
  }

  function syncApkAndQrLinks() {
    var repo = detectGitHubRepo();
    var isFallback = isFallbackGitHubRepo(repo);
    var apkUrl = state.latestRelease.apkUrl || getApkDownloadUrl();
    if (apkUrl.indexOf('/' + FALLBACK_GITHUB_USER + '/' + FALLBACK_GITHUB_REPO + '/') !== -1) {
      apkUrl = getApkDownloadUrl();
      state.latestRelease.apkUrl = apkUrl;
    }
    var browserApkUrl = getBrowserApkDownloadUrl();
    if (el.apkLink) el.apkLink.href = browserApkUrl;
    if (el.androidDirectApkBtn) el.androidDirectApkBtn.href = browserApkUrl;
    if (el.androidPairApkBtn) el.androidPairApkBtn.href = browserApkUrl;
    if (el.githubRepoInput) {
      el.githubRepoInput.value = isFallback ? '' : repo.user + '/' + repo.repo;
    }
    if (el.androidPairRepoForm) {
      el.androidPairRepoForm.hidden = !isFallback;
    }
    if (state.roomId) {
      drawAllQrCanvases(buildQrScanUrl(state.roomId));
      var updatedIntent = buildAndroidIntentUri(state.roomId);
      if (el.androidIntentBtn) el.androidIntentBtn.href = updatedIntent;
      if (el.androidPairOpenAppBtn) el.androidPairOpenAppBtn.href = updatedIntent;
    }
  }

  function isFallbackGitHubRepo(repo) {
    var r = repo || detectGitHubRepo();
    return r.user === FALLBACK_GITHUB_USER && r.repo === FALLBACK_GITHUB_REPO;
  }

  function loadReleaseConfigOnly() {
    return fetch('./release-config.json', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (cfg) {
        var parsed = parseGitHubRepoSpec(cfg && (cfg.githubRepo || cfg.apkUrl));
        if (parsed) {
          saveConfiguredGitHubRepo(parsed);
          state.latestRelease.apkUrl =
            'https://github.com/' + parsed.user + '/' + parsed.repo + '/releases/latest/download/app-release.apk';
          syncApkAndQrLinks();
        }
      })
      .catch(function () {});
  }

  function loadReleaseConfigAndFetchLatest() {
    return loadReleaseConfigOnly().then(function () {
      syncApkAndQrLinks();
      return fetchLatestReleaseInfo();
    });
  }

  function getApkDownloadUrl() {
    var info = detectGitHubRepo();
    return 'https://github.com/' + info.user + '/' + info.repo + '/releases/latest/download/app-release.apk';
  }

  function fetchLatestReleaseInfo() {
    var repo = detectGitHubRepo();
    if (repo.user === FALLBACK_GITHUB_USER && repo.repo === FALLBACK_GITHUB_REPO) {
      return Promise.resolve(state.latestRelease);
    }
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
        state.latestRelease = { versionCode: vCode, versionName: vName, apkUrl: apkUrl };
        var browserApkUrl = getBrowserApkDownloadUrl();
        if (el.apkLink) el.apkLink.href = browserApkUrl;
        if (el.apkVersionLabel) el.apkVersionLabel.textContent = 'v' + vName;
        if (el.androidPairApkVersion) el.androidPairApkVersion.textContent = 'v' + vName;
        if (el.androidDirectApkBtn) el.androidDirectApkBtn.href = browserApkUrl;
        if (el.androidPairApkBtn) el.androidPairApkBtn.href = browserApkUrl;
        if (state.roomId) {
          drawAllQrCanvases(buildQrScanUrl(state.roomId));
          var updatedIntent = buildAndroidIntentUri(state.roomId);
          if (el.androidIntentBtn) el.androidIntentBtn.href = updatedIntent;
          if (el.androidPairOpenAppBtn) el.androidPairOpenAppBtn.href = updatedIntent;
        }
        checkAllConnectedPeersForUpdates();
        if (state.topic && !state.androidPairDeferred) {
          announceHello(null);
        }
        return state.latestRelease;
      })
      .catch(function () {
        return state.latestRelease;
      });
  }

  function buildLanBridgeCustomUri(roomId) {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isFallbackGitHubRepo(repo);
    var params = new URLSearchParams();
    params.set('room', roomId);
    if (hasRealRepo) {
      params.set('gh', repo.user + '/' + repo.repo);
      params.set('apkUrl', state.latestRelease.apkUrl || getApkDownloadUrl());
    }
    params.set('latestCode', String(state.latestRelease.versionCode));
    params.set('latestName', state.latestRelease.versionName);
    return 'lanbridge://pair?' + params.toString();
  }

  function buildAndroidIntentUri(roomId) {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isFallbackGitHubRepo(repo);
    var githubApkUrl = state.latestRelease.apkUrl || getApkDownloadUrl();
    var browserApkUrl = getBrowserApkDownloadUrl();
    var fallbackUrl = hasRealRepo
      ? browserApkUrl
      : window.location.origin +
        window.location.pathname +
        '?room=' +
        encodeURIComponent(roomId) +
        '&pair=1&notinstalled=1';
    var params = new URLSearchParams();
    params.set('room', roomId);
    if (hasRealRepo) {
      params.set('gh', repo.user + '/' + repo.repo);
      params.set('apkUrl', githubApkUrl);
    }
    params.set('latestCode', String(state.latestRelease.versionCode));
    params.set('latestName', state.latestRelease.versionName);
    return (
      'intent://pair?' +
      params.toString() +
      '#Intent;scheme=lanbridge;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=' +
      ANDROID_PACKAGE_ID +
      ';S.browser_fallback_url=' +
      encodeURIComponent(fallbackUrl) +
      ';end'
    );
  }

  function isInAppWebViewOrNonChrome() {
    var ua = navigator.userAgent || '';
    var isWebView = /\bwv\b|; wv\)|GSA\/|FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(ua);
    var isNonChrome = /Firefox|FxiOS|SamsungBrowser|DuckDuckGo|MiuiBrowser|UCBrowser|OPR\//i.test(ua);
    return isWebView || isNonChrome;
  }

  function isGoogleLensReferral() {
    var ref = (document.referrer || '').toLowerCase();
    var ua = navigator.userAgent || '';
    return (
      ref.indexOf('android-app://com.google.android.googlequicksearchbox') === 0 ||
      ref.indexOf('android-app://com.google.ar.lens') === 0 ||
      /GSA\//i.test(ua)
    );
  }

  function buildQrScanUrl(roomId) {
    var repo = detectGitHubRepo();
    var hasRealRepo = !isFallbackGitHubRepo(repo);
    var url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', roomId);
    url.searchParams.set('pair', '1');
    if (hasRealRepo) {
      url.searchParams.set('gh', repo.user + '/' + repo.repo);
    }
    url.searchParams.set('v', String(state.latestRelease.versionCode));
    return url.toString();
  }

  function buildCleanPairingUrl(roomId) {
    var repo = detectGitHubRepo();
    var url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', roomId);
    if (!isFallbackGitHubRepo(repo)) {
      url.searchParams.set('gh', repo.user + '/' + repo.repo);
    }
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

  function drawQrOnSingleCanvas(canvas, payload) {
    if (!canvas) return;
    if (window.LANBridgeQR && typeof window.LANBridgeQR.toCanvas === 'function') {
      window.LANBridgeQR.toCanvas(canvas, payload, {
        width: canvas.width,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#090D16', light: '#FFFFFF' },
      }).catch(function () {});
      return;
    }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (typeof window.qrcode === 'function') {
      var qr = window.qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      var count = qr.getModuleCount();
      var size = canvas.width;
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
    drawQrOnSingleCanvas(el.qrCanvasSidebar, payload);
    drawQrOnSingleCanvas(el.qrCanvasHero, payload);
  }

  function clearAndroidHandoffTimers() {
    while (state.androidFallbackTimers.length > 0) {
      clearTimeout(state.androidFallbackTimers.pop());
    }
  }

  function triggerGitHubApkDownload(apkUrl, roomId) {
    if (state.autoApkDownloadTriggered) return;
    state.autoApkDownloadTriggered = true;
    if (el.androidPairStatus) {
      el.androidPairStatus.textContent =
        'Downloading LANBridge APK from GitHub... Open app-release.apk once downloaded to install, then connect to room ' +
        roomId +
        '.';
    }
    try {
      window.location.assign(apkUrl);
    } catch (e) {
      var a = document.createElement('a');
      a.href = apkUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }

  function launchAndroidAppWithFallback(roomId, fromUserGesture) {
    var intentUri = buildAndroidIntentUri(roomId);
    var customUri = buildLanBridgeCustomUri(roomId);
    var apkUrl = getBrowserApkDownloadUrl();
    var hasRealRepo = !isFallbackGitHubRepo();
    var nonChromeWebView = isInAppWebViewOrNonChrome();

    clearAndroidHandoffTimers();

    var appOpened = false;
    function markAppOpened() {
      appOpened = true;
      clearAndroidHandoffTimers();
      if (el.androidPairStatus) {
        el.androidPairStatus.textContent = 'Opening LANBridge Android app for room ' + roomId + '...';
      }
    }
    function onVisChange() {
      if (document.hidden) markAppOpened();
    }
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', markAppOpened, { once: true });
    window.addEventListener('blur', markAppOpened, { once: true });

    if (nonChromeWebView) {
      // Google App WebView (GSA) / Firefox / Samsung Browser:
      // Avoid raw intent:// ERR_UNKNOWN_URL_SCHEME by using lanbridge:// directly + visibility-checked GitHub APK fallback.
      try {
        window.location.href = customUri;
      } catch (e) {}

      state.androidFallbackTimers.push(
        setTimeout(function () {
          document.removeEventListener('visibilitychange', onVisChange);
          if (appOpened || document.hidden || state.userChoseMobileWeb) return;
          if (fromUserGesture && hasRealRepo) {
            triggerGitHubApkDownload(apkUrl, roomId);
          } else if (el.androidPairStatus) {
            el.androidPairStatus.textContent = hasRealRepo
              ? 'Tap "Open LANBridge App / Install APK" below to launch LANBridge or download the APK from GitHub.'
              : 'Tap "Open LANBridge App" if installed, or set your GitHub repo in Settings (or Cloudflare env LANBRIDGE_GITHUB_REPO) for APK downloads.';
          }
        }, fromUserGesture ? 1350 : 900)
      );
      return;
    }

    // Standard Android Chrome & Google Lens Chrome Custom Tab:
    // Chrome's native intent:// handler checks PackageManager atomically:
    //   - Installed -> opens LANBridge app immediately into room
    //   - Not installed -> redirects straight to S.browser_fallback_url (GitHub APK download)
    // Note: Chrome Custom Tabs (Google Lens) block intent:// without a user gesture, so when
    // called on page load we attempt once and immediately present the one-tap CTA without falsely downloading.
    try {
      window.location.href = intentUri;
    } catch (e) {}

    state.androidFallbackTimers.push(
      setTimeout(function () {
        document.removeEventListener('visibilitychange', onVisChange);
        if (appOpened || document.hidden || state.userChoseMobileWeb) return;
        if (!hasRealRepo) {
          if (el.androidPairStatus) {
            el.androidPairStatus.textContent =
              'Tap "Open LANBridge App" if installed. To enable GitHub APK downloads on this domain, configure your GitHub repo in Settings or Cloudflare env LANBRIDGE_GITHUB_REPO.';
          }
          return;
        }
        if (el.androidPairStatus) {
          el.androidPairStatus.textContent = isGoogleLensReferral()
            ? 'Google Lens requires one tap to check for LANBridge. Tap the button below to open the app — or automatically download the APK from GitHub if not installed.'
            : 'Tap "Open LANBridge App / Install APK" below. If installed, LANBridge opens immediately; otherwise the APK downloads from GitHub.';
        }
      }, 850)
    );
  }

  function handleAndroidHandoff(roomId) {
    var params = new URLSearchParams(window.location.search);
    var isAndroid = /Android/i.test(navigator.userAgent);
    var urlRoom = sanitizeRoomCode(params.get('room'));
    var isQrPairParam = params.get('pair') === '1';
    var isPairScan = isQrPairParam || (isAndroid && urlRoom.length >= 4);
    var forceWeb = params.get('web') === '1' || state.userChoseMobileWeb;
    var notInstalledFallback = params.get('notinstalled') === '1';
    var intentUri = buildAndroidIntentUri(roomId);
    var browserApkUrl = getBrowserApkDownloadUrl();
    var hasRealRepo = !isFallbackGitHubRepo();

    if (el.androidIntentBtn) el.androidIntentBtn.href = intentUri;
    if (el.androidDirectApkBtn) el.androidDirectApkBtn.href = browserApkUrl;
    if (el.androidPairRoomCode) el.androidPairRoomCode.textContent = roomId;
    if (el.androidPairOpenAppBtn) {
      el.androidPairOpenAppBtn.href = intentUri;
      el.androidPairOpenAppBtn.hidden = !isAndroid;
    }
    if (el.androidPairApkBtn) el.androidPairApkBtn.href = browserApkUrl;
    if (el.androidPairApkVersion) el.androidPairApkVersion.textContent = 'v' + state.latestRelease.versionName;
    if (el.androidPairRepoForm) {
      el.androidPairRepoForm.hidden = hasRealRepo;
    }

    if (isAndroid && el.androidHandoff) {
      el.androidHandoff.hidden = false;
    }

    if (isPairScan && !forceWeb && el.androidPairOverlay) {
      state.androidPairDeferred = true;
      el.androidPairOverlay.hidden = false;

      if (!isAndroid) {
        if (el.androidPairStatus) {
          el.androidPairStatus.textContent =
            'QR session detected. Download the latest LANBridge Android APK from GitHub below, or continue directly in your browser.';
        }
        return true;
      }

      if (notInstalledFallback) {
        if (el.androidPairStatus) {
          el.androidPairStatus.textContent = hasRealRepo
            ? 'LANBridge app is not installed on this phone. Tap "Download APK (GitHub)" below to install it.'
            : 'LANBridge app is not installed yet. Enter your GitHub repository below to download the APK.';
        }
        return true;
      }

      if (state.androidHandoffAttemptedRoom !== roomId) {
        state.androidHandoffAttemptedRoom = roomId;
        if (el.androidPairStatus) {
          el.androidPairStatus.textContent =
            'Tap "Open LANBridge App" if installed, or tap "Download APK (GitHub)" below to install the Android app.';
        }
        launchAndroidAppWithFallback(roomId, false);
      }
      return true;
    }

    clearAndroidHandoffTimers();
    state.androidPairDeferred = false;
    if (el.androidPairOverlay) el.androidPairOverlay.hidden = true;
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
    var payload = {
      versionCode: state.latestRelease.versionCode,
      versionName: state.latestRelease.versionName,
      apkUrl: state.latestRelease.apkUrl || getApkDownloadUrl(),
      githubRepo: repo.user + '/' + repo.repo,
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

  function sleepMs(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function pickPrimaryBroker() {
    if (!state.brokers || state.brokers.length === 0) return null;
    for (var offset = 0; offset < state.brokers.length; offset++) {
      var idx = (state.preferredBrokerIndex + offset) % state.brokers.length;
      var b = state.brokers[idx];
      if (b.ready && b.ws && b.ws.readyState === 1) {
        state.preferredBrokerIndex = idx;
        return b;
      }
    }
    return null;
  }

  async function waitForBrokerDrain(broker) {
    var waited = 0;
    while (
      state.topic &&
      broker.ready &&
      broker.ws &&
      broker.ws.readyState === 1 &&
      broker.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES &&
      waited < 6000
    ) {
      await sleepMs(16);
      waited += 16;
    }
  }

  async function publishChunkReliable(body, useHttpsFallback) {
    if (!state.topic) return;
    var packet = JSON.stringify(
      Object.assign({}, body, {
        from: localClientId,
        mid: localClientId.slice(-5) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      })
    );

    if (!useHttpsFallback) {
      var primary = pickPrimaryBroker();
      if (primary && primary.ws && primary.ws.readyState === 1) {
        await waitForBrokerDrain(primary);
        if (primary.ready && primary.ws && primary.ws.readyState === 1) {
          try {
            primary.ws.send(buildMqttPublish(state.topic, packet, false));
            return;
          } catch (e) {
            state.preferredBrokerIndex = (state.preferredBrokerIndex + 1) % Math.max(1, state.brokers.length);
          }
        }
      }
      for (var i = 0; i < state.brokers.length; i++) {
        var b = state.brokers[i];
        if (b.ready && b.ws && b.ws.readyState === 1) {
          await waitForBrokerDrain(b);
          try {
            b.ws.send(buildMqttPublish(state.topic, packet, false));
            return;
          } catch (e2) {}
        }
      }
    }

    if (state.ntfyTopic && textEncoder.encode(packet).byteLength <= 3800) {
      try {
        await fetch('https://ntfy.sh/' + state.ntfyTopic, {
          method: 'POST',
          body: packet,
        }).catch(function () {});
      } catch (e3) {}
    }
  }

  function hasActiveTransfers() {
    if (state.activeOutgoingCount > 0 || state.incomingSessions.size > 0) return true;
    for (var i = 0; i < state.queue.length; i++) {
      if (state.queue[i].status === 'sending') return true;
    }
    for (var j = 0; j < state.history.length; j++) {
      if (state.history[j].status === 'receiving' || state.history[j].status === 'sending') return true;
    }
    return false;
  }

  function handleRemoteFileCancel(transferId, reason) {
    if (!transferId) return;
    state.cancelledTransfers.add(transferId);
    var outState = state.outgoingTransfers.get(transferId);
    if (outState) {
      outState.peers.forEach(function (ps) {
        ps.error = reason || 'Cancelled by peer';
      });
      notifyAckWaiters(outState);
    }
    var inSession = state.incomingSessions.get(transferId);
    if (inSession) {
      inSession.finalized = true;
      if (inSession.idleTimer) clearTimeout(inSession.idleTimer);
      state.incomingSessions.delete(transferId);
    }
    failIncomingFile(transferId, reason || 'Cancelled by peer');
  }

  function cancelTransferById(transferId, reason) {
    if (!transferId) return;
    var r = reason || 'Cancelled by user';
    state.cancelledTransfers.add(transferId);

    var outState = state.outgoingTransfers.get(transferId);
    if (outState) {
      outState.peers.forEach(function (ps) {
        ps.error = r;
      });
      notifyAckWaiters(outState);
    }

    var trackedPeers = state.outgoingTargets.get(transferId);
    if (trackedPeers && trackedPeers.length > 0) {
      trackedPeers.forEach(function (pid) {
        var peer = state.peers.get(pid);
        if (peer && peer.transport === 'local') {
          state.bc &&
            state.bc.postMessage({ type: 'file-cancel', from: localClientId, target: pid, id: transferId, reason: r });
        } else {
          var rtc = state.rtcSessions.get(pid);
          if (rtc && rtc.dc && rtc.dc.readyState === 'open') {
            try {
              rtc.dc.send(JSON.stringify({ t: 'file-cancel', id: transferId, reason: r }));
            } catch (e) {}
          }
          publishSignal({ type: 'file-cancel', target: pid, id: transferId, reason: r }, true, false);
        }
      });
    }

    var inSession = state.incomingSessions.get(transferId);
    if (inSession) {
      inSession.finalized = true;
      if (inSession.idleTimer) clearTimeout(inSession.idleTimer);
      state.incomingSessions.delete(transferId);
      var p = state.peers.get(inSession.peerId);
      if (p && p.transport === 'local') {
        state.bc &&
          state.bc.postMessage({
            type: 'file-cancel',
            from: localClientId,
            target: inSession.peerId,
            id: transferId,
            reason: r,
          });
      } else {
        var rtcIn = state.rtcSessions.get(inSession.peerId);
        if (rtcIn && rtcIn.dc && rtcIn.dc.readyState === 'open') {
          try {
            rtcIn.dc.send(JSON.stringify({ t: 'file-cancel', id: transferId, reason: r }));
          } catch (e2) {}
        }
        publishSignal({ type: 'file-cancel', target: inSession.peerId, id: transferId, reason: r }, true, false);
      }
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
    publishSignal(
      {
        type: targetId ? 'hello-ack' : 'hello',
        target: targetId || null,
        name: state.deviceName,
        platform: navigator.platform || 'PC Browser',
        deviceKey: localClientId,
        latestVersionCode: state.latestRelease.versionCode,
        latestVersionName: state.latestRelease.versionName,
        apkUrl: state.latestRelease.apkUrl || getApkDownloadUrl(),
        githubRepo: repo.user + '/' + repo.repo,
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
          } else if (m.t === 'file-cancel' && m.id) {
            handleRemoteFileCancel(String(m.id), m.reason ? String(m.reason) : 'Cancelled by peer');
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

    var peerId = String(msg.from);
    var t = String(msg.type || '');

    // Never run fixed-size seenIds cache on file-chunk / file-ack (large files exceed 600 chunks;
    // chunks are deduplicated per-transfer strictly by seq index!).
    if (t !== 'file-chunk' && t !== 'file-ack') {
      if (msg.mid && markSeen(msg.mid)) return;
    }

    if (t === 'hello' || t === 'hello-ack') {
      if (msg.githubRepo && isFallbackGitHubRepo()) {
        var peerRepo = parseGitHubRepoSpec(msg.githubRepo);
        if (peerRepo) {
          saveConfiguredGitHubRepo(peerRepo);
          state.latestRelease.apkUrl =
            'https://github.com/' + peerRepo.user + '/' + peerRepo.repo + '/releases/latest/download/app-release.apk';
          syncApkAndQrLinks();
          fetchLatestReleaseInfo();
        }
      }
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
      startIncomingReliableSession(msg.meta, peerId, p ? p.name : 'Connected Device');
    } else if (t === 'file-chunk' && msg.id && msg.b64) {
      var p2 = state.peers.get(peerId);
      if (p2) p2.lastSeen = Date.now();
      var seqNum = typeof msg.seq === 'number' ? msg.seq : null;
      var totalNum = typeof msg.total === 'number' ? msg.total : null;
      handleIncomingReliableChunk(String(msg.id), base64ToBytes(String(msg.b64)), seqNum, totalNum);
    } else if (t === 'file-done' && msg.id) {
      var totalDone = typeof msg.totalChunks === 'number' ? msg.totalChunks : null;
      var expectedDoneSize = typeof msg.size === 'number' ? msg.size : null;
      handleIncomingReliableDone(String(msg.id), totalDone, expectedDoneSize);
    } else if (t === 'file-ack') {
      var pAck = state.peers.get(peerId);
      if (pAck) pAck.lastSeen = Date.now();
      handleIncomingFileAck(peerId, msg);
    } else if (t === 'file-cancel' && msg.id) {
      handleRemoteFileCancel(String(msg.id), msg.reason ? String(msg.reason) : 'Cancelled by peer');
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
      } else if (msg.type === 'file-cancel' && msg.id) {
        handleRemoteFileCancel(String(msg.id), msg.reason ? String(msg.reason) : 'Cancelled by peer');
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

  function connectRoomBridge(roomId) {
    clearInterval(state.keepAliveTimer);
    clearInterval(state.pruneTimer);
    if (state.topic) {
      clearRetainedPresence();
      publishSignal({ type: 'leave' });
    }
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
    var totalRelays = MQTT_BROKERS.length + 1;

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
          ? 'Room ' + state.roomId + ' · Ready (' + openRelays + '/' + totalRelays + ')'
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
      var isInProgress = item.status === 'sending' || item.status === 'receiving';
      var li = document.createElement('li');
      li.className =
        item.direction === 'sent'
          ? 'wa-bubble-row wa-bubble-row--sent'
          : 'wa-bubble-row wa-bubble-row--received';

      var bubble = document.createElement('div');
      bubble.className = item.kind === 'message' ? 'wa-bubble wa-bubble--message' : 'wa-bubble';

      /* Header row: Forwarded tag + Sender/Recipient + WhatsApp/Telegram Dropdown Symbol */
      var headRow = document.createElement('div');
      headRow.className = 'wa-bubble__head';

      var headLeft = document.createElement('div');
      headLeft.className = 'wa-bubble__head-left';

      if (item.forwarded) {
        var fwdTag = document.createElement('div');
        fwdTag.className = 'wa-bubble__forwarded';
        fwdTag.textContent = '↪ Forwarded';
        headLeft.appendChild(fwdTag);
      }

      var peerHeader = document.createElement('div');
      peerHeader.className = 'wa-bubble__peer';
      peerHeader.textContent =
        item.direction === 'received'
          ? 'From: ' + (item.peerName || 'Connected Device')
          : 'Sent to: ' + (item.peerName || 'Connected Device');
      headLeft.appendChild(peerHeader);
      headRow.appendChild(headLeft);

      var menuWrap = document.createElement('div');
      menuWrap.className = 'wa-bubble__menu-wrap';
      menuWrap.addEventListener('click', function (ev) {
        ev.stopPropagation();
      });

      var isMenuOpen = state.openMenuId === item.id;
      var menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = isMenuOpen ? 'wa-bubble__menu-btn wa-bubble__menu-btn--open' : 'wa-bubble__menu-btn';
      menuBtn.textContent = '▾';
      menuBtn.setAttribute('aria-label', 'Message and file options');
      menuBtn.setAttribute('aria-expanded', isMenuOpen ? 'true' : 'false');
      menuBtn.title = 'Options (Reply, Forward, Resend, Cancel, Rename, Save, Delete)';
      menuBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        state.openMenuId = state.openMenuId === item.id ? null : item.id;
        renderHistoryList();
      });
      menuWrap.appendChild(menuBtn);

      if (isMenuOpen) {
        var dropdown = document.createElement('div');
        dropdown.className = 'wa-bubble__dropdown';
        dropdown.setAttribute('role', 'menu');

        var actions = [
          {
            label: '↩  Reply',
            cls: '',
            onClick: function () {
              startReplyToRecord(item);
            },
          },
          {
            label: '↪  Forward',
            cls: '',
            onClick: function () {
              openForwardModal(item);
            },
          },
          {
            label: '↻  Resend',
            cls: '',
            onClick: function () {
              state.openMenuId = null;
              renderHistoryList();
              sendExistingRecordToTarget(item, undefined, {});
            },
          },
          {
            label: isInProgress ? '⊘  Cancel Transfer' : '⊘  Cancel',
            cls: isInProgress ? 'wa-bubble__dropdown-item--amber' : '',
            onClick: function () {
              cancelRecordTransfer(item);
            },
          },
          {
            label: '✎  Rename',
            cls: '',
            onClick: function () {
              openRenameModal(item);
            },
          },
          {
            label: '⬇  Save',
            cls: '',
            onClick: function () {
              saveRecordCopy(item);
            },
          },
          { sep: true },
          {
            label: '🗑  Delete',
            cls: 'wa-bubble__dropdown-item--danger',
            onClick: function () {
              deleteRecordItem(item);
            },
          },
        ];

        actions.forEach(function (act) {
          if (act.sep) {
            var sep = document.createElement('div');
            sep.className = 'wa-bubble__dropdown-sep';
            dropdown.appendChild(sep);
            return;
          }
          var optBtn = document.createElement('button');
          optBtn.type = 'button';
          optBtn.setAttribute('role', 'menuitem');
          optBtn.className = 'wa-bubble__dropdown-item' + (act.cls ? ' ' + act.cls : '');
          optBtn.textContent = act.label;
          optBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            act.onClick();
          });
          dropdown.appendChild(optBtn);
        });

        menuWrap.appendChild(dropdown);
      }

      headRow.appendChild(menuWrap);
      bubble.appendChild(headRow);

      /* Quoted Reply Box */
      if (item.replyToText) {
        var replyBox = document.createElement('div');
        replyBox.className = 'wa-bubble__reply-quote';
        var replySender = document.createElement('div');
        replySender.className = 'wa-bubble__reply-sender';
        replySender.textContent = item.replyToSender || 'Reply';
        var replyText = document.createElement('div');
        replyText.className = 'wa-bubble__reply-text';
        replyText.textContent = item.replyToText;
        replyBox.appendChild(replySender);
        replyBox.appendChild(replyText);
        bubble.appendChild(replyBox);
      }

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
        if (!isInProgress) {
          main.classList.add('wa-bubble__main--clickable');
          if (item.status === 'failed') main.classList.add('wa-bubble__main--failed');
          main.setAttribute('role', 'button');
          main.setAttribute('tabindex', '0');
          main.title = 'Tap to open preview or resend file';
          main.addEventListener('click', function () {
            openFileModal(item);
          });
          main.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              openFileModal(item);
            }
          });
        }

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
            : item.status === 'failed'
            ? item.errorMessage === 'Cancelled by user'
              ? ' · Cancelled'
              : ' · Transfer incomplete'
            : ' · ' + item.progress + '%');
        info.appendChild(name);
        info.appendChild(meta);

        if (item.status === 'failed') {
          var failHint = document.createElement('div');
          failHint.className = 'wa-bubble__hint wa-bubble__hint--failed';
          failHint.textContent = (item.errorMessage || 'Failed') + ' · Tap to resend';
          info.appendChild(failHint);
        } else if (item.status === 'completed') {
          var saved = document.createElement('div');
          saved.className = item.direction === 'received' ? 'wa-bubble__saved' : 'wa-bubble__hint';
          saved.textContent =
            item.direction === 'received' && item.savedTo
              ? 'Saved to ' + item.savedTo + ' · Tap to open or resend'
              : 'Tap to open or resend';
          info.appendChild(saved);
        } else {
          var activeHint = document.createElement('div');
          activeHint.className = 'wa-bubble__hint';
          activeHint.textContent =
            item.status === 'sending' ? 'Sending... (use ▾ to Cancel)' : 'Receiving... (use ▾ to Cancel)';
          info.appendChild(activeHint);
        }
        main.appendChild(info);

        if (item.direction === 'received' && item.blobUrl && item.status === 'completed') {
          var dl = document.createElement('a');
          dl.className = 'btn btn--cyan btn--sm';
          dl.href = item.blobUrl;
          dl.download = item.name;
          dl.textContent = 'Save';
          dl.addEventListener('click', function (ev) {
            ev.stopPropagation();
          });
          main.appendChild(dl);
        }

        bubble.appendChild(main);

        if (item.caption) {
          var cap = document.createElement('div');
          cap.className = 'wa-bubble__caption';
          cap.textContent = item.caption;
          bubble.appendChild(cap);
        }

        if (isInProgress) {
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
      statusSpan.className =
        item.status === 'failed' ? 'wa-bubble__check wa-bubble__check--failed' : 'wa-bubble__check';
      statusSpan.textContent =
        item.status === 'failed'
          ? item.errorMessage === 'Cancelled by user'
            ? '⊘ Cancelled'
            : '✕ Failed'
          : item.status === 'completed'
          ? item.direction === 'sent'
            ? '✓✓ Sent'
            : item.kind === 'message'
            ? '✓ Received'
            : '✓ Saved in Local DB'
          : item.status === 'sending'
          ? 'Sending...'
          : 'Receiving...';
      foot.appendChild(timeSpan);
      foot.appendChild(statusSpan);
      bubble.appendChild(foot);

      li.appendChild(bubble);
      el.historyList.appendChild(li);
    });

    if (filtered.length > 0 && !state.openMenuId) {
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
      replyToSender: typeof msg.replyToSender === 'string' ? msg.replyToSender : undefined,
      replyToText: typeof msg.replyToText === 'string' ? msg.replyToText : undefined,
      forwarded: msg.forwarded === true,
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

  function sendChatMessage(text, overrideTargetId, attachedFiles, opts) {
    var cleaned = String(text || '').trim();
    if (!cleaned || state.peers.size === 0) return;
    persistOneHourSession(state.roomId, true);

    var targetId = overrideTargetId !== undefined ? overrideTargetId : state.selectedTargetId;
    var selectedPeer = targetId ? state.peers.get(targetId) : null;
    var targets = selectedPeer ? [selectedPeer] : Array.from(state.peers.values());
    var targetName = selectedPeer ? selectedPeer.name : 'All Connected (' + state.peers.size + ')';
    var msgId = 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    var ts = Date.now();
    var extra = {};
    if (opts && opts.replyToSender) extra.replyToSender = String(opts.replyToSender);
    if (opts && opts.replyToText) extra.replyToText = String(opts.replyToText);
    if (opts && opts.forwarded) extra.forwarded = true;

    targets.forEach(function (p) {
      if (p.transport === 'local') {
        state.bc && state.bc.postMessage(Object.assign({
          type: 'chat-msg',
          id: msgId,
          from: localClientId,
          target: p.id,
          senderName: state.deviceName,
          text: cleaned,
          attachedFiles: attachedFiles || [],
          timestamp: ts,
        }, extra));
      } else {
        var rtc = state.rtcSessions.get(p.id);
        if (rtc && rtc.dc && rtc.dc.readyState === 'open') {
          try {
            rtc.dc.send(JSON.stringify(Object.assign({
              t: 'chat-msg',
              id: msgId,
              senderName: state.deviceName,
              text: cleaned,
              attachedFiles: attachedFiles || [],
              timestamp: ts,
            }, extra)));
          } catch (e) {}
        }
        publishSignal(Object.assign({
          type: 'chat-msg',
          id: msgId,
          target: p.id,
          senderName: state.deviceName,
          text: cleaned,
          attachedFiles: attachedFiles || [],
          timestamp: ts,
        }, extra), true, false);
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
      replyToSender: extra.replyToSender,
      replyToText: extra.replyToText,
      forwarded: extra.forwarded === true,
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
    var mime = meta.mime || 'application/octet-stream';
    state.incomingBuffers.set(meta.id, {
      chunks: [],
      name: meta.name || 'file',
      size: Number(meta.size) || 0,
      mime: mime,
      caption: caption,
      received: 0,
      startedAt: performance.now(),
    });
    state.history = state.history.filter(function (h) {
      return h.id !== meta.id;
    });
    state.history.unshift({
      id: meta.id,
      kind: 'file',
      name: meta.name || 'file',
      caption: caption,
      mime: mime,
      size: Number(meta.size) || 0,
      direction: 'received',
      peerId: peerId,
      peerName: senderName,
      savedTo: state.outputDirHandle ? 'Folder: ' + state.outputDirHandle.name : 'Auto Downloads',
      speedMbps: 0,
      progress: 0,
      status: 'receiving',
      replyToSender: typeof meta.replyToSender === 'string' ? meta.replyToSender : undefined,
      replyToText: typeof meta.replyToText === 'string' ? meta.replyToText : undefined,
      forwarded: meta.forwarded === true,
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
    var pct = bucket.size > 0 ? Math.min(99, Math.round((bucket.received / bucket.size) * 100)) : 99;
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === id) {
        state.history[i].progress = pct;
        state.history[i].speedMbps = speed;
      }
    }
    renderHistoryList();
  }

  async function failIncomingFile(id, reason) {
    state.incomingBuffers.delete(id);
    var failedItem = null;
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === id) {
        state.history[i].status = 'failed';
        state.history[i].errorMessage = reason || 'Transfer incomplete';
        failedItem = state.history[i];
        break;
      }
    }
    if (failedItem) {
      await dbPutTransfer(failedItem);
    }
    renderHistoryList();
    showToast('Transfer failed: ' + (reason || 'Incomplete file'));
  }

  async function registerIncomingFileDone(id) {
    var bucket = state.incomingBuffers.get(id);
    if (!bucket) return;
    state.incomingBuffers.delete(id);

    if (bucket.size > 0 && bucket.received < bucket.size) {
      await failIncomingFile(id, 'Incomplete file (' + formatBytes(bucket.received) + ' / ' + formatBytes(bucket.size) + ')');
      return;
    }

    var blob = new Blob(bucket.chunks, { type: bucket.mime });
    var url = URL.createObjectURL(blob);
    state.fileStore.set(id, { blob: blob, url: url, name: bucket.name, mime: bucket.mime });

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

  /* ===================== v2.3 RELIABLE INDEXED-CHUNK PROTOCOL ===================== */
  function sendFileAck(session, done, missing, error) {
    var payload = {
      type: 'file-ack',
      target: session.peerId,
      id: session.id,
      ackSeq: session.nextSeq - 1,
      receivedBytes: session.receivedBytes,
      done: Boolean(done),
    };
    if (missing && missing.length > 0) payload.missing = missing;
    if (error) payload.error = error;
    publishSignal(payload, true, false);
  }

  function resetIncomingWatchdog(session) {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(function () {
      if (session.finalized) return;
      session.finalized = true;
      state.incomingSessions.delete(session.id);
      sendFileAck(session, false, null, 'Transfer timed out before all chunks arrived');
      failIncomingFile(session.id, 'Transfer timed out — incomplete file discarded');
    }, INCOMING_IDLE_TIMEOUT_MS);
  }

  function startIncomingReliableSession(meta, peerId, peerName) {
    if (!meta || !meta.id) return;
    var prev = state.incomingSessions.get(meta.id);
    if (prev && prev.idleTimer) clearTimeout(prev.idleTimer);

    var chunkSize = Number(meta.chunkSize) > 0 ? Number(meta.chunkSize) : MQTT_CHUNK_BYTES;
    var expectedSize = Math.max(0, Number(meta.size) || 0);
    var totalChunks =
      typeof meta.totalChunks === 'number' && meta.totalChunks >= 0
        ? meta.totalChunks
        : expectedSize > 0
        ? Math.ceil(expectedSize / chunkSize)
        : 0;

    var session = {
      id: String(meta.id),
      peerId: peerId,
      expectedSize: expectedSize,
      chunkSize: chunkSize,
      totalChunks: totalChunks,
      nextSeq: 0,
      receivedBytes: 0,
      receivedSeqs: new Set(),
      pendingChunks: new Map(),
      chunksSinceAck: 0,
      doneReceived: false,
      finalized: false,
      isIndexed: typeof meta.totalChunks === 'number',
      idleTimer: null,
    };
    state.incomingSessions.set(session.id, session);
    resetIncomingWatchdog(session);
    registerIncomingFileMeta(meta, peerId, peerName);
    sendFileAck(session, false, null, null);
  }

  function tryFinalizeOrRequestMissing(session) {
    if (session.finalized) return;
    if (!session.isIndexed) {
      session.finalized = true;
      if (session.idleTimer) clearTimeout(session.idleTimer);
      state.incomingSessions.delete(session.id);
      if (session.expectedSize > 0 && session.receivedBytes < session.expectedSize) {
        sendFileAck(session, false, null, 'Incomplete file received');
        failIncomingFile(
          session.id,
          'Incomplete file (' + formatBytes(session.receivedBytes) + ' / ' + formatBytes(session.expectedSize) + ')'
        );
      } else {
        sendFileAck(session, true, null, null);
        registerIncomingFileDone(session.id);
      }
      return;
    }

    var allSeqs = session.nextSeq >= session.totalChunks && session.pendingChunks.size === 0;
    var sizeOk = session.expectedSize <= 0 || session.receivedBytes >= session.expectedSize;
    if (allSeqs && sizeOk) {
      session.finalized = true;
      if (session.idleTimer) clearTimeout(session.idleTimer);
      state.incomingSessions.delete(session.id);
      sendFileAck(session, true, null, null);
      registerIncomingFileDone(session.id);
      return;
    }

    var missing = [];
    for (var s = session.nextSeq; s < session.totalChunks && missing.length < 64; s++) {
      if (!session.receivedSeqs.has(s)) missing.push(s);
    }
    if (missing.length > 0) {
      sendFileAck(session, false, missing, null);
    }
  }

  function handleIncomingReliableChunk(transferId, bytes, seq, total) {
    var session = state.incomingSessions.get(transferId);
    if (!session) {
      registerIncomingFileChunk(transferId, bytes);
      return;
    }
    if (session.finalized) return;
    resetIncomingWatchdog(session);

    if (typeof total === 'number' && total > 0 && session.totalChunks === 0) {
      session.totalChunks = total;
    }

    if (seq === null || !Number.isFinite(seq) || seq < 0) {
      session.receivedBytes += bytes.byteLength;
      registerIncomingFileChunk(transferId, bytes);
      return;
    }

    session.isIndexed = true;
    if (seq < session.nextSeq || session.receivedSeqs.has(seq)) return;
    session.receivedSeqs.add(seq);
    session.pendingChunks.set(seq, bytes);
    session.chunksSinceAck += 1;

    while (session.pendingChunks.has(session.nextSeq)) {
      var nextBytes = session.pendingChunks.get(session.nextSeq);
      session.pendingChunks.delete(session.nextSeq);
      session.receivedBytes += nextBytes.byteLength;
      session.nextSeq += 1;
      registerIncomingFileChunk(transferId, nextBytes);
    }

    if (session.doneReceived) {
      tryFinalizeOrRequestMissing(session);
    } else if (session.chunksSinceAck >= WINDOW_CHUNKS) {
      session.chunksSinceAck = 0;
      sendFileAck(session, false, null, null);
    }
  }

  function handleIncomingReliableDone(transferId, totalChunks, expectedSize) {
    var session = state.incomingSessions.get(transferId);
    if (!session) {
      registerIncomingFileDone(transferId);
      return;
    }
    if (session.finalized) return;
    if (typeof totalChunks === 'number' && totalChunks >= 0) session.totalChunks = totalChunks;
    if (typeof expectedSize === 'number' && expectedSize >= 0) session.expectedSize = expectedSize;
    session.doneReceived = true;
    resetIncomingWatchdog(session);
    tryFinalizeOrRequestMissing(session);
  }

  function waitForAckSignal(outState, timeoutMs) {
    return new Promise(function (resolve) {
      var settled = false;
      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        var idx = outState.waiters.indexOf(done);
        if (idx >= 0) outState.waiters.splice(idx, 1);
        resolve();
      }
      var timer = setTimeout(done, timeoutMs);
      outState.waiters.push(done);
    });
  }

  function notifyAckWaiters(outState) {
    var list = outState.waiters.splice(0);
    for (var i = 0; i < list.length; i++) list[i]();
  }

  function handleIncomingFileAck(peerId, msg) {
    var id = msg && msg.id ? String(msg.id) : '';
    if (!id) return;
    var outState = state.outgoingTransfers.get(id);
    if (!outState) return;
    var ps = outState.peers.get(peerId);
    if (!ps) return;
    ps.ackCapable = true;
    ps.lastUpdateAt = Date.now();
    if (typeof msg.ackSeq === 'number' && msg.ackSeq > ps.ackSeq) ps.ackSeq = msg.ackSeq;
    if (typeof msg.receivedBytes === 'number' && msg.receivedBytes > ps.receivedBytes) ps.receivedBytes = msg.receivedBytes;
    if (msg.done === true) {
      ps.done = true;
      ps.missing = [];
    }
    if (Array.isArray(msg.missing)) {
      var merged = new Set(ps.missing);
      for (var i = 0; i < msg.missing.length; i++) {
        var n = Number(msg.missing[i]);
        if (Number.isInteger(n) && n >= 0) merged.add(n);
      }
      ps.missing = Array.from(merged);
    }
    if (typeof msg.error === 'string' && msg.error.trim()) {
      ps.error = msg.error.trim();
    }
    notifyAckWaiters(outState);
  }

  async function waitForWindowRoom(outState, nextSeq) {
    var deadline = Date.now() + 8000;
    while (state.topic && Date.now() < deadline) {
      var minAck = Infinity;
      var hasAckCapable = false;
      outState.peers.forEach(function (ps) {
        if (ps.ackCapable && !ps.done && !ps.error) {
          hasAckCapable = true;
          if (ps.ackSeq < minAck) minAck = ps.ackSeq;
        }
      });
      if (!hasAckCapable || nextSeq - minAck < WINDOW_CHUNKS * 2) return;
      await waitForAckSignal(outState, 180);
    }
  }

  async function verifyAndRecoverRelayTransfer(file, transferId, chunkSize, totalChunks, relayTargets, outState, useHttpsFallback) {
    for (var round = 0; round < MAX_RECOVERY_ROUNDS; round++) {
      if (state.cancelledTransfers.has(transferId)) return { ok: false, error: 'Cancelled by user' };
      var waitDeadline = Date.now() + (round === 0 ? 3500 : 4000);
      while (state.topic && !state.cancelledTransfers.has(transferId) && Date.now() < waitDeadline) {
        var vals = Array.from(outState.peers.values());
        var errState = vals.find(function (ps) { return Boolean(ps.error); });
        if (errState) return { ok: false, error: errState.error || 'Receiver reported transfer error' };
        if (vals.every(function (ps) { return ps.done; })) return { ok: true };
        if (vals.some(function (ps) { return !ps.done && ps.missing.length > 0; })) break;
        await waitForAckSignal(outState, 250);
      }

      var curVals = Array.from(outState.peers.values());
      if (curVals.every(function (ps) { return ps.done; })) return { ok: true };
      var anyAckCapable = curVals.some(function (ps) { return ps.ackCapable; });
      if (!anyAckCapable) return { ok: true };

      var retransmittedAny = false;
      for (var t = 0; t < relayTargets.length; t++) {
        var peer = relayTargets[t];
        var ps = outState.peers.get(peer.id);
        if (!ps || ps.done || !ps.ackCapable) continue;
        var missingList = ps.missing.splice(0);
        if (missingList.length > 0) {
          retransmittedAny = true;
          for (var m = 0; m < missingList.length; m++) {
            var seq = missingList[m];
            if (seq < 0 || seq >= totalChunks) continue;
            var start = seq * chunkSize;
            var end = Math.min(start + chunkSize, file.size);
            var buf = await file.slice(start, end).arrayBuffer();
            var b64 = bytesToBase64(new Uint8Array(buf));
            await publishChunkReliable(
              { type: 'file-chunk', target: peer.id, id: transferId, seq: seq, total: totalChunks, b64: b64 },
              useHttpsFallback
            );
            await sleepMs(useHttpsFallback ? 40 : 12);
          }
          publishSignal(
            { type: 'file-done', target: peer.id, id: transferId, totalChunks: totalChunks, size: file.size },
            true,
            false
          );
        } else {
          publishSignal(
            { type: 'file-done', target: peer.id, id: transferId, totalChunks: totalChunks, size: file.size },
            true,
            false
          );
        }
      }

      if (!retransmittedAny) {
        await waitForAckSignal(outState, 1800);
        if (Array.from(outState.peers.values()).every(function (ps) { return ps.done; })) return { ok: true };
      }
    }

    var finalVals = Array.from(outState.peers.values());
    if (finalVals.every(function (ps) { return ps.done || !ps.ackCapable; })) return { ok: true };
    return { ok: false, error: 'Receiver did not confirm all chunks. Tap Resend.' };
  }

  /* ===================== FILE PREVIEW & RESEND MODAL ===================== */
  function closeFileModal() {
    state.activeFileModalRecord = null;
    if (el.fileModalBackdrop) el.fileModalBackdrop.hidden = true;
    if (el.fileModalBody) el.fileModalBody.innerHTML = '';
  }

  function openFileModal(record) {
    if (!record || !el.fileModalBackdrop) return;
    state.activeFileModalRecord = record;
    var stored = state.fileStore.get(record.id);
    var fileUrl = (stored && stored.url) || record.blobUrl || null;
    var mime = String((stored && stored.mime) || record.mime || '').toLowerCase();
    var fileName = String(record.name || 'file');

    el.fileModalTitle.textContent = fileName;
    el.fileModalMeta.textContent =
      formatBytes(record.size) +
      ' · ' +
      (record.status === 'failed'
        ? record.errorMessage || 'Transfer incomplete'
        : record.savedTo || 'Completed');

    if (fileUrl) {
      el.fileModalDownloadBtn.href = fileUrl;
      el.fileModalDownloadBtn.download = fileName;
      el.fileModalDownloadBtn.hidden = false;
    } else {
      el.fileModalDownloadBtn.hidden = true;
    }

    el.fileModalBody.innerHTML = '';
    var isImg = mime.indexOf('image/') === 0 || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(fileName);
    var isVid = mime.indexOf('video/') === 0 || /\.(mp4|webm|ogg|mov)$/i.test(fileName);
    var isAud = mime.indexOf('audio/') === 0 || /\.(mp3|wav|ogg|m4a|flac)$/i.test(fileName);
    var isPdf = mime === 'application/pdf' || /\.pdf$/i.test(fileName);
    var isText =
      mime.indexOf('text/') === 0 ||
      mime.indexOf('json') !== -1 ||
      mime.indexOf('xml') !== -1 ||
      /\.(txt|md|json|csv|log|xml|html|css|js|ts|kt|java|py|sh|yml|yaml)$/i.test(fileName);

    if (fileUrl && isImg) {
      var img = document.createElement('img');
      img.className = 'file-modal__media';
      img.src = fileUrl;
      img.alt = fileName;
      el.fileModalBody.appendChild(img);
    } else if (fileUrl && isVid) {
      var vid = document.createElement('video');
      vid.className = 'file-modal__media';
      vid.src = fileUrl;
      vid.controls = true;
      el.fileModalBody.appendChild(vid);
    } else if (fileUrl && isAud) {
      var aud = document.createElement('audio');
      aud.src = fileUrl;
      aud.controls = true;
      aud.style.width = '100%';
      el.fileModalBody.appendChild(aud);
    } else if (fileUrl && isPdf) {
      var frame = document.createElement('iframe');
      frame.className = 'file-modal__pdf';
      frame.src = fileUrl;
      frame.title = fileName;
      el.fileModalBody.appendChild(frame);
    } else if (stored && stored.blob && isText) {
      var pre = document.createElement('pre');
      pre.className = 'file-modal__text mono';
      pre.textContent = 'Loading preview...';
      el.fileModalBody.appendChild(pre);
      stored.blob
        .slice(0, 65536)
        .text()
        .then(function (txt) {
          if (state.activeFileModalRecord && state.activeFileModalRecord.id === record.id) {
            pre.textContent = txt;
          }
        })
        .catch(function () {
          pre.textContent = 'Unable to preview text file.';
        });
    } else {
      var empty = document.createElement('div');
      empty.className = 'file-modal__empty';
      empty.textContent = fileUrl
        ? 'Click "Save / Open Copy" below to open this file on your PC, or click "Resend File" to send it again.'
        : 'This file is from an earlier browser session. Click "Resend File" to pick the file and send it again.';
      el.fileModalBody.appendChild(empty);
    }

    el.fileModalBackdrop.hidden = false;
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

  async function sendSingleFileReliable(item, targets, targetPeerId, targetName, itemCaption, opts) {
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

    var hasMqttBroker = state.brokers.some(function (b) {
      return b.ready;
    });
    var useHttpsChunkFallback = relayTargets.length > 0 && !hasMqttBroker;
    var chunkSize = useHttpsChunkFallback
      ? HTTPS_FALLBACK_CHUNK_BYTES
      : relayTargets.length > 0
      ? MQTT_CHUNK_BYTES
      : P2P_CHUNK_BYTES;
    var totalChunks = item.file.size > 0 ? Math.ceil(item.file.size / chunkSize) : 0;
    var fileMime = item.file.type || 'application/octet-stream';
    var effectiveName = (opts && opts.overrideFileName) || item.file.name;
    var fileBlobUrl = URL.createObjectURL(item.file);
    state.fileStore.set(item.id, {
      blob: item.file,
      url: fileBlobUrl,
      name: effectiveName,
      mime: fileMime,
    });

    var metaPayload = {
      id: item.id,
      name: effectiveName,
      size: item.file.size,
      mime: fileMime,
      senderName: state.deviceName,
      caption: itemCaption,
      chunkSize: chunkSize,
      totalChunks: totalChunks,
    };
    if (opts && opts.replyToSender) metaPayload.replyToSender = String(opts.replyToSender);
    if (opts && opts.replyToText) metaPayload.replyToText = String(opts.replyToText);
    if (opts && opts.forwarded) metaPayload.forwarded = true;

    var liveRecord = {
      id: item.id,
      kind: 'file',
      name: effectiveName,
      caption: itemCaption,
      mime: fileMime,
      size: item.file.size,
      direction: 'sent',
      peerId: targetPeerId,
      peerName: targetName,
      savedTo: 'Sending...',
      speedMbps: 0,
      progress: 0,
      status: 'sending',
      replyToSender: metaPayload.replyToSender,
      replyToText: metaPayload.replyToText,
      forwarded: metaPayload.forwarded === true,
      timestamp: Date.now(),
      blobUrl: fileBlobUrl,
    };
    state.history = state.history.filter(function (h) {
      return h.id !== item.id;
    });
    state.history.unshift(liveRecord);
    renderHistoryList();

    var outState = null;
    if (relayTargets.length > 0) {
      var peerMap = new Map();
      relayTargets.forEach(function (p) {
        peerMap.set(p.id, {
          ackSeq: -1,
          receivedBytes: 0,
          done: false,
          missing: [],
          error: null,
          ackCapable: false,
          lastUpdateAt: Date.now(),
        });
      });
      outState = { id: item.id, peers: peerMap, waiters: [] };
      state.outgoingTransfers.set(item.id, outState);
    }
    state.outgoingTargets.set(
      item.id,
      targets.map(function (t) {
        return t.id;
      })
    );

    state.activeOutgoingCount += 1;
    var ok = true;
    var errorMsg = '';

    try {
      if (state.cancelledTransfers.has(item.id)) {
        ok = false;
        errorMsg = 'Cancelled by user';
      } else {
        p2pTargets.forEach(function (p) {
          var dc = state.rtcSessions.get(p.id).dc;
          if (dc && dc.readyState === 'open') dc.send(JSON.stringify({ t: 'file-meta', meta: metaPayload }));
        });
        localTargets.forEach(function (p) {
          state.bc && state.bc.postMessage({ type: 'file-meta', from: localClientId, target: p.id, meta: metaPayload });
        });
        relayTargets.forEach(function (p) {
          publishSignal({ type: 'file-meta', target: p.id, meta: metaPayload }, true, false);
        });

        if (relayTargets.length > 0) await sleepMs(80);

        var startedAt = performance.now();
        var sentBytes = 0;

        for (var seq = 0; seq < totalChunks; seq++) {
          if (state.cancelledTransfers.has(item.id)) {
            ok = false;
            errorMsg = 'Cancelled by user';
            break;
          }
          var start = seq * chunkSize;
          var end = Math.min(start + chunkSize, item.file.size);
          var buf = await item.file.slice(start, end).arrayBuffer();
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
              state.bc.postMessage({
                type: 'file-chunk',
                from: localClientId,
                target: p.id,
                id: item.id,
                seq: seq,
                total: totalChunks,
                chunk: chunk,
              });
            });
          }
          if (relayTargets.length > 0 && outState) {
            await waitForWindowRoom(outState, seq);
            if (state.cancelledTransfers.has(item.id)) {
              ok = false;
              errorMsg = 'Cancelled by user';
              break;
            }
            var b64 = bytesToBase64(chunk);
            for (var r = 0; r < relayTargets.length; r++) {
              await publishChunkReliable(
                { type: 'file-chunk', target: relayTargets[r].id, id: item.id, seq: seq, total: totalChunks, b64: b64 },
                useHttpsChunkFallback
              );
            }
            await sleepMs(useHttpsChunkFallback ? 42 : 8);
          }

          sentBytes += chunk.byteLength;
          var elapsed = Math.max((performance.now() - startedAt) / 1000, 0.05);
          item.speedMbps = sentBytes / (1024 * 1024) / elapsed;
          var rawPct = item.file.size > 0 ? Math.round((sentBytes / item.file.size) * 100) : 100;
          item.progress = relayTargets.length > 0 ? Math.min(99, rawPct) : Math.min(100, rawPct);
          liveRecord.progress = item.progress;
          liveRecord.speedMbps = item.speedMbps;
          el.speedLabel.textContent = item.speedMbps.toFixed(2) + ' MB/s';
          renderQueueList();
          renderHistoryList();
        }

        if (ok) {
          for (var k = 0; k < p2pTargets.length; k++) {
            var dcDone = state.rtcSessions.get(p2pTargets[k].id).dc;
            if (dcDone && dcDone.readyState === 'open') {
              await waitForDcDrain(dcDone);
              dcDone.send(JSON.stringify({ t: 'file-done', id: item.id, totalChunks: totalChunks, size: item.file.size }));
            }
          }
          localTargets.forEach(function (p) {
            state.bc &&
              state.bc.postMessage({
                type: 'file-done',
                from: localClientId,
                target: p.id,
                id: item.id,
                totalChunks: totalChunks,
                size: item.file.size,
              });
          });
          relayTargets.forEach(function (p) {
            publishSignal(
              { type: 'file-done', target: p.id, id: item.id, totalChunks: totalChunks, size: item.file.size },
              true,
              false
            );
          });

          if (relayTargets.length > 0 && outState) {
            var verifyRes = await verifyAndRecoverRelayTransfer(
              item.file,
              item.id,
              chunkSize,
              totalChunks,
              relayTargets,
              outState,
              useHttpsChunkFallback
            );
            if (!verifyRes.ok) {
              ok = false;
              errorMsg = verifyRes.error || 'Receiver did not confirm complete file';
            }
          }
        }
      }
    } finally {
      state.activeOutgoingCount = Math.max(0, state.activeOutgoingCount - 1);
      if (outState) state.outgoingTransfers.delete(item.id);
      state.outgoingTargets.delete(item.id);
      state.cancelledTransfers.delete(item.id);
    }

    item.status = 'completed';
    item.progress = ok ? 100 : item.progress;

    var existingIdx = state.history.findIndex(function (h) {
      return h.id === item.id;
    });
    if (existingIdx !== -1) {
      liveRecord.savedTo = ok ? 'Sent' : errorMsg === 'Cancelled by user' ? 'Cancelled' : 'Failed';
      liveRecord.speedMbps = item.speedMbps;
      liveRecord.progress = ok ? 100 : 0;
      liveRecord.status = ok ? 'completed' : 'failed';
      liveRecord.errorMessage = ok ? '' : errorMsg;
      state.history[existingIdx] = liveRecord;
      await dbPutTransfer(liveRecord);
    }
    renderQueueList();
    renderHistoryList();
    return { ok: ok, error: errorMsg };
  }

  /* ===================== WHATSAPP / TELEGRAM BUBBLE ACTIONS ===================== */
  function clearReplyBar() {
    state.replyingTo = null;
    if (el.replyPreviewBar) el.replyPreviewBar.hidden = true;
  }

  function startReplyToRecord(record) {
    state.openMenuId = null;
    var senderLabel = record.direction === 'sent' ? state.deviceName : record.peerName || 'Connected Device';
    var preview =
      record.kind === 'message'
        ? String(record.text || record.name || '').slice(0, 120)
        : '📎 ' + (record.name || 'file');
    state.replyingTo = { id: record.id, senderName: senderLabel, preview: preview };
    if (el.replyPreviewSender) el.replyPreviewSender.textContent = 'Replying to ' + senderLabel;
    if (el.replyPreviewText) el.replyPreviewText.textContent = preview;
    if (el.replyPreviewBar) el.replyPreviewBar.hidden = false;
    renderHistoryList();
    setTimeout(function () {
      el.messageInput && el.messageInput.focus();
    }, 40);
  }

  function closeForwardModal() {
    state.forwardModalRecord = null;
    if (el.forwardModalBackdrop) el.forwardModalBackdrop.hidden = true;
  }

  function openForwardModal(record) {
    state.openMenuId = null;
    renderHistoryList();
    if (state.peers.size === 0) {
      showToast('Connect a device first to forward');
      return;
    }
    state.forwardModalRecord = record;
    if (el.forwardModalPreview) {
      el.forwardModalPreview.textContent =
        record.kind === 'message'
          ? '"' + String(record.text || record.name || '').slice(0, 80) + '"'
          : '📎 ' + record.name + ' (' + formatBytes(record.size) + ')';
    }
    if (el.forwardTargetList) {
      el.forwardTargetList.innerHTML = '';

      var allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'forward-target-btn';
      var allAv = document.createElement('span');
      allAv.className = 'wa-avatar wa-avatar--all';
      allAv.textContent = 'ALL';
      var allBody = document.createElement('span');
      allBody.className = 'wa-chat-row__body';
      var allName = document.createElement('span');
      allName.className = 'wa-chat-row__name';
      allName.textContent = 'All Connected Devices';
      var allSub = document.createElement('span');
      allSub.className = 'wa-chat-row__sub';
      allSub.textContent = 'Broadcast to all ' + state.peers.size + ' paired ' + (state.peers.size === 1 ? 'device' : 'devices');
      allBody.appendChild(allName);
      allBody.appendChild(allSub);
      allBtn.appendChild(allAv);
      allBtn.appendChild(allBody);
      allBtn.addEventListener('click', function () {
        var rec = state.forwardModalRecord;
        closeForwardModal();
        if (rec) sendExistingRecordToTarget(rec, null, { forwarded: true });
      });
      el.forwardTargetList.appendChild(allBtn);

      state.peers.forEach(function (peer) {
        var pBtn = document.createElement('button');
        pBtn.type = 'button';
        pBtn.className = 'forward-target-btn';
        var av = document.createElement('span');
        av.className = 'wa-avatar wa-avatar--device';
        av.textContent = initials(peer.name);
        var body = document.createElement('span');
        body.className = 'wa-chat-row__body';
        var nameEl = document.createElement('span');
        nameEl.className = 'wa-chat-row__name';
        nameEl.textContent = peer.name;
        var subEl = document.createElement('span');
        subEl.className = 'wa-chat-row__sub';
        subEl.textContent = peer.platform + ' · ' + (peer.transport === 'p2p' ? 'P2P Direct' : 'Connected');
        body.appendChild(nameEl);
        body.appendChild(subEl);
        pBtn.appendChild(av);
        pBtn.appendChild(body);
        pBtn.addEventListener('click', function () {
          var rec = state.forwardModalRecord;
          closeForwardModal();
          if (rec) sendExistingRecordToTarget(rec, peer.id, { forwarded: true });
        });
        el.forwardTargetList.appendChild(pBtn);
      });
    }
    if (el.forwardModalBackdrop) el.forwardModalBackdrop.hidden = false;
  }

  function closeRenameModal() {
    state.renameModalRecord = null;
    if (el.renameModalBackdrop) el.renameModalBackdrop.hidden = true;
  }

  function openRenameModal(record) {
    state.openMenuId = null;
    renderHistoryList();
    state.renameModalRecord = record;
    var isMsg = record.kind === 'message';
    if (el.renameModalTitle) {
      el.renameModalTitle.textContent = isMsg ? 'Rename / Edit Saved Message' : 'Rename File';
    }
    if (el.renameModalLabel) {
      el.renameModalLabel.textContent = isMsg ? 'New message text' : 'New file name';
    }
    if (el.renameModalInput) {
      el.renameModalInput.value = isMsg ? record.text || record.name || '' : record.name || '';
    }
    if (el.renameModalBackdrop) el.renameModalBackdrop.hidden = false;
    setTimeout(function () {
      if (el.renameModalInput) {
        el.renameModalInput.focus();
        el.renameModalInput.select();
      }
    }, 40);
  }

  async function confirmRenameModal() {
    var record = state.renameModalRecord;
    if (!record || !el.renameModalInput) return;
    var cleaned = el.renameModalInput.value.trim();
    if (!cleaned) {
      showToast('Please enter a non-empty name');
      return;
    }
    var isMsg = record.kind === 'message';
    var safeName = isMsg ? cleaned.slice(0, 60) : cleaned.replace(/[\\/:*?"<>|]/g, '_');
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === record.id) {
        if (isMsg) {
          state.history[i].text = cleaned;
          state.history[i].name = safeName;
          state.history[i].size = cleaned.length;
        } else {
          state.history[i].name = safeName;
        }
        await dbPutTransfer(state.history[i]);
        break;
      }
    }
    if (!isMsg) {
      var stored = state.fileStore.get(record.id);
      if (stored) stored.name = safeName;
    }
    closeRenameModal();
    renderHistoryList();
    showToast(isMsg ? 'Message renamed' : 'Renamed to "' + safeName + '"');
  }

  function cancelRecordTransfer(record) {
    state.openMenuId = null;
    if (record.status === 'sending' || record.status === 'receiving') {
      cancelTransferById(record.id, 'Cancelled by user');
      state.incomingBuffers.delete(record.id);
      state.queue = state.queue.filter(function (row) {
        return row.id !== record.id;
      });
      for (var i = 0; i < state.history.length; i++) {
        if (state.history[i].id === record.id) {
          state.history[i].status = 'failed';
          state.history[i].savedTo = 'Cancelled';
          state.history[i].errorMessage = 'Cancelled by user';
          dbPutTransfer(state.history[i]);
          break;
        }
      }
      renderQueueList();
      renderHistoryList();
      showToast('Cancelled ' + record.name);
    } else {
      renderHistoryList();
      showToast('No active transfer to cancel');
    }
  }

  async function saveRecordCopy(record) {
    state.openMenuId = null;
    renderHistoryList();
    if (record.kind === 'message') {
      var body = record.text || record.name || '';
      var blob = new Blob([record.peerName + ' (' + formatTime(record.timestamp) + ')\n\n' + body + '\n'], {
        type: 'text/plain;charset=utf-8',
      });
      var url = URL.createObjectURL(blob);
      var safeTitle =
        String(record.name || 'message')
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 36) || 'message';
      var savedTo = await saveBlobToPcDestination(blob, url, safeTitle + '.txt');
      setTimeout(function () {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {}
      }, 4000);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(body).catch(function () {});
      }
      showToast('Message saved (' + savedTo + ')');
      return;
    }

    var stored = state.fileStore.get(record.id);
    if (stored && stored.blob) {
      var dest = await saveBlobToPcDestination(stored.blob, stored.url, record.name || stored.name);
      showToast('Saved "' + record.name + '" to ' + dest);
      return;
    }
    if (record.blobUrl) {
      triggerAutoBrowserDownload(record.blobUrl, record.name);
      showToast('Saving "' + record.name + '"...');
      return;
    }
    showToast('File is from an earlier session — check your Downloads folder or tap Resend');
  }

  async function deleteRecordItem(record) {
    state.openMenuId = null;
    if (record.status === 'sending' || record.status === 'receiving') {
      cancelTransferById(record.id, 'Deleted');
    }
    state.incomingBuffers.delete(record.id);
    var stored = state.fileStore.get(record.id);
    if (stored) {
      try {
        URL.revokeObjectURL(stored.url);
      } catch (e) {}
      state.fileStore.delete(record.id);
    }
    state.queue = state.queue.filter(function (row) {
      return row.id !== record.id;
    });
    state.history = state.history.filter(function (h) {
      return h.id !== record.id;
    });
    if (state.activeFileModalRecord && state.activeFileModalRecord.id === record.id) {
      closeFileModal();
    }
    await dbDeleteTransfer(record.id);
    renderQueueList();
    renderHistoryList();
    showToast(record.kind === 'message' ? 'Message deleted' : 'Deleted "' + record.name + '"');
  }

  async function sendExistingRecordToTarget(record, explicitTargetPeerId, opts) {
    if (state.peers.size === 0) {
      showToast('Connect a device first');
      return;
    }

    var matchedPeer =
      explicitTargetPeerId !== undefined
        ? explicitTargetPeerId
          ? state.peers.get(explicitTargetPeerId) || null
          : null
        : (state.selectedTargetId ? state.peers.get(state.selectedTargetId) : null) ||
          (record.peerId ? state.peers.get(record.peerId) : null) ||
          null;
    var targets = matchedPeer ? [matchedPeer] : Array.from(state.peers.values());
    var targetPeerId = matchedPeer ? matchedPeer.id : null;
    var targetName = matchedPeer ? matchedPeer.name : 'All Connected (' + state.peers.size + ')';
    var isForward = Boolean(opts && opts.forwarded);

    if (record.kind === 'message') {
      var msgBody = String(record.text || record.name || '').trim();
      if (!msgBody) return;
      sendChatMessage(msgBody, targetPeerId, [], { forwarded: isForward });
      showToast((isForward ? 'Forwarded' : 'Resent') + ' message to ' + targetName);
      return;
    }

    var stored = state.fileStore.get(record.id);
    var fileToSend = (opts && opts.replacementFile) || null;
    if (!fileToSend && stored && stored.blob) {
      var currentName = record.name || stored.name;
      fileToSend =
        stored.blob instanceof File && stored.blob.name === currentName
          ? stored.blob
          : new File([stored.blob], currentName, {
              type: stored.mime || record.mime || 'application/octet-stream',
            });
    }
    if (!fileToSend) {
      state.resendPickerContext = {
        record: record,
        targetPeerId: explicitTargetPeerId,
        forwarded: isForward,
      };
      if (el.resendFileInput) el.resendFileInput.click();
      return;
    }

    var effectiveName = opts && opts.replacementFile ? opts.replacementFile.name : record.name || fileToSend.name;
    var resendItem = {
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      file: fileToSend,
      status: 'sending',
      progress: 0,
      speedMbps: 0,
    };
    state.queue.push(resendItem);
    renderQueueList();
    showToast((isForward ? 'Forwarding ' : 'Resending ') + effectiveName + ' to ' + targetName + '...');

    var res = await sendSingleFileReliable(resendItem, targets, targetPeerId, targetName, record.caption || '', {
      forwarded: isForward,
      overrideFileName: effectiveName,
    });
    state.queue = state.queue.filter(function (row) {
      return row.id !== resendItem.id;
    });
    renderQueueList();
    showToast(
      res.ok
        ? (isForward ? 'Forwarded ' : 'Resent ') + effectiveName + ' to ' + targetName
        : 'Transfer failed: ' + res.error
    );
  }

  async function resendHistoryFile(record, replacementFile) {
    await sendExistingRecordToTarget(record, undefined, { replacementFile: replacementFile });
  }

  async function sendQueuedFiles() {
    if (state.peers.size === 0) return;
    persistOneHourSession(state.roomId, true);

    var captionText = el.messageInput ? el.messageInput.value.trim() : '';
    var pending = state.queue.filter(function (item) {
      return item.status === 'queued';
    });
    var activeReply = state.replyingTo;
    var replyOpts = activeReply
      ? { replyToSender: activeReply.senderName, replyToText: activeReply.preview }
      : {};

    if (pending.length === 0) {
      if (captionText) {
        clearReplyBar();
        sendChatMessage(captionText, undefined, [], replyOpts);
        el.messageInput.value = '';
        renderQueueList();
      }
      return;
    }

    if (el.messageInput) el.messageInput.value = '';
    clearReplyBar();
    var selectedPeer = state.selectedTargetId ? state.peers.get(state.selectedTargetId) : null;
    var targets = selectedPeer ? [selectedPeer] : Array.from(state.peers.values());
    var targetName = selectedPeer ? selectedPeer.name : 'All Connected (' + state.peers.size + ')';
    var targetPeerId = selectedPeer ? selectedPeer.id : null;

    var allOk = true;
    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      item.status = 'sending';
      renderQueueList();
      var itemCaption = i === 0 ? captionText : '';
      var itemOpts = i === 0 ? replyOpts : {};
      var res = await sendSingleFileReliable(item, targets, targetPeerId, targetName, itemCaption, itemOpts);
      if (!res.ok) allOk = false;
    }

    state.queue = state.queue.filter(function (row) {
      return row.status !== 'completed';
    });
    renderQueueList();
    showToast(
      allOk
        ? captionText
          ? 'Files + message sent to ' + targetName
          : 'Files sent to ' + targetName
        : 'Some files did not finish on ' + targetName + ' — use the dropdown menu to Resend'
    );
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
    if (isFallbackGitHubRepo()) {
      await loadReleaseConfigOnly();
    } else {
      loadReleaseConfigOnly();
    }
    syncApkAndQrLinks();
    el.apkVersionLabel.textContent = 'v' + state.latestRelease.versionName;

    // Fast-path QR scan handoff BEFORE waiting on IndexedDB
    var earlyParams = new URLSearchParams(window.location.search);
    var earlyUrlRoom = sanitizeRoomCode(earlyParams.get('room'));
    if (
      earlyUrlRoom.length >= 4 &&
      (earlyParams.get('pair') === '1' || /Android/i.test(navigator.userAgent)) &&
      earlyParams.get('web') !== '1'
    ) {
      state.roomId = earlyUrlRoom;
      handleAndroidHandoff(earlyUrlRoom);
    }

    await openLocalDb();
    await migrateLegacyLocalStorageHistory();
    state.history = await dbGetAllTransfers();
    var savedFolderHandle = await dbLoadSetting('outputDirHandle');
    if (savedFolderHandle) state.outputDirHandle = savedFolderHandle;
    updateOutputFolderUi();
    fetchLatestReleaseInfo();

    if (el.githubRepoForm) {
      el.githubRepoForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var parsed = parseGitHubRepoSpec(el.githubRepoInput && el.githubRepoInput.value);
        if (!parsed) {
          showToast('Enter a valid GitHub repo like owner/LANBridge');
          return;
        }
        saveConfiguredGitHubRepo(parsed);
        state.latestRelease.apkUrl =
          'https://github.com/' + parsed.user + '/' + parsed.repo + '/releases/latest/download/app-release.apk';
        syncApkAndQrLinks();
        fetchLatestReleaseInfo();
        showToast('GitHub release repo set to ' + parsed.user + '/' + parsed.repo);
      });
    }
    if (el.apkLink) {
      el.apkLink.addEventListener('click', function (e) {
        if (isFallbackGitHubRepo()) {
          e.preventDefault();
          setSettingsOpen(true);
          if (el.githubRepoInput) el.githubRepoInput.focus();
          showToast('Enter your GitHub repo (e.g. owner/LANBridge) and click Save first');
        }
      });
    }
    if (earlyParams.get('setup_repo') === '1' && isFallbackGitHubRepo()) {
      setSettingsOpen(true);
      if (el.githubRepoInput) el.githubRepoInput.focus();
    }

    function setSessionMenuOpen(open) {
      if (!el.sessionMenuDropdown) return;
      el.sessionMenuDropdown.hidden = !open;
      el.openSettingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      el.openSettingsBtn.classList.toggle('icon-btn--active', open);
    }

    el.openSettingsBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = el.sessionMenuDropdown ? el.sessionMenuDropdown.hidden : false;
      setSessionMenuOpen(willOpen);
    });
    if (el.sessionMenuDropdown) {
      el.sessionMenuDropdown.addEventListener('click', function (e) {
        e.stopPropagation();
      });
    }
    if (el.menuToggleQrBtn) {
      el.menuToggleQrBtn.addEventListener('click', function () {
        el.qrPanel.hidden = !el.qrPanel.hidden;
        el.toggleQrBtn.classList.toggle('icon-btn--active', !el.qrPanel.hidden);
        setSessionMenuOpen(false);
      });
    }
    if (el.menuCopyLinkBtn) {
      el.menuCopyLinkBtn.addEventListener('click', function () {
        setSessionMenuOpen(false);
        copyPairingLink();
      });
    }
    if (el.menuNewSessionBtn) {
      el.menuNewSessionBtn.addEventListener('click', function () {
        setSessionMenuOpen(false);
        setRoom(generateRoomCode(8), true);
        showToast('New session created');
      });
    }
    if (el.menuOpenSettingsBtn) {
      el.menuOpenSettingsBtn.addEventListener('click', function () {
        setSessionMenuOpen(false);
        setSettingsOpen(true);
      });
    }
    el.androidPairOpenAppBtn.addEventListener('click', function (e) {
      clearAndroidHandoffTimers();
      state.autoApkDownloadTriggered = false;
      if (isInAppWebViewOrNonChrome()) {
        e.preventDefault();
        launchAndroidAppWithFallback(state.roomId, true);
      }
      // In Chrome / Google Lens Chrome Custom Tabs, do NOT preventDefault():
      // let Chrome natively handle the real user click on <a href="intent://...;S.browser_fallback_url=<GITHUB_APK>;end">
      // so Android OS checks PackageManager immediately and either opens LANBridge or downloads the APK!
    });
    el.androidIntentBtn.addEventListener('click', function (e) {
      clearAndroidHandoffTimers();
      state.autoApkDownloadTriggered = false;
      if (isInAppWebViewOrNonChrome()) {
        e.preventDefault();
        launchAndroidAppWithFallback(state.roomId, true);
      }
    });
    el.androidPairApkBtn.addEventListener('click', function (e) {
      clearAndroidHandoffTimers();
      if (isFallbackGitHubRepo()) {
        e.preventDefault();
        state.autoApkDownloadTriggered = false;
        if (el.androidPairRepoForm) {
          el.androidPairRepoForm.hidden = false;
          if (el.androidPairRepoInput) el.androidPairRepoInput.focus();
        }
        showToast('Enter your GitHub repo (owner/LANBridge) below to download the APK');
        return;
      }
      state.autoApkDownloadTriggered = true;
    });
    if (el.androidPairRepoForm) {
      el.androidPairRepoForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var parsed = parseGitHubRepoSpec(el.androidPairRepoInput && el.androidPairRepoInput.value);
        if (!parsed) {
          showToast('Enter a valid GitHub repo like owner/LANBridge');
          return;
        }
        saveConfiguredGitHubRepo(parsed);
        state.latestRelease.apkUrl =
          'https://github.com/' + parsed.user + '/' + parsed.repo + '/releases/latest/download/app-release.apk';
        syncApkAndQrLinks();
        fetchLatestReleaseInfo();
        state.autoApkDownloadTriggered = false;
        triggerGitHubApkDownload(getBrowserApkDownloadUrl(), state.roomId || '');
      });
    }
    el.androidPairWebBtn.addEventListener('click', function () {
      clearAndroidHandoffTimers();
      state.userChoseMobileWeb = true;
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
    if (el.closeFileModalBtn) el.closeFileModalBtn.addEventListener('click', closeFileModal);
    if (el.fileModalCloseFootBtn) el.fileModalCloseFootBtn.addEventListener('click', closeFileModal);
    if (el.fileModalBackdrop) {
      el.fileModalBackdrop.addEventListener('click', function (e) {
        if (e.target === el.fileModalBackdrop) closeFileModal();
      });
    }
    if (el.fileModalResendBtn) {
      el.fileModalResendBtn.addEventListener('click', function () {
        var rec = state.activeFileModalRecord;
        closeFileModal();
        if (rec) resendHistoryFile(rec, null);
      });
    }
    if (el.resendFileInput) {
      el.resendFileInput.addEventListener('change', function () {
        var picked = el.resendFileInput.files && el.resendFileInput.files[0];
        var ctx = state.resendPickerContext;
        state.resendPickerContext = null;
        el.resendFileInput.value = '';
        if (picked && ctx && ctx.record) {
          sendExistingRecordToTarget(ctx.record, ctx.targetPeerId, {
            forwarded: ctx.forwarded,
            replacementFile: picked,
          });
        }
      });
    }
    if (el.cancelReplyBtn) el.cancelReplyBtn.addEventListener('click', clearReplyBar);
    if (el.closeForwardModalBtn) el.closeForwardModalBtn.addEventListener('click', closeForwardModal);
    if (el.forwardModalBackdrop) {
      el.forwardModalBackdrop.addEventListener('click', function (e) {
        if (e.target === el.forwardModalBackdrop) closeForwardModal();
      });
    }
    if (el.closeRenameModalBtn) el.closeRenameModalBtn.addEventListener('click', closeRenameModal);
    if (el.cancelRenameModalBtn) el.cancelRenameModalBtn.addEventListener('click', closeRenameModal);
    if (el.renameModalBackdrop) {
      el.renameModalBackdrop.addEventListener('click', function (e) {
        if (e.target === el.renameModalBackdrop) closeRenameModal();
      });
    }
    if (el.renameModalForm) {
      el.renameModalForm.addEventListener('submit', function (e) {
        e.preventDefault();
        confirmRenameModal();
      });
    }
    window.addEventListener('click', function () {
      if (state.openMenuId) {
        state.openMenuId = null;
        renderHistoryList();
      }
      if (el.sessionMenuDropdown && !el.sessionMenuDropdown.hidden) {
        setSessionMenuOpen(false);
      }
    });
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.openMenuId) {
          state.openMenuId = null;
          renderHistoryList();
        }
        if (el.sessionMenuDropdown && !el.sessionMenuDropdown.hidden) setSessionMenuOpen(false);
        if (el.forwardModalBackdrop && !el.forwardModalBackdrop.hidden) closeForwardModal();
        if (el.renameModalBackdrop && !el.renameModalBackdrop.hidden) closeRenameModal();
        if (el.fileModalBackdrop && !el.fileModalBackdrop.hidden) closeFileModal();
        if (el.settingsBackdrop && !el.settingsBackdrop.hidden) setSettingsOpen(false);
      }
    });

    el.deviceNameForm.addEventListener('submit', function (e) {
      e.preventDefault();
      saveDeviceName(el.deviceNameInput.value);
    });

    el.toggleQrBtn.addEventListener('click', function () {
      el.qrPanel.hidden = !el.qrPanel.hidden;
      el.toggleQrBtn.classList.toggle('icon-btn--active', !el.qrPanel.hidden);
    });

    if (el.heroMenuBtn) {
      el.heroMenuBtn.addEventListener('click', function () {
        setSettingsOpen(true);
      });
    }
    el.settingsNewRoomBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8), true);
      setSettingsOpen(false);
      showToast('New session created');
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
      if (!state.ntfySource || state.ntfySource.readyState === 2) {
        connectNtfySse();
      }
      for (var i = 0; i < state.brokers.length; i++) {
        if (!state.brokers[i].ready) openBroker(state.brokers[i]);
      }
      announceHello(null);
      showToast('Reconnecting signaling & P2P...');
    });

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

    function refreshOnlineDevicesNow() {
      if (!state.ntfySource || state.ntfySource.readyState === 2) {
        connectNtfySse();
      }
      for (var i = 0; i < state.brokers.length; i++) {
        if (!state.brokers[i].ready) openBroker(state.brokers[i]);
      }
      announceHello(null);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        refreshOnlineDevicesNow();
        requestScreenWakeLock();
      }
    });
    window.addEventListener('focus', function () {
      refreshOnlineDevicesNow();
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
    window.addEventListener('offline', updateOnlineOfflineUi);

    window.addEventListener('online', function () {
      updateOnlineOfflineUi();
      if (!state.ntfySource || state.ntfySource.readyState === 2) {
        connectNtfySse();
      }
      for (var i = 0; i < state.brokers.length; i++) {
        if (!state.brokers[i].ready) openBroker(state.brokers[i]);
      }
      announceHello(null);
    });
    window.addEventListener('beforeunload', function (e) {
      if (hasActiveTransfers()) {
        e.preventDefault();
        e.returnValue = '';
        return;
      }
      clearRetainedPresence();
      publishSignal({ type: 'leave' });
      if (state.bc) {
        try {
          state.bc.postMessage({ type: 'leave', from: localClientId });
        } catch (err) {}
      }
    });

    state.sessionClockTimer = setInterval(updateSessionTimerUi, 30000);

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
