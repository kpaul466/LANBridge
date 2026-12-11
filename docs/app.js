/**
 * LANBridge Static GitHub Pages Portal — Single-Screen QR Pairing & Lazy WebRTC Bridge
 * Renders the QR code immediately with zero blocking ESM dependencies.
 */

(function () {
  'use strict';

  // Configurable fallback repository constants (auto-detected on *.github.io/<repo>/)
  var FALLBACK_GITHUB_USER = 'lanbridge-dev';
  var FALLBACK_GITHUB_REPO = 'lanbridge-share';
  var ANDROID_PACKAGE_ID = 'com.lanbridge.share';
  var TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
  var CHUNK_SIZE = 64 * 1024;

  var el = {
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
    transferDrawer: document.getElementById('transferDrawer'),
    peerLabel: document.getElementById('peerLabel'),
    speedLabel: document.getElementById('speedLabel'),
    dropZone: document.getElementById('dropZone'),
    fileInput: document.getElementById('fileInput'),
    transferList: document.getElementById('transferList'),
    toast: document.getElementById('toast'),
  };

  var state = {
    roomId: '',
    room: null,
    actions: null,
    peers: new Set(),
    transfers: [],
    incomingChunks: new Map(),
    toastTimer: null,
  };

  function detectGitHubRepo() {
    var host = window.location.hostname;
    var path = window.location.pathname;
    if (host.endsWith('.github.io')) {
      var user = host.replace('.github.io', '').trim();
      var segments = path.split('/').filter(Boolean);
      var repo = segments[0] || FALLBACK_GITHUB_REPO;
      if (user && repo) {
        return { user: user, repo: repo };
      }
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
    for (var i = 0; i < bytes.length; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  }

  function sanitizeRoomCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 16);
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

    // Use qrcode-generator global if loaded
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

    // Fallback: dynamically load ESM QR library if script tag hasn't loaded yet
    import('https://esm.sh/qrcode@1.5.4')
      .then(function (mod) {
        var QRCode = mod.default || mod;
        return QRCode.toCanvas(canvas, payload, {
          width: 248,
          margin: 1,
          color: { dark: '#090D16', light: '#FFFFFF' },
        });
      })
      .catch(function () {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#090D16';
        ctx.font = '14px monospace';
        ctx.fillText('Room: ' + state.roomId, 44, 128);
      });
  }

  function handleAndroidHandoff(roomId) {
    var params = new URLSearchParams(window.location.search);
    var isAndroid = /Android/i.test(navigator.userAgent);
    var isPairScan = params.get('pair') === '1';
    var intentUri = buildAndroidIntentUri(roomId);
    var apkUrl = getApkDownloadUrl();

    el.androidIntentBtn.href = intentUri;
    el.androidDirectApkBtn.href = apkUrl;

    if (isAndroid) {
      el.androidHandoff.hidden = false;
      if (isPairScan) {
        window.setTimeout(function () {
          window.location.href = intentUri;
        }, 350);
      }
    }
  }

  function renderTransferList() {
    el.transferList.innerHTML = '';
    for (var i = 0; i < state.transfers.length; i++) {
      var item = state.transfers[i];
      var li = document.createElement('li');
      li.className = 'transfer-row';

      var nameSpan = document.createElement('span');
      nameSpan.className = 'transfer-row__name';
      nameSpan.textContent = item.name;
      li.appendChild(nameSpan);

      if (item.blobUrl) {
        var dl = document.createElement('a');
        dl.className = 'transfer-row__dl';
        dl.href = item.blobUrl;
        dl.download = item.name;
        dl.textContent = 'Download';
        li.appendChild(dl);
      } else {
        var meta = document.createElement('span');
        meta.className = 'transfer-row__meta';
        meta.textContent = item.progress + '%';
        li.appendChild(meta);
      }

      el.transferList.appendChild(li);
    }
  }

  function updatePeerUi() {
    var count = state.peers.size;
    if (count > 0) {
      el.statusText.textContent = count + ' connected';
      el.statusText.className = 'status-text status-text--connected';
      el.peerLabel.textContent = count + (count === 1 ? ' peer connected' : ' peers connected');
      el.transferDrawer.hidden = false;
    } else {
      el.statusText.textContent = 'Scan to pair';
      el.statusText.className = 'status-text';
      el.transferDrawer.hidden = true;
    }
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
    updatePeerUi();

    // Load Trystero dynamically so a CDN hiccup can never block the QR page
    import('https://esm.sh/trystero@0.27.0')
      .then(function (mod) {
        var room = mod.joinRoom({ appId: TRYSTERO_APP_ID }, roomId);
        state.room = room;

        var fileMetaAction = room.makeAction('file-meta');
        var fileChunkAction = room.makeAction('file-chunk');
        var fileDoneAction = room.makeAction('file-done');
        state.actions = {
          fileMetaAction: fileMetaAction,
          fileChunkAction: fileChunkAction,
          fileDoneAction: fileDoneAction,
        };

        room.onPeerJoin(function (ctx) {
          state.peers.add(ctx.peerId);
          updatePeerUi();
          showToast('Device paired');
        });

        room.onPeerLeave(function (ctx) {
          state.peers.delete(ctx.peerId);
          updatePeerUi();
        });

        fileMetaAction.onMessage(function (meta) {
          if (!meta || !meta.id) return;
          state.incomingChunks.set(meta.id, {
            chunks: [],
            size: Number(meta.size) || 0,
            mime: meta.mime || 'application/octet-stream',
            received: 0,
            startedAt: performance.now(),
          });
          state.transfers.unshift({ id: meta.id, name: meta.name || 'file', progress: 0, blobUrl: null });
          renderTransferList();
        });

        fileChunkAction.onMessage(function (chunkData, ctx) {
          var id = ctx && ctx.metadata && ctx.metadata.id;
          var bucket = state.incomingChunks.get(id);
          if (!bucket) return;
          var bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData);
          bucket.chunks.push(bytes);
          bucket.received += bytes.byteLength;
          var elapsed = Math.max((performance.now() - bucket.startedAt) / 1000, 0.05);
          el.speedLabel.textContent = (bucket.received / (1024 * 1024) / elapsed).toFixed(2) + ' MB/s';
          var pct = bucket.size > 0 ? Math.min(100, Math.round((bucket.received / bucket.size) * 100)) : 100;
          for (var i = 0; i < state.transfers.length; i++) {
            if (state.transfers[i].id === id) state.transfers[i].progress = pct;
          }
          renderTransferList();
        });

        fileDoneAction.onMessage(function (payload) {
          var id = payload && payload.id;
          var bucket = state.incomingChunks.get(id);
          if (!bucket) return;
          var blob = new Blob(bucket.chunks, { type: bucket.mime });
          var url = URL.createObjectURL(blob);
          state.incomingChunks.delete(id);
          for (var i = 0; i < state.transfers.length; i++) {
            if (state.transfers[i].id === id) {
              state.transfers[i].progress = 100;
              state.transfers[i].blobUrl = url;
            }
          }
          renderTransferList();
          showToast('File ready to download');
        });
      })
      .catch(function (err) {
        console.warn('WebRTC signaling deferred:', err);
      });
  }

  async function sendFiles(fileList) {
    if (!state.actions || state.peers.size === 0) return;
    var files = Array.from(fileList || []);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var id = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      var row = { id: id, name: file.name, progress: 0, blobUrl: null };
      state.transfers.unshift(row);
      renderTransferList();

      await state.actions.fileMetaAction.send({
        id: id,
        name: file.name,
        size: file.size,
        mime: file.type || 'application/octet-stream',
      });

      var startedAt = performance.now();
      var offset = 0;
      while (offset < file.size) {
        var buf = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        var chunk = new Uint8Array(buf);
        await state.actions.fileChunkAction.send(chunk, { metadata: { id: id, offset: offset } });
        offset += chunk.byteLength;
        var elapsed = Math.max((performance.now() - startedAt) / 1000, 0.05);
        el.speedLabel.textContent = (offset / (1024 * 1024) / elapsed).toFixed(2) + ' MB/s';
        row.progress = Math.min(100, Math.round((offset / file.size) * 100));
        renderTransferList();
      }
      await state.actions.fileDoneAction.send({ id: id });
      row.progress = 100;
      renderTransferList();
    }
    showToast('Transfer complete');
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
      } else {
        showToast(link);
      }
    });

    el.dropZone.addEventListener('click', function () {
      el.fileInput.click();
    });
    el.fileInput.addEventListener('change', function () {
      sendFiles(el.fileInput.files);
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
      sendFiles(e.dataTransfer && e.dataTransfer.files);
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
