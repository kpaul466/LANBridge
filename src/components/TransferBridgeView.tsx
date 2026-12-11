import React, { useEffect, useRef, useState, useCallback } from 'react';
import QRCode from 'qrcode';
import { joinRoom } from 'trystero';
import {
  ArrowLeft,
  ArrowUpCircle,
  Check,
  CheckCheck,
  Copy,
  Download,
  Image,
  Paperclip,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Settings2,
  X,
} from 'lucide-react';

const TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
const HISTORY_STORAGE_KEY = 'lanbridge_file_history_v1';
const CHUNK_SIZE = 64 * 1024;
const DEFAULT_VERSION = { versionCode: 2, versionName: '1.1.0' };

interface PeerInfo {
  id: string;
  name: string;
  platform: string;
  transport: 'webrtc' | 'local';
  versionCode?: number | null;
  versionName?: string | null;
  updatePushed?: boolean;
  joinedAt: number;
}

interface OutgoingItem {
  id: string;
  file: File;
  status: 'queued' | 'sending' | 'completed';
  progress: number;
  speedMbps: number;
}

interface HistoryItem {
  id: string;
  name: string;
  size: number;
  direction: 'sent' | 'received';
  peerId?: string | null;
  peerName: string;
  speedMbps: number;
  progress: number;
  status: 'receiving' | 'completed';
  timestamp: number;
  blobUrl?: string | null;
}

interface TransferBridgeViewProps {
  githubUser: string;
  githubRepo: string;
  onUpdateRepoConfig: (user: string, repo: string) => void;
  apkDownloadUrl: string;
  onNotify: (message: string) => void;
}

function generateRoomCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
}

function detectDeviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Win/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Device';
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'DV';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function loadSavedHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedHistory(items: HistoryItem[]): void {
  try {
    const settled = items
      .filter((i) => i.status === 'completed')
      .slice(0, 120)
      .map(({ blobUrl: _ignored, ...rest }) => rest);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(settled));
  } catch {
    // ignore storage quota errors
  }
}

export const TransferBridgeView: React.FC<TransferBridgeViewProps> = ({
  githubUser,
  githubRepo,
  onUpdateRepoConfig,
  apkDownloadUrl,
  onNotify,
}) => {
  const [roomId, setRoomId] = useState<string>(() => {
    const fromUrl = sanitizeRoomCode(new URLSearchParams(window.location.search).get('room') || '');
    return fromUrl.length >= 4 ? fromUrl : generateRoomCode();
  });
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showQrPanel, setShowQrPanel] = useState(true);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [outgoing, setOutgoing] = useState<OutgoingItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>(() => loadSavedHistory());
  const [historyTab, setHistoryTab] = useState<'all' | 'received' | 'sent'>('all');
  const [liveSpeedMbps, setLiveSpeedMbps] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRepoEditor, setShowRepoEditor] = useState(false);
  const [userDraft, setUserDraft] = useState(githubUser);
  const [repoDraft, setRepoDraft] = useState(githubRepo);
  const [latestRelease, setLatestRelease] = useState({
    versionCode: DEFAULT_VERSION.versionCode,
    versionName: DEFAULT_VERSION.versionName,
    apkUrl: apkDownloadUrl,
  });

  const localClientIdRef = useRef<string>(`web-${Math.random().toString(36).slice(2, 10)}`);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const latestReleaseRef = useRef(latestRelease);
  const incomingBuffersRef = useRef<
    Map<string, { chunks: Uint8Array[]; size: number; mime: string; received: number; startedAt: number }>
  >(new Map());
  const peersRef = useRef<Map<string, PeerInfo>>(new Map());
  const actionsRef = useRef<{
    hello: { send: (data: { name: string; platform: string }, options?: { target?: string }) => Promise<void> };
    fileMeta: { send: (data: { id: string; name: string; size: number; mime: string }, options?: { target?: string }) => Promise<void> };
    fileChunk: { send: (data: Uint8Array, options?: { target?: string; metadata?: { id: string; offset: number } }) => Promise<void> };
    fileDone: { send: (data: { id: string }, options?: { target?: string }) => Promise<void> };
    appUpdate: { send: (data: { versionCode: number; versionName: string; apkUrl: string }, options?: { target?: string }) => Promise<void> };
  } | null>(null);

  latestReleaseRef.current = latestRelease;

  const isPlaceholderRepo = githubUser === 'lanbridge-dev' && githubRepo === 'lanbridge-share';
  const isAndroidBrowser = /Android/i.test(navigator.userAgent);
  const isPairScanLanding = new URLSearchParams(window.location.search).get('pair') === '1';

  // Fetch authoritative latest GitHub Release version for post-scan update checks
  useEffect(() => {
    setLatestRelease((prev) => ({ ...prev, apkUrl: apkDownloadUrl }));
    if (isPlaceholderRepo) return;

    let cancelled = false;
    fetch(`https://api.github.com/repos/${githubUser}/${githubRepo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (cancelled) return;
        const body = String(data.body || '');
        const match = body.match(/<!--\s*LANBRIDGE_VERSION:(\{.*?\})\s*-->/);
        let versionCode = DEFAULT_VERSION.versionCode;
        let versionName = DEFAULT_VERSION.versionName;
        if (match?.[1]) {
          try {
            const parsed = JSON.parse(match[1]);
            if (Number(parsed.versionCode) > 0) versionCode = Number(parsed.versionCode);
            if (parsed.versionName) versionName = String(parsed.versionName);
          } catch {
            // ignore malformed tag
          }
        }
        let resolvedApkUrl = apkDownloadUrl;
        if (Array.isArray(data.assets)) {
          const apkAsset = data.assets.find((a: { name?: string }) => a.name?.endsWith('.apk'));
          if (apkAsset?.browser_download_url) resolvedApkUrl = apkAsset.browser_download_url;
        }
        setLatestRelease({ versionCode, versionName, apkUrl: resolvedApkUrl });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [githubUser, githubRepo, apkDownloadUrl, isPlaceholderRepo]);

  const androidIntentUri = (() => {
    const params = new URLSearchParams();
    params.set('room', roomId);
    params.set('gh', `${githubUser}/${githubRepo}`);
    params.set('latestCode', String(latestRelease.versionCode));
    params.set('latestName', latestRelease.versionName);
    params.set('apkUrl', latestRelease.apkUrl);
    return `intent://pair?${params.toString()}#Intent;scheme=lanbridge;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${encodeURIComponent(latestRelease.apkUrl)};end`;
  })();

  const pairingUrl = (() => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.delete('pair');
    if (!isPlaceholderRepo) {
      url.searchParams.set('gh', `${githubUser}/${githubRepo}`);
    } else {
      url.searchParams.delete('gh');
    }
    return url.toString();
  })();

  const qrScanUrl = (() => {
    const url = new URL(pairingUrl);
    url.searchParams.set('pair', '1');
    url.searchParams.set('v', String(latestRelease.versionCode));
    url.searchParams.set('latestName', latestRelease.versionName);
    return url.toString();
  })();

  useEffect(() => {
    if (!qrCanvasRef.current || !showQrPanel) return;
    QRCode.toCanvas(qrCanvasRef.current, qrScanUrl, {
      width: 124,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#090D16', light: '#FFFFFF' },
    }).catch((err) => console.error('QR render error:', err));
  }, [qrScanUrl, showQrPanel]);

  useEffect(() => {
    if (!isAndroidBrowser || !isPairScanLanding || isPlaceholderRepo) return;
    const timer = window.setTimeout(() => {
      window.location.href = androidIntentUri;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isAndroidBrowser, isPairScanLanding, isPlaceholderRepo, androidIntentUri]);

  useEffect(() => {
    persistSavedHistory(history);
  }, [history]);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history.length, selectedTargetId, historyTab]);

  useEffect(() => {
    if (selectedTargetId && !peers.some((p) => p.id === selectedTargetId)) {
      setSelectedTargetId(null);
    }
  }, [peers, selectedTargetId]);

  const pushUpdateToPeer = useCallback(
    (peer: PeerInfo) => {
      if (!actionsRef.current || peer.transport !== 'webrtc') return;
      const rel = latestReleaseRef.current;
      actionsRef.current.appUpdate
        .send(
          {
            versionCode: rel.versionCode,
            versionName: rel.versionName,
            apkUrl: rel.apkUrl,
          },
          { target: peer.id }
        )
        .then(() => {
          const existing = peersRef.current.get(peer.id);
          if (existing) {
            peersRef.current.set(peer.id, { ...existing, updatePushed: true });
            setPeers(Array.from(peersRef.current.values()));
          }
          onNotify(`Update v${rel.versionName} pushed to ${peer.name}`);
        })
        .catch(() => {});
    },
    [onNotify]
  );

  // Check if any connected Android peer needs an update whenever latestRelease updates
  useEffect(() => {
    peersRef.current.forEach((peer) => {
      if (
        peer.transport === 'webrtc' &&
        peer.versionCode &&
        peer.versionCode < latestRelease.versionCode &&
        !peer.updatePushed
      ) {
        pushUpdateToPeer(peer);
      }
    });
  }, [latestRelease, pushUpdateToPeer]);

  useEffect(() => {
    peersRef.current.clear();
    setPeers([]);

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', nextUrl.toString());

    const syncPeers = () => setPeers(Array.from(peersRef.current.values()));
    const localName = detectDeviceName();
    const myId = localClientIdRef.current;

    const handleIncomingMeta = (
      meta: { id: string; name: string; size: number; mime: string },
      peerId: string,
      peerName: string
    ) => {
      if (!meta?.id) return;
      incomingBuffersRef.current.set(meta.id, {
        chunks: [],
        size: Number(meta.size) || 0,
        mime: meta.mime || 'application/octet-stream',
        received: 0,
        startedAt: performance.now(),
      });
      setHistory((prev) => [
        {
          id: meta.id,
          name: meta.name || 'received-file',
          size: Number(meta.size) || 0,
          direction: 'received',
          peerId,
          peerName,
          speedMbps: 0,
          progress: 0,
          status: 'receiving',
          timestamp: Date.now(),
          blobUrl: null,
        },
        ...prev.filter((item) => item.id !== meta.id),
      ]);
    };

    const handleIncomingChunk = (transferId: string, chunkData: Uint8Array | ArrayBuffer) => {
      const bucket = incomingBuffersRef.current.get(transferId);
      if (!bucket) return;
      const bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData);
      bucket.chunks.push(bytes);
      bucket.received += bytes.byteLength;
      const elapsedSec = Math.max((performance.now() - bucket.startedAt) / 1000, 0.05);
      const speedMbps = bucket.received / (1024 * 1024) / elapsedSec;
      const progress = bucket.size > 0 ? Math.min(100, Math.round((bucket.received / bucket.size) * 100)) : 100;
      setLiveSpeedMbps(speedMbps);
      setHistory((prev) =>
        prev.map((item) => (item.id === transferId ? { ...item, progress, speedMbps } : item))
      );
    };

    const handleIncomingDone = (transferId: string) => {
      const bucket = incomingBuffersRef.current.get(transferId);
      incomingBuffersRef.current.delete(transferId);
      if (!bucket) return;
      const blob = new Blob(bucket.chunks as BlobPart[], { type: bucket.mime });
      const blobUrl = URL.createObjectURL(blob);
      setHistory((prev) =>
        prev.map((item) => {
          if (item.id !== transferId) return item;
          onNotify(`Received ${item.name}`);
          return { ...item, progress: 100, status: 'completed', blobUrl };
        })
      );
    };

    // 1. Local same-origin BroadcastChannel bridge (instant tab-to-tab connection)
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(`lanbridge-room-${roomId}`);
      bcRef.current = bc;
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.from === myId) return;
        if (msg.target && msg.target !== myId) return;

        if (msg.type === 'hello' || msg.type === 'hello-ack') {
          const existed = peersRef.current.has(msg.from);
          peersRef.current.set(msg.from, {
            id: msg.from,
            name: msg.name || 'Browser Tab',
            platform: msg.platform || 'Browser',
            transport: 'local',
            joinedAt: Date.now(),
          });
          if (msg.type === 'hello') {
            bc?.postMessage({
              type: 'hello-ack',
              from: myId,
              target: msg.from,
              name: localName,
              platform: navigator.platform || 'Browser',
            });
          }
          syncPeers();
          if (!existed) onNotify(`${msg.name || 'Browser Tab'} connected`);
        } else if (msg.type === 'leave') {
          peersRef.current.delete(msg.from);
          syncPeers();
        } else if (msg.type === 'file-meta') {
          const peerName = peersRef.current.get(msg.from)?.name || 'Browser Tab';
          handleIncomingMeta(msg.meta, msg.from, peerName);
        } else if (msg.type === 'file-chunk') {
          handleIncomingChunk(msg.id, msg.chunk);
        } else if (msg.type === 'file-done') {
          handleIncomingDone(msg.id);
        }
      };

      bc.postMessage({
        type: 'hello',
        from: myId,
        name: localName,
        platform: navigator.platform || 'Browser',
      });
    }

    // 2. Serverless WebRTC Trystero room (connects Android App + remote devices)
    let room: ReturnType<typeof joinRoom> | null = null;
    let helloInterval: number | null = null;
    try {
      room = joinRoom(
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

      const helloAction = room.makeAction<{
        name: string;
        platform: string;
        versionCode?: number;
        versionName?: string;
      }>('peer-hello');
      const fileMetaAction = room.makeAction<{ id: string; name: string; size: number; mime: string }>('file-meta');
      const fileChunkAction = room.makeAction<Uint8Array>('file-chunk');
      const fileDoneAction = room.makeAction<{ id: string }>('file-done');
      const appUpdateAction = room.makeAction<{ versionCode: number; versionName: string; apkUrl: string }>('app-update');

      actionsRef.current = {
        hello: helloAction,
        fileMeta: fileMetaAction,
        fileChunk: fileChunkAction,
        fileDone: fileDoneAction,
        appUpdate: appUpdateAction,
      };

      room.onPeerJoin(
        ({ peerId }) => {
          peersRef.current.set(peerId, {
            id: peerId,
            name: `Device ${peerId.slice(0, 5)}`,
            platform: 'WebRTC',
            transport: 'webrtc',
            joinedAt: Date.now(),
          });
          syncPeers();
          helloAction
            .send({ name: localName, platform: navigator.platform || 'Browser' }, { target: peerId })
            .catch(() => {});
          onNotify('Device connected');
        },
        { replay: true }
      );

      room.onPeerLeave(({ peerId }) => {
        peersRef.current.delete(peerId);
        syncPeers();
      });

      helloAction.onMessage((data, { peerId }) => {
        const prev = peersRef.current.get(peerId) || {
          id: peerId,
          name: `Device ${peerId.slice(0, 5)}`,
          platform: 'WebRTC',
          transport: 'webrtc' as const,
          joinedAt: Date.now(),
        };
        const updated: PeerInfo = {
          ...prev,
          name: data?.name || prev.name,
          platform: data?.platform || prev.platform || 'Browser',
          transport: 'webrtc',
          versionCode: data?.versionCode ? Number(data.versionCode) : prev.versionCode ?? null,
          versionName: data?.versionName ? String(data.versionName) : prev.versionName ?? null,
        };
        peersRef.current.set(peerId, updated);
        syncPeers();

        if (
          updated.versionCode &&
          updated.versionCode < latestReleaseRef.current.versionCode &&
          !updated.updatePushed
        ) {
          pushUpdateToPeer(updated);
        }
      });

      fileMetaAction.onMessage((meta, { peerId }) => {
        const peerName = peersRef.current.get(peerId)?.name || `Device ${peerId.slice(0, 5)}`;
        handleIncomingMeta(meta, peerId, peerName);
      });

      fileChunkAction.onMessage((chunkData, { metadata }) => {
        const transferId = (metadata as { id?: string } | undefined)?.id;
        if (transferId) handleIncomingChunk(transferId, chunkData);
      });

      fileDoneAction.onMessage((payload) => {
        if (payload?.id) handleIncomingDone(payload.id);
      });

      helloInterval = window.setInterval(() => {
        if (peersRef.current.size > 0) {
          helloAction.send({ name: localName, platform: navigator.platform || 'Browser' }).catch(() => {});
        }
      }, 12000);
    } catch (err) {
      console.warn('WebRTC signaling unavailable:', err);
    }

    const handleUnload = () => {
      try {
        bc?.postMessage({ type: 'leave', from: myId });
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      if (helloInterval !== null) window.clearInterval(helloInterval);
      actionsRef.current = null;
      if (bc) {
        try {
          bc.postMessage({ type: 'leave', from: myId });
          bc.close();
        } catch {
          // ignore
        }
        bcRef.current = null;
      }
      if (room) {
        room.leave().catch(() => {});
      }
    };
  }, [roomId, onNotify, pushUpdateToPeer]);

  const handleEnqueueFiles = useCallback((fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: OutgoingItem[] = Array.from(fileList).map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      status: 'queued',
      progress: 0,
      speedMbps: 0,
    }));
    setOutgoing((prev) => [...prev, ...added]);
  }, []);

  const handleSendQueue = async () => {
    if (peers.length === 0) return;
    const selectedPeer = selectedTargetId ? peers.find((p) => p.id === selectedTargetId) || null : null;
    const sendToLocal = selectedPeer
      ? selectedPeer.transport === 'local'
      : peers.some((p) => p.transport === 'local');
    const sendToWebRtc = selectedPeer
      ? selectedPeer.transport === 'webrtc'
      : peers.some((p) => p.transport === 'webrtc');

    const targetOption =
      selectedPeer && selectedPeer.transport === 'webrtc' ? { target: selectedPeer.id } : undefined;
    const targetLabel = selectedPeer ? selectedPeer.name : `All Connected (${peers.length})`;
    const targetPeerId = selectedPeer ? selectedPeer.id : null;
    const myId = localClientIdRef.current;

    const queuedItems = outgoing.filter((i) => i.status === 'queued');

    for (const item of queuedItems) {
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'sending', progress: 0 } : row))
      );

      const metaPayload = {
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        mime: item.file.type || 'application/octet-stream',
      };

      if (sendToWebRtc && actionsRef.current) {
        await actionsRef.current.fileMeta.send(metaPayload, targetOption);
      }
      if (sendToLocal && bcRef.current) {
        bcRef.current.postMessage({
          type: 'file-meta',
          from: myId,
          target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
          meta: metaPayload,
        });
      }

      const startedAt = performance.now();
      let offset = 0;
      let latestSpeed = 0;

      while (offset < item.file.size) {
        const buffer = await item.file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        const chunk = new Uint8Array(buffer);

        if (sendToWebRtc && actionsRef.current) {
          await actionsRef.current.fileChunk.send(chunk, {
            ...(selectedPeer && selectedPeer.transport === 'webrtc' ? { target: selectedPeer.id } : {}),
            metadata: { id: item.id, offset },
          });
        }
        if (sendToLocal && bcRef.current) {
          bcRef.current.postMessage({
            type: 'file-chunk',
            from: myId,
            target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
            id: item.id,
            chunk,
          });
        }

        offset += chunk.byteLength;
        const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
        latestSpeed = offset / (1024 * 1024) / elapsedSec;
        const progress = Math.min(100, Math.round((offset / item.file.size) * 100));

        setLiveSpeedMbps(latestSpeed);
        setOutgoing((prev) =>
          prev.map((row) => (row.id === item.id ? { ...row, progress, speedMbps: latestSpeed } : row))
        );
      }

      if (sendToWebRtc && actionsRef.current) {
        await actionsRef.current.fileDone.send({ id: item.id }, targetOption);
      }
      if (sendToLocal && bcRef.current) {
        bcRef.current.postMessage({
          type: 'file-done',
          from: myId,
          target: selectedPeer && selectedPeer.transport === 'local' ? selectedPeer.id : null,
          id: item.id,
        });
      }

      setHistory((prev) => [
        {
          id: item.id,
          name: item.file.name,
          size: item.file.size,
          direction: 'sent',
          peerId: targetPeerId,
          peerName: targetLabel,
          speedMbps: latestSpeed,
          progress: 100,
          status: 'completed',
          timestamp: Date.now(),
          blobUrl: null,
        },
        ...prev,
      ]);
      setOutgoing((prev) => prev.filter((row) => row.id !== item.id));
    }

    onNotify('Files sent');
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairingUrl);
      setCopiedLink(true);
      onNotify('Pairing link copied');
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      onNotify('Copy failed');
    }
  };

  const handleSaveRepoConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const u = userDraft.trim() || 'lanbridge-dev';
    const r = repoDraft.trim() || 'lanbridge-share';
    onUpdateRepoConfig(u, r);
    setShowRepoEditor(false);
    onNotify(`Updated APK target to ${u}/${r}`);
  };

  const handleDownloadAll = () => {
    history.forEach((item) => {
      if (item.direction === 'received' && item.blobUrl) {
        const a = document.createElement('a');
        a.href = item.blobUrl;
        a.download = item.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    });
  };

  const activePeer = selectedTargetId ? peers.find((p) => p.id === selectedTargetId) || null : null;
  const activePeerOutdated = Boolean(
    activePeer?.versionCode && activePeer.versionCode < latestRelease.versionCode
  );
  const filteredPeers = peers.filter((peer) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return peer.name.toLowerCase().includes(q) || peer.platform.toLowerCase().includes(q);
  });

  const activeQueued = outgoing.filter((i) => i.status === 'queued' || i.status === 'sending');
  const readyCount = outgoing.filter((i) => i.status === 'queued').length;
  const totalQueuedBytes = activeQueued.reduce((sum, i) => sum + i.file.size, 0);

  const filteredHistory = history
    .filter((item) => {
      if (historyTab !== 'all' && item.direction !== historyTab) return false;
      if (selectedTargetId && item.peerId && item.peerId !== selectedTargetId) return false;
      return true;
    })
    .slice()
    .reverse();

  const downloadableCount = history.filter((i) => i.direction === 'received' && i.blobUrl).length;

  return (
    <div className="grid h-[calc(100dvh-124px)] min-h-[580px] grid-cols-1 overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#090D16] shadow-2xl shadow-black/40 lg:grid-cols-[360px_minmax(0,1fr)]">
      {/* LEFT SIDEBAR: QR Code + Connected Devices List (WhatsApp Web Style) */}
      <aside
        aria-label="QR Pairing and Connected Devices"
        className={`${
          mobileChatOpen ? 'hidden lg:flex' : 'flex'
        } h-full flex-col border-r border-white/[0.08] bg-[#111827]`}
      >
        {/* Sidebar Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0F172A] px-4 py-3">
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-50">LANBridge</div>
            <div
              role="status"
              aria-live="polite"
              className={`font-mono text-[11px] ${peers.length > 0 ? 'text-emerald-400' : 'text-sky-400'}`}
            >
              {peers.length > 0
                ? `${peers.length} ${peers.length === 1 ? 'device' : 'devices'} connected`
                : `Room ${roomId} · Waiting`}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowQrPanel((v) => !v)}
              title="Toggle QR code"
              aria-label="Toggle QR code"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                showQrPanel
                  ? 'border-sky-400/40 bg-sky-400/15 text-sky-400'
                  : 'border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1]'
              }`}
            >
              <QrCode className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              title="Copy pairing link"
              aria-label="Copy pairing link"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                const fresh = generateRoomCode();
                setRoomId(fresh);
                onNotify(`New QR room ${fresh}`);
              }}
              title="Generate new QR code"
              aria-label="Generate new QR code"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Android Handoff Banner (Mobile Android Browser only) */}
        {isAndroidBrowser && (
          <div className="mx-3 mt-3 shrink-0 rounded-xl border border-sky-400/35 bg-[#090D16]/85 p-3">
            <p className="text-[11px] leading-relaxed text-slate-300">
              {isPlaceholderRepo
                ? 'Set your GitHub repo below so Android can launch or download your published APK.'
                : 'Open LANBridge app to connect & check updates, or download the latest APK.'}
            </p>
            {!isPlaceholderRepo && (
              <div className="mt-2 flex gap-2">
                <a
                  href={androidIntentUri}
                  className="inline-flex h-8 flex-1 items-center justify-center rounded-lg bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-3 text-[11px] font-semibold text-white"
                >
                  Open App / APK
                </a>
                <a
                  href={latestRelease.apkUrl}
                  download
                  className="inline-flex h-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] px-3 text-[11px] font-medium text-slate-200"
                >
                  Direct
                </a>
              </div>
            )}
          </div>
        )}

        {/* Left Sidebar QR Panel */}
        {showQrPanel && (
          <div className="shrink-0 border-b border-white/[0.08] bg-[#090D16]/50 px-4 py-3.5">
            <div className="flex items-center gap-3.5">
              <div className="shrink-0 rounded-xl bg-white p-2 shadow-lg shadow-black/35">
                <canvas
                  ref={qrCanvasRef}
                  width={124}
                  height={124}
                  className="block h-[112px] w-[112px]"
                  aria-label="LANBridge pairing QR code"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <div className="text-[11px] text-slate-500">Pairing Room</div>
                  <div className="font-mono text-base font-semibold tracking-[0.14em] text-sky-400 tabular-nums">
                    {roomId}
                  </div>
                </div>
                <div className="flex flex-col gap-1 text-[11px]">
                  <a
                    href={latestRelease.apkUrl}
                    download
                    className="truncate text-slate-300 transition-colors hover:text-sky-400"
                  >
                    APK v{latestRelease.versionName}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setUserDraft(githubUser);
                      setRepoDraft(githubRepo);
                      setShowRepoEditor((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 truncate font-mono text-[10px] text-slate-500 transition-colors hover:text-sky-400"
                  >
                    <Settings2 className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {githubUser}/{githubRepo}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {showRepoEditor && (
              <form
                onSubmit={handleSaveRepoConfig}
                className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-sky-400/25 bg-[#090D16] p-2.5"
              >
                <input
                  type="text"
                  value={userDraft}
                  onChange={(e) => setUserDraft(e.target.value)}
                  placeholder="GitHub user"
                  className="h-8 rounded-lg border border-white/10 bg-[#111827] px-2 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-400"
                />
                <input
                  type="text"
                  value={repoDraft}
                  onChange={(e) => setRepoDraft(e.target.value)}
                  placeholder="Repository"
                  className="h-8 rounded-lg border border-white/10 bg-[#111827] px-2 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-400"
                />
                <button
                  type="submit"
                  className="col-span-2 h-7 rounded-lg bg-sky-400 text-[11px] font-semibold text-slate-950 hover:bg-sky-300"
                >
                  Save GitHub Target
                </button>
              </form>
            )}
          </div>
        )}

        {/* Search Devices Bar */}
        <div className="shrink-0 border-b border-white/[0.08] px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search connected devices..."
              aria-label="Search connected devices"
              className="h-9 w-full rounded-xl border border-white/[0.08] bg-[#090D16]/75 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-400/50"
            />
          </div>
        </div>

        {/* Connected Devices Header */}
        <div className="flex shrink-0 items-center justify-between px-4 pb-1.5 pt-2.5 text-[11px] font-semibold text-slate-400">
          <span>Connected Devices</span>
          <span className="font-mono text-emerald-400 tabular-nums">{peers.length} online</span>
        </div>

        {/* Connected Devices List (WhatsApp Web Chat List) */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-4">
          <button
            type="button"
            onClick={() => {
              setSelectedTargetId(null);
              setMobileChatOpen(true);
            }}
            className={`mb-1 flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
              selectedTargetId === null
                ? 'border-sky-400/35 bg-sky-400/10'
                : 'border-transparent hover:bg-white/[0.04]'
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-[11px] font-bold text-white">
              ALL
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-100">
                  All Connected Devices
                </span>
                <span className="shrink-0 font-mono text-[10px] text-emerald-400 tabular-nums">
                  {peers.length} online
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-400">
                Broadcast multiple files to every paired peer
              </p>
            </div>
          </button>

          <ul className="space-y-1">
            {filteredPeers.map((peer) => {
              const isSelected = selectedTargetId === peer.id;
              const outdated = Boolean(peer.versionCode && peer.versionCode < latestRelease.versionCode);
              return (
                <li key={peer.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTargetId(peer.id);
                      setMobileChatOpen(true);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-sky-400/35 bg-sky-400/10'
                        : 'border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sky-400/30 bg-sky-400/15 text-xs font-bold text-sky-300">
                      {initials(peer.name)}
                      <span
                        className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#111827] bg-emerald-400"
                        aria-hidden="true"
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {peer.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-emerald-400">
                          Online
                        </span>
                      </div>
                      {outdated ? (
                        <p className="truncate text-[11px] font-medium text-amber-400">
                          v{peer.versionName || '1.0'} → v{latestRelease.versionName}{' '}
                          {peer.updatePushed ? 'pushed' : 'update ready'}
                        </p>
                      ) : (
                        <p className="truncate text-[11px] text-slate-400">
                          {peer.platform}
                          {peer.versionName ? ` · v${peer.versionName}` : ''} ·{' '}
                          {peer.transport === 'local' ? 'Local Tab' : 'WebRTC'}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {peers.length === 0 && (
            <div className="mt-3 rounded-2xl border border-dashed border-white/[0.12] bg-[#090D16]/55 px-4 py-5 text-center">
              <p className="text-xs font-semibold text-slate-200">Waiting for devices to scan QR</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Scan the QR code with Android Camera or LANBridge App, or open the copied pairing link in another tab to test instantly.
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT MAIN PANE: WhatsApp Web Style File Stream & Composer */}
      <section
        aria-label="File Transfer Conversation"
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          setIsDragging(false);
          handleEnqueueFiles(e.dataTransfer.files);
        }}
        className={`${
          mobileChatOpen ? 'flex' : 'hidden lg:flex'
        } relative h-full min-w-0 flex-col bg-[#090D16]`}
        style={{
          backgroundImage: 'radial-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        {/* Drag-and-Drop Overlay */}
        {isDragging && (
          <div className="absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-[#090D16]/90 backdrop-blur-md">
            <div className="text-center">
              <p className="text-lg font-bold text-sky-400">Drop files to send</p>
              <p className="mt-1 text-xs text-slate-400">
                Multiple photos, videos, documents, and archives supported
              </p>
            </div>
          </div>
        )}

        {/* Chat Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0F172A] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileChatOpen(false)}
              aria-label="Back to devices"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 lg:hidden"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                activePeer
                  ? 'border border-sky-400/30 bg-sky-400/15 text-sky-300'
                  : 'bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-white'
              }`}
            >
              {activePeer ? initials(activePeer.name) : 'ALL'}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-100">
                {activePeer ? activePeer.name : 'All Connected Devices'}
              </h2>
              <p className="truncate text-[11px] text-slate-400">
                {activePeer
                  ? `${activePeer.platform}${activePeer.versionName ? ` · Installed v${activePeer.versionName}` : ''} · Connected directly`
                  : peers.length > 0
                    ? `${peers.length} ${peers.length === 1 ? 'device' : 'devices'} online · Bidirectional multi-file transfer`
                    : 'Scan the QR code on the left to connect your phone or another browser'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activePeer && activePeerOutdated && (
              <button
                type="button"
                onClick={() => pushUpdateToPeer(activePeer)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
              >
                <ArrowUpCircle className="h-3.5 w-3.5" />
                Push v{latestRelease.versionName}
              </button>
            )}
            <span className="hidden font-mono text-xs font-semibold text-sky-400 tabular-nums sm:inline">
              {liveSpeedMbps.toFixed(2)} MB/s
            </span>
            <div className="inline-flex gap-0.5 rounded-lg border border-white/[0.08] bg-[#090D16]/75 p-0.5">
              {(['all', 'received', 'sent'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setHistoryTab(tab)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                    historyTab === tab
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            {downloadableCount > 1 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-sky-400 px-2.5 text-[11px] font-semibold text-slate-950 hover:bg-sky-300"
              >
                <Download className="h-3.5 w-3.5" />
                Save All
              </button>
            )}
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setHistory((prev) => prev.filter((i) => i.status !== 'completed'));
                  onNotify('File history cleared');
                }}
                className="h-8 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11px] font-medium text-slate-300 hover:bg-white/[0.08]"
              >
                Clear
              </button>
            )}
          </div>
        </header>

        {/* Scrollable WhatsApp Web File Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {filteredHistory.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <div className="max-w-md rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-6 text-center backdrop-blur-xl">
                <h3 className="text-base font-bold text-slate-100">Ready to transfer files</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">
                  Scan the QR code on the left with your Android phone. Installed LANBridge apps connect straight into this room and automatically check for newer APK updates; phones without the app download the APK automatically.
                </p>
                <p className="mt-3 text-[11px] text-slate-500">
                  Drop multiple files anywhere here or use the attach buttons below · File history is saved automatically.
                </p>
              </div>
            </div>
          ) : (
            <ul className="space-y-3">
              {filteredHistory.map((item) => {
                const isSent = item.direction === 'sent';
                return (
                  <li
                    key={item.id}
                    className={`flex w-full ${isSent ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`w-full max-w-[440px] rounded-2xl border p-3.5 ${
                        isSent
                          ? 'rounded-tr-sm border-sky-400/30 bg-sky-400/12'
                          : 'rounded-tl-sm border-white/[0.08] bg-[#111827]'
                      }`}
                    >
                      <div className="mb-1 text-[11px] font-semibold text-sky-400">
                        {isSent ? `Sent to ${item.peerName}` : item.peerName}
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-100">
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatBytes(item.size)} ·{' '}
                            {item.status === 'completed'
                              ? `${(item.speedMbps || 0).toFixed(2)} MB/s`
                              : `${item.progress}%`}
                          </p>
                        </div>

                        {!isSent && item.blobUrl && (
                          <a
                            href={item.blobUrl}
                            download={item.name}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-sky-400 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-300"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Save
                          </a>
                        )}
                      </div>

                      {item.status !== 'completed' && (
                        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#6366F1] to-[#38BDF8] transition-all duration-150"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}

                      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-500">
                        <span>{formatTime(item.timestamp)}</span>
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          {item.status === 'completed' ? (
                            <>
                              {isSent ? <CheckCheck className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                              {isSent ? 'Sent' : 'Saved'}
                            </>
                          ) : (
                            'Receiving...'
                          )}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div ref={streamEndRef} />
        </div>

        {/* Staged Multi-File Queue Tray */}
        {activeQueued.length > 0 && (
          <div className="shrink-0 border-t border-white/[0.08] bg-[#0F172A]/95 px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {activeQueued.length} {activeQueued.length === 1 ? 'file' : 'files'} selected ·{' '}
                {formatBytes(totalQueuedBytes)}
              </span>
              <button
                type="button"
                onClick={() => setOutgoing((prev) => prev.filter((i) => i.status === 'sending'))}
                className="text-[11px] text-slate-400 hover:text-sky-400"
              >
                Clear selection
              </button>
            </div>
            <ul className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {activeQueued.map((item) => (
                <li
                  key={item.id}
                  className="inline-flex max-w-[230px] items-center gap-2 rounded-lg border border-white/[0.08] bg-[#090D16] px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <span className="truncate">
                    {item.file.name}
                    {item.status === 'sending' ? ` (${item.progress}%)` : ''}
                  </span>
                  {item.status === 'queued' && (
                    <button
                      type="button"
                      onClick={() => setOutgoing((prev) => prev.filter((r) => r.id !== item.id))}
                      aria-label={`Remove ${item.file.name}`}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Bottom WhatsApp Web Composer Bar */}
        <footer className="flex shrink-0 items-center gap-2.5 border-t border-white/[0.08] bg-[#0F172A] px-4 py-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              handleEnqueueFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              handleEnqueueFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            title="Select photos & videos"
            aria-label="Select photos and videos"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-sky-400"
          >
            <Image className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach multiple files"
            aria-label="Attach multiple files"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-slate-300 transition-colors hover:bg-white/[0.1] hover:text-sky-400"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-10 min-w-0 flex-1 truncate rounded-xl border border-white/[0.08] bg-[#090D16]/75 px-3.5 text-left text-xs text-slate-400 transition-colors hover:border-sky-400/40 hover:text-slate-200"
          >
            {activePeer
              ? `Drop files or click to select multiple files for ${activePeer.name}...`
              : peers.length > 0
                ? 'Drop files anywhere or click to select multiple files for all devices...'
                : 'Select files now — ready to send as soon as a device connects...'}
          </button>

          <button
            type="button"
            disabled={readyCount === 0 || peers.length === 0}
            onClick={handleSendQueue}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </footer>
      </section>
    </div>
  );
};
