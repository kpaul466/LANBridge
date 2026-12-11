/**
 * LANBridge Static GitHub Pages Portal
 * - Idle: Single centered QR code card
 * - Connected: QR + Connected Devices on left, Multi-File Sharing & Saved History on right
 */

(function () {
  'use strict';

  var FALLBACK_GITHUB_USER = 'lanbridge-dev';
  var FALLBACK_GITHUB_REPO = 'lanbridge-share';
  var ANDROID_PACKAGE_ID = 'com.lanbridge.share';
  var TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
  var HISTORY_STORAGE_KEY = 'lanbridge_file_history_v1';
  var CHUNK_SIZE = 64 * 1024;

  var el = {
    stage: document.getElementById('stage'),
    statusText: document.getElementById('statusText'),
    qrCanvas: document.getElementById('qrCanvas'),
    roomCode: document.getElementById('roomCode'),
    copyLinkBtn: document.getElementById('copyLinkBtn'),
    regenerateBtn: document.getElementById('regenerateBtn'),
    apkLink: document.getElementById('apkLink'),
    apkRepoLabel: document.getElementById('apkRepoLabel'),
    androidHandoff: document.getElementById('androidHandoff'),
    androidIntentBtn: document.getElementById('androidIntentBtn'),
    androidDirectApkBtn: document.getElementById('androidDirectApkBtn'),
    devicesCard: document.getElementById('devicesCard'),
    peerCountMeta: document.getElementById('peerCountMeta'),
    targetAllBtn: document.getElementById('targetAllBtn'),
    devicesList: document.getElementById('devicesList'),
    transferWorkspace: document.getElementById('transferWorkspace'),
    sendTargetSubtitle: document.getElementById('sendTargetSubtitle'),
    speedLabel: document.getElementById('speedLabel'),
    dropZone: document.getElementById('dropZone'),
    browseBtn: document.getElementById('browseBtn'),
    fileInput: document.getElementById('fileInput'),
    queueMeta: document.getElementById('queueMeta'),
    clearQueueBtn: document.getElementById('clearQueueBtn'),
    sendQueueBtn: document.getElementById('sendQueueBtn'),
    queueList: document.getElementById('queueList'),
    downloadAllBtn: document.getElementById('downloadAllBtn'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    historyList: document.getElementById('historyList'),
    toast: document.getElementById('toast'),
  };

  var state = {
    roomId: '',
    deviceName: detectDeviceName(),
    room: null,
    actions: null,
    peers: new Map(), // peerId -> { id, name, platform }
    selectedTargetId: null, // null = all peers
    queue: [], // { id, file, status, progress, speedMbps }
    history: loadSavedHistory(), // persisted records + live session blobUrl
    historyTab: 'all',
    incomingBuffers: new Map(),
    toastTimer: null,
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

  function buildAndroidIntentUri(roomId) {
    var apkUrl = encodeURIComponent(getApkDownloadUrl());
    return (
      'intent://pair?room=' +
      encodeURIComponent(roomId) +
      '#Intent;scheme=lanbridge;package=' +
      ANDROID_PACKAGE_ID +
      ';S.browser_fallback_url=' +
      apkUrl +
      ';end'
    );
  }

  function buildQrScanUrl(roomId) {
    var url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.set('pair', '1');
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
        .slice(0, 100)
        .map(function (item) {
          return {
            id: item.id,
            name: item.name,
            size: item.size,
            direction: item.direction,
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
    }, 2400);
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

    import('https://esm.sh/qrcode@1.5.4')
      .then(function (mod) {
        var QRCode = mod.default || mod;
        return QRCode.toCanvas(canvas, payload, {
          width: 248,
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
    el.androidDirectApkBtn.href = getApkDownloadUrl();

    if (isAndroid) {
      el.androidHandoff.hidden = false;
      if (isPairScan) {
        window.setTimeout(function () {
          window.location.href = intentUri;
        }, 350);
      }
    }
  }

  function updateConnectedLayout() {
    var count = state.peers.size;
    var connected = count > 0;

    if (state.selectedTargetId && !state.peers.has(state.selectedTargetId)) {
      state.selectedTargetId = null;
    }

    el.stage.className = connected ? 'stage stage--connected' : 'stage';
    el.devicesCard.hidden = !connected;
    el.transferWorkspace.hidden = !connected;

    if (connected) {
      el.statusText.textContent = count + ' connected';
      el.statusText.className = 'status-text status-text--connected';
      el.peerCountMeta.textContent = count + ' online';
    } else {
      el.statusText.textContent = 'Scan to pair';
      el.statusText.className = 'status-text';
    }

    renderDevicesList();
    renderQueueList();
    renderHistoryList();
  }

  function renderDevicesList() {
    el.targetAllBtn.className =
      state.selectedTargetId === null ? 'device-row device-row--active' : 'device-row';

    var targetName = state.selectedTargetId
      ? (state.peers.get(state.selectedTargetId) || { name: 'Selected Device' }).name
      : 'all connected devices';
    el.sendTargetSubtitle.textContent = 'Direct bidirectional transfer to ' + targetName;

    el.devicesList.innerHTML = '';
    state.peers.forEach(function (peer) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        state.selectedTargetId === peer.id ? 'device-row device-row--active' : 'device-row';
      btn.addEventListener('click', function () {
        state.selectedTargetId = peer.id;
        renderDevicesList();
      });

      var main = document.createElement('span');
      main.className = 'device-row__main';
      var nameEl = document.createElement('span');
      nameEl.className = 'device-row__name';
      nameEl.textContent = peer.name;
      var metaEl = document.createElement('span');
      metaEl.className = 'device-row__meta';
      metaEl.textContent = peer.platform + ' · ' + peer.id.slice(0, 6);
      main.appendChild(nameEl);
      main.appendChild(metaEl);

      var stateEl = document.createElement('span');
      stateEl.className = 'device-row__state';
      stateEl.textContent = state.selectedTargetId === peer.id ? 'Selected' : 'Online';

      btn.appendChild(main);
      btn.appendChild(stateEl);
      li.appendChild(btn);
      el.devicesList.appendChild(li);
    });
  }

  function renderQueueList() {
    var pending = state.queue.filter(function (i) {
      return i.status === 'queued';
    });
    var totalBytes = state.queue.reduce(function (sum, i) {
      return sum + i.file.size;
    }, 0);
    el.queueMeta.textContent =
      state.queue.length +
      (state.queue.length === 1 ? ' file' : ' files') +
      (totalBytes > 0 ? ' · ' + formatBytes(totalBytes) : '');
    el.clearQueueBtn.hidden = state.queue.length === 0;
    el.sendQueueBtn.disabled = pending.length === 0 || state.peers.size === 0;

    el.queueList.innerHTML = '';
    state.queue.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'file-row';

      var top = document.createElement('div');
      top.className = 'file-row__top';

      var info = document.createElement('div');
      info.className = 'file-row__info';
      var name = document.createElement('span');
      name.className = 'file-row__name';
      name.textContent = item.file.name;
      var meta = document.createElement('div');
      meta.className = 'file-row__meta';
      meta.textContent =
        formatBytes(item.file.size) +
        ' · ' +
        (item.status === 'completed'
          ? 'Sent'
          : item.status === 'sending'
            ? item.progress + '% · ' + item.speedMbps.toFixed(2) + ' MB/s'
            : 'Queued');
      info.appendChild(name);
      info.appendChild(meta);
      top.appendChild(info);

      if (item.status === 'queued') {
        var rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'btn btn--ghost btn--sm';
        rm.textContent = 'Remove';
        rm.addEventListener('click', function () {
          state.queue = state.queue.filter(function (row) {
            return row.id !== item.id;
          });
          renderQueueList();
        });
        top.appendChild(rm);
      }

      li.appendChild(top);

      var track = document.createElement('div');
      track.className = 'progress-track';
      var fill = document.createElement('div');
      fill.className =
        item.status === 'completed' ? 'progress-fill progress-fill--done' : 'progress-fill';
      fill.style.width = item.progress + '%';
      track.appendChild(fill);
      li.appendChild(track);

      el.queueList.appendChild(li);
    });
  }

  function renderHistoryList() {
    var filtered = state.history.filter(function (item) {
      if (state.historyTab === 'all') return true;
      return item.direction === state.historyTab;
    });

    var downloadableCount = state.history.filter(function (i) {
      return i.direction === 'received' && i.blobUrl;
    }).length;
    el.downloadAllBtn.hidden = downloadableCount < 2;
    el.clearHistoryBtn.hidden = state.history.length === 0;

    if (filtered.length === 0) {
      el.historyList.innerHTML = '<li class="empty-item">No transfers recorded yet.</li>';
      return;
    }

    el.historyList.innerHTML = '';
    filtered.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'file-row';

      var top = document.createElement('div');
      top.className = 'file-row__top';

      var info = document.createElement('div');
      info.className = 'file-row__info';
      var name = document.createElement('span');
      name.className = 'file-row__name';
      name.textContent = item.name;
      var meta = document.createElement('div');
      meta.className = 'file-row__meta';
      var dirLabel = item.direction === 'received' ? 'From ' : 'To ';
      meta.textContent =
        dirLabel +
        item.peerName +
        ' · ' +
        formatBytes(item.size) +
        ' · ' +
        (item.status === 'completed'
          ? (item.speedMbps || 0).toFixed(2) + ' MB/s · ' + formatTime(item.timestamp)
          : item.progress + '%');
      info.appendChild(name);
      info.appendChild(meta);
      top.appendChild(info);

      if (item.direction === 'received' && item.blobUrl) {
        var dl = document.createElement('a');
        dl.className = 'btn btn--cyan btn--sm';
        dl.href = item.blobUrl;
        dl.download = item.name;
        dl.textContent = 'Download';
        top.appendChild(dl);
      }

      li.appendChild(top);

      if (item.status !== 'completed') {
        var track = document.createElement('div');
        track.className = 'progress-track';
        var fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = item.progress + '%';
        track.appendChild(fill);
        li.appendChild(track);
      }

      el.historyList.appendChild(li);
    });
  }

  function connectWebRtcLazily(roomId) {
    if (state.room) {
      try {
        state.room.leave();
      } catch (e) {}
      state.room = null;
      state.actions = null;
    }
    state.peers.clear();
    updateConnectedLayout();

    import('https://esm.sh/trystero@0.27.0')
      .then(function (mod) {
        var room = mod.joinRoom({ appId: TRYSTERO_APP_ID }, roomId);
        state.room = room;

        var helloAction = room.makeAction('peer-hello');
        var fileMetaAction = room.makeAction('file-meta');
        var fileChunkAction = room.makeAction('file-chunk');
        var fileDoneAction = room.makeAction('file-done');
        state.actions = {
          helloAction: helloAction,
          fileMetaAction: fileMetaAction,
          fileChunkAction: fileChunkAction,
          fileDoneAction: fileDoneAction,
        };

        room.onPeerJoin(function (ctx) {
          state.peers.set(ctx.peerId, {
            id: ctx.peerId,
            name: 'Peer ' + ctx.peerId.slice(0, 5),
            platform: 'WebRTC',
          });
          helloAction
            .send({ name: state.deviceName, platform: navigator.platform || 'Browser' }, { target: ctx.peerId })
            .catch(function () {});
          updateConnectedLayout();
          showToast('Device connected');
        });

        room.onPeerLeave(function (ctx) {
          state.peers.delete(ctx.peerId);
          updateConnectedLayout();
        });

        helloAction.onMessage(function (data, ctx) {
          var prev = state.peers.get(ctx.peerId) || { id: ctx.peerId };
          state.peers.set(ctx.peerId, {
            id: ctx.peerId,
            name: (data && data.name) || prev.name || 'Peer ' + ctx.peerId.slice(0, 5),
            platform: (data && data.platform) || 'Browser',
          });
          updateConnectedLayout();
        });

        fileMetaAction.onMessage(function (meta, ctx) {
          if (!meta || !meta.id) return;
          var peerName = (state.peers.get(ctx.peerId) || { name: 'Peer' }).name;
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
            peerName: peerName,
            speedMbps: 0,
            progress: 0,
            status: 'receiving',
            timestamp: Date.now(),
            blobUrl: null,
          });
          renderHistoryList();
        });

        fileChunkAction.onMessage(function (chunkData, ctx) {
          var id = ctx && ctx.metadata && ctx.metadata.id;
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
        });

        fileDoneAction.onMessage(function (payload) {
          var id = payload && payload.id;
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
        });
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
    if (!state.actions || state.peers.size === 0) return;
    var targetOption = state.selectedTargetId ? { target: state.selectedTargetId } : undefined;
    var targetName = state.selectedTargetId
      ? (state.peers.get(state.selectedTargetId) || { name: 'Peer' }).name
      : 'All Connected (' + state.peers.size + ')';

    var pending = state.queue.filter(function (item) {
      return item.status === 'queued';
    });

    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      item.status = 'sending';
      renderQueueList();

      await state.actions.fileMetaAction.send(
        {
          id: item.id,
          name: item.file.name,
          size: item.file.size,
          mime: item.file.type || 'application/octet-stream',
        },
        targetOption
      );

      var startedAt = performance.now();
      var offset = 0;
      while (offset < item.file.size) {
        var buf = await item.file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        var chunk = new Uint8Array(buf);
        var chunkOpts = { metadata: { id: item.id, offset: offset } };
        if (state.selectedTargetId) chunkOpts.target = state.selectedTargetId;
        await state.actions.fileChunkAction.send(chunk, chunkOpts);
        offset += chunk.byteLength;

        var elapsed = Math.max((performance.now() - startedAt) / 1000, 0.05);
        item.speedMbps = offset / (1024 * 1024) / elapsed;
        item.progress = Math.min(100, Math.round((offset / item.file.size) * 100));
        el.speedLabel.textContent = item.speedMbps.toFixed(2) + ' MB/s';
        renderQueueList();
      }

      await state.actions.fileDoneAction.send({ id: item.id }, targetOption);
      item.status = 'completed';
      item.progress = 100;

      state.history.unshift({
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        direction: 'sent',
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

    showToast('All queued files sent');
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
    var repo = detectGitHubRepo();
    el.apkLink.href = getApkDownloadUrl();
    el.apkRepoLabel.textContent = repo.user + '/' + repo.repo;

    el.regenerateBtn.addEventListener('click', function () {
      setRoom(generateRoomCode(8));
      showToast('New QR generated');
    });

    el.copyLinkBtn.addEventListener('click', function () {
      var link = buildCleanPairingUrl(state.roomId);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () {
          showToast('Pairing link copied');
        });
      }
    });

    el.targetAllBtn.addEventListener('click', function () {
      state.selectedTargetId = null;
      renderDevicesList();
    });

    el.browseBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      el.fileInput.click();
    });
    el.dropZone.addEventListener('click', function () {
      el.fileInput.click();
    });
    el.fileInput.addEventListener('change', function () {
      enqueueFiles(el.fileInput.files);
      el.fileInput.value = '';
    });
    el.dropZone.addEventListener('dragover', function (e) {
      e.preventDefault();
      el.dropZone.classList.add('dropzone--active');
    });
    el.dropZone.addEventListener('dragleave', function () {
      el.dropZone.classList.remove('dropzone--active');
    });
    el.dropZone.addEventListener('drop', function (e) {
      e.preventDefault();
      el.dropZone.classList.remove('dropzone--active');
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
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
