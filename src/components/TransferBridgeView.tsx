import React, { useEffect, useRef, useState, useCallback } from 'react';
import QRCode from 'qrcode';
import { joinRoom } from 'trystero';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
  UploadCloud,
  Wifi,
  Settings2,
} from 'lucide-react';

const TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
const CHUNK_SIZE = 64 * 1024; // 64 KB chunks matching docs/app.js & Android TCP framing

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

interface IncomingItem {
  id: string;
  name: string;
  size: number;
  mime: string;
  fromPeer: string;
  receivedBytes: number;
  startedAt: number;
  progress: number;
  speedMbps: number;
  status: 'receiving' | 'completed';
  blobUrl: string | null;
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
  try {
    const saved = localStorage.getItem('lanbridge_device_name');
    if (saved) return saved;
  } catch {
    // ignore storage restrictions
  }
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Mac/i.test(ua)) return 'Mac Desktop';
  if (/Win/i.test(ua)) return 'Windows Desktop';
  if (/Linux/i.test(ua)) return 'Linux Desktop';
  return 'Web Device';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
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
  const [customRoomInput, setCustomRoomInput] = useState('');
  const [deviceName, setDeviceName] = useState<string>(() => detectDeviceName());
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [signalingError, setSignalingError] = useState(false);
  const [outgoing, setOutgoing] = useState<OutgoingItem[]>([]);
  const [incoming, setIncoming] = useState<IncomingItem[]>([]);
  const [liveSpeedMbps, setLiveSpeedMbps] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRepoEditor, setShowRepoEditor] = useState(false);
  const [userDraft, setUserDraft] = useState(githubUser);
  const [repoDraft, setRepoDraft] = useState(githubRepo);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const incomingBuffersRef = useRef<Map<string, Uint8Array[]>>(new Map());
  const peersRef = useRef<Map<string, PeerInfo>>(new Map());
  const deviceNameRef = useRef<string>(deviceName);
  const actionsRef = useRef<{
    hello: { send: (data: { name: string; platform: string }, options?: { target?: string }) => Promise<void> };
    fileMeta: { send: (data: { id: string; name: string; size: number; mime: string }, options?: { target?: string }) => Promise<void> };
    fileChunk: { send: (data: Uint8Array, options?: { target?: string | null; metadata?: { id: string; offset: number } }) => Promise<void> };
    fileDone: { send: (data: { id: string }, options?: { target?: string }) => Promise<void> };
  } | null>(null);

  deviceNameRef.current = deviceName;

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

  // Encode standard HTTPS URL so every stock Android Camera / Google Lens opens it cleanly in Chrome,
  // which then joins the WebRTC room and triggers the intent:// app launch or APK download fallback.
  const qrScanUrl = (() => {
    const url = new URL(pairingUrl);
    url.searchParams.set('pair', '1');
    return url.toString();
  })();

  // Render styled high-contrast QR code whenever roomId or repo target changes
  useEffect(() => {
    if (!qrCanvasRef.current) return;
    QRCode.toCanvas(qrCanvasRef.current, qrScanUrl, {
      width: 216,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090D16',
        light: '#FFFFFF',
      },
    }).catch((err) => {
      console.error('QR render error:', err);
    });
  }, [qrScanUrl]);

  // Auto-trigger Android Chrome intent:// handoff when scanned on Android with a configured GitHub release
  useEffect(() => {
    if (!isAndroidBrowser || !isPairScanLanding || isPlaceholderRepo) return;
    const timer = window.setTimeout(() => {
      window.location.href = androidIntentUri;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isAndroidBrowser, isPairScanLanding, isPlaceholderRepo, androidIntentUri]);

  // Connect to serverless Trystero WebRTC room
  useEffect(() => {
    setSignalingError(false);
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

      const syncPeersState = () => {
        setPeers(Array.from(peersRef.current.values()));
      };

      room.onPeerJoin(({ peerId }) => {
        peersRef.current.set(peerId, {
          id: peerId,
          name: `Peer ${peerId.slice(0, 5)}`,
          platform: 'WebRTC',
          joinedAt: Date.now(),
        });
        syncPeersState();
        helloAction
          .send(
            {
              name: deviceNameRef.current,
              platform: navigator.platform || 'Browser',
            },
            { target: peerId }
          )
          .catch(() => {});
        onNotify('Peer joined this room');
      });

      room.onPeerLeave(({ peerId }) => {
        const leaving = peersRef.current.get(peerId);
        peersRef.current.delete(peerId);
        syncPeersState();
        if (leaving) onNotify(`${leaving.name} disconnected`);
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
        syncPeersState();
      });

      fileMetaAction.onMessage((meta, { peerId }) => {
        if (!meta?.id) return;
        const fromPeer = peersRef.current.get(peerId)?.name || `Peer ${peerId.slice(0, 5)}`;
        incomingBuffersRef.current.set(meta.id, []);
        setIncoming((prev) => [
          {
            id: meta.id,
            name: meta.name || 'received-file',
            size: Number(meta.size) || 0,
            mime: meta.mime || 'application/octet-stream',
            fromPeer,
            receivedBytes: 0,
            startedAt: performance.now(),
            progress: 0,
            speedMbps: 0,
            status: 'receiving',
            blobUrl: null,
          },
          ...prev.filter((item) => item.id !== meta.id),
        ]);
      });

      fileChunkAction.onMessage((chunkData, { metadata }) => {
        const transferId = (metadata as { id?: string } | undefined)?.id;
        if (!transferId) return;
        const bytes = chunkData instanceof Uint8Array ? chunkData : new Uint8Array(chunkData as ArrayBuffer);
        const list = incomingBuffersRef.current.get(transferId);
        if (!list) return;
        list.push(bytes);

        setIncoming((prev) =>
          prev.map((item) => {
            if (item.id !== transferId) return item;
            const receivedBytes = item.receivedBytes + bytes.byteLength;
            const elapsedSec = Math.max((performance.now() - item.startedAt) / 1000, 0.05);
            const speedMbps = receivedBytes / (1024 * 1024) / elapsedSec;
            const progress = item.size > 0 ? Math.min(100, Math.round((receivedBytes / item.size) * 100)) : 100;
            setLiveSpeedMbps(speedMbps);
            return { ...item, receivedBytes, speedMbps, progress };
          })
        );
      });

      fileDoneAction.onMessage((payload) => {
        const transferId = payload?.id;
        if (!transferId) return;
        const chunks = incomingBuffersRef.current.get(transferId) || [];
        incomingBuffersRef.current.delete(transferId);

        setIncoming((prev) =>
          prev.map((item) => {
            if (item.id !== transferId) return item;
            const blob = new Blob(chunks as BlobPart[], { type: item.mime });
            const blobUrl = URL.createObjectURL(blob);
            onNotify(`Received ${item.name}`);
            return { ...item, progress: 100, status: 'completed', blobUrl };
          })
        );
      });
    } catch (err) {
      console.error('Trystero signaling failed:', err);
      setSignalingError(true);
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
    if (!actionsRef.current || peers.length === 0) {
      onNotify('Connect at least one peer before sending files');
      return;
    }

    const { fileMeta, fileChunk, fileDone } = actionsRef.current;
    const queuedItems = outgoing.filter((i) => i.status === 'queued');

    for (const item of queuedItems) {
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'sending', progress: 0 } : row))
      );

      await fileMeta.send({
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

        await fileChunk.send(chunk, { metadata: { id: item.id, offset } });
        offset += chunk.byteLength;

        const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
        const speedMbps = offset / (1024 * 1024) / elapsedSec;
        const progress = Math.min(100, Math.round((offset / item.file.size) * 100));

        setLiveSpeedMbps(speedMbps);
        setOutgoing((prev) =>
          prev.map((row) => (row.id === item.id ? { ...row, progress, speedMbps } : row))
        );
      }

      await fileDone.send({ id: item.id });
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'completed', progress: 100 } : row))
      );
    }

    onNotify('Transfer complete');
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairingUrl);
      setCopiedLink(true);
      onNotify('Pairing link copied');
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      onNotify('Copy failed — select link manually');
    }
  };

  const handleJoinCustomRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeRoomCode(customRoomInput);
    if (cleaned.length < 4) {
      onNotify('Enter at least 4 characters for a room code');
      return;
    }
    setRoomId(cleaned);
    setCustomRoomInput('');
    onNotify(`Joined room ${cleaned}`);
  };

  const handleDeviceNameBlur = () => {
    const normalized = deviceName.trim() || detectDeviceName();
    setDeviceName(normalized);
    try {
      localStorage.setItem('lanbridge_device_name', normalized);
    } catch {
      // ignore storage errors
    }
    actionsRef.current?.hello
      .send({
        name: normalized,
        platform: navigator.platform || 'Browser',
      })
      .catch(() => {});
  };

  const handleSaveRepoConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const u = userDraft.trim() || 'lanbridge-dev';
    const r = repoDraft.trim() || 'lanbridge-share';
    onUpdateRepoConfig(u, r);
    setShowRepoEditor(false);
    onNotify(`QR fallback URL updated for ${u}/${r}`);
  };

  const handleDownloadAllIncoming = () => {
    incoming.forEach((item) => {
      if (item.status === 'completed' && item.blobUrl) {
        const anchor = document.createElement('a');
        anchor.href = item.blobUrl;
        anchor.download = item.name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
    });
  };

  const activeTransfer =
    outgoing.find((i) => i.status === 'sending') || incoming.find((i) => i.status === 'receiving');
  const activeProgress = activeTransfer ? activeTransfer.progress : 0;
  const queuedCount = outgoing.filter((i) => i.status === 'queued').length;
  const totalQueuedBytes = outgoing.reduce((sum, item) => sum + item.file.size, 0);
  const completedIncomingCount = incoming.filter((i) => i.status === 'completed').length;

  return (
    <div className="space-y-7">
      {/* Android Camera-Scan Smart Handoff Banner */}
      {isAndroidBrowser && (
        <section
          aria-live="polite"
          className="flex flex-col justify-between gap-4 rounded-[20px] border border-sky-400/35 bg-[#111827]/95 p-5 backdrop-blur-xl sm:flex-row sm:items-center"
        >
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-sky-400">
              Android Pairing Ready · Room {roomId}
            </h2>
            <p className="text-xs leading-relaxed text-slate-300">
              {isPlaceholderRepo
                ? 'You can transfer files right here in Chrome now. To enable automatic APK download, publish this repo to GitHub and configure your username/repo first.'
                : 'Tap below to launch the LANBridge Android app directly into this room—or automatically download app-release.apk if it is not installed yet.'}
            </p>
          </div>
          {!isPlaceholderRepo && (
            <div className="flex shrink-0 flex-wrap gap-2.5">
              <a
                href={androidIntentUri}
                className="inline-flex h-10 items-center justify-center rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white"
              >
                Open App / Download APK
              </a>
              <a
                href={apkDownloadUrl}
                download
                className="inline-flex h-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] px-4 text-xs font-semibold text-slate-100"
              >
                Direct APK
              </a>
            </div>
          )}
        </section>
      )}

      {/* Hero Intro + Live Status Row */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl space-y-2.5">
          <div className="inline-flex items-center gap-2.5 text-xs font-medium">
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 transition-colors ${
                signalingError
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  : peers.length > 0
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
              role="status"
              aria-live="polite"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  signalingError
                    ? 'bg-rose-400'
                    : peers.length > 0
                      ? 'bg-emerald-400'
                      : 'bg-amber-400 animate-pulse'
                }`}
              />
              {signalingError
                ? 'Signaling unavailable'
                : peers.length > 0
                  ? `Connected · ${peers.length} ${peers.length === 1 ? 'peer' : 'peers'} ready`
                  : `Scanning room ${roomId}…`}
            </span>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-slate-50 sm:text-4xl [text-wrap:balance]">
            Zero-config file transfer across desktop and Android.
          </h1>
          <p className="text-sm leading-relaxed text-slate-400 sm:text-base">
            Scan the QR code on Android to open LANBridge directly into this room—or auto-download the APK if it isn't installed yet. Files stream peer-to-peer over WebRTC with zero cloud uploads.
          </p>
        </div>

        <div className="flex flex-col gap-1.5 sm:min-w-[230px]">
          <label htmlFor="device-name-field" className="text-xs font-medium text-slate-400">
            This device name
          </label>
          <input
            id="device-name-field"
            type="text"
            value={deviceName}
            maxLength={32}
            onChange={(e) => setDeviceName(e.target.value)}
            onBlur={handleDeviceNameBlur}
            className="h-10 rounded-xl border border-white/[0.08] bg-[#111827] px-3.5 text-sm text-slate-100 outline-none transition-colors focus:border-sky-400/60"
            placeholder="Desktop Browser"
          />
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left Column: Smart QR Code + Peer Radar */}
        <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-6 backdrop-blur-xl lg:col-span-5">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-slate-100">Smart QR Pairing</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Opens Android app or falls back to GitHub Releases APK
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const fresh = generateRoomCode();
                setRoomId(fresh);
                onNotify(`Created room ${fresh}`);
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-white/20 hover:bg-white/[0.07]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              New Code
            </button>
          </div>

          {/* QR Container */}
          <div className="mb-5 flex flex-col items-center rounded-2xl border border-white/[0.07] bg-[#090D16]/70 p-5">
            <div className="rounded-2xl bg-white p-3.5 shadow-xl shadow-black/40">
              <canvas
                ref={qrCanvasRef}
                width={216}
                height={216}
                className="block h-[204px] w-[204px]"
                aria-label="LANBridge Android intent pairing QR code"
              />
            </div>

            <div className="mt-4 flex items-center gap-3">
              <span className="text-xs text-slate-400">Session Room</span>
              <span className="font-mono text-lg font-semibold tracking-[0.16em] text-sky-400 tabular-nums">
                {roomId}
              </span>
            </div>
          </div>

          {/* Join Custom Code */}
          <form onSubmit={handleJoinCustomRoom} className="mb-5 flex gap-2.5">
            <input
              type="text"
              value={customRoomInput}
              onChange={(e) => setCustomRoomInput(e.target.value)}
              maxLength={16}
              placeholder="Enter custom code (e.g. A7K9P2QX)"
              className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-[#090D16]/80 px-3.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-400/60"
            />
            <button
              type="submit"
              className="h-10 shrink-0 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.06] px-4 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/[0.12]"
            >
              Join
            </button>
          </form>

          {/* Pairing Link Copy Row */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-400">Shareable Web Pairing Link</span>
              <button
                type="button"
                onClick={() => {
                  setUserDraft(githubUser);
                  setRepoDraft(githubRepo);
                  setShowRepoEditor((v) => !v);
                }}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 transition-colors hover:text-sky-400"
              >
                <Settings2 className="h-3 w-3" />
                {githubUser}/{githubRepo}
              </button>
            </div>

            {showRepoEditor && (
              <form
                onSubmit={handleSaveRepoConfig}
                className="mb-2 grid grid-cols-1 gap-2 rounded-xl border border-sky-400/25 bg-[#090D16]/90 p-3 sm:grid-cols-2"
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
                  Update QR APK Fallback Target
                </button>
              </form>
            )}

            {isPlaceholderRepo && !showRepoEditor && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-200/90">
                APK download uses placeholder <span className="font-mono text-amber-300">lanbridge-dev/lanbridge-share</span> until hosted on your GitHub repo.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setUserDraft(githubUser);
                    setRepoDraft(githubRepo);
                    setShowRepoEditor(true);
                  }}
                  className="font-semibold text-sky-300 underline underline-offset-2 hover:text-sky-200"
                >
                  Set your GitHub repo
                </button>{' '}
                after running GitHub Actions.
              </div>
            )}

            <div className="flex gap-2.5">
              <input
                type="text"
                readOnly
                value={pairingUrl}
                aria-label="Shareable pairing URL"
                className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-[#090D16]/80 px-3 font-mono text-xs text-slate-400 outline-none"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-sky-400 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedLink ? 'Copied' : 'Copy Link'}
              </button>
            </div>
          </div>

          <div className="my-6 h-px bg-white/[0.08]" />

          {/* Peer Discovery Radar */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">Connected Peers</h3>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {peers.length} {peers.length === 1 ? 'device' : 'devices'}
              </span>
            </div>

            {peers.length === 0 ? (
              <div className="flex flex-col items-center py-5 text-center">
                <div className="relative mb-4 grid h-24 w-24 place-items-center" aria-hidden="true">
                  <span className="animate-radar-ring absolute inset-0 rounded-full border border-sky-400/50" />
                  <span className="animate-radar-ring-delay-1 absolute inset-0 rounded-full border border-sky-400/45" />
                  <span className="animate-radar-ring-delay-2 absolute inset-0 rounded-full border border-sky-400/40" />
                  <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-sky-400/15 text-sky-400 ring-1 ring-sky-400/40">
                    <Wifi className="h-4 w-4" />
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-200">
                  Listening on room <span className="font-mono text-sky-400">{roomId}</span>
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-400">
                  Open the pairing link in another tab or scan the QR code on Android to pair immediately.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {peers.map((peer) => (
                  <li
                    key={peer.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-[#090D16]/75 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                        <Smartphone className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-100">{peer.name}</p>
                        <p className="font-mono text-[11px] text-slate-400">
                          {peer.platform} · {peer.id.slice(0, 6)}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-emerald-400">WebRTC Ready</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Right Column: File Dropzone, Queue, Throughput & Incoming Files */}
        <div className="space-y-6 lg:col-span-7">
          <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-6 backdrop-blur-xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-100">Send Files</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Direct 64 KB chunked WebRTC data channels
                </p>
              </div>

              {/* Real-time Circular Progress & Speed Readout */}
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Throughput</div>
                  <div className="font-mono text-sm font-semibold text-sky-400 tabular-nums">
                    {liveSpeedMbps.toFixed(2)} MB/s
                  </div>
                </div>
                <div className="relative h-10 w-10 shrink-0" aria-label={`Active transfer ${activeProgress}%`}>
                  <svg className="h-10 w-10 -rotate-90" viewBox="0 0 36 36">
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth="3"
                    />
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={94.25}
                      strokeDashoffset={94.25 - (94.25 * activeProgress) / 100}
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center font-mono text-[10px] font-semibold text-slate-200 tabular-nums">
                    {activeProgress}%
                  </span>
                </div>
              </div>
            </div>

            {/* Drag and Drop Zone */}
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
              onDragEnter={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleEnqueueFiles(e.dataTransfer.files);
              }}
              className={`flex cursor-pointer flex-col items-center rounded-2xl border border-dashed px-6 py-9 text-center transition-colors ${
                isDragging
                  ? 'border-sky-400 bg-sky-400/10'
                  : 'border-slate-600/50 bg-[#090D16]/60 hover:border-sky-400/60 hover:bg-sky-400/[0.04]'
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
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-400/10 text-sky-400">
                <UploadCloud className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold text-slate-100">
                Drop files here to queue for peer-to-peer transfer
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Any file type · Multi-file queue · Streams directly between devices
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="mt-4 inline-flex h-9 items-center rounded-xl bg-sky-400 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300"
              >
                Choose Files
              </button>
            </div>

            {/* Transfer Queue */}
            <div className="mt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-slate-100">Transfer Queue</h3>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {outgoing.length > 0
                      ? `${outgoing.length} ${outgoing.length === 1 ? 'file' : 'files'} · ${formatBytes(totalQueuedBytes)}`
                      : 'Empty'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={queuedCount === 0 || peers.length === 0}
                  onClick={handleSendQueue}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send to Peers
                </button>
              </div>

              {outgoing.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.06] bg-[#090D16]/50 px-4 py-5 text-center text-xs text-slate-500">
                  No files queued yet. Drop files above to start a transfer.
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {outgoing.map((item) => (
                    <li
                      key={item.id}
                      className="space-y-2.5 rounded-2xl border border-white/[0.07] bg-[#090D16]/65 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-100">{item.file.name}</p>
                          <p className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                            <span>{formatBytes(item.file.size)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                item.status === 'completed'
                                  ? 'text-emerald-400'
                                  : item.status === 'sending'
                                    ? 'text-sky-400'
                                    : 'text-amber-400'
                              }
                            >
                              {item.status === 'completed'
                                ? `Sent · ${item.speedMbps.toFixed(2)} MB/s`
                                : item.status === 'sending'
                                  ? `Sending ${item.progress}% · ${item.speedMbps.toFixed(2)} MB/s`
                                  : 'Queued'}
                            </span>
                          </p>
                        </div>
                        {item.status === 'queued' && (
                          <button
                            type="button"
                            onClick={() => setOutgoing((prev) => prev.filter((row) => row.id !== item.id))}
                            aria-label={`Remove ${item.file.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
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
            </div>
          </section>

          {/* Incoming Files Card */}
          <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-6 backdrop-blur-xl">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-100">Incoming Files</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Reassembled locally in browser memory with one-click download
                </p>
              </div>
              {completedIncomingCount > 1 && (
                <button
                  type="button"
                  onClick={handleDownloadAllIncoming}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/[0.1]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download All
                </button>
              )}
            </div>

            {incoming.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.06] bg-[#090D16]/50 px-4 py-6 text-center text-xs text-slate-500">
                Received files from connected peers will appear here automatically.
              </div>
            ) : (
              <ul className="space-y-2.5">
                {incoming.map((item) => (
                  <li
                    key={item.id}
                    className="space-y-2.5 rounded-2xl border border-white/[0.07] bg-[#090D16]/65 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-100">{item.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                          <span>From {item.fromPeer}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(item.size)}</span>
                          <span aria-hidden="true">·</span>
                          <span className={item.status === 'completed' ? 'text-emerald-400' : 'text-sky-400'}>
                            {item.status === 'completed'
                              ? `Ready · ${item.speedMbps.toFixed(2)} MB/s`
                              : `Receiving ${item.progress}% · ${item.speedMbps.toFixed(2)} MB/s`}
                          </span>
                        </p>
                      </div>
                      {item.status === 'completed' && item.blobUrl && (
                        <a
                          href={item.blobUrl}
                          download={item.name}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-sky-400 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </a>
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
        </div>
      </div>
    </div>
  );
};
