/**
 * LANBridge Web Portal — Zero-Config QR & Serverless WebRTC Bridge
 * Ready for static GitHub Pages deployment from /docs
 */

import QRCode from 'https://esm.sh/qrcode@1.5.4';
import { joinRoom } from 'https://esm.sh/trystero@0.27.0';

// ============================================================================
// Configurable Fallback Repository Constants
// Automatically overridden when hosted on https://<user>.github.io/<repo>/
// ============================================================================
const FALLBACK_GITHUB_USER = 'lanbridge-dev';
const FALLBACK_GITHUB_REPO = 'lanbridge-share';
const APP_VERSION = 'v1.0.0';
const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
const TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
const CHUNK_SIZE = 64 * 1024; // 64 KB chunks

// ============================================================================
// DOM Elements
// ============================================================================
const el = {
  connectionPill: document.getElementById('connectionPill'),
  connectionText: document.getElementById('connectionText'),
  apkDownloadBtn: document.getElementById('apkDownloadBtn'),
  apkVersionBadge: document.getElementById('apkVersionBadge'),
  deviceNameInput: document.getElementById('deviceNameInput'),
  qrCanvas: document.getElementById('qrCanvas'),
  roomCodeDisplay: document.getElementById('roomCodeDisplay'),
  radarRoomEcho: document.getElementById('radarRoomEcho'),
  regenerateRoomBtn: document.getElementById('regenerateRoomBtn'),
  customRoomForm: document.getElementById('customRoomForm'),
  customRoomInput: document.getElementById('customRoomInput'),
  pairingLinkInput: document.getElementById('pairingLinkInput'),
  copyLinkBtn: document.getElementById('copyLinkBtn'),
  repoSourceHint: document.getElementById('repoSourceHint'),
  peerCountLabel: document.getElementById('peerCountLabel'),
  radarEmptyState: document.getElementById('radarEmptyState'),
  peerList: document.getElementById('peerList'),
  dropZone: document.getElementById('dropZone'),
  fileInput: document.getElementById('fileInput'),
  browseFilesBtn: document.getElementById('browseFilesBtn'),
  outgoingList: document.getElementById('outgoingList'),
  queueSummary: document.getElementById('queueSummary'),
  sendQueueBtn: document.getElementById('sendQueueBtn'),
  incomingList: document.getElementById('incomingList'),
  downloadAllBtn: document.getElementById('downloadAllBtn'),
  liveSpeedValue: document.getElementById('liveSpeedValue'),
  githubRepoLink: document.getElementById('githubRepoLink'),
  githubReleaseLink: document.getElementById('githubReleaseLink'),
  toast: document.getElementById('toast'),
  androidHandoffBanner: document.getElementById('androidHandoffBanner'),
  androidHandoffText: document.getElementById('androidHandoffText'),
  androidIntentLaunchBtn: document.getElementById('androidIntentLaunchBtn'),
  androidDirectApkBtn: document.getElementById('androidDirectApkBtn'),
};

// ============================================================================
// State
// ============================================================================
const state = {
  roomId: '',
  deviceName: detectDefaultDeviceName(),
  room: null,
  actions: null,
  peers: new Map(), // peerId -> { id, name, platform, joinedAt }
  outgoing: [], // { id, file, status, progress, speedMbps }
  incoming: new Map(), // transferId -> { id, name, size, mime, fromPeer, chunks, receivedBytes, startedAt, progress, speedMbps, status, blobUrl }
  toastTimer: null,
};

// ============================================================================
// GitHub Repository & APK URL Detection
// ============================================================================
function detectGitHubRepo() {
  const { hostname, pathname } = window.location;
  if (hostname.endsWith('.github.io')) {
    const user = hostname.replace('.github.io', '').trim();
    const segments = pathname.split('/').filter(Boolean);
    const repo = segments[0] || FALLBACK_GITHUB_REPO;
    if (user && repo) {
      return { user, repo, detected: true };
    }
  }
  return { user: FALLBACK_GITHUB_USER, repo: FALLBACK_GITHUB_REPO, detected: false };
}

function getApkDownloadUrl() {
  const { user, repo } = detectGitHubRepo();
  return `https://github.com/${user}/${repo}/releases/latest/download/app-release.apk`;
}

function buildAndroidIntentUri(roomId) {
  const apkUrl = encodeURIComponent(getApkDownloadUrl());
  return `intent://pair?room=${encodeURIComponent(roomId)}#Intent;scheme=lanbridge;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${apkUrl};end`;
}

function buildWebPairingUrl(roomId, includePairFlag = false) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  if (includePairFlag) {
    url.searchParams.set('pair', '1');
  } else {
    url.searchParams.delete('pair');
  }
  return url.toString();
}

// ============================================================================
// Utilities
// ============================================================================
function generateRoomCode(length = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function sanitizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16);
}

function detectDefaultDeviceName() {
  const saved = localStorage.getItem('lanbridge_device_name');
  if (saved) return saved;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Mac/i.test(ua)) return 'Mac Desktop';
  if (/Win/i.test(ua)) return 'Windows Desktop';
  if (/Linux/i.test(ua)) return 'Linux Desktop';
  return 'Web Device';
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 2800);
}

// ============================================================================
// QR Rendering & Connection Status
// ============================================================================
async function renderQrCode(roomId) {
  // Encode a standard HTTPS URL so every Android stock camera / Google Lens opens it cleanly in Chrome,
  // which then triggers the intent:// app launch or APK download fallback.
  const qrPayloadUrl = buildWebPairingUrl(roomId, true);
  try {
    await QRCode.toCanvas(el.qrCanvas, qrPayloadUrl, {
      width: 216,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090D16',
        light: '#FFFFFF',
      },
    });
  } catch (err) {
    console.error('QR generation failed:', err);
  }
}

function handleAndroidPairHandoff(roomId) {
  const params = new URLSearchParams(window.location.search);
  const isPairScan = params.get('pair') === '1';
  const isAndroid = /Android/i.test(navigator.userAgent);
  const intentUri = buildAndroidIntentUri(roomId);
  const apkUrl = getApkDownloadUrl();

  el.androidIntentLaunchBtn.href = intentUri;
  el.androidDirectApkBtn.href = apkUrl;

  if (isAndroid && isPairScan) {
    el.androidHandoffBanner.hidden = false;
    // Automatically attempt Chrome intent:// launch (opens LANBridge or downloads APK)
    window.setTimeout(() => {
      window.location.href = intentUri;
    }, 350);
  } else if (isAndroid) {
    el.androidHandoffBanner.hidden = false;
  }
}

function updateConnectionStatus() {
  const count = state.peers.size;
  el.peerCountLabel.textContent = `${count} ${count === 1 ? 'device' : 'devices'}`;

  if (count > 0) {
    el.connectionPill.className = 'status-pill status-pill--connected';
    el.connectionText.textContent = `Connected · ${count} ${count === 1 ? 'peer' : 'peers'} ready`;
    el.radarEmptyState.hidden = true;
    el.peerList.hidden = false;
  } else {
    el.connectionPill.className = 'status-pill status-pill--scanning';
    el.connectionText.textContent = `Scanning room ${state.roomId}…`;
    el.radarEmptyState.hidden = false;
    el.peerList.hidden = true;
  }

  renderPeerList();
  updateSendButtonState();
}

function renderPeerList() {
  el.peerList.innerHTML = '';
  for (const peer of state.peers.values()) {
    const li = document.createElement('li');
    li.className = 'peer-item';
    li.innerHTML = `
      <div class="peer-item__info">
        <span class="peer-item__name">${escapeHtml(peer.name)}</span>
        <span class="peer-item__meta">${escapeHtml(peer.platform)} · ID ${escapeHtml(peer.id.slice(0, 6))}</span>
      </div>
      <span class="peer-item__state">WebRTC Ready</span>
    `;
    el.peerList.appendChild(li);
  }
}

// ============================================================================
// Trystero Serverless WebRTC Room
// ============================================================================
function leaveCurrentRoom() {
  if (state.room) {
    try {
      state.room.leave();
    } catch {
      // ignore cleanup errors
    }
    state.room = null;
    state.actions = null;
  }
  state.peers.clear();
}

function connectToRoom(roomId) {
  leaveCurrentRoom();

  state.roomId = roomId;
  el.roomCodeDisplay.textContent = roomId;
  el.radarRoomEcho.textContent = roomId;
  el.pairingLinkInput.value = buildWebPairingUrl(roomId);

  // Sync URL query param without reload
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('room', roomId);
  window.history.replaceState({}, '', nextUrl.toString());

  renderQrCode(roomId);
  updateConnectionStatus();

  try {
    const room = joinRoom({ appId: TRYSTERO_APP_ID }, roomId);
    state.room = room;

    const helloAction = room.makeAction('peer-hello');
    const fileMetaAction = room.makeAction('file-meta');
    const fileChunkAction = room.makeAction('file-chunk');
    const fileDoneAction = room.makeAction('file-done');

    state.actions = { helloAction, fileMetaAction, fileChunkAction, fileDoneAction };

    const announceSelf = (targetPeerId) => {
      helloAction
        .send(
          {
            name: state.deviceName,
            platform: navigator.platform || 'Browser',
          },
          targetPeerId ? { target: targetPeerId } : undefined
        )
        .catch(() => {});
    };

    room.onPeerJoin(({ peerId }) => {
      state.peers.set(peerId, {
        id: peerId,
        name: `Peer ${peerId.slice(0, 5)}`,
        platform: 'WebRTC',
        joinedAt: Date.now(),
      });
      announceSelf(peerId);
      updateConnectionStatus();
      showToast('New peer connected to room');
    });

    room.onPeerLeave(({ peerId }) => {
      const peer = state.peers.get(peerId);
      state.peers.delete(peerId);
      updateConnectionStatus();
      if (peer) showToast(`${peer.name} disconnected`);
    });

    helloAction.onMessage((data, { peerId }) => {
      const existing = state.peers.get(peerId) || { id: peerId, joinedAt: Date.now() };
      state.peers.set(peerId, {
        ...existing,
        name: data?.name || existing.name,
        platform: data?.platform || 'Browser',
      });
      updateConnectionStatus();
    });

    fileMetaAction.onMessage((meta, { peerId }) => {
      if (!meta || !meta.id) return;
      const peerName = state.peers.get(peerId)?.name || `Peer ${peerId.slice(0, 5)}`;
      state.incoming.set(meta.id, {
        id: meta.id,
        name: meta.name || 'unnamed-file',
        size: Number(meta.size) || 0,
        mime: meta.mime || 'application/octet-stream',
        fromPeer: peerName,
        chunks: [],
        receivedBytes: 0,
        startedAt: performance.now(),
        progress: 0,
        speedMbps: 0,
        status: 'receiving',
        blobUrl: null,
      });
      renderIncomingList();
    });

    fileChunkAction.onMessage((chunkData, { metadata }) => {
      const transferId = metadata?.id;
      const entry = state.incoming.get(transferId);
      if (!entry) return;

      const bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData);
      entry.chunks.push(bytes);
      entry.receivedBytes += bytes.byteLength;

      const elapsedSec = Math.max((performance.now() - entry.startedAt) / 1000, 0.05);
      entry.speedMbps = entry.receivedBytes / (1024 * 1024) / elapsedSec;
      entry.progress = entry.size > 0 ? Math.min(100, Math.round((entry.receivedBytes / entry.size) * 100)) : 100;

      el.liveSpeedValue.textContent = `${entry.speedMbps.toFixed(2)} MB/s`;
      renderIncomingList();
    });

    fileDoneAction.onMessage((payload) => {
      const entry = state.incoming.get(payload?.id);
      if (!entry) return;

      const blob = new Blob(entry.chunks, { type: entry.mime });
      entry.blobUrl = URL.createObjectURL(blob);
      entry.chunks = []; // release raw typed arrays after Blob creation
      entry.progress = 100;
      entry.status = 'completed';
      renderIncomingList();
      showToast(`Received ${entry.name}`);
    });
  } catch (err) {
    console.error('WebRTC signaling error:', err);
    el.connectionPill.className = 'status-pill status-pill--error';
    el.connectionText.textContent = 'Signaling unavailable';
  }
}

// ============================================================================
// Outgoing File Queue & Chunked Transfer
// ============================================================================
function enqueueFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  for (const file of files) {
    state.outgoing.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      status: 'queued',
      progress: 0,
      speedMbps: 0,
    });
  }

  renderOutgoingList();
  updateSendButtonState();
}

function updateSendButtonState() {
  const hasQueued = state.outgoing.some((item) => item.status === 'queued');
  const hasPeers = state.peers.size > 0;
  el.sendQueueBtn.disabled = !(hasQueued && hasPeers);

  const totalCount = state.outgoing.length;
  const totalBytes = state.outgoing.reduce((acc, i) => acc + i.file.size, 0);
  el.queueSummary.textContent = totalCount ? `${totalCount} ${totalCount === 1 ? 'file' : 'files'} · ${formatBytes(totalBytes)}` : 'Empty';
}

function renderOutgoingList() {
  if (!state.outgoing.length) {
    el.outgoingList.innerHTML = '<li class="empty-row">No files queued yet. Drop files above to start a transfer.</li>';
    return;
  }

  el.outgoingList.innerHTML = '';
  for (const item of state.outgoing) {
    const li = document.createElement('li');
    li.className = 'transfer-item';
    const statusLabel =
      item.status === 'completed'
        ? `<span class="state-text--done">Sent</span>`
        : item.status === 'sending'
          ? `<span class="state-text--sending">${item.progress}% · ${item.speedMbps.toFixed(2)} MB/s</span>`
          : `<span class="state-text--queued">Queued</span>`;

    li.innerHTML = `
      <div class="transfer-item__top">
        <div class="transfer-item__file">
          <span class="transfer-item__name">${escapeHtml(item.file.name)}</span>
          <div class="transfer-item__meta">
            <span>${formatBytes(item.file.size)}</span>
            <span aria-hidden="true">·</span>
            ${statusLabel}
          </div>
        </div>
        <div class="transfer-item__actions">
          ${item.status === 'queued' ? `<button type="button" class="btn btn--ghost" data-remove-id="${item.id}">Remove</button>` : ''}
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${item.status === 'completed' ? 'progress-fill--done' : ''}" style="width: ${item.progress}%"></div>
      </div>
    `;
    el.outgoingList.appendChild(li);
  }
}

async function sendQueuedFiles() {
  if (!state.actions || state.peers.size === 0) {
    showToast('Connect at least one peer before sending');
    return;
  }

  const { fileMetaAction, fileChunkAction, fileDoneAction } = state.actions;
  const pending = state.outgoing.filter((item) => item.status === 'queued');

  for (const item of pending) {
    item.status = 'sending';
    item.progress = 0;
    renderOutgoingList();
    updateSendButtonState();

    await fileMetaAction.send({
      id: item.id,
      name: item.file.name,
      size: item.file.size,
      mime: item.file.type || 'application/octet-stream',
    });

    const startedAt = performance.now();
    let offset = 0;

    while (offset < item.file.size) {
      const slice = item.file.slice(offset, offset + CHUNK_SIZE);
      const buffer = await slice.arrayBuffer();
      const chunk = new Uint8Array(buffer);

      await fileChunkAction.send(chunk, { metadata: { id: item.id, offset } });
      offset += chunk.byteLength;

      const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
      item.speedMbps = offset / (1024 * 1024) / elapsedSec;
      item.progress = Math.min(100, Math.round((offset / item.file.size) * 100));

      el.liveSpeedValue.textContent = `${item.speedMbps.toFixed(2)} MB/s`;
      renderOutgoingList();
    }

    await fileDoneAction.send({ id: item.id });
    item.status = 'completed';
    item.progress = 100;
    renderOutgoingList();
    updateSendButtonState();
  }

  showToast('All queued files transferred');
}

// ============================================================================
// Incoming Files Rendering
// ============================================================================
function renderIncomingList() {
  const items = Array.from(state.incoming.values()).reverse();
  const completedCount = items.filter((i) => i.status === 'completed').length;
  el.downloadAllBtn.hidden = completedCount < 2;

  if (!items.length) {
    el.incomingList.innerHTML = '<li class="empty-row">Received files from connected peers will appear here.</li>';
    return;
  }

  el.incomingList.innerHTML = '';
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'transfer-item';

    const statusHtml =
      item.status === 'completed'
        ? `<span class="state-text--done">Ready · ${item.speedMbps.toFixed(2)} MB/s</span>`
        : `<span class="state-text--sending">Receiving ${item.progress}% · ${item.speedMbps.toFixed(2)} MB/s</span>`;

    const actionHtml =
      item.status === 'completed' && item.blobUrl
        ? `<a class="btn btn--primary" href="${item.blobUrl}" download="${escapeHtml(item.name)}">Download</a>`
        : '';

    li.innerHTML = `
      <div class="transfer-item__top">
        <div class="transfer-item__file">
          <span class="transfer-item__name">${escapeHtml(item.name)}</span>
          <div class="transfer-item__meta">
            <span>From ${escapeHtml(item.fromPeer)}</span>
            <span aria-hidden="true">·</span>
            <span>${formatBytes(item.size)}</span>
            <span aria-hidden="true">·</span>
            ${statusHtml}
          </div>
        </div>
        <div class="transfer-item__actions">${actionHtml}</div>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${item.status === 'completed' ? 'progress-fill--done' : ''}" style="width: ${item.progress}%"></div>
      </div>
    `;
    el.incomingList.appendChild(li);
  }
}

// ============================================================================
// Event Bindings & Bootstrap
// ============================================================================
function init() {
  const { user, repo } = detectGitHubRepo();
  const apkUrl = getApkDownloadUrl();
  el.apkDownloadBtn.href = apkUrl;
  el.apkVersionBadge.textContent = APP_VERSION;
  el.repoSourceHint.textContent = `${user}/${repo}`;
  el.githubRepoLink.href = `https://github.com/${user}/${repo}`;
  el.githubReleaseLink.href = `https://github.com/${user}/${repo}/releases/latest`;

  el.deviceNameInput.value = state.deviceName;
  el.deviceNameInput.addEventListener('change', () => {
    const nextName = el.deviceNameInput.value.trim() || detectDefaultDeviceName();
    state.deviceName = nextName;
    localStorage.setItem('lanbridge_device_name', nextName);
    if (state.actions?.helloAction) {
      state.actions.helloAction
        .send({ name: state.deviceName, platform: navigator.platform || 'Browser' })
        .catch(() => {});
    }
  });

  el.regenerateRoomBtn.addEventListener('click', () => {
    connectToRoom(generateRoomCode());
    showToast('Generated new session room');
  });

  el.customRoomForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = sanitizeRoomCode(el.customRoomInput.value);
    if (code.length < 4) {
      showToast('Enter at least 4 alphanumeric characters');
      return;
    }
    el.customRoomInput.value = '';
    connectToRoom(code);
    showToast(`Joined room ${code}`);
  });

  el.copyLinkBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.pairingLinkInput.value);
      showToast('Pairing link copied to clipboard');
    } catch {
      el.pairingLinkInput.select();
      document.execCommand('copy');
      showToast('Pairing link copied');
    }
  });

  // Dropzone events
  el.browseFilesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    el.fileInput.click();
  });

  el.dropZone.addEventListener('click', () => el.fileInput.click());
  el.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  el.fileInput.addEventListener('change', () => {
    enqueueFiles(el.fileInput.files);
    el.fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.add('dropzone--active');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.remove('dropzone--active');
    });
  });

  el.dropZone.addEventListener('drop', (e) => {
    enqueueFiles(e.dataTransfer?.files);
  });

  el.outgoingList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-id]');
    if (!btn) return;
    const id = btn.getAttribute('data-remove-id');
    state.outgoing = state.outgoing.filter((item) => item.id !== id);
    renderOutgoingList();
    updateSendButtonState();
  });

  el.sendQueueBtn.addEventListener('click', sendQueuedFiles);

  el.downloadAllBtn.addEventListener('click', () => {
    for (const item of state.incoming.values()) {
      if (item.status === 'completed' && item.blobUrl) {
        const a = document.createElement('a');
        a.href = item.blobUrl;
        a.download = item.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    }
  });

  // Hydrate initial room from ?room= query param or generate a fresh 8-char code
  const initialParam = sanitizeRoomCode(new URLSearchParams(window.location.search).get('room'));
  const initialRoom = initialParam.length >= 4 ? initialParam : generateRoomCode();
  handleAndroidPairHandoff(initialRoom);
  connectToRoom(initialRoom);
}

init();
