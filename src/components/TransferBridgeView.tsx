import React, { useEffect, useRef, useState, useCallback } from 'react';
import QRCode from 'qrcode';
import { joinRoom } from 'trystero';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
  Trash2,
  UploadCloud,
} from 'lucide-react';

const TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
const HISTORY_STORAGE_KEY = 'lanbridge_file_history_v1';
const CHUNK_SIZE = 64 * 1024;

interface PeerInfo {
  id: string;
  name: string;
  platform: string;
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
      .slice(0, 100)
      .map(({ blobUrl: _ignored, ...rest }) => rest);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(settled));
  } catch {
    // ignore storage limits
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
  const [outgoing, setOutgoing] = useState<OutgoingItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>(() => loadSavedHistory());
  const [historyTab, setHistoryTab] = useState<'all' | 'received' | 'sent'>('all');
  const [liveSpeedMbps, setLiveSpeedMbps] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRepoEditor, setShowRepoEditor] = useState(false);
  const [userDraft, setUserDraft] = useState(githubUser);
  const [repoDraft, setRepoDraft] = useState(githubRepo);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const incomingBuffersRef = useRef<Map<string, { chunks: Uint8Array[]; size: number; mime: string; received: number; startedAt: number }>>(new Map());
  const peersRef = useRef<Map<string, PeerInfo>>(new Map());
  const actionsRef = useRef<{
    hello: { send: (data: { name: string; platform: string }, options?: { target?: string }) => Promise<void> };
    fileMeta: { send: (data: { id: string; name: string; size: number; mime: string }, options?: { target?: string }) => Promise<void> };
    fileChunk: { send: (data: Uint8Array, options?: { target?: string; metadata?: { id: string; offset: number } }) => Promise<void> };
    fileDone: { send: (data: { id: string }, options?: { target?: string }) => Promise<void> };
  } | null>(null);

  const isConnected = peers.length > 0;
  const isPlaceholderRepo =
    githubUser === 'lanbridge-dev' && githubRepo === 'lanbridge-share';
  const isAndroidBrowser = /Android/i.test(navigator.userAgent);
  const isPairScanLanding =
    new URLSearchParams(window.location.search).get('pair') === '1';

  const androidIntentUri = `intent://pair?room=${encodeURIComponent(roomId)}#Intent;scheme=lanbridge;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${encodeURIComponent(apkDownloadUrl)};end`;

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
    return url.toString();
  })();

  useEffect(() => {
    if (!qrCanvasRef.current) return;
    const size = isConnected ? 196 : 240;
    QRCode.toCanvas(qrCanvasRef.current, qrScanUrl, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#090D16', light: '#FFFFFF' },
    }).catch((err) => console.error('QR render error:', err));
  }, [qrScanUrl, isConnected]);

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
    if (selectedTargetId && !peers.some((p) => p.id === selectedTargetId)) {
      setSelectedTargetId(null);
    }
  }, [peers, selectedTargetId]);

  useEffect(() => {
    peersRef.current.clear();
    setPeers([]);

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', nextUrl.toString());

    let room: ReturnType<typeof joinRoom> | null = null;
    try {
      room = joinRoom({ appId: TRYSTERO_APP_ID }, roomId);
      const helloAction = room.makeAction<{ name: string; platform: string }>('peer-hello');
      const fileMetaAction = room.makeAction<{ id: string; name: string; size: number; mime: string }>('file-meta');
      const fileChunkAction = room.makeAction<Uint8Array>('file-chunk');
      const fileDoneAction = room.makeAction<{ id: string }>('file-done');

      actionsRef.current = {
        hello: helloAction,
        fileMeta: fileMetaAction,
        fileChunk: fileChunkAction,
        fileDone: fileDoneAction,
      };

      const syncPeers = () => setPeers(Array.from(peersRef.current.values()));
      const localName = detectDeviceName();

      room.onPeerJoin(({ peerId }) => {
        peersRef.current.set(peerId, {
          id: peerId,
          name: `Peer ${peerId.slice(0, 5)}`,
          platform: 'WebRTC',
          joinedAt: Date.now(),
        });
        syncPeers();
        helloAction
          .send({ name: localName, platform: navigator.platform || 'Browser' }, { target: peerId })
          .catch(() => {});
        onNotify('Device connected');
      });

      room.onPeerLeave(({ peerId }) => {
        peersRef.current.delete(peerId);
        syncPeers();
      });

      helloAction.onMessage((data, { peerId }) => {
        const prev = peersRef.current.get(peerId) || {
          id: peerId,
          name: `Peer ${peerId.slice(0, 5)}`,
          platform: 'WebRTC',
          joinedAt: Date.now(),
        };
        peersRef.current.set(peerId, {
          ...prev,
          name: data?.name || prev.name,
          platform: data?.platform || 'Browser',
        });
        syncPeers();
      });

      fileMetaAction.onMessage((meta, { peerId }) => {
        if (!meta?.id) return;
        const fromPeer = peersRef.current.get(peerId)?.name || `Peer ${peerId.slice(0, 5)}`;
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
            peerName: fromPeer,
            speedMbps: 0,
            progress: 0,
            status: 'receiving',
            timestamp: Date.now(),
            blobUrl: null,
          },
          ...prev.filter((item) => item.id !== meta.id),
        ]);
      });

      fileChunkAction.onMessage((chunkData, { metadata }) => {
        const transferId = (metadata as { id?: string } | undefined)?.id;
        if (!transferId) return;
        const bucket = incomingBuffersRef.current.get(transferId);
        if (!bucket) return;
        const bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData as ArrayBuffer);
        bucket.chunks.push(bytes);
        bucket.received += bytes.byteLength;

        const elapsedSec = Math.max((performance.now() - bucket.startedAt) / 1000, 0.05);
        const speedMbps = bucket.received / (1024 * 1024) / elapsedSec;
        const progress = bucket.size > 0 ? Math.min(100, Math.round((bucket.received / bucket.size) * 100)) : 100;
        setLiveSpeedMbps(speedMbps);

        setHistory((prev) =>
          prev.map((item) =>
            item.id === transferId ? { ...item, progress, speedMbps } : item
          )
        );
      });

      fileDoneAction.onMessage((payload) => {
        const transferId = payload?.id;
        if (!transferId) return;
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
      });
    } catch (err) {
      console.warn('WebRTC signaling unavailable:', err);
    }

    return () => {
      actionsRef.current = null;
      if (room) {
        room.leave().catch(() => {});
      }
    };
  }, [roomId, onNotify]);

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
    if (!actionsRef.current || peers.length === 0) return;
    const { fileMeta, fileChunk, fileDone } = actionsRef.current;
    const targetOption = selectedTargetId ? { target: selectedTargetId } : undefined;
    const targetLabel = selectedTargetId
      ? peers.find((p) => p.id === selectedTargetId)?.name || 'Selected Peer'
      : `All Connected (${peers.length})`;

    const queuedItems = outgoing.filter((i) => i.status === 'queued');

    for (const item of queuedItems) {
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'sending', progress: 0 } : row))
      );

      await fileMeta.send(
        {
          id: item.id,
          name: item.file.name,
          size: item.file.size,
          mime: item.file.type || 'application/octet-stream',
        },
        targetOption
      );

      const startedAt = performance.now();
      let offset = 0;
      let latestSpeed = 0;

      while (offset < item.file.size) {
        const buffer = await item.file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        const chunk = new Uint8Array(buffer);
        await fileChunk.send(chunk, {
          ...(selectedTargetId ? { target: selectedTargetId } : {}),
          metadata: { id: item.id, offset },
        });
        offset += chunk.byteLength;

        const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
        latestSpeed = offset / (1024 * 1024) / elapsedSec;
        const progress = Math.min(100, Math.round((offset / item.file.size) * 100));

        setLiveSpeedMbps(latestSpeed);
        setOutgoing((prev) =>
          prev.map((row) => (row.id === item.id ? { ...row, progress, speedMbps: latestSpeed } : row))
        );
      }

      await fileDone.send({ id: item.id }, targetOption);
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'completed', progress: 100 } : row))
      );
      setHistory((prev) => [
        {
          id: item.id,
          name: item.file.name,
          size: item.file.size,
          direction: 'sent',
          peerName: targetLabel,
          speedMbps: latestSpeed,
          progress: 100,
          status: 'completed',
          timestamp: Date.now(),
          blobUrl: null,
        },
        ...prev,
      ]);
    }

    onNotify('All queued files sent');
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

  const queuedCount = outgoing.filter((i) => i.status === 'queued').length;
  const totalQueuedBytes = outgoing.reduce((sum, i) => sum + i.file.size, 0);
  const filteredHistory = history.filter((item) =>
    historyTab === 'all' ? true : item.direction === historyTab
  );
  const downloadableCount = history.filter((i) => i.direction === 'received' && i.blobUrl).length;
  const selectedTargetName = selectedTargetId
    ? peers.find((p) => p.id === selectedTargetId)?.name || 'Selected Device'
    : 'all connected devices';

  return (
    <div
      className={
        isConnected
          ? 'grid grid-cols-1 items-start gap-6 lg:grid-cols-12'
          : 'flex min-h-[calc(100dvh-160px)] flex-col items-center justify-center py-4'
      }
    >
      {/* Left Rail: Centered alone when idle; moves to Left Side with Connected Devices list when connected */}
      <aside
        className={
          isConnected
            ? 'space-y-5 lg:col-span-4'
            : 'w-full max-w-[400px]'
        }
      >
        <section
          aria-label="LANBridge QR Pairing"
          className="w-full rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-6 text-center backdrop-blur-xl"
        >
          <div className="mb-4 flex items-center justify-between">
            <span className="text-base font-bold tracking-tight text-slate-50">LANBridge</span>
            <span
              role="status"
              aria-live="polite"
              className={`font-mono text-xs ${isConnected ? 'text-emerald-400' : 'text-sky-400'}`}
            >
              {isConnected ? `${peers.length} connected` : 'Scan to pair'}
            </span>
          </div>

          {isAndroidBrowser && (
            <div className="mb-4 rounded-2xl border border-sky-400/35 bg-[#090D16]/75 p-4 text-left">
              <p className="text-xs leading-relaxed text-slate-300">
                {isPlaceholderRepo
                  ? 'Set your GitHub username/repo below so Android can download your published APK.'
                  : 'Tap below to launch LANBridge or download the Android APK automatically.'}
              </p>
              {!isPlaceholderRepo && (
                <div className="mt-3 flex flex-col gap-2">
                  <a
                    href={androidIntentUri}
                    className="inline-flex h-10 items-center justify-center rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white"
                  >
                    Open App / Download APK
                  </a>
                  <a
                    href={apkDownloadUrl}
                    download
                    className="inline-flex h-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] px-4 text-xs font-medium text-slate-200"
                  >
                    Direct APK
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col items-center gap-4">
            <div className="rounded-2xl bg-white p-3 shadow-2xl shadow-black/45">
              <canvas
                ref={qrCanvasRef}
                width={isConnected ? 196 : 240}
                height={isConnected ? 196 : 240}
                className={isConnected ? 'block h-[190px] w-[190px]' : 'block h-[236px] w-[236px]'}
                aria-label="LANBridge pairing QR code"
              />
            </div>

            <div className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#090D16]/70 px-3.5 py-2.5">
              <span className="font-mono text-base font-semibold tracking-[0.16em] text-sky-400 tabular-nums">
                {roomId}
              </span>
              <div className="flex items-center gap-1.5">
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
          </div>

          <p className="mt-3.5 text-xs leading-relaxed text-slate-400">
            Point your Android camera at the code to launch LANBridge or download the APK.
          </p>

          <div className="mt-3 flex items-center justify-center gap-2 text-xs">
            <a href={apkDownloadUrl} download className="text-slate-400 transition-colors hover:text-sky-400">
              Download APK
            </a>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setUserDraft(githubUser);
                setRepoDraft(githubRepo);
                setShowRepoEditor((v) => !v);
              }}
              className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 transition-colors hover:text-sky-400"
            >
              <Settings2 className="h-3 w-3" />
              {githubUser}/{githubRepo}
            </button>
          </div>

          {showRepoEditor && (
            <form
              onSubmit={handleSaveRepoConfig}
              className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-sky-400/25 bg-[#090D16]/90 p-3 text-left sm:grid-cols-2"
            >
              <input
                type="text"
                value={userDraft}
                onChange={(e) => setUserDraft(e.target.value)}
                placeholder="GitHub username"
                className="h-9 rounded-lg border border-white/10 bg-[#111827] px-2.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-400"
              />
              <input
                type="text"
                value={repoDraft}
                onChange={(e) => setRepoDraft(e.target.value)}
                placeholder="Repository name"
                className="h-9 rounded-lg border border-white/10 bg-[#111827] px-2.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                className="h-8 rounded-lg bg-sky-400 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 sm:col-span-2"
              >
                Save GitHub Target
              </button>
            </form>
          )}
        </section>

        {/* Left Side Connected Devices List (visible when 1+ devices connected) */}
        {isConnected && (
          <section
            aria-label="Connected Devices"
            className="rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-5 backdrop-blur-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">Connected Devices</h2>
              <span className="font-mono text-xs text-emerald-400 tabular-nums">
                {peers.length} online
              </span>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setSelectedTargetId(null)}
                className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  selectedTargetId === null
                    ? 'border-sky-400/45 bg-sky-400/10'
                    : 'border-white/[0.07] bg-[#090D16]/65 hover:border-white/20'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-slate-100">All Connected Devices</p>
                  <p className="font-mono text-[11px] text-slate-400">Broadcast to every peer</p>
                </div>
                <span className="text-[11px] font-semibold text-sky-400">
                  {selectedTargetId === null ? 'Target' : 'All'}
                </span>
              </button>

              {peers.map((peer) => {
                const isSelected = selectedTargetId === peer.id;
                return (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => setSelectedTargetId(peer.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border-sky-400/45 bg-sky-400/10'
                        : 'border-white/[0.07] bg-[#090D16]/65 hover:border-white/20'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Smartphone className="h-4 w-4 shrink-0 text-emerald-400" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-100">{peer.name}</p>
                        <p className="font-mono text-[11px] text-slate-400">
                          {peer.platform} · {peer.id.slice(0, 6)}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold text-emerald-400">
                      {isSelected ? 'Target' : 'Online'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </aside>

      {/* Right Column: Bidirectional Multiple File Sharing + Saved File History (visible when connected) */}
      {isConnected && (
        <div className="space-y-6 lg:col-span-8">
          <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-6 backdrop-blur-xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Send Multiple Files</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Direct bidirectional transfer to {selectedTargetName}
                </p>
              </div>
              <span className="font-mono text-sm font-semibold text-sky-400 tabular-nums">
                {liveSpeedMbps.toFixed(2)} MB/s
              </span>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleEnqueueFiles(e.dataTransfer.files);
              }}
              className={`flex cursor-pointer flex-col items-center rounded-2xl border border-dashed px-6 py-8 text-center transition-colors ${
                isDragging
                  ? 'border-sky-400 bg-sky-400/10'
                  : 'border-slate-600/50 bg-[#090D16]/60 hover:border-sky-400/60'
              }`}
            >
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
              <UploadCloud className="mb-2.5 h-7 w-7 text-sky-400" />
              <p className="text-sm font-semibold text-slate-100">
                Drop multiple files here or select from your device
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Photos, videos, documents, and archives · 64 KB chunked streaming
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="mt-4 inline-flex h-9 items-center rounded-xl bg-sky-400 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300"
              >
                Select Files
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {outgoing.length} {outgoing.length === 1 ? 'file' : 'files'} queued
                {totalQueuedBytes > 0 ? ` · ${formatBytes(totalQueuedBytes)}` : ''}
              </span>
              <div className="flex items-center gap-2">
                {outgoing.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setOutgoing((prev) => prev.filter((i) => i.status === 'sending'))}
                    className="h-9 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-medium text-slate-300 hover:bg-white/[0.08]"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={queuedCount === 0}
                  onClick={handleSendQueue}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send Files
                </button>
              </div>
            </div>

            {outgoing.length > 0 && (
              <ul className="mt-3 space-y-2">
                {outgoing.map((item) => (
                  <li
                    key={item.id}
                    className="space-y-2 rounded-xl border border-white/[0.07] bg-[#090D16]/70 p-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-100">{item.file.name}</p>
                        <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {formatBytes(item.file.size)} ·{' '}
                          {item.status === 'completed'
                            ? 'Sent'
                            : item.status === 'sending'
                              ? `${item.progress}% · ${item.speedMbps.toFixed(2)} MB/s`
                              : 'Queued'}
                        </p>
                      </div>
                      {item.status === 'queued' && (
                        <button
                          type="button"
                          onClick={() => setOutgoing((p) => p.filter((r) => r.id !== item.id))}
                          aria-label={`Remove ${item.file.name}`}
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${
                          item.status === 'completed'
                            ? 'bg-emerald-400'
                            : 'bg-gradient-to-r from-[#6366F1] to-[#38BDF8]'
                        }`}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Saved File History Card */}
          <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-6 backdrop-blur-xl">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Saved File History</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Sent and received transfers saved locally across sessions
                </p>
              </div>
              <div className="flex items-center gap-2">
                {downloadableCount > 1 && (
                  <button
                    type="button"
                    onClick={handleDownloadAll}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-sky-400 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-300"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download All
                  </button>
                )}
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistory((prev) => prev.filter((i) => i.status !== 'completed'));
                      onNotify('File history cleared');
                    }}
                    className="h-8 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-medium text-slate-300 hover:bg-white/[0.08]"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="mb-4 inline-flex gap-1 rounded-xl border border-white/[0.08] bg-[#090D16]/75 p-1">
              {(['all', 'received', 'sent'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setHistoryTab(tab)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    historyTab === tab
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {filteredHistory.length === 0 ? (
              <div className="rounded-xl border border-white/[0.06] bg-[#090D16]/50 px-4 py-6 text-center text-xs text-slate-500">
                No file transfers saved in this tab yet.
              </div>
            ) : (
              <ul className="space-y-2">
                {filteredHistory.map((item) => (
                  <li
                    key={item.id}
                    className="space-y-2 rounded-xl border border-white/[0.07] bg-[#090D16]/70 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-100">{item.name}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          {item.direction === 'received' ? 'From' : 'To'} {item.peerName} · {formatBytes(item.size)} ·{' '}
                          {item.status === 'completed'
                            ? `${(item.speedMbps || 0).toFixed(2)} MB/s · ${formatTime(item.timestamp)}`
                            : `Receiving ${item.progress}%`}
                        </p>
                      </div>
                      {item.direction === 'received' && item.blobUrl && (
                        <a
                          href={item.blobUrl}
                          download={item.name}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-sky-400 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-300"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </a>
                      )}
                    </div>
                    {item.status !== 'completed' && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#6366F1] to-[#38BDF8] transition-all duration-150"
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
