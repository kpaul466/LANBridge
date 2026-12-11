/**
 * LANBridge Static GitHub Pages Portal — WhatsApp Web Layout
 * - Left sidebar: QR code + Connected Devices list (always visible)
 * - Right pane: WhatsApp Web file stream (received left, sent right) + multi-file composer
 * - Dual-transport: Trystero WebRTC (Nostr relays + STUN) + BroadcastChannel local tab bridge
 * - Post-scan App Version Check & automatic WebRTC update push for Android clients
 */

(function () {
  'use strict';

  var FALLBACK_GITHUB_USER = 'lanbridge-dev';
  var FALLBACK_GITHUB_REPO = 'lanbridge-share';
  var ANDROID_PACKAGE_ID = 'com.lanbridge.share';
  var TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
  var HISTORY_STORAGE_KEY = 'lanbridge_file_history_v1';
  var CHUNK_SIZE = 64 * 1024;
  var DEFAULT_LATEST_VERSION = { versionCode: 2, versionName: '1.1.0' };

  var el = {
    appShell: document.getElementById('appShell'),
    statusText: document.getElementById('statusText'),
    toggleQrBtn: document.getElementById('toggleQrBtn'),
    qrPanel: document.getElementById('qrPanel'),
    qrCanvas: document.getElementById('qrCanvas'),
    roomCode: document.getElementById('roomCode'),
    copyLinkBtn: document.getElementById('copyLinkBtn'),
    regenerateBtn: document.getElementById('regenerateBtn'),
    apkLink: document.getElementById('apkLink'),
    apkVersionLabel: document.getElementById('apkVersionLabel'),
    androidHandoff: document.getElementById('androidHandoff'),
    androidIntentBtn: document.getElementById('androidIntentBtn'),
    androidDirectApkBtn: document.getElementById('androidDirectApkBtn'),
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
    pushUpdateBtn: document.getElementById('pushUpdateBtn'),
    speedLabel: document.getElementById('speedLabel'),
    downloadAllBtn: document.getElementById('downloadAllBtn'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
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
    composerDropTrigger: document.getElementById('composerDropTrigger'),
    composerPrompt: document.getElementById('composerPrompt'),
    sendQueueBtn: document.getElementById('sendQueueBtn'),
    toast: document.getElementById('toast'),
  };

  var localClientId = 'web-' + Math.random().toString(36).slice(2, 10);

  var state = {
    roomId: '',
    deviceName: detectDeviceName(),
    latestRelease: {
      versionCode: DEFAULT_LATEST_VERSION.versionCode,
      versionName: DEFAULT_LATEST_VERSION.versionName,
      apkUrl: getApkDownloadUrl(),
    },
    room: null,
    actions: null,
    bc: null,
    peers: new Map(), // peerId -> { id, name, platform, transport, versionCode, versionName, updatePushed }
    selectedTargetId: null, // null = All Connected Devices
    searchQuery: '',
    queue: [],
    history: loadSavedHistory(),
    historyTab: 'all',
    incomingBuffers: new Map(),
    toastTimer: null,
    helloTimer: null,
  };

  function detectDeviceName() {
    var ua = navigator.userAgent;
    if (/Android/i.test(ua)) return 'Android Browser';
    if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
    if (/Mac/i.test(ua)) return 'Mac Browser';
    if (/Win/i.test(ua)) return 'Windows Browser';
    if (/Linux/i.test(ua)) return 'Linux Browser';
    return 'Web Device';
  }

  function detectGitHubRepo() {
    var ghParam = new URLSearchParams(window.location.search).get('gh');
    if (ghParam && ghParam.indexOf('/') !== -1) {
      var parts = ghParam.split('/');
      if (parts[0] && parts[1]) return { user: parts[0].trim(), repo: parts[1].trim() };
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
        el.apkLink.href = apkUrl;
        el.apkVersionLabel.textContent = 'v' + vName;
        if (state.roomId) {
          drawQrOnCanvas(buildQrScanUrl(state.roomId));
          el.androidIntentBtn.href = buildAndroidIntentUri(state.roomId);
          el.androidDirectApkBtn.href = apkUrl;
        }
        checkAllConnectedPeersForUpdates();
        return state.latestRelease;
      })
      .catch(function () {
        return state.latestRelease;
      });
  }

  function buildAndroidIntentUri(roomId) {
    var repo = detectGitHubRepo();
    var apkUrl = state.latestRelease.apkUrl || getApkDownloadUrl();
    var params = new URLSearchParams();
    params.set('room', roomId);
    params.set('gh', repo.user + '/' + repo.repo);
    params.set('latestCode', String(state.latestRelease.versionCode));
    params.set('latestName', state.latestRelease.versionName);
    params.set('apkUrl', apkUrl);
    return (
      'intent://pair?' +
      params.toString() +
      '#Intent;scheme=lanbridge;package=' +
      ANDROID_PACKAGE_ID +
      ';S.browser_fallback_url=' +
      encodeURIComponent(apkUrl) +
      ';end'
    );
  }

  function buildQrScanUrl(roomId) {
    var repo = detectGitHubRepo();
    var url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.set('pair', '1');
    url.searchParams.set('gh', repo.user + '/' + repo.repo);
    url.searchParams.set('v', String(state.latestRelease.versionCode));
    url.searchParams.set('latestName', state.latestRelease.versionName);
    return url.toString();
  }

  function buildCleanPairingUrl(roomId) {
    var url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.delete('pair');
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

  function loadSavedHistory() {
    try {
      var raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveHistoryToStorage() {
    try {
      var serializable = state.history
        .filter(function (item) {
          return item.status === 'completed';
        })
        .slice(0, 120)
        .map(function (item) {
          return {
            id: item.id,
            name: item.name,
            size: item.size,
            direction: item.direction,
            peerId: item.peerId || null,
            peerName: item.peerName,
            speedMbps: item.speedMbps,
            progress: 100,
            status: 'completed',
            timestamp: item.timestamp,
          };
        });
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(serializable));
    } catch (e) {}
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.toast.hidden = true;
    }, 2600);
  }

  function drawQrOnCanvas(payload) {
    var canvas = el.qrCanvas;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (typeof window.qrcode === 'function') {
      var qr = window.qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      var count = qr.getModuleCount();
      var size = canvas.width;
      var quiet = 8;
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

    import('https://esm.sh/qrcode@1.5.4')
      .then(function (mod) {
        var QRCode = mod.default || mod;
        return QRCode.toCanvas(canvas, payload, {
          width: 196,
          margin: 1,
          color: { dark: '#090D16', light: '#FFFFFF' },
        });
      })
      .catch(function () {});
  }

  function handleAndroidHandoff(roomId) {
    var params = new URLSearchParams(window.location.search);
    var isAndroid = /Android/i.test(navigator.userAgent);
    var isPairScan = params.get('pair') === '1';
    var intentUri = buildAndroidIntentUri(roomId);
    el.androidIntentBtn.href = intentUri;
    el.androidDirectApkBtn.href = state.latestRelease.apkUrl || getApkDownloadUrl();

    if (isAndroid) {
      el.androidHandoff.hidden = false;
      if (isPairScan) {
        window.setTimeout(function () {
          window.location.href = intentUri;
        }, 350);
      }
    }
  }

  function isPeerOutdated(peer) {
    if (!peer || !peer.versionCode) return false;
    return Number(peer.versionCode) < Number(state.latestRelease.versionCode);
  }

  function pushUpdateToPeer(peer, silent) {
    if (!peer || !state.actions || peer.transport !== 'webrtc') return;
    var payload = {
      versionCode: state.latestRelease.versionCode,
      versionName: state.latestRelease.versionName,
      apkUrl: state.latestRelease.apkUrl || getApkDownloadUrl(),
    };
    state.actions.appUpdateAction
      .send(payload, { target: peer.id })
      .then(function () {
        peer.updatePushed = true;
        if (!silent) showToast('Update v' + payload.versionName + ' pushed to ' + peer.name);
        renderSidebarAndHeader();
      })
      .catch(function () {});
  }

  function checkAllConnectedPeersForUpdates() {
    state.peers.forEach(function (peer) {
      if (isPeerOutdated(peer) && !peer.updatePushed) {
        pushUpdateToPeer(peer, false);
      }
    });
  }

  function renderSidebarAndHeader() {
    var count = state.peers.size;
    if (state.selectedTargetId && !state.peers.has(state.selectedTargetId)) {
      state.selectedTargetId = null;
    }

    el.peerCountMeta.textContent = count + ' online';
    el.allCountLabel.textContent = count + ' online';

    if (count > 0) {
      el.statusText.textContent = count + (count === 1 ? ' device connected' : ' devices connected');
      el.statusText.className = 'wa-status wa-status--connected';
      el.emptyDevicesHint.hidden = true;
    } else {
      el.statusText.textContent = 'Room ' + state.roomId + ' · Waiting';
      el.statusText.className = 'wa-status';
      el.emptyDevicesHint.hidden = false;
    }

    el.targetAllBtn.className =
      state.selectedTargetId === null ? 'wa-chat-row wa-chat-row--active' : 'wa-chat-row';

    var query = state.searchQuery.trim().toLowerCase();
    el.devicesList.innerHTML = '';

    state.peers.forEach(function (peer) {
      if (query && peer.name.toLowerCase().indexOf(query) === -1 && peer.platform.toLowerCase().indexOf(query) === -1) {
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
        renderHistoryList();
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
      timeEl.textContent = 'Online';
      top.appendChild(nameEl);
      top.appendChild(timeEl);

      var subEl = document.createElement('span');
      if (isPeerOutdated(peer)) {
        subEl.className = 'wa-chat-row__update';
        subEl.textContent =
          'v' + (peer.versionName || '1.0') + ' -> Update v' + state.latestRelease.versionName + (peer.updatePushed ? ' pushed' : ' ready');
      } else {
        subEl.className = 'wa-chat-row__sub';
        subEl.textContent =
          peer.platform + (peer.versionName ? ' · v' + peer.versionName : '') + ' · ' + (peer.transport === 'local' ? 'Local Tab' : 'WebRTC');
      }

      body.appendChild(top);
      body.appendChild(subEl);
      btn.appendChild(avatar);
      btn.appendChild(body);
      li.appendChild(btn);
      el.devicesList.appendChild(li);
    });

    // Update right chat header
    if (state.selectedTargetId) {
      var peer = state.peers.get(state.selectedTargetId);
      el.activeAvatar.className = 'wa-avatar wa-avatar--device wa-avatar--online';
      el.activeAvatar.textContent = initials(peer.name);
      el.activeChatTitle.textContent = peer.name;
      el.activeChatSub.textContent =
        peer.platform +
        (peer.versionName ? ' · Installed v' + peer.versionName : '') +
        ' · Connected directly';
      el.pushUpdateBtn.hidden = !isPeerOutdated(peer);
      el.composerPrompt.textContent = 'Drop files or click to select multiple files for ' + peer.name + '...';
    } else {
      el.activeAvatar.className = 'wa-avatar wa-avatar--all';
      el.activeAvatar.textContent = 'ALL';
      el.activeChatTitle.textContent = 'All Connected Devices';
      el.activeChatSub.textContent =
        count > 0
          ? count + (count === 1 ? ' device online' : ' devices online') + ' · Bidirectional multi-file transfer'
          : 'Scan the QR code on the left to pair your Android phone or another browser';
      el.pushUpdateBtn.hidden = true;
      el.composerPrompt.textContent =
        count > 0
          ? 'Drop files anywhere or click to select multiple files for all devices...'
          : 'Select files now — they will be ready to send as soon as a device connects...';
    }

    renderQueueList();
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
    el.sendQueueBtn.disabled = readyCount === 0 || state.peers.size === 0;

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
      if (state.historyTab !== 'all' && item.direction !== state.historyTab) return false;
      if (state.selectedTargetId && item.peerId && item.peerId !== state.selectedTargetId) return false;
      return true;
    });

    var downloadableCount = state.history.filter(function (i) {
      return i.direction === 'received' && i.blobUrl;
    }).length;
    el.downloadAllBtn.hidden = downloadableCount < 2;
    el.clearHistoryBtn.hidden = state.history.length === 0;

    el.emptyStreamState.hidden = filtered.length > 0;
    el.historyList.innerHTML = '';

    // WhatsApp Web order: oldest at top, newest at bottom
    var chronological = filtered.slice().reverse();
    chronological.forEach(function (item) {
      var li = document.createElement('li');
      li.className =
        item.direction === 'sent'
          ? 'wa-bubble-row wa-bubble-row--sent'
          : 'wa-bubble-row wa-bubble-row--received';

      var bubble = document.createElement('div');
      bubble.className = 'wa-bubble';

      var peerHeader = document.createElement('div');
      peerHeader.className = 'wa-bubble__peer';
      peerHeader.textContent =
        item.direction === 'received' ? item.peerName : 'Sent to ' + item.peerName;
      bubble.appendChild(peerHeader);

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
      main.appendChild(info);

      if (item.direction === 'received' && item.blobUrl) {
        var dl = document.createElement('a');
        dl.className = 'btn btn--cyan btn--sm';
        dl.href = item.blobUrl;
        dl.download = item.name;
        dl.textContent = 'Save';
        main.appendChild(dl);
      }

      bubble.appendChild(main);

      if (item.status !== 'completed') {
        var track = document.createElement('div');
        track.className = 'progress-track';
        var fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = item.progress + '%';
        track.appendChild(fill);
        bubble.appendChild(track);
      }

      var foot = document.createElement('div');
      foot.className = 'wa-bubble__foot';
      var timeSpan = document.createElement('span');
      timeSpan.textContent = formatTime(item.timestamp);
      var statusSpan = document.createElement('span');
      statusSpan.className = 'wa-bubble__check';
      statusSpan.textContent = item.status === 'completed' ? (item.direction === 'sent' ? '✓✓ Sent' : '✓ Saved') : 'Transferring...';
      foot.appendChild(timeSpan);
      foot.appendChild(statusSpan);
      bubble.appendChild(foot);

      li.appendChild(bubble);
      el.historyList.appendChild(li);
    });

    el.chatStream.scrollTop = el.chatStream.scrollHeight;
  }

  function registerIncomingFileMeta(meta, peerId, peerName) {
    if (!meta || !meta.id) return;
    state.incomingBuffers.set(meta.id, {
      chunks: [],
      size: Number(meta.size) || 0,
      mime: meta.mime || 'application/octet-stream',
      received: 0,
      startedAt: performance.now(),
    });
    state.history.unshift({
      id: meta.id,
      name: meta.name || 'file',
      size: Number(meta.size) || 0,
      direction: 'received',
      peerId: peerId,
      peerName: peerName,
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

  function registerIncomingFileDone(id) {
    var bucket = state.incomingBuffers.get(id);
    if (!bucket) return;
    var blob = new Blob(bucket.chunks, { type: bucket.mime });
    var url = URL.createObjectURL(blob);
    state.incomingBuffers.delete(id);
    for (var i = 0; i < state.history.length; i++) {
      if (state.history[i].id === id) {
        state.history[i].progress = 100;
        state.history[i].status = 'completed';
        state.history[i].blobUrl = url;
      }
    }
    saveHistoryToStorage();
    renderHistoryList();
    showToast('File received and saved to history');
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
        });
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
        if (!existed) showToast((msg.name || 'Browser Tab') + ' connected');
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
      }
    };

    bc.postMessage({
      type: 'hello',
      from: localClientId,
      name: state.deviceName,
      platform: navigator.platform || 'Browser',
    });

    window.addEventListener('beforeunload', function () {
      if (state.bc) {
        try {
          state.bc.postMessage({ type: 'leave', from: localClientId });
        } catch (e) {}
      }
    });
  }

  function connectWebRtcLazily(roomId) {
    clearInterval(state.helloTimer);
    if (state.room) {
      try {
        state.room.leave();
      } catch (e) {}
      state.room = null;
      state.actions = null;
    }
    state.peers.clear();
    renderSidebarAndHeader();
    connectLocalBroadcastBridge(roomId);

    import('https://esm.sh/trystero@0.27.0')
      .then(function (mod) {
        var room = mod.joinRoom(
          {
            appId: TRYSTERO_APP_ID,
            relayConfig: { redundancy: 6 },
            rtcConfig: {
              iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
              ],
            },
          },
          roomId
        );
        state.room = room;

        var helloAction = room.makeAction('peer-hello');
        var fileMetaAction = room.makeAction('file-meta');
        var fileChunkAction = room.makeAction('file-chunk');
        var fileDoneAction = room.makeAction('file-done');
        var appUpdateAction = room.makeAction('app-update');

        state.actions = {
          helloAction: helloAction,
          fileMetaAction: fileMetaAction,
          fileChunkAction: fileChunkAction,
          fileDoneAction: fileDoneAction,
          appUpdateAction: appUpdateAction,
        };

        function sendHello(targetId) {
          var opts = targetId ? { target: targetId } : undefined;
          helloAction
            .send({ name: state.deviceName, platform: navigator.platform || 'Browser' }, opts)
            .catch(function () {});
        }

        room.onPeerJoin(
          function (ctx) {
            state.peers.set(ctx.peerId, {
              id: ctx.peerId,
              name: 'Device ' + ctx.peerId.slice(0, 5),
              platform: 'WebRTC',
              transport: 'webrtc',
              versionCode: null,
              versionName: null,
              updatePushed: false,
            });
            sendHello(ctx.peerId);
            renderSidebarAndHeader();
            showToast('Device connected');
          },
          { replay: true }
        );

        room.onPeerLeave(function (ctx) {
          state.peers.delete(ctx.peerId);
          renderSidebarAndHeader();
        });

        helloAction.onMessage(function (data, ctx) {
          var prev = state.peers.get(ctx.peerId) || { id: ctx.peerId, updatePushed: false };
          var updated = {
            id: ctx.peerId,
            name: (data && data.name) || prev.name || 'Device ' + ctx.peerId.slice(0, 5),
            platform: (data && data.platform) || prev.platform || 'Browser',
            transport: 'webrtc',
            versionCode: data && data.versionCode ? Number(data.versionCode) : prev.versionCode || null,
            versionName: data && data.versionName ? String(data.versionName) : prev.versionName || null,
            updatePushed: Boolean(prev.updatePushed),
          };
          state.peers.set(ctx.peerId, updated);
          renderSidebarAndHeader();

          // Check installed Android app version and push update immediately after scanning!
          if (isPeerOutdated(updated) && !updated.updatePushed) {
            pushUpdateToPeer(updated, false);
          }
        });

        fileMetaAction.onMessage(function (meta, ctx) {
          var peer = state.peers.get(ctx.peerId);
          registerIncomingFileMeta(meta, ctx.peerId, peer ? peer.name : 'Connected Device');
        });

        fileChunkAction.onMessage(function (chunkData, ctx) {
          var id = ctx && ctx.metadata && ctx.metadata.id;
          if (id) registerIncomingFileChunk(id, chunkData);
        });

        fileDoneAction.onMessage(function (payload) {
          if (payload && payload.id) registerIncomingFileDone(payload.id);
        });

        state.helloTimer = setInterval(function () {
          if (state.peers.size > 0) sendHello(null);
        }, 12000);
      })
      .catch(function (err) {
        console.warn('WebRTC signaling deferred:', err);
      });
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

  async function sendQueuedFiles() {
    if (state.peers.size === 0) return;

    var selectedPeer = state.selectedTargetId ? state.peers.get(state.selectedTargetId) : null;
    var sendToLocal = selectedPeer
      ? selectedPeer.transport === 'local'
      : Array.from(state.peers.values()).some(function (p) {
          return p.transport === 'local';
        });
    var sendToWebRtc = selectedPeer
      ? selectedPeer.transport === 'webrtc'
      : Array.from(state.peers.values()).some(function (p) {
          return p.transport === 'webrtc';
        });

    var targetOption = selectedPeer && selectedPeer.transport === 'webrtc' ? { target: selectedPeer.id } : undefined;
    var targetName = selectedPeer ? selectedPeer.name : 'All Connected (' + state.peers.size + ')';
    var targetPeerId = selectedPeer ? selectedPeer.id : null;

    var pending = state.queue.filter(function (item) {
      return item.status === 'queued';
    });

    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      item.status = 'sending';
      renderQueueList();

      var metaPayload = {
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        mime: item.file.type || 'application/octet-stream',
      };

      if (sendToWebRtc && state.actions) {
        await state.actions.fileMetaAction.send(metaPayload, targetOption);
      }
      if (sendToLocal && state.bc) {
        state.bc.postMessage({
          type: 'file-meta',
          from: localClientId,
          target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
          meta: metaPayload,
        });
      }

      var startedAt = performance.now();
      var offset = 0;
      while (offset < item.file.size) {
        var buf = await item.file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        var chunk = new Uint8Array(buf);

        if (sendToWebRtc && state.actions) {
          var chunkOpts = { metadata: { id: item.id, offset: offset } };
          if (selectedPeer && selectedPeer.transport === 'webrtc') chunkOpts.target = selectedPeer.id;
          await state.actions.fileChunkAction.send(chunk, chunkOpts);
        }
        if (sendToLocal && state.bc) {
          state.bc.postMessage({
            type: 'file-chunk',
            from: localClientId,
            target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
            id: item.id,
            chunk: chunk,
          });
        }

        offset += chunk.byteLength;
        var elapsed = Math.max((performance.now() - startedAt) / 1000, 0.05);
        item.speedMbps = offset / (1024 * 1024) / elapsed;
        item.progress = Math.min(100, Math.round((offset / item.file.size) * 100));
        el.speedLabel.textContent = item.speedMbps.toFixed(2) + ' MB/s';
        renderQueueList();
      }

      if (sendToWebRtc && state.actions) {
        await state.actions.fileDoneAction.send({ id: item.id }, targetOption);
      }
      if (sendToLocal && state.bc) {
        state.bc.postMessage({
          type: 'file-done',
          from: localClientId,
          target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
          id: item.id,
        });
      }

      item.status = 'completed';
      item.progress = 100;

      state.history.unshift({
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        direction: 'sent',
        peerId: targetPeerId,
        peerName: targetName,
        speedMbps: item.speedMbps,
        progress: 100,
        status: 'completed',
        timestamp: Date.now(),
        blobUrl: null,
      });
      saveHistoryToStorage();
      renderQueueList();
      renderHistoryList();
    }

    state.queue = state.queue.filter(function (row) {
      return row.status !== 'completed';
    });
    renderQueueList();
    showToast('Files sent');
  }

  function setRoom(roomId) {
    state.roomId = roomId;
    el.roomCode.textContent = roomId;
    var cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', cleanUrl.toString());

    drawQrOnCanvas(buildQrScanUrl(roomId));
    handleAndroidHandoff(roomId);
    connectWebRtcLazily(roomId);
  }

  function init() {
    el.apkLink.href = getApkDownloadUrl();
    el.apkVersionLabel.textContent = 'v' + state.latestRelease.versionName;
    fetchLatestReleaseInfo();

    el.toggleQrBtn.addEventListener('click', function () {
      el.qrPanel.hidden = !el.qrPanel.hidden;
    });

    el.regenerateBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8));
      showToast('New QR room generated');
    });

    el.copyLinkBtn.addEventListener('click', function () {
      var link = buildCleanPairingUrl(state.roomId);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () {
          showToast('Pairing link copied');
        });
      }
    });

    el.deviceSearchInput.addEventListener('input', function () {
      state.searchQuery = el.deviceSearchInput.value || '';
      renderSidebarAndHeader();
    });

    el.targetAllBtn.addEventListener('click', function () {
      state.selectedTargetId = null;
      el.appShell.classList.add('wa-shell--chat-open');
      renderSidebarAndHeader();
      renderHistoryList();
    });

    el.mobileBackBtn.addEventListener('click', function () {
      el.appShell.classList.remove('wa-shell--chat-open');
    });

    el.pushUpdateBtn.addEventListener('click', function () {
      if (!state.selectedTargetId) return;
      var peer = state.peers.get(state.selectedTargetId);
      if (peer) pushUpdateToPeer(peer, false);
    });

    el.attachMediaBtn.addEventListener('click', function () {
      el.mediaInput.click();
    });
    el.attachFileBtn.addEventListener('click', function () {
      el.fileInput.click();
    });
    el.composerDropTrigger.addEventListener('click', function () {
      el.fileInput.click();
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
          var a = document.createElement('a');
          a.href = item.blobUrl;
          a.download = item.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      });
    });

    el.clearHistoryBtn.addEventListener('click', function () {
      state.history = state.history.filter(function (i) {
        return i.status !== 'completed';
      });
      saveHistoryToStorage();
      renderHistoryList();
      showToast('File history cleared');
    });

    document.querySelectorAll('[data-history-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.historyTab = btn.getAttribute('data-history-tab') || 'all';
        document.querySelectorAll('[data-history-tab]').forEach(function (b) {
          b.className =
            b.getAttribute('data-history-tab') === state.historyTab
              ? 'tab-btn tab-btn--active'
              : 'tab-btn';
        });
        renderHistoryList();
      });
    });

    var fromUrl = sanitizeRoomCode(new URLSearchParams(window.location.search).get('room'));
    setRoom(fromUrl.length >= 4 ? fromUrl : generateRoomCode(8));
    renderHistoryList();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
