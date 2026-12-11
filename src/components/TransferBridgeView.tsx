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
  Trash2,
  UploadCloud,
} from 'lucide-react';

const TRYSTERO_APP_ID = 'lanbridge-share-webrtc-v1';
const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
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
  const [peers, setPeers] = useState<PeerInfo[]>([]);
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
  const actionsRef = useRef<{
    fileMeta: { send: (data: { id: string; name: string; size: number; mime: string }, options?: { target?: string }) => Promise<void> };
    fileChunk: { send: (data: Uint8Array, options?: { target?: string | null; metadata?: { id: string; offset: number } }) => Promise<void> };
    fileDone: { send: (data: { id: string }, options?: { target?: string }) => Promise<void> };
  } | null>(null);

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
    QRCode.toCanvas(qrCanvasRef.current, qrScanUrl, {
      width: 248,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090D16',
        light: '#FFFFFF',
      },
    }).catch((err) => console.error('QR render error:', err));
  }, [qrScanUrl]);

  useEffect(() => {
    if (!isAndroidBrowser || !isPairScanLanding || isPlaceholderRepo) return;
    const timer = window.setTimeout(() => {
      window.location.href = androidIntentUri;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isAndroidBrowser, isPairScanLanding, isPlaceholderRepo, androidIntentUri]);

  useEffect(() => {
    peersRef.current.clear();
    setPeers([]);

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', nextUrl.toString());

    let room: ReturnType<typeof joinRoom> | null = null;
    try {
      room = joinRoom({ appId: TRYSTERO_APP_ID }, roomId);
      const fileMetaAction = room.makeAction<{ id: string; name: string; size: number; mime: string }>('file-meta');
      const fileChunkAction = room.makeAction<Uint8Array>('file-chunk');
      const fileDoneAction = room.makeAction<{ id: string }>('file-done');

      actionsRef.current = {
        fileMeta: fileMetaAction,
        fileChunk: fileChunkAction,
        fileDone: fileDoneAction,
      };

      const syncPeers = () => setPeers(Array.from(peersRef.current.values()));

      room.onPeerJoin(({ peerId }) => {
        peersRef.current.set(peerId, {
          id: peerId,
          name: `Peer ${peerId.slice(0, 5)}`,
          platform: 'WebRTC',
          joinedAt: Date.now(),
        });
        syncPeers();
        onNotify('Device paired');
      });

      room.onPeerLeave(({ peerId }) => {
        peersRef.current.delete(peerId);
        syncPeers();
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
        const buffer = await item.file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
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

  const queuedCount = outgoing.filter((i) => i.status === 'queued').length;

  return (
    <div className="flex min-h-[calc(100dvh-160px)] flex-col items-center justify-center py-4">
      <section
        aria-label="LANBridge QR Pairing"
        className="w-full max-w-[400px] rounded-[20px] border border-white/[0.08] bg-[#111827]/85 p-7 text-center backdrop-blur-xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <span className="text-base font-bold tracking-tight text-slate-50">LANBridge</span>
          <span
            role="status"
            aria-live="polite"
            className={`font-mono text-xs ${
              peers.length > 0 ? 'text-emerald-400' : 'text-sky-400'
            }`}
          >
            {peers.length > 0 ? `${peers.length} connected` : 'Scan to pair'}
          </span>
        </div>

        {/* Android Handoff Box when opened on Android */}
        {isAndroidBrowser && (
          <div className="mb-5 rounded-2xl border border-sky-400/35 bg-[#090D16]/75 p-4 text-left">
            <p className="text-xs leading-relaxed text-slate-300">
              {isPlaceholderRepo
                ? 'Configure your GitHub username/repo below so Android can download your published APK.'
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

        {/* Sole Focal Anchor: High-Contrast QR Code */}
        <div className="flex flex-col items-center gap-4">
          <div className="rounded-2xl bg-white p-3.5 shadow-2xl shadow-black/45">
            <canvas
              ref={qrCanvasRef}
              width={248}
              height={248}
              className="block h-[240px] w-[240px]"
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

        <p className="mt-4 text-xs leading-relaxed text-slate-400">
          Point your Android camera at the code to launch LANBridge or download the APK.
        </p>

        {/* Quiet GitHub Repo Target Toggle */}
        <div className="mt-3 flex items-center justify-center gap-2 text-xs">
          <a
            href={apkDownloadUrl}
            download
            className="text-slate-400 transition-colors hover:text-sky-400"
          >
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

        {/* Peer Transfer Drawer — Revealed automatically only when paired */}
        {peers.length > 0 && (
          <div className="mt-5 border-t border-white/[0.08] pt-5 text-left">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-emerald-400">
                {peers.length} {peers.length === 1 ? 'peer' : 'peers'} paired
              </span>
              <span className="font-mono text-sky-400 tabular-nums">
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
              className={`flex cursor-pointer flex-col items-center rounded-xl border border-dashed px-4 py-5 text-center text-xs transition-colors ${
                isDragging
                  ? 'border-sky-400 bg-sky-400/10 text-slate-100'
                  : 'border-slate-600/50 bg-[#090D16]/60 text-slate-400 hover:border-sky-400/60'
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
              <UploadCloud className="mb-1.5 h-5 w-5 text-sky-400" />
              <span>Drop files or click to select</span>
            </div>

            {queuedCount > 0 && (
              <button
                type="button"
                onClick={handleSendQueue}
                className="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] text-xs font-semibold text-white"
              >
                <Send className="h-3.5 w-3.5" />
                Send {queuedCount} {queuedCount === 1 ? 'file' : 'files'}
              </button>
            )}

            {(outgoing.length > 0 || incoming.length > 0) && (
              <ul className="mt-3 space-y-2">
                {outgoing.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#090D16]/70 px-3 py-2 text-xs"
                  >
                    <span className="truncate text-slate-200">
                      {item.file.name} · {formatBytes(item.file.size)}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-sky-400 tabular-nums">{item.progress}%</span>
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
                  </li>
                ))}
                {incoming.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#090D16]/70 px-3 py-2 text-xs"
                  >
                    <span className="truncate text-slate-200">{item.name}</span>
                    {item.status === 'completed' && item.blobUrl ? (
                      <a
                        href={item.blobUrl}
                        download={item.name}
                        className="inline-flex shrink-0 items-center gap-1 font-semibold text-emerald-400 hover:text-emerald-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Save
                      </a>
                    ) : (
                      <span className="shrink-0 font-mono text-sky-400 tabular-nums">
                        {item.progress}%
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
