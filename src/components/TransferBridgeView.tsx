import React, { useEffect, useRef, useState, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpCircle,
  Ban,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Copy,
  Database,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Forward,
  Image,
  Menu,
  MessageSquare,
  Paperclip,
  Pencil,
  QrCode,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Settings,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  BridgePeer,
  IncomingChatMessage,
  IncomingFileMeta,
  LanBridgeTransport,
  SendOptions,
} from '../utils/lanBridgeTransport';

const ANDROID_PACKAGE_ID = 'com.lanbridge.share';
const LEGACY_HISTORY_KEY = 'lanbridge_file_history_v1';
const DEVICE_NAME_KEY = 'lanbridge_device_name_v1';
const SESSION_STORAGE_KEY = 'lanbridge_active_session_v1';
const ONE_HOUR_MS = 60 * 60 * 1000;
const DEFAULT_VERSION = { versionCode: 2, versionName: '1.1.0' };
const DB_NAME = 'LANBridgeLocalDB';
const DB_VERSION = 1;

interface DirectoryHandleLike {
  name: string;
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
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
  kind?: 'file' | 'message';
  name: string;
  text?: string;
  caption?: string;
  mime?: string;
  size: number;
  direction: 'sent' | 'received';
  peerId?: string | null;
  peerName: string;
  savedTo: string;
  speedMbps: number;
  progress: number;
  status: 'sending' | 'receiving' | 'completed' | 'failed';
  errorMessage?: string;
  replyToSender?: string;
  replyToText?: string;
  forwarded?: boolean;
  timestamp: number;
  blobUrl?: string | null;
}

interface RealtimePopupItem {
  id: string;
  peerId?: string | null;
  senderName: string;
  kindLabel: string;
  body: string;
  replyDraft: string;
}

interface TransferBridgeViewProps {
  githubUser: string;
  githubRepo: string;
  onUpdateRepoConfig: (user: string, repo: string) => void;
  apkDownloadUrl: string;
  onNotify: (message: string) => void;
}

/* ===================== HELPERS ===================== */
function generateRoomCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
}

function detectDefaultDeviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Mac/i.test(ua)) return 'Mac PC';
  if (/Win/i.test(ua)) return 'Windows PC';
  if (/Linux/i.test(ua)) return 'Linux PC';
  return 'Desktop Browser';
}

function loadDeviceName(): string {
  try {
    const saved = localStorage.getItem(DEVICE_NAME_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 32);
  } catch {
    // ignore storage errors
  }
  return detectDefaultDeviceName();
}

function loadValidSavedSession(): { roomId: string; startedAt: number; expiresAt: number } | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const cleaned = parsed?.roomId ? sanitizeRoomCode(String(parsed.roomId)) : '';
    if (cleaned.length >= 4) {
      return {
        roomId: cleaned,
        startedAt: Number(parsed.startedAt) || Date.now(),
        expiresAt: Number(parsed.expiresAt) || Date.now() + ONE_HOUR_MS,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function saveOneHourSession(roomId: string, extendFromNow = false): number {
  const now = Date.now();
  const existing = loadValidSavedSession();
  const expiresAt =
    !extendFromNow && existing && existing.roomId === roomId
      ? Math.max(existing.expiresAt, now + ONE_HOUR_MS)
      : now + ONE_HOUR_MS;
  try {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        roomId,
        startedAt: existing && existing.roomId === roomId ? existing.startedAt : now,
        expiresAt,
        persistent: true,
      })
    );
  } catch {
    // ignore
  }
  return expiresAt;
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

function transportLabel(transport: BridgePeer['transport']): string {
  if (transport === 'p2p') return 'P2P Direct';
  if (transport === 'local') return 'Local Tab';
  return 'Connected (Relay)';
}

function triggerAutoBrowserDownload(blobUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => a.remove(), 120);
}

/* ===================== INDEXEDDB LOCAL DATABASE ===================== */
function openLocalDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('transfers')) {
        const store = db.createObjectStore('transfers', { keyPath: 'id' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

function dbPutTransfer(db: IDBDatabase | null, record: HistoryItem): Promise<void> {
  if (!db) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('transfers', 'readwrite');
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
        progress: record.status === 'failed' ? record.progress : 100,
        status: record.status === 'failed' ? 'failed' : 'completed',
        errorMessage: record.errorMessage || undefined,
        replyToSender: record.replyToSender || undefined,
        replyToText: record.replyToText || undefined,
        forwarded: record.forwarded ? true : undefined,
        timestamp: record.timestamp || Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function dbDeleteTransfer(db: IDBDatabase | null, id: string): Promise<void> {
  if (!db) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('transfers', 'readwrite');
      tx.objectStore('transfers').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function dbGetAllTransfers(db: IDBDatabase | null): Promise<HistoryItem[]> {
  if (!db) return Promise.resolve([]);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('transfers', 'readonly');
      const req = tx.objectStore('transfers').getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as HistoryItem[]) : [];
        rows.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function dbClearTransfers(db: IDBDatabase | null): Promise<void> {
  if (!db) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('transfers', 'readwrite');
      tx.objectStore('transfers').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function dbSaveSetting(db: IDBDatabase | null, key: string, value: unknown): Promise<void> {
  if (!db) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('settings', 'readwrite');
      if (value === null || value === undefined) {
        tx.objectStore('settings').delete(key);
      } else {
        tx.objectStore('settings').put({ key, value });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function dbLoadSetting<T>(db: IDBDatabase | null, key: string): Promise<T | null> {
  if (!db) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('settings', 'readonly');
      const req = tx.objectStore('settings').get(key);
      req.onsuccess = () => resolve(req.result ? (req.result.value as T) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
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
    if (fromUrl.length >= 4) return fromUrl;
    const saved = loadValidSavedSession();
    return saved ? saved.roomId : generateRoomCode();
  });
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number>(() => saveOneHourSession(roomId, false));
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [deviceName, setDeviceName] = useState<string>(() => loadDeviceName());
  const [deviceNameDraft, setDeviceNameDraft] = useState<string>(() => loadDeviceName());
  const [outputDirHandle, setOutputDirHandle] = useState<DirectoryHandleLike | null>(null);
  const [peers, setPeers] = useState<BridgePeer[]>([]);
  const [brokerCount, setBrokerCount] = useState<number>(0);
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showQrPanel, setShowQrPanel] = useState(false);
  const [showSessionMenu, setShowSessionMenu] = useState(false);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [outgoing, setOutgoing] = useState<OutgoingItem[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyTab, setHistoryTab] = useState<'all' | 'messages' | 'received' | 'sent'>('all');
  const [liveSpeedMbps, setLiveSpeedMbps] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [roomJoinDraft, setRoomJoinDraft] = useState('');
  const [offlineLanDraft, setOfflineLanDraft] = useState(() => {
    try {
      return localStorage.getItem('lanbridge_offline_lan_host') || '';
    } catch {
      return '';
    }
  });
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try {
      return localStorage.getItem('lanbridge_popup_sound') !== 'off';
    } catch {
      return true;
    }
  });
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  );
  const [popups, setPopups] = useState<RealtimePopupItem[]>([]);
  const [activeFileModal, setActiveFileModal] = useState<HistoryItem | null>(null);
  const [filePreviewText, setFilePreviewText] = useState<string | null>(null);
  const [resendPickerContext, setResendPickerContext] = useState<{
    record: HistoryItem;
    targetPeerId?: string | null;
    forwarded?: boolean;
  } | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<{
    id: string;
    senderName: string;
    preview: string;
  } | null>(null);
  const [forwardModalRecord, setForwardModalRecord] = useState<HistoryItem | null>(null);
  const [renameModalRecord, setRenameModalRecord] = useState<HistoryItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [userDraft, setUserDraft] = useState(githubUser);
  const [repoDraft, setRepoDraft] = useState(githubRepo);
  const [latestRelease, setLatestRelease] = useState({
    versionCode: DEFAULT_VERSION.versionCode,
    versionName: DEFAULT_VERSION.versionName,
    apkUrl: apkDownloadUrl,
  });

  const dbRef = useRef<IDBDatabase | null>(null);
  const outputDirHandleRef = useRef<DirectoryHandleLike | null>(null);
  const deviceNameRef = useRef<string>(deviceName);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const selectedTargetIdRef = useRef<string | null>(selectedTargetId);
  const mobileChatOpenRef = useRef<boolean>(mobileChatOpen);
  const showSettingsDrawerRef = useRef<boolean>(showSettingsDrawer);
  const peersCountRef = useRef<number>(peers.length);
  const qrSidebarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrHeroCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const resendFileInputRef = useRef<HTMLInputElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const transportRef = useRef<LanBridgeTransport | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const latestReleaseRef = useRef(latestRelease);
  const fileStoreRef = useRef<
    Map<string, { blob: Blob; url: string; name: string; mime: string }>
  >(new Map());
  const incomingBuffersRef = useRef<
    Map<
      string,
      { chunks: Uint8Array[]; name: string; caption?: string; size: number; mime: string; received: number; startedAt: number }
    >
  >(new Map());

  latestReleaseRef.current = latestRelease;
  deviceNameRef.current = deviceName;
  outputDirHandleRef.current = outputDirHandle;
  soundEnabledRef.current = soundEnabled;
  selectedTargetIdRef.current = selectedTargetId;
  mobileChatOpenRef.current = mobileChatOpen;
  showSettingsDrawerRef.current = showSettingsDrawer;
  peersCountRef.current = peers.length;

  const isPlaceholderRepo = githubUser === 'lanbridge-dev' && githubRepo === 'lanbridge-share';
  const isAndroidBrowser = /Android/i.test(navigator.userAgent);
  const isPairScanLanding = new URLSearchParams(window.location.search).get('pair') === '1';

  useEffect(() => {
    setUserDraft(githubUser);
    setRepoDraft(githubRepo);
  }, [githubUser, githubRepo]);

  // Open IndexedDB on mount, migrate any legacy localStorage history, load persisted records & PC folder handle
  useEffect(() => {
    let active = true;
    (async () => {
      const db = await openLocalDb();
      if (!active) return;
      dbRef.current = db;

      try {
        const legacyRaw = localStorage.getItem(LEGACY_HISTORY_KEY);
        if (legacyRaw && db) {
          const parsed = JSON.parse(legacyRaw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            await Promise.all(
              parsed.map((item: HistoryItem) =>
                dbPutTransfer(db, {
                  ...item,
                  savedTo: item.savedTo || 'Auto Downloads',
                })
              )
            );
            localStorage.removeItem(LEGACY_HISTORY_KEY);
          }
        }
      } catch {
        // ignore migration issues
      }

      const [savedHistory, savedHandle] = await Promise.all([
        dbGetAllTransfers(db),
        dbLoadSetting<DirectoryHandleLike>(db, 'outputDirHandle'),
      ]);
      if (!active) return;
      if (savedHistory.length > 0) setHistory(savedHistory);
      if (savedHandle) setOutputDirHandle(savedHandle);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Live 1-hour session countdown clock tick
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Immediately refresh online device presence whenever browser window opens or regains focus
  useEffect(() => {
    const refreshPresence = () => {
      if (document.visibilityState === 'visible') {
        transportRef.current?.reconnectNow();
      }
    };
    window.addEventListener('focus', refreshPresence);
    document.addEventListener('visibilitychange', refreshPresence);
    return () => {
      window.removeEventListener('focus', refreshPresence);
      document.removeEventListener('visibilitychange', refreshPresence);
    };
  }, []);

  // Close dropdown menus on outside click
  useEffect(() => {
    if (!openMenuId && !showSessionMenu) return;
    const onDocClick = () => {
      setOpenMenuId(null);
      setShowSessionMenu(false);
    };
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openMenuId, showSessionMenu]);

  // Close drawers, dropdowns, and modals with Escape key
  useEffect(() => {
    if (!showSettingsDrawer && !activeFileModal && !openMenuId && !showSessionMenu && !forwardModalRecord && !renameModalRecord) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuId(null);
        setShowSessionMenu(false);
        setActiveFileModal(null);
        setForwardModalRecord(null);
        setRenameModalRecord(null);
        setShowSettingsDrawer(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSettingsDrawer, activeFileModal, openMenuId, showSessionMenu, forwardModalRecord, renameModalRecord]);

  // Warn user if attempting to close browser tab while a file transfer is actively in progress
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasSending = outgoing.some((item) => item.status === 'sending');
      const hasActiveHistory = history.some((item) => item.status === 'sending' || item.status === 'receiving');
      const transportActive = transportRef.current?.hasActiveTransfers() ?? false;
      if (hasSending || hasActiveHistory || transportActive) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [outgoing, history]);

  // Load text preview snippet when opening a text-like file in the File Actions modal
  useEffect(() => {
    if (!activeFileModal) {
      setFilePreviewText(null);
      return;
    }
    const stored = fileStoreRef.current.get(activeFileModal.id);
    if (!stored) {
      setFilePreviewText(null);
      return;
    }
    const mime = (stored.mime || activeFileModal.mime || '').toLowerCase();
    const isTextLike =
      mime.startsWith('text/') ||
      mime.includes('json') ||
      mime.includes('xml') ||
      /\.(txt|md|json|csv|log|xml|html|css|js|ts|kt|java|py|sh|yml|yaml)$/i.test(stored.name);
    if (!isTextLike) {
      setFilePreviewText(null);
      return;
    }
    let cancelled = false;
    stored.blob
      .slice(0, 65536)
      .text()
      .then((txt) => {
        if (!cancelled) setFilePreviewText(txt);
      })
      .catch(() => {
        if (!cancelled) setFilePreviewText(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFileModal]);

  // Clear any floating popups when user enters a chat window
  useEffect(() => {
    if (mobileChatOpen || selectedTargetId) {
      setPopups([]);
    }
  }, [mobileChatOpen, selectedTargetId]);

  // Manage Screen Wake Lock while devices are connected
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (peers.length > 0 && nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((sentinel) => {
          wakeLockRef.current = sentinel;
        })
        .catch(() => {});
    } else if (peers.length === 0 && wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, [peers.length]);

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

  const androidCustomUri = (() => {
    const params = new URLSearchParams();
    params.set('room', roomId);
    if (!isPlaceholderRepo) {
      params.set('gh', `${githubUser}/${githubRepo}`);
      params.set('apkUrl', latestRelease.apkUrl);
    }
    params.set('latestCode', String(latestRelease.versionCode));
    params.set('latestName', latestRelease.versionName);
    return `lanbridge://pair?${params.toString()}`;
  })();

  const androidIntentUri = (() => {
    const params = new URLSearchParams();
    params.set('room', roomId);
    if (!isPlaceholderRepo) {
      params.set('gh', `${githubUser}/${githubRepo}`);
      params.set('apkUrl', latestRelease.apkUrl);
    }
    params.set('latestCode', String(latestRelease.versionCode));
    params.set('latestName', latestRelease.versionName);
    const fallbackUrl = isPlaceholderRepo
      ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomId)}&pair=1&notinstalled=1`
      : latestRelease.apkUrl;
    return `intent://pair?${params.toString()}#Intent;scheme=lanbridge;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
  })();

  const pairingUrl = (() => {
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', roomId);
    if (!isPlaceholderRepo) {
      url.searchParams.set('gh', `${githubUser}/${githubRepo}`);
    }
    return url.toString();
  })();

  const qrScanUrl = (() => {
    const url = new URL(pairingUrl);
    url.searchParams.set('pair', '1');
    url.searchParams.set('v', String(latestRelease.versionCode));
    return url.toString();
  })();

  // Draw crisp big QR with ISO 4-module quiet zone on BOTH sidebar (204x204) and main hero (268x268) canvases
  useEffect(() => {
    if (qrSidebarCanvasRef.current && showQrPanel) {
      QRCode.toCanvas(qrSidebarCanvasRef.current, qrScanUrl, {
        width: 204,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#090D16', light: '#FFFFFF' },
      }).catch((err) => console.error('Sidebar QR render error:', err));
    }
    if (qrHeroCanvasRef.current && peers.length === 0) {
      QRCode.toCanvas(qrHeroCanvasRef.current, qrScanUrl, {
        width: 268,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#090D16', light: '#FFFFFF' },
      }).catch((err) => console.error('Hero QR render error:', err));
    }
  }, [qrScanUrl, showQrPanel, peers.length]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasRoomParam = Boolean(params.get('room')?.trim());
    const forceWeb = params.get('web') === '1';
    if (!isAndroidBrowser || (!isPairScanLanding && !hasRoomParam) || forceWeb) return;

    const ua = navigator.userAgent || '';
    const isNonChromeWebView =
      /\bwv\b|; wv\)|GSA\/|Firefox|FxiOS|SamsungBrowser|DuckDuckGo|MiuiBrowser|UCBrowser|OPR\//i.test(ua);

    try {
      window.location.href = isNonChromeWebView ? androidCustomUri : androidIntentUri;
    } catch {
      // Google Lens / Chrome Custom Tab may require one tap on the Open App / APK button
    }
  }, [isAndroidBrowser, isPairScanLanding, androidCustomUri, androidIntentUri]);

  useEffect(() => {
    if (history.length > 0) {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [history.length, selectedTargetId, historyTab]);

  useEffect(() => {
    if (selectedTargetId && !peers.some((p) => p.id === selectedTargetId)) {
      setSelectedTargetId(null);
    }
  }, [peers, selectedTargetId]);

  const handleSaveDeviceName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = deviceNameDraft.trim().slice(0, 32) || detectDefaultDeviceName();
    setDeviceName(cleaned);
    setDeviceNameDraft(cleaned);
    deviceNameRef.current = cleaned;
    try {
      localStorage.setItem(DEVICE_NAME_KEY, cleaned);
    } catch {
      // ignore
    }
    transportRef.current?.updateLocalName(cleaned);
    onNotify(`Device name set to "${cleaned}"`);
  };

  const handleChooseOutputFolder = async () => {
    const win = window as Window & {
      showDirectoryPicker?: (opts: { mode: 'readwrite' }) => Promise<DirectoryHandleLike>;
    };
    if (typeof win.showDirectoryPicker !== 'function') {
      onNotify('Auto-saving directly to PC Downloads folder (folder picker requires Chrome/Edge)');
      return;
    }
    try {
      const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
      setOutputDirHandle(handle);
      outputDirHandleRef.current = handle;
      await dbSaveSetting(dbRef.current, 'outputDirHandle', handle);
      onNotify(`Received files will auto-save into "${handle.name}"`);
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name !== 'AbortError') {
        onNotify('Using automatic Downloads folder');
      }
    }
  };

  const handleResetOutputFolder = async () => {
    setOutputDirHandle(null);
    outputDirHandleRef.current = null;
    await dbSaveSetting(dbRef.current, 'outputDirHandle', null);
    onNotify('Switched to automatic PC Downloads folder');
  };

  const saveBlobToPcDestination = useCallback(
    async (blob: Blob, blobUrl: string, fileName: string): Promise<string> => {
      const dirHandle = outputDirHandleRef.current;
      if (dirHandle) {
        try {
          let perm = dirHandle.queryPermission ? await dirHandle.queryPermission({ mode: 'readwrite' }) : 'granted';
          if (perm !== 'granted' && dirHandle.requestPermission) {
            perm = await dirHandle.requestPermission({ mode: 'readwrite' });
          }
          if (perm === 'granted') {
            const safeName = String(fileName || 'file').replace(/[\\/:*?"<>|]/g, '_');
            let finalName = safeName;
            const dot = safeName.lastIndexOf('.');
            const base = dot > 0 ? safeName.slice(0, dot) : safeName;
            const ext = dot > 0 ? safeName.slice(dot) : '';
            for (let attempt = 1; attempt <= 50; attempt++) {
              try {
                await dirHandle.getFileHandle(finalName, { create: false });
                finalName = `${base} (${attempt})${ext}`;
              } catch {
                break;
              }
            }
            const fileHandle = await dirHandle.getFileHandle(finalName, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(blob);
            await writable.close();
            return `Folder: ${dirHandle.name}`;
          }
        } catch (err) {
          console.warn('Direct folder write fell back to Downloads:', err);
        }
      }

      triggerAutoBrowserDownload(blobUrl, fileName);
      return 'Auto Downloads';
    },
    []
  );

  const pushUpdateToPeer = useCallback(
    (peer: BridgePeer) => {
      if (!transportRef.current || peer.transport === 'local') return;
      const rel = latestReleaseRef.current;
      transportRef.current.sendUpdatePush(peer.id, {
        versionCode: rel.versionCode,
        versionName: rel.versionName,
        apkUrl: rel.apkUrl,
        githubRepo: `${githubUser}/${githubRepo}`,
      });
      transportRef.current.markPeerUpdatePushed(peer.id);
      onNotify(`Update v${rel.versionName} pushed to ${peer.name}`);
    },
    [onNotify, githubUser, githubRepo]
  );

  // Keep transport release advertisement in sync & push updates to already-connected outdated Android peers
  useEffect(() => {
    transportRef.current?.updateReleaseInfo({
      versionCode: latestRelease.versionCode,
      versionName: latestRelease.versionName,
      apkUrl: latestRelease.apkUrl,
      githubRepo: `${githubUser}/${githubRepo}`,
    });
    peers.forEach((peer) => {
      if (
        peer.transport !== 'local' &&
        peer.versionCode &&
        peer.versionCode < latestRelease.versionCode &&
        !peer.updatePushed
      ) {
        pushUpdateToPeer(peer);
      }
    });
  }, [latestRelease, peers, pushUpdateToPeer, githubUser, githubRepo]);

  // Core room connection: Dual-Broker MQTT-over-WSS + Native WebRTC P2P + Relay Fallback + BroadcastChannel
  useEffect(() => {
    setPeers([]);
    setBrokerCount(0);
    setSessionExpiresAt(saveOneHourSession(roomId, false));

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', nextUrl.toString());

    const playChime = () => {
      if (!soundEnabledRef.current) return;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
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
      } catch {
        // ignore audio context block
      }
    };

    const pushRealtimePopup = (senderName: string, kindLabel: string, body: string, peerId?: string | null) => {
      // Requirement #2: Suppress popups & desktop alerts whenever the chat window is currently open & focused
      const isChatWindowOpen =
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        !showSettingsDrawerRef.current &&
        peersCountRef.current > 0 &&
        (window.innerWidth >= 1024 || mobileChatOpenRef.current) &&
        (selectedTargetIdRef.current === null || !peerId || selectedTargetIdRef.current === peerId);

      if (isChatWindowOpen) {
        return;
      }

      playChime();
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        (document.visibilityState !== 'visible' || !document.hasFocus())
      ) {
        try {
          const n = new Notification(`${senderName} · ${kindLabel}`, {
            body,
            icon: '/pwa-192x192.png',
            silent: !soundEnabledRef.current,
          });
          n.onclick = () => {
            window.focus();
            n.close();
          };
        } catch {
          // ignore
        }
      }
      const popupId = `pop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setPopups((prev) => [{ id: popupId, peerId, senderName, kindLabel, body, replyDraft: '' }, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setPopups((prev) => prev.filter((p) => p.id !== popupId || p.replyDraft.length > 0));
      }, 9500);
    };

    const handleIncomingMeta = (meta: IncomingFileMeta, peerId: string, peerName: string) => {
      if (!meta?.id) return;
      setSessionExpiresAt(saveOneHourSession(roomId, true));
      const resolvedSender = meta.senderName?.trim() || peerName || 'Connected Device';
      const caption = meta.caption?.trim() || undefined;
      const mime = meta.mime || 'application/octet-stream';
      incomingBuffersRef.current.set(meta.id, {
        chunks: [],
        name: meta.name || 'received-file',
        caption,
        size: Number(meta.size) || 0,
        mime,
        received: 0,
        startedAt: performance.now(),
      });
      setHistory((prev) => [
        {
          id: meta.id,
          kind: 'file',
          name: meta.name || 'received-file',
          caption,
          mime,
          size: Number(meta.size) || 0,
          direction: 'received',
          peerId,
          peerName: resolvedSender,
          savedTo: outputDirHandleRef.current ? `Folder: ${outputDirHandleRef.current.name}` : 'Auto Downloads',
          speedMbps: 0,
          progress: 0,
          status: 'receiving',
          replyToSender: meta.replyToSender,
          replyToText: meta.replyToText,
          forwarded: meta.forwarded === true,
          timestamp: Date.now(),
          blobUrl: null,
        },
        ...prev.filter((item) => item.id !== meta.id),
      ]);
    };

    const handleIncomingChunk = (transferId: string, chunkData: Uint8Array) => {
      const bucket = incomingBuffersRef.current.get(transferId);
      if (!bucket) return;
      bucket.chunks.push(chunkData);
      bucket.received += chunkData.byteLength;
      const elapsedSec = Math.max((performance.now() - bucket.startedAt) / 1000, 0.05);
      const speedMbps = bucket.received / (1024 * 1024) / elapsedSec;
      const progress = bucket.size > 0 ? Math.min(99, Math.round((bucket.received / bucket.size) * 100)) : 99;
      setLiveSpeedMbps(speedMbps);
      setHistory((prev) =>
        prev.map((item) => (item.id === transferId ? { ...item, progress, speedMbps } : item))
      );
    };

    const handleIncomingFail = (transferId: string, reason: string) => {
      incomingBuffersRef.current.delete(transferId);
      setHistory((prev) =>
        prev.map((item) => {
          if (item.id !== transferId) return item;
          const failed: HistoryItem = {
            ...item,
            status: 'failed',
            errorMessage: reason,
          };
          dbPutTransfer(dbRef.current, failed);
          return failed;
        })
      );
      onNotify(`Transfer failed: ${reason}`);
    };

    const handleIncomingDone = async (transferId: string) => {
      const bucket = incomingBuffersRef.current.get(transferId);
      incomingBuffersRef.current.delete(transferId);
      if (!bucket) return;
      if (bucket.size > 0 && bucket.received < bucket.size) {
        handleIncomingFail(transferId, `Incomplete file (${formatBytes(bucket.received)} / ${formatBytes(bucket.size)})`);
        return;
      }
      const blob = new Blob(bucket.chunks as BlobPart[], { type: bucket.mime });
      const blobUrl = URL.createObjectURL(blob);
      fileStoreRef.current.set(transferId, {
        blob,
        url: blobUrl,
        name: bucket.name,
        mime: bucket.mime,
      });
      const savedTo = await saveBlobToPcDestination(blob, blobUrl, bucket.name);

      setHistory((prev) =>
        prev.map((item) => {
          if (item.id !== transferId) return item;
          const completed: HistoryItem = {
            ...item,
            progress: 100,
            status: 'completed',
            savedTo,
            blobUrl,
          };
          dbPutTransfer(dbRef.current, completed);
          pushRealtimePopup(
            completed.peerName,
            `File Received · ${formatBytes(completed.size)}`,
            `${completed.name}${completed.caption ? `\n"${completed.caption}"` : ''}\nSaved to ${savedTo}`,
            completed.peerId
          );
          return completed;
        })
      );
    };

    const handleIncomingMessage = (msg: IncomingChatMessage, peerId: string, peerName: string) => {
      const cleaned = msg.text.trim();
      if (!cleaned) return;
      setSessionExpiresAt(saveOneHourSession(roomId, true));
      const sender = msg.senderName?.trim() || peerName || 'Connected Device';
      const rec: HistoryItem = {
        id: msg.id,
        kind: 'message',
        name: cleaned.slice(0, 60),
        text: cleaned,
        size: cleaned.length,
        direction: 'received',
        peerId,
        peerName: sender,
        savedTo: 'Local DB',
        speedMbps: 0,
        progress: 100,
        status: 'completed',
        replyToSender: msg.replyToSender,
        replyToText: msg.replyToText,
        forwarded: msg.forwarded === true,
        timestamp: msg.timestamp || Date.now(),
        blobUrl: null,
      };
      setHistory((prev) => {
        if (prev.some((h) => h.id === rec.id)) return prev;
        dbPutTransfer(dbRef.current, rec);
        return [rec, ...prev];
      });
      pushRealtimePopup(sender, 'New Message', cleaned, peerId);
    };

    const transport = new LanBridgeTransport(
      roomId,
      deviceNameRef.current,
      navigator.platform || 'Browser',
      {
        onBrokerStatusChange: (count) => setBrokerCount(count),
        onPeersChange: (nextPeers, newlyDetected) => {
          setPeers(nextPeers);
          if (nextPeers.length > 0) {
            setSessionExpiresAt(saveOneHourSession(roomId, true));
          }
          if (newlyDetected) {
            const label =
              nextPeers.length === 1
                ? `1 device detected · ${newlyDetected.name}`
                : `${nextPeers.length} devices detected · ${newlyDetected.name}`;
            onNotify(label);

            if (
              newlyDetected.transport !== 'local' &&
              newlyDetected.versionCode &&
              newlyDetected.versionCode < latestReleaseRef.current.versionCode &&
              !newlyDetected.updatePushed
            ) {
              pushUpdateToPeer(newlyDetected);
            }
          }
        },
        onIncomingFileMeta: handleIncomingMeta,
        onIncomingFileChunk: handleIncomingChunk,
        onIncomingFileDone: (transferId) => {
          void handleIncomingDone(transferId);
        },
        onIncomingFileFail: handleIncomingFail,
        onIncomingMessage: handleIncomingMessage,
      }
    );

    transportRef.current = transport;
    transport.updateReleaseInfo({
      versionCode: latestReleaseRef.current.versionCode,
      versionName: latestReleaseRef.current.versionName,
      apkUrl: latestReleaseRef.current.apkUrl,
      githubRepo: `${githubUser}/${githubRepo}`,
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        transport.reconnectNow();
      }
    };
    const handleOnline = () => transport.reconnectNow();

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      transport.destroy();
      if (transportRef.current === transport) {
        transportRef.current = null;
      }
    };
  }, [roomId, onNotify, pushUpdateToPeer, saveBlobToPcDestination]);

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

  const sendDirectMessage = async (
    text: string,
    overrideTargetId?: string | null,
    options?: SendOptions
  ) => {
    const cleaned = text.trim();
    if (!cleaned || peers.length === 0 || !transportRef.current) return;
    setSessionExpiresAt(saveOneHourSession(roomId, true));
    const targetId = overrideTargetId !== undefined ? overrideTargetId : selectedTargetId;
    const selectedPeer = targetId ? peers.find((p) => p.id === targetId) || null : null;
    const targetLabel = selectedPeer ? selectedPeer.name : `All Connected (${peers.length})`;
    const sent = transportRef.current.sendMessage(
      cleaned,
      selectedPeer ? selectedPeer.id : null,
      [],
      options
    );
    if (!sent) return;
    const sentRecord: HistoryItem = {
      id: sent.id,
      kind: 'message',
      name: cleaned.slice(0, 60),
      text: cleaned,
      size: cleaned.length,
      direction: 'sent',
      peerId: selectedPeer ? selectedPeer.id : null,
      peerName: targetLabel,
      savedTo: 'Sent',
      speedMbps: 0,
      progress: 100,
      status: 'completed',
      replyToSender: options?.replyToSender,
      replyToText: options?.replyToText,
      forwarded: options?.forwarded === true,
      timestamp: sent.timestamp,
      blobUrl: null,
    };
    await dbPutTransfer(dbRef.current, sentRecord);
    setHistory((prev) => [sentRecord, ...prev]);
  };

  const handleSendQueue = async () => {
    if (peers.length === 0 || !transportRef.current) return;
    setSessionExpiresAt(saveOneHourSession(roomId, true));
    const captionText = messageDraft.trim();
    const queuedItems = outgoing.filter((i) => i.status === 'queued');
    const activeReply = replyingTo;
    const replyOpts: SendOptions | undefined = activeReply
      ? { replyToSender: activeReply.senderName, replyToText: activeReply.preview }
      : undefined;

    if (queuedItems.length === 0) {
      if (captionText) {
        setMessageDraft('');
        setReplyingTo(null);
        await sendDirectMessage(captionText, undefined, replyOpts);
      }
      return;
    }

    setMessageDraft('');
    setReplyingTo(null);
    const selectedPeer = selectedTargetId ? peers.find((p) => p.id === selectedTargetId) || null : null;
    const targetLabel = selectedPeer ? selectedPeer.name : `All Connected (${peers.length})`;
    const targetPeerId = selectedPeer ? selectedPeer.id : null;

    let allOk = true;
    for (let idx = 0; idx < queuedItems.length; idx++) {
      const item = queuedItems[idx];
      const itemCaption = idx === 0 && captionText ? captionText : undefined;
      const itemOpts = idx === 0 ? replyOpts : undefined;
      setOutgoing((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'sending', progress: 0 } : row))
      );

      const fileBlobUrl = URL.createObjectURL(item.file);
      const fileMime = item.file.type || 'application/octet-stream';
      fileStoreRef.current.set(item.id, {
        blob: item.file,
        url: fileBlobUrl,
        name: item.file.name,
        mime: fileMime,
      });

      const liveRecord: HistoryItem = {
        id: item.id,
        kind: 'file',
        name: item.file.name,
        caption: itemCaption,
        mime: fileMime,
        size: item.file.size,
        direction: 'sent',
        peerId: targetPeerId,
        peerName: targetLabel,
        savedTo: 'Sending...',
        speedMbps: 0,
        progress: 0,
        status: 'sending',
        replyToSender: itemOpts?.replyToSender,
        replyToText: itemOpts?.replyToText,
        timestamp: Date.now(),
        blobUrl: fileBlobUrl,
      };
      setHistory((prev) => [liveRecord, ...prev.filter((r) => r.id !== item.id)]);

      const { finalSpeedMbps, ok, error } = await transportRef.current.sendFile(
        item.file,
        item.id,
        targetPeerId,
        (progress, speedMbps) => {
          setLiveSpeedMbps(speedMbps);
          setOutgoing((prev) =>
            prev.map((row) => (row.id === item.id ? { ...row, progress, speedMbps } : row))
          );
          setHistory((prev) =>
            prev.map((row) => (row.id === item.id ? { ...row, progress, speedMbps } : row))
          );
        },
        itemCaption,
        itemOpts
      );

      if (!ok) allOk = false;
      const sentRecord: HistoryItem = {
        ...liveRecord,
        savedTo: ok ? 'Sent' : error === 'Cancelled' ? 'Cancelled' : 'Failed',
        speedMbps: finalSpeedMbps,
        progress: ok ? 100 : 0,
        status: ok ? 'completed' : 'failed',
        errorMessage: ok ? undefined : error || 'Receiver did not confirm complete file',
      };
      setHistory((prev) => {
        if (!prev.some((r) => r.id === item.id)) return prev;
        void dbPutTransfer(dbRef.current, sentRecord);
        return prev.map((r) => (r.id === item.id ? sentRecord : r));
      });
      setOutgoing((prev) => prev.filter((row) => row.id !== item.id));
    }

    onNotify(
      allOk
        ? captionText
          ? `Files + message sent to ${targetLabel}`
          : `Files sent to ${targetLabel}`
        : `Some files did not finish on ${targetLabel} — use the dropdown menu to Resend`
    );
  };

  const sendExistingRecordToTarget = async (
    record: HistoryItem,
    explicitTargetPeerId?: string | null,
    options?: { forwarded?: boolean; replacementFile?: File }
  ) => {
    if (peers.length === 0 || !transportRef.current) {
      onNotify('Connect a device first');
      return;
    }

    const matchedPeer =
      explicitTargetPeerId !== undefined
        ? explicitTargetPeerId
          ? peers.find((p) => p.id === explicitTargetPeerId) || null
          : null
        : (selectedTargetId ? peers.find((p) => p.id === selectedTargetId) : null) ||
          (record.peerId ? peers.find((p) => p.id === record.peerId) : null) ||
          peers.find((p) => p.name.toLowerCase() === record.peerName.toLowerCase()) ||
          null;
    const targetPeerId = matchedPeer ? matchedPeer.id : null;
    const targetLabel = matchedPeer ? matchedPeer.name : `All Connected (${peers.length})`;

    if (record.kind === 'message') {
      const msgBody = (record.text || record.name || '').trim();
      if (!msgBody) return;
      await sendDirectMessage(msgBody, targetPeerId, {
        forwarded: options?.forwarded === true,
      });
      onNotify(
        options?.forwarded
          ? `Forwarded message to ${targetLabel}`
          : `Resent message to ${targetLabel}`
      );
      return;
    }

    const stored = fileStoreRef.current.get(record.id);
    let fileToSend: File | null = options?.replacementFile || null;
    if (!fileToSend && stored) {
      const currentName = record.name || stored.name;
      fileToSend =
        stored.blob instanceof File && stored.blob.name === currentName
          ? stored.blob
          : new File([stored.blob], currentName, {
              type: stored.mime || record.mime || 'application/octet-stream',
            });
    }
    if (!fileToSend) {
      setResendPickerContext({
        record,
        targetPeerId: explicitTargetPeerId,
        forwarded: options?.forwarded,
      });
      resendFileInputRef.current?.click();
      return;
    }

    const effectiveName = options?.replacementFile ? options.replacementFile.name : record.name || fileToSend.name;
    const newTransferId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const blobUrl = URL.createObjectURL(fileToSend);
    const mime = fileToSend.type || record.mime || 'application/octet-stream';
    fileStoreRef.current.set(newTransferId, {
      blob: fileToSend,
      url: blobUrl,
      name: effectiveName,
      mime,
    });

    const liveRecord: HistoryItem = {
      id: newTransferId,
      kind: 'file',
      name: effectiveName,
      caption: record.caption,
      mime,
      size: fileToSend.size,
      direction: 'sent',
      peerId: targetPeerId,
      peerName: targetLabel,
      savedTo: 'Sending...',
      speedMbps: 0,
      progress: 0,
      status: 'sending',
      forwarded: options?.forwarded === true,
      timestamp: Date.now(),
      blobUrl,
    };

    setOutgoing((prev) => [
      ...prev,
      { id: newTransferId, file: fileToSend!, status: 'sending', progress: 0, speedMbps: 0 },
    ]);
    setHistory((prev) => [liveRecord, ...prev]);
    onNotify(
      options?.forwarded
        ? `Forwarding ${effectiveName} to ${targetLabel}...`
        : `Resending ${effectiveName} to ${targetLabel}...`
    );

    const { finalSpeedMbps, ok, error } = await transportRef.current.sendFile(
      fileToSend,
      newTransferId,
      targetPeerId,
      (progress, speedMbps) => {
        setLiveSpeedMbps(speedMbps);
        setOutgoing((prev) =>
          prev.map((row) => (row.id === newTransferId ? { ...row, progress, speedMbps } : row))
        );
        setHistory((prev) =>
          prev.map((row) => (row.id === newTransferId ? { ...row, progress, speedMbps } : row))
        );
      },
      record.caption,
      {
        forwarded: options?.forwarded === true,
        overrideFileName: effectiveName,
      }
    );

    const settledRecord: HistoryItem = {
      ...liveRecord,
      savedTo: ok ? 'Sent' : error === 'Cancelled' ? 'Cancelled' : 'Failed',
      speedMbps: finalSpeedMbps,
      progress: ok ? 100 : 0,
      status: ok ? 'completed' : 'failed',
      errorMessage: ok ? undefined : error || 'Transfer failed',
    };
    setHistory((prev) => {
      if (!prev.some((r) => r.id === newTransferId)) return prev;
      void dbPutTransfer(dbRef.current, settledRecord);
      return prev.map((r) => (r.id === newTransferId ? settledRecord : r));
    });
    setOutgoing((prev) => prev.filter((row) => row.id !== newTransferId));
    onNotify(
      ok
        ? options?.forwarded
          ? `Forwarded ${effectiveName} to ${targetLabel}`
          : `Resent ${effectiveName} to ${targetLabel}`
        : `Transfer failed: ${error || 'Incomplete transfer'}`
    );
  };

  const handleResendRecord = async (record: HistoryItem, replacementFile?: File) => {
    await sendExistingRecordToTarget(record, undefined, { replacementFile });
  };

  const handleReplyAction = (record: HistoryItem) => {
    setOpenMenuId(null);
    const senderLabel = record.direction === 'sent' ? deviceName : record.peerName;
    const preview =
      record.kind === 'message'
        ? (record.text || record.name || '').slice(0, 120)
        : `📎 ${record.name}`;
    setReplyingTo({ id: record.id, senderName: senderLabel, preview });
    window.setTimeout(() => composerInputRef.current?.focus(), 40);
  };

  const handleForwardAction = (record: HistoryItem) => {
    setOpenMenuId(null);
    if (peers.length === 0) {
      onNotify('Connect a device first to forward');
      return;
    }
    setForwardModalRecord(record);
  };

  const handleCancelAction = (record: HistoryItem) => {
    setOpenMenuId(null);
    if (record.status === 'sending' || record.status === 'receiving') {
      transportRef.current?.cancelTransfer(record.id, 'Cancelled by user');
      incomingBuffersRef.current.delete(record.id);
      setOutgoing((prev) => prev.filter((row) => row.id !== record.id));
      setHistory((prev) =>
        prev.map((item) => {
          if (item.id !== record.id) return item;
          const cancelled: HistoryItem = {
            ...item,
            status: 'failed',
            savedTo: 'Cancelled',
            errorMessage: 'Cancelled by user',
          };
          void dbPutTransfer(dbRef.current, cancelled);
          return cancelled;
        })
      );
      onNotify(`Cancelled ${record.name}`);
    } else {
      onNotify('No active transfer to cancel');
    }
  };

  const handleOpenRenameModal = (record: HistoryItem) => {
    setOpenMenuId(null);
    setRenameModalRecord(record);
    setRenameDraft(record.kind === 'message' ? record.text || record.name : record.name);
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameModalRecord) return;
    const cleaned = renameDraft.trim();
    if (!cleaned) {
      onNotify('Please enter a non-empty name');
      return;
    }
    const target = renameModalRecord;
    const isMsg = target.kind === 'message';
    const safeFileName = isMsg ? cleaned.slice(0, 60) : cleaned.replace(/[\\/:*?"<>|]/g, '_');
    const updated: HistoryItem = isMsg
      ? { ...target, text: cleaned, name: safeFileName, size: cleaned.length }
      : { ...target, name: safeFileName };

    if (!isMsg) {
      const stored = fileStoreRef.current.get(target.id);
      if (stored) {
        fileStoreRef.current.set(target.id, { ...stored, name: safeFileName });
      }
    }

    setHistory((prev) => prev.map((item) => (item.id === target.id ? updated : item)));
    if (activeFileModal?.id === target.id) {
      setActiveFileModal(updated);
    }
    await dbPutTransfer(dbRef.current, updated);
    setRenameModalRecord(null);
    onNotify(isMsg ? 'Message renamed' : `Renamed to "${safeFileName}"`);
  };

  const handleSaveAction = async (record: HistoryItem) => {
    setOpenMenuId(null);
    if (record.kind === 'message') {
      const textBody = record.text || record.name || '';
      const blob = new Blob([`${record.peerName} (${formatTime(record.timestamp)})\n\n${textBody}\n`], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const safeTitle = (record.name || 'message')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 36) || 'message';
      const savedTo = await saveBlobToPcDestination(blob, url, `${safeTitle}.txt`);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      navigator.clipboard?.writeText(textBody).catch(() => {});
      onNotify(`Message saved (${savedTo})`);
      return;
    }

    const stored = fileStoreRef.current.get(record.id);
    if (stored) {
      const savedTo = await saveBlobToPcDestination(stored.blob, stored.url, record.name || stored.name);
      onNotify(`Saved "${record.name}" to ${savedTo}`);
      return;
    }
    if (record.blobUrl) {
      triggerAutoBrowserDownload(record.blobUrl, record.name);
      onNotify(`Saving "${record.name}"...`);
      return;
    }
    onNotify('File is from an earlier session — check your Downloads folder or tap Resend');
  };

  const handleDeleteAction = async (record: HistoryItem) => {
    setOpenMenuId(null);
    if (record.status === 'sending' || record.status === 'receiving') {
      transportRef.current?.cancelTransfer(record.id, 'Deleted');
    }
    incomingBuffersRef.current.delete(record.id);
    const stored = fileStoreRef.current.get(record.id);
    if (stored) {
      try {
        URL.revokeObjectURL(stored.url);
      } catch {
        // ignore
      }
      fileStoreRef.current.delete(record.id);
    }
    setOutgoing((prev) => prev.filter((row) => row.id !== record.id));
    setHistory((prev) => prev.filter((item) => item.id !== record.id));
    if (activeFileModal?.id === record.id) setActiveFileModal(null);
    await dbDeleteTransfer(dbRef.current, record.id);
    onNotify(record.kind === 'message' ? 'Message deleted' : `Deleted "${record.name}"`);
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

  const handleRegenerateRoom = () => {
    const fresh = generateRoomCode();
    setRoomId(fresh);
    setSessionExpiresAt(saveOneHourSession(fresh, true));
    onNotify(`New QR room ${fresh}`);
  };

  const handleJoinRoomCode = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeRoomCode(roomJoinDraft);
    if (cleaned.length < 4) {
      onNotify('Enter at least 4 characters for the room code');
      return;
    }
    setRoomId(cleaned);
    setRoomJoinDraft('');
    setSessionExpiresAt(saveOneHourSession(cleaned, true));
    setShowSettingsDrawer(false);
    onNotify(`Joined room ${cleaned}`);
  };

  const handleReconnectNow = () => {
    transportRef.current?.reconnectNow();
    onNotify('Reconnecting signaling & peers...');
  };

  const handleSaveRepoConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const u = userDraft.trim() || 'lanbridge-dev';
    const r = repoDraft.trim() || 'lanbridge-share';
    onUpdateRepoConfig(u, r);
    onNotify(`Updated APK target to ${u}/${r}`);
  };

  const handleDownloadAll = () => {
    history.forEach((item) => {
      if (item.direction === 'received' && item.blobUrl) {
        triggerAutoBrowserDownload(item.blobUrl, item.name);
      }
    });
  };

  const handleClearDb = async () => {
    await dbClearTransfers(dbRef.current);
    setHistory((prev) => prev.filter((i) => i.status !== 'completed'));
    onNotify('Local DB history cleared');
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
      if (historyTab === 'messages') {
        if (item.kind !== 'message' && !item.caption) return false;
      } else if (historyTab !== 'all' && item.direction !== historyTab) {
        return false;
      }
      if (selectedTargetId && item.peerId && item.peerId !== selectedTargetId) return false;
      return true;
    })
    .slice()
    .reverse();

  const completedDbCount = history.filter((i) => i.status === 'completed').length;
  const downloadableCount = history.filter((i) => i.direction === 'received' && i.blobUrl).length;
  const remainingMinutes = Math.max(1, Math.ceil(Math.max(0, sessionExpiresAt - nowTick) / 60000));

  const detectedHeading =
    peers.length === 1
      ? `1 device detected · ${peers[0].name}`
      : `${peers.length} devices detected`;

  const detectedSummary =
    peers.length === 1
      ? `${peers[0].platform} · ${transportLabel(peers[0].transport)} · Persistent session ${roomId}`
      : `${peers.map((p) => p.name).join(', ')} · Persistent session ${roomId}`;

  return (
    <div className="glass-shell relative grid h-[calc(100dvh-116px)] min-h-[620px] grid-cols-1 overflow-hidden rounded-[24px] lg:grid-cols-[364px_minmax(0,1fr)]">
      {/* LEFT SIDEBAR: Glass Header with Session Menu + Online Devices + Optional QR */}
      <aside
        aria-label="Online Devices and QR Pairing"
        className={`${
          mobileChatOpen ? 'hidden lg:flex' : 'flex'
        } glass-pane h-full min-h-0 flex-col border-r border-white/[0.09]`}
      >
        {/* Sidebar Frosted Glass Header */}
        <div className="glass-bar relative z-20 flex h-[62px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.09] px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setShowSessionMenu((v) => !v)}
                title="Session Menu & Settings"
                aria-label="Session Menu and Settings"
                aria-expanded={showSessionMenu}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-all ${
                  showSessionMenu
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/[0.1] bg-white/[0.05] text-slate-200 hover:border-white/20 hover:bg-white/[0.1]'
                }`}
              >
                <Menu className="h-4 w-4" />
              </button>

              {showSessionMenu && (
                <div
                  role="menu"
                  className="glass-modal absolute left-0 top-11 z-50 w-56 overflow-hidden rounded-2xl py-1.5"
                >
                  <div className="border-b border-white/[0.08] px-3.5 py-2">
                    <div className="text-[10px] font-semibold text-slate-400">Active Session</div>
                    <div className="font-mono text-xs font-bold tracking-wider text-emerald-300">
                      {roomId}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowSessionMenu(false);
                      setShowQrPanel((v) => !v);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.08]"
                  >
                    <QrCode className="h-3.5 w-3.5 text-emerald-400" />
                    <span>{showQrPanel ? 'Hide Sidebar QR' : 'Show Sidebar QR'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowSessionMenu(false);
                      handleCopyLink();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.08]"
                  >
                    <Copy className="h-3.5 w-3.5 text-sky-400" />
                    <span>Copy Session Link</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowSessionMenu(false);
                      handleRegenerateRoom();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.08]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-amber-400" />
                    <span>Create New Session</span>
                  </button>
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowSessionMenu(false);
                      setShowSettingsDrawer(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                  >
                    <Settings className="h-3.5 w-3.5 text-slate-400" />
                    <span>Join Code &amp; Settings</span>
                  </button>
                </div>
              )}
            </div>

            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-slate-50">Online Devices</div>
              <div
                role="status"
                aria-live="polite"
                className={`truncate font-mono text-[11px] ${peers.length > 0 ? 'text-emerald-400' : 'text-slate-400'}`}
              >
                {peers.length > 0
                  ? `${peers.length} online · ${roomId}`
                  : brokerCount > 0
                    ? `Session ${roomId} · Listening`
                    : `Session ${roomId} · Connecting...`}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowQrPanel((v) => !v)}
              title="Toggle sidebar QR code"
              aria-label="Toggle sidebar QR code"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-all ${
                showQrPanel
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              <QrCode className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              title="Copy session link"
              aria-label="Copy session link"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-slate-300 transition-all hover:bg-white/[0.1] hover:text-white"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Manual Device Name Quick Bar */}
        <form
          onSubmit={handleSaveDeviceName}
          className="shrink-0 border-b border-white/[0.08] bg-white/[0.02] px-4 py-2.5"
        >
          <label
            htmlFor="local-device-name"
            className="mb-1 block text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500"
          >
            This Device Name
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="local-device-name"
              type="text"
              maxLength={32}
              value={deviceNameDraft}
              onChange={(e) => setDeviceNameDraft(e.target.value)}
              placeholder="Set your device name..."
              className="h-8 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#090D16] px-2.5 text-xs font-semibold text-slate-100 outline-none focus:border-sky-400/60"
            />
            <button
              type="submit"
              className="h-8 shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.05] px-2.5 text-[11px] font-semibold text-slate-200 transition-colors hover:border-sky-400/40 hover:text-sky-300"
            >
              Save
            </button>
          </div>
        </form>

        {/* Android Handoff Banner (Mobile Android Browser only) */}
        {isAndroidBrowser && (
          <div className="mx-3 mt-2.5 shrink-0 rounded-xl border border-sky-400/35 bg-[#090D16]/85 p-3">
            <p className="text-[11px] leading-relaxed text-slate-300">
              {isPlaceholderRepo
                ? 'Set your GitHub repo in Settings so Android can launch or download your published APK.'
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

        {/* Left Sidebar QR Panel (204x204 — stays accessible even after right hero hides) */}
        {showQrPanel && (
          <div className="shrink-0 border-b border-white/[0.08] bg-[#111827]/40 px-4 py-3.5">
            <div className="flex flex-col items-center gap-2.5">
              <div className="rounded-2xl bg-white p-2.5 shadow-xl shadow-black/45">
                <canvas
                  ref={qrSidebarCanvasRef}
                  width={204}
                  height={204}
                  className="block h-[204px] w-[204px]"
                  aria-label="LANBridge sidebar pairing QR code"
                />
              </div>
              <div className="flex w-full items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Room</span>
                  <span className="font-mono text-sm font-bold tracking-[0.12em] text-sky-400 tabular-nums">
                    {roomId}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettingsDrawer(true)}
                  className="inline-flex max-w-[165px] items-center gap-1 truncate font-mono text-[10px] text-slate-400 transition-colors hover:text-sky-400"
                >
                  <Settings className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    {githubUser}/{githubRepo}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Search Devices Bar */}
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.08] px-4 py-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter online devices..."
              aria-label="Filter online devices"
              className="h-9 w-full rounded-xl border border-white/[0.1] bg-white/[0.04] pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-400 outline-none transition-colors focus:border-emerald-400/50 focus:bg-white/[0.07]"
            />
          </div>
          <span className="shrink-0 font-mono text-[11px] font-medium text-emerald-400 tabular-nums">
            {peers.length} online
          </span>
        </div>

        {/* Connected Devices List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setSelectedTargetId(null);
              setMobileChatOpen(true);
            }}
            className={`mb-1.5 flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all ${
              selectedTargetId === null
                ? 'border-emerald-400/35 bg-emerald-500/[0.12] shadow-sm shadow-emerald-950/30'
                : 'border-transparent hover:bg-white/[0.05]'
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-500 text-[11px] font-bold text-slate-950">
              ALL
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-100">
                  All Online Devices
                </span>
                <span className="shrink-0 font-mono text-[10px] text-emerald-400 tabular-nums">
                  {peers.length} online
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-400">
                Broadcast files &amp; messages to every device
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
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-400/35 bg-emerald-400/15 text-xs font-bold text-emerald-300">
                      {initials(peer.name)}
                      <span
                        className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#0C1220] bg-emerald-400"
                        aria-hidden="true"
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {peer.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-emerald-400">
                          {peer.transport === 'p2p' ? 'P2P' : peer.transport === 'local' ? 'Local' : 'Relay'}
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
                          {peer.versionName ? ` · v${peer.versionName}` : ''} · {transportLabel(peer.transport)}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {peers.length === 0 && (
            <div className="mt-2 rounded-xl border border-dashed border-white/[0.1] bg-[#090D16]/50 px-4 py-4 text-center">
              <p className="text-xs font-semibold text-slate-200">No devices connected yet</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Scan the big QR code with LANBridge on Android or open the pairing link in another tab. Connected sessions stay active for 1+ hour.
              </p>
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT MAIN PANE: Header + Instant Detection Banner + Big QR Hero (auto-hides on connect) + File Stream + Composer */}
      <section
        aria-label="File Transfer Workspace"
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
        } relative h-full min-h-0 min-w-0 flex-col bg-transparent`}
      >
        {/* Drag-and-Drop Overlay */}
        {isDragging && (
          <div className="absolute inset-3 z-30 flex items-center justify-center rounded-3xl border-2 border-dashed border-emerald-400/70 bg-[#070E1A]/80 backdrop-blur-xl">
            <div className="text-center">
              <p className="text-lg font-bold text-emerald-300">Drop any files to stage</p>
              <p className="mt-1 text-xs text-slate-300">
                All file types supported · multi-file bidirectional transfer
              </p>
            </div>
          </div>
        )}

        {/* Right Glass Header */}
        <header className="glass-bar flex h-[62px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.09] px-5">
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
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                activePeer
                  ? 'border border-emerald-400/35 bg-emerald-400/15 text-emerald-300'
                  : 'bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-white'
              }`}
            >
              {activePeer ? initials(activePeer.name) : 'ALL'}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-100">
                {activePeer ? activePeer.name : 'All Connected Devices'}
              </h2>
              <p className="truncate text-[11px] text-slate-400">
                {activePeer
                  ? `${activePeer.platform}${activePeer.versionName ? ` · v${activePeer.versionName}` : ''} · ${transportLabel(activePeer.transport)}`
                  : peers.length > 0
                    ? `${peers.length} ${peers.length === 1 ? 'device' : 'devices'} detected · Bidirectional multi-file bridge`
                    : 'Scan the big QR code below to pair your Android phone or another PC'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* PC Output Folder Selector */}
            <div className="hidden items-center gap-1 sm:flex">
              <button
                type="button"
                onClick={handleChooseOutputFolder}
                title="Choose a PC folder where incoming files save automatically"
                className="inline-flex h-8 max-w-[180px] items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {outputDirHandle ? `Folder: ${outputDirHandle.name}` : 'Auto Downloads'}
                </span>
              </button>
              {outputDirHandle && (
                <button
                  type="button"
                  onClick={handleResetOutputFolder}
                  title="Switch back to automatic Downloads folder"
                  className="h-8 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 text-[11px] font-medium text-slate-300 hover:text-white"
                >
                  Auto
                </button>
              )}
            </div>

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

            <span className="hidden font-mono text-xs font-semibold text-sky-400 tabular-nums xl:inline">
              {liveSpeedMbps.toFixed(2)} MB/s
            </span>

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

            <button
              type="button"
              onClick={() => setShowSettingsDrawer(true)}
              title="Open Settings"
              aria-label="Open Settings"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11px] font-semibold text-slate-200 transition-colors hover:border-sky-400/40 hover:bg-white/[0.1] hover:text-sky-300"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Settings</span>
            </button>
          </div>
        </header>

        {/* Sub-bar: Local DB History Filter Tabs */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#111827]/45 px-4 py-2">
          <div className="inline-flex gap-1">
            {(['all', 'messages', 'received', 'sent'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setHistoryTab(tab)}
                className={`h-7 rounded-lg border px-3 text-[11px] font-semibold capitalize transition-colors ${
                  historyTab === tab
                    ? 'border-sky-400/35 bg-sky-400/15 text-sky-300'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            Local DB · {completedDbCount} {completedDbCount === 1 ? 'record' : 'records'}
          </span>
        </div>

        {/* Scrollable Workspace: Instant Detection Banner / Big QR Hero (auto-hides on connect) + File History Stream */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {/* Instant Emerald "1 device detected" Banner (shown immediately when >= 1 device pairs) */}
          {peers.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-emerald-300">
                    {detectedHeading}
                  </div>
                  <div className="truncate text-[11px] text-emerald-200/80">
                    {detectedSummary}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                <Paperclip className="h-3.5 w-3.5" />
                Send Files Now
              </button>
            </div>
          )}

          {/* Big QR Hero Spotlight — ONLY shown when 0 devices are connected; hides immediately on detection */}
          {peers.length === 0 && (
            <div className="glass-card mx-auto mb-6 max-w-2xl rounded-[26px] p-6">
              <div className="flex flex-col items-center gap-6 md:flex-row">
                <div className="shrink-0 rounded-[22px] bg-white p-3.5 shadow-2xl shadow-black/50 ring-1 ring-emerald-400/30">
                  <canvas
                    ref={qrHeroCanvasRef}
                    width={256}
                    height={256}
                    className="block h-[256px] w-[256px]"
                    aria-label="Large LANBridge pairing QR code"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-3 text-center md:text-left">
                  <div className="font-mono text-[11px] font-semibold text-emerald-400">
                    Single Persistent Session · Scan from Phone or Open on PC
                  </div>
                  <h3 className="text-2xl font-bold tracking-tight text-slate-50 [text-wrap:balance]">
                    Instant Local &amp; QR File Bridge
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-300/85">
                    Scan this QR code with your Android phone or create a session directly from your phone. Your session stays active across reloads — use the sidebar menu whenever you want to create a new session.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 border-t border-white/[0.09] pt-3.5 md:justify-between">
                    <div>
                      <div className="text-[11px] font-medium text-slate-400">Session Code</div>
                      <div className="font-mono text-lg font-bold tracking-[0.14em] text-emerald-300 tabular-nums">
                        {roomId}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 transition-all hover:bg-emerald-400"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedLink ? 'Copied' : 'Copy Link'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSettingsDrawer(true)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.1]"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        Join / Menu
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Empty state when connected with no files */}
          {peers.length > 0 && filteredHistory.length === 0 && (
            <div className="mx-auto my-8 max-w-md rounded-2xl border border-white/[0.08] bg-[#111827]/60 px-6 py-8 text-center">
              <p className="text-sm font-bold text-slate-100">Ready to transfer any file</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Click <strong className="text-slate-200">Any File</strong> below or drop files anywhere here. Incoming files auto-save to{' '}
                <strong className="text-emerald-300">
                  {outputDirHandle ? `Folder: ${outputDirHandle.name}` : 'Auto Downloads'}
                </strong>{' '}
                and log to IndexedDB with the sending device name.
              </p>
            </div>
          )}

          {/* File Transfer Chat Bubbles */}
          {filteredHistory.length > 0 && (
            <ul className="space-y-3">
              {filteredHistory.map((item) => {
                const isSent = item.direction === 'sent';
                const isInProgress = item.status === 'sending' || item.status === 'receiving';
                const menuOpen = openMenuId === item.id;
                return (
                  <li key={item.id} className={`flex ${isSent ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`relative w-full max-w-[440px] rounded-2xl px-4 py-3 ${
                        isSent
                          ? 'glass-bubble-out rounded-tr-sm'
                          : 'glass-bubble-in rounded-tl-sm'
                      }`}
                    >
                      {/* Bubble Header + WhatsApp/Telegram Dropdown Symbol */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {item.forwarded && (
                            <div className="mb-0.5 inline-flex items-center gap-1 text-[10px] italic text-slate-300/80">
                              <Forward className="h-3 w-3" />
                              <span>Forwarded</span>
                            </div>
                          )}
                          <div
                            className={`truncate text-[11px] font-semibold ${
                              isSent ? 'text-emerald-300' : 'text-sky-300'
                            }`}
                          >
                            {isSent ? `Sent to: ${item.peerName}` : `From: ${item.peerName}`}
                          </div>
                        </div>

                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setOpenMenuId(menuOpen ? null : item.id)}
                            aria-label="Message and file options"
                            aria-expanded={menuOpen}
                            title="Options (Reply, Forward, Resend, Cancel, Rename, Save, Delete)"
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-lg border transition-colors ${
                              menuOpen
                                ? 'border-emerald-400/50 bg-emerald-400/20 text-emerald-200'
                                : 'border-white/[0.1] bg-white/[0.05] text-slate-300 hover:border-white/25 hover:bg-white/[0.12] hover:text-white'
                            }`}
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>

                          {menuOpen && (
                            <div
                              role="menu"
                              className="glass-modal absolute right-0 top-7 z-40 w-44 overflow-hidden rounded-xl py-1"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleReplyAction(item)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                              >
                                <Reply className="h-3.5 w-3.5 text-sky-400" />
                                <span>Reply</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleForwardAction(item)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                              >
                                <Forward className="h-3.5 w-3.5 text-emerald-400" />
                                <span>Forward</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  void handleResendRecord(item);
                                }}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                              >
                                <RotateCcw className="h-3.5 w-3.5 text-cyan-400" />
                                <span>Resend</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleCancelAction(item)}
                                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-white/[0.08] ${
                                  isInProgress ? 'text-amber-300' : 'text-slate-300'
                                }`}
                              >
                                <Ban className="h-3.5 w-3.5 text-amber-400" />
                                <span>{isInProgress ? 'Cancel Transfer' : 'Cancel'}</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleOpenRenameModal(item)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                              >
                                <Pencil className="h-3.5 w-3.5 text-slate-300" />
                                <span>Rename</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleSaveAction(item)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08]"
                              >
                                <Download className="h-3.5 w-3.5 text-emerald-400" />
                                <span>Save</span>
                              </button>
                              <div className="my-1 border-t border-white/[0.08]" />
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleDeleteAction(item)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Quoted Reply Box (Frosted hairline inset) */}
                      {item.replyToText && (
                        <div className="mt-1.5 rounded-xl border border-white/[0.1] bg-black/25 px-3 py-1.5">
                          <div className="truncate text-[10px] font-semibold text-emerald-300">
                            {item.replyToSender || 'Reply'}
                          </div>
                          <div className="line-clamp-2 break-words text-[11px] text-slate-300">
                            {item.replyToText}
                          </div>
                        </div>
                      )}

                      {item.kind === 'message' ? (
                        <div className="mt-1.5 space-y-2">
                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-100">
                            {item.text || item.name}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(item.text || item.name)
                                .then(() => onNotify('Message copied'));
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:border-sky-400/40 hover:text-sky-300"
                          >
                            <Copy className="h-3 w-3" />
                            Copy
                          </button>
                        </div>
                      ) : (
                        <>
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              if (!isInProgress) setActiveFileModal(item);
                            }}
                            onKeyDown={(e) => {
                              if ((e.key === 'Enter' || e.key === ' ') && !isInProgress) {
                                e.preventDefault();
                                setActiveFileModal(item);
                              }
                            }}
                            title="Tap to open preview or resend file"
                            className={`mt-1.5 flex items-center justify-between gap-3 rounded-xl border p-2.5 transition-colors ${
                              isInProgress
                                ? 'border-white/[0.06] bg-white/[0.03]'
                                : item.status === 'failed'
                                  ? 'cursor-pointer border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15'
                                  : 'cursor-pointer border-white/[0.08] bg-white/[0.04] hover:border-sky-400/40 hover:bg-white/[0.07]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                {item.status === 'failed' ? (
                                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                                ) : (
                                  <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                                )}
                                <span className="break-words text-xs font-bold text-slate-100">
                                  {item.name}
                                </span>
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                                {formatBytes(item.size)} ·{' '}
                                {item.status === 'completed'
                                  ? `${item.speedMbps.toFixed(2)} MB/s`
                                  : item.status === 'failed'
                                    ? item.errorMessage === 'Cancelled by user'
                                      ? 'Cancelled'
                                      : 'Transfer incomplete'
                                    : `${item.progress}%`}
                              </div>
                              {item.status === 'failed' ? (
                                <div className="mt-0.5 text-[11px] font-medium text-rose-400">
                                  {item.errorMessage || 'Failed'} · Tap to resend
                                </div>
                              ) : (
                                <div className="mt-0.5 text-[11px] font-medium text-emerald-400/90">
                                  {!isSent && item.status === 'completed'
                                    ? `Saved to ${item.savedTo} · Tap to open or resend`
                                    : item.status === 'completed'
                                      ? 'Tap to open or resend'
                                      : item.status === 'sending'
                                        ? 'Sending... (use ▾ to Cancel)'
                                        : 'Receiving... (use ▾ to Cancel)'}
                                </div>
                              )}
                            </div>

                            {!isSent && item.blobUrl && item.status === 'completed' && (
                              <a
                                href={item.blobUrl}
                                download={item.name}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-400/15 px-2.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-400/25"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Save
                              </a>
                            )}
                          </div>

                          {item.caption && (
                            <div className="mt-2 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-2 text-xs leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                              {item.caption}
                            </div>
                          )}

                          {isInProgress && (
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-[#6366F1] to-[#38BDF8] transition-all"
                                style={{ width: `${item.progress}%` }}
                              />
                            </div>
                          )}
                        </>
                      )}

                      <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
                        <span className="font-mono">{formatTime(item.timestamp)}</span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            item.status === 'failed'
                              ? 'text-rose-400'
                              : isSent
                                ? 'text-sky-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {item.status === 'failed' ? (
                            <>
                              <AlertCircle className="h-3 w-3" />{' '}
                              {item.errorMessage === 'Cancelled by user' ? 'Cancelled' : 'Failed'}
                            </>
                          ) : item.status === 'completed' ? (
                            isSent ? (
                              <>
                                <CheckCheck className="h-3 w-3" /> Sent
                              </>
                            ) : item.kind === 'message' ? (
                              <>
                                <Check className="h-3 w-3" /> Received
                              </>
                            ) : (
                              <>
                                <Check className="h-3 w-3" /> Saved in Local DB
                              </>
                            )
                          ) : item.status === 'sending' ? (
                            'Sending...'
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
          <div className="shrink-0 border-t border-white/[0.08] bg-[#161F32] px-4 py-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-400">
                {activeQueued.length} {activeQueued.length === 1 ? 'file' : 'files'} selected ·{' '}
                {formatBytes(totalQueuedBytes)}
              </span>
              <button
                type="button"
                onClick={() => setOutgoing((prev) => prev.filter((i) => i.status === 'sending'))}
                className="text-[11px] text-slate-400 hover:text-slate-100"
              >
                Clear selection
              </button>
            </div>
            <ul className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {activeQueued.map((item) => (
                <li
                  key={item.id}
                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#090D16] px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <span className="truncate">
                    {item.file.name}{' '}
                    {item.status === 'sending' ? `(${item.progress}%)` : `· ${formatBytes(item.file.size)}`}
                  </span>
                  {item.status === 'queued' && (
                    <button
                      type="button"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() => setOutgoing((prev) => prev.filter((row) => row.id !== item.id))}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* WhatsApp / Telegram Reply Preview Strip */}
        {replyingTo && (
          <div className="glass-bar flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.09] px-4 py-2.5">
            <div className="min-w-0 flex-1 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.08] px-3 py-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <Reply className="h-3 w-3" />
                <span className="truncate">Replying to {replyingTo.senderName}</span>
              </div>
              <p className="truncate text-xs text-slate-300">{replyingTo.preview}</p>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              aria-label="Cancel reply"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.05] text-slate-300 hover:bg-white/[0.12] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Bottom Glass Composer Bar: Unrestricted Any File Picker + Media Picker + Send */}
        <footer className="glass-bar flex shrink-0 items-center gap-2.5 border-t border-white/[0.09] px-4 py-3">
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
          <input
            ref={resendFileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              const ctx = resendPickerContext;
              setResendPickerContext(null);
              e.target.value = '';
              if (picked && ctx) {
                void sendExistingRecordToTarget(ctx.record, ctx.targetPeerId, {
                  forwarded: ctx.forwarded,
                  replacementFile: picked,
                });
              }
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Pick any type of file (ZIP, PDF, APK, EXE, DOCX, etc.)"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-200 transition-all hover:border-emerald-400/40 hover:bg-white/[0.1] hover:text-emerald-300"
          >
            <Paperclip className="h-3.5 w-3.5" />
            <span>Any File</span>
          </button>

          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            title="Pick photos or videos"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-200 transition-all hover:border-sky-400/40 hover:bg-white/[0.1] hover:text-sky-300"
          >
            <Image className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Media</span>
          </button>

          <input
            ref={composerInputRef}
            type="text"
            value={messageDraft}
            onChange={(e) => setMessageDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSendQueue();
              }
            }}
            placeholder={
              activePeer
                ? `Type a message or caption to send to ${activePeer.name}...`
                : peers.length > 0
                  ? 'Type a message or caption to send along with files...'
                  : 'Type a message or pick files — sends once a device connects...'
            }
            aria-label="Message or file caption"
            className="h-10 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-white/[0.05] px-4 text-xs text-slate-100 placeholder:text-slate-400 outline-none transition-all focus:border-emerald-400/55 focus:bg-white/[0.08]"
          />

          <button
            type="button"
            disabled={(readyCount === 0 && messageDraft.trim().length === 0) || peers.length === 0}
            onClick={() => void handleSendQueue()}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-950/35 transition-all hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Send</span>
            <Send className="h-3.5 w-3.5" />
          </button>
        </footer>
      </section>

      {/* PC MENU & SETTINGS SLIDE-OVER GLASS DRAWER */}
      {showSettingsDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="LANBridge Settings"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSettingsDrawer(false);
          }}
        >
          <div className="glass-modal flex h-full w-full max-w-[400px] flex-col border-l border-white/[0.12]">
            <div className="glass-bar flex h-[60px] shrink-0 items-center justify-between border-b border-white/[0.09] px-5">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-slate-50">Session &amp; Settings</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(false)}
                aria-label="Close settings"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {/* 1. Device Identity */}
              <form
                onSubmit={handleSaveDeviceName}
                className="rounded-2xl border border-white/[0.08] bg-[#111827]/75 p-4"
              >
                <div className="text-xs font-bold text-slate-100">This Device Name</div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Shown to paired Android phones and logged in local transfer history.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={32}
                    value={deviceNameDraft}
                    onChange={(e) => setDeviceNameDraft(e.target.value)}
                    placeholder="Set your device name..."
                    className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#090D16] px-3 text-xs font-semibold text-slate-100 outline-none focus:border-sky-400/60"
                  />
                  <button
                    type="submit"
                    className="h-9 shrink-0 rounded-lg bg-sky-400 px-3 text-xs font-bold text-slate-950 hover:bg-sky-300"
                  >
                    Save
                  </button>
                </div>
              </form>

              {/* 2. PC Output Folder */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#111827]/75 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                  <FolderOpen className="h-4 w-4 text-emerald-400" />
                  <span>PC Output Folder</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Current destination:{' '}
                  <span className="font-semibold text-emerald-300">
                    {outputDirHandle ? `Folder: ${outputDirHandle.name}` : 'Auto Downloads'}
                  </span>
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={handleChooseOutputFolder}
                    className="h-9 flex-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                  >
                    Choose Folder
                  </button>
                  <button
                    type="button"
                    onClick={handleResetOutputFolder}
                    className="h-9 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-semibold text-slate-300 hover:bg-white/[0.08]"
                  >
                    Auto Downloads
                  </button>
                </div>
              </div>

              {/* 3. Single Persistent Session & Menu Controls */}
              <div className="glass-card rounded-2xl p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                  <Wifi className="h-4 w-4 text-emerald-400" />
                  <span>Persistent Bridge Session</span>
                </div>
                <div className="mt-2.5 space-y-1.5 font-mono text-[11px] text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Session Code</span>
                    <span className="font-bold text-emerald-300">{roomId}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Signaling Relays</span>
                    <span className={brokerCount > 0 ? 'text-emerald-400' : 'text-amber-400'}>
                      {brokerCount}/4 connected
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Online Devices</span>
                    <span className="text-emerald-400">{peers.length} online</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Session Mode</span>
                    <span className="text-sky-300">Always Persistent</span>
                  </div>
                </div>
                <form onSubmit={handleJoinRoomCode} className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={16}
                    value={roomJoinDraft}
                    onChange={(e) => setRoomJoinDraft(e.target.value.toUpperCase())}
                    placeholder="Join phone or PC session code..."
                    className="h-9 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-100 placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 outline-none focus:border-emerald-400/55"
                  />
                  <button
                    type="submit"
                    className="h-9 shrink-0 rounded-xl border border-sky-400/35 bg-sky-400/15 px-3 text-xs font-bold text-sky-300 hover:bg-sky-400/25"
                  >
                    Join
                  </button>
                </form>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={handleReconnectNow}
                    className="h-9 flex-1 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-400"
                  >
                    Refresh Devices
                  </button>
                  <button
                    type="button"
                    onClick={handleRegenerateRoom}
                    className="h-9 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 text-xs font-semibold text-slate-100 hover:border-amber-400/45 hover:text-amber-300"
                  >
                    New Session
                  </button>
                </div>
              </div>

              {/* 4. GitHub APK Target */}
              <form
                onSubmit={handleSaveRepoConfig}
                className="rounded-2xl border border-white/[0.08] bg-[#111827]/75 p-4"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                  <Smartphone className="h-4 w-4 text-sky-400" />
                  <span>Android APK Release Target</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Used for QR fallback APK downloads and post-scan version updates.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={userDraft}
                    onChange={(e) => setUserDraft(e.target.value)}
                    placeholder="GitHub user"
                    className="h-8 rounded-lg border border-white/10 bg-[#090D16] px-2.5 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-400"
                  />
                  <input
                    type="text"
                    value={repoDraft}
                    onChange={(e) => setRepoDraft(e.target.value)}
                    placeholder="Repository"
                    className="h-8 rounded-lg border border-white/10 bg-[#090D16] px-2.5 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-400"
                  />
                </div>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="submit"
                    className="h-8 flex-1 rounded-lg bg-sky-400 px-3 text-[11px] font-bold text-slate-950 hover:bg-sky-300"
                  >
                    Save Target
                  </button>
                  <a
                    href={latestRelease.apkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-[11px] font-semibold text-slate-200 hover:border-sky-400/40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    APK v{latestRelease.versionName}
                  </a>
                </div>
              </form>

              {/* 5. Real-Time Popups & Sound */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#111827]/75 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                  <Bell className="h-4 w-4 text-sky-400" />
                  <span>Real-Time Popups &amp; Alerts</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Floating heads-up popups with Quick Reply appear instantly when messages or files arrive.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof Notification === 'undefined') return;
                      Notification.requestPermission().then((perm) => {
                        setNotifPerm(perm);
                        if (perm === 'granted') onNotify('Desktop popup notifications enabled!');
                      });
                    }}
                    className="h-8 flex-1 rounded-lg border border-sky-400/35 bg-sky-400/15 px-3 text-[11px] font-bold text-sky-300 hover:bg-sky-400/25"
                  >
                    {notifPerm === 'granted' ? 'Desktop Popups: ON' : 'Enable Desktop Popups'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSoundEnabled((prev) => {
                        const next = !prev;
                        try {
                          localStorage.setItem('lanbridge_popup_sound', next ? 'on' : 'off');
                        } catch {
                          // ignore
                        }
                        return next;
                      });
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-[11px] font-semibold text-slate-200 hover:border-sky-400/40"
                  >
                    {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-400" /> : <VolumeX className="h-3.5 w-3.5 text-slate-400" />}
                    {soundEnabled ? 'Sound ON' : 'Muted'}
                  </button>
                </div>
              </div>

              {/* 6. Offline No-Internet Local Wi-Fi Mode */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = offlineLanDraft.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
                  if (!cleaned) {
                    onNotify('Enter your Phone Wi-Fi IP shown in the Android app (e.g. 192.168.1.24:8765)');
                    return;
                  }
                  const withPort = cleaned.includes(':') ? cleaned : `${cleaned}:8765`;
                  try {
                    localStorage.setItem('lanbridge_offline_lan_host', withPort);
                  } catch {
                    // ignore
                  }
                  window.location.href = `http://${withPort}/`;
                }}
                className="rounded-2xl border border-amber-400/25 bg-[#111827]/75 p-4"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                  <WifiOff className="h-4 w-4 text-amber-400" />
                  <span>Offline Local Wi-Fi Mode (No Internet)</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Connect PC &amp; phone to the same Wi-Fi or Hotspot and enter the Offline LAN IP displayed in the Android app.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    value={offlineLanDraft}
                    onChange={(e) => setOfflineLanDraft(e.target.value)}
                    placeholder="192.168.1.24:8765"
                    className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#090D16] px-2.5 font-mono text-[11px] text-slate-100 outline-none focus:border-amber-400/60"
                  />
                  <button
                    type="submit"
                    className="h-9 shrink-0 rounded-lg border border-amber-400/35 bg-amber-400/15 px-3 text-xs font-bold text-amber-300 hover:bg-amber-400/25"
                  >
                    Open LAN
                  </button>
                </div>
              </form>

              {/* 7. Local History Database */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#111827]/75 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                    <Database className="h-4 w-4 text-indigo-400" />
                    <span>Local History Database</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {completedDbCount} saved
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  IndexedDB stores every sent and received message and file along with the sending device name.
                </p>
                <button
                  type="button"
                  disabled={history.length === 0}
                  onClick={handleClearDb}
                  className="mt-3 h-9 w-full rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Clear Local History DB
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REAL-TIME FLOATING HEADS-UP POPUP STACK (Like WhatsApp / Telegram Desktop) */}
      {popups.length > 0 && (
        <div
          aria-live="assertive"
          className="pointer-events-none fixed right-4 top-4 z-[95] flex w-[min(370px,calc(100vw-32px))] flex-col gap-2.5"
        >
          {popups.map((pop) => (
            <div
              key={pop.id}
              className="pointer-events-auto rounded-2xl border border-sky-400/40 bg-[#0F172A]/95 p-3.5 shadow-2xl shadow-black/70 backdrop-blur-xl"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-[11px] font-extrabold text-white">
                    {initials(pop.senderName)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-50">{pop.senderName}</div>
                    <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-sky-400">
                      <MessageSquare className="h-2.5 w-2.5" />
                      {pop.kindLabel}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPopups((prev) => prev.filter((p) => p.id !== pop.id))}
                  aria-label="Dismiss notification"
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-200">
                {pop.body}
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const reply = pop.replyDraft.trim();
                  if (!reply) return;
                  void sendDirectMessage(reply, pop.peerId ?? null);
                  setPopups((prev) => prev.filter((p) => p.id !== pop.id));
                }}
                className="mt-2.5 flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={pop.replyDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPopups((prev) =>
                      prev.map((p) => (p.id === pop.id ? { ...p, replyDraft: val } : p))
                    );
                  }}
                  placeholder={`Quick reply to ${pop.senderName}...`}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090D16] px-2.5 text-xs text-slate-100 outline-none focus:border-sky-400/60"
                />
                <button
                  type="submit"
                  className="h-8 shrink-0 rounded-lg bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-3 text-xs font-bold text-white"
                >
                  Reply
                </button>
              </form>
            </div>
          ))}
        </div>
      )}

      {/* FILE ACTIONS & IN-APP PREVIEW MODAL (Tap any file -> Open / Preview or Resend) */}
      {activeFileModal && (() => {
        const stored = fileStoreRef.current.get(activeFileModal.id);
        const fileUrl = stored?.url || activeFileModal.blobUrl || null;
        const mime = (stored?.mime || activeFileModal.mime || '').toLowerCase();
        const isImg = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(activeFileModal.name);
        const isVid = mime.startsWith('video/') || /\.(mp4|webm|ogg|mov)$/i.test(activeFileModal.name);
        const isAud = mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(activeFileModal.name);
        const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(activeFileModal.name);

        return (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="File Preview and Actions"
            onClick={(e) => {
              if (e.target === e.currentTarget) setActiveFileModal(null);
            }}
          >
            <div className="flex max-h-[88vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0C1220] shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#111827] px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Eye className="h-4 w-4 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-slate-50">{activeFileModal.name}</h3>
                    <p className="font-mono text-[11px] text-slate-400">
                      {formatBytes(activeFileModal.size)} ·{' '}
                      {activeFileModal.status === 'failed'
                        ? activeFileModal.errorMessage || 'Transfer incomplete'
                        : activeFileModal.savedTo}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveFileModal(null)}
                  aria-label="Close file preview"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-auto bg-[#070B14] p-4">
                {fileUrl && isImg ? (
                  <img
                    src={fileUrl}
                    alt={activeFileModal.name}
                    className="mx-auto max-h-[54vh] rounded-xl object-contain"
                  />
                ) : fileUrl && isVid ? (
                  <video
                    src={fileUrl}
                    controls
                    className="mx-auto max-h-[54vh] w-full rounded-xl bg-black"
                  />
                ) : fileUrl && isAud ? (
                  <div className="py-8 text-center">
                    <audio src={fileUrl} controls className="mx-auto w-full max-w-md" />
                  </div>
                ) : fileUrl && isPdf ? (
                  <iframe
                    src={fileUrl}
                    title={activeFileModal.name}
                    className="h-[54vh] w-full rounded-xl border border-white/10 bg-white"
                  />
                ) : filePreviewText !== null ? (
                  <pre className="max-h-[54vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-[#0C1220] p-3 font-mono text-xs text-slate-200">
                    {filePreviewText}
                  </pre>
                ) : (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <FileText className="h-10 w-10 text-sky-400/80" />
                    <p className="mt-3 text-sm font-semibold text-slate-100">{activeFileModal.name}</p>
                    <p className="mt-1 max-w-sm text-xs text-slate-400">
                      {fileUrl
                        ? 'Use Save / Open Copy below to open this file on your PC, or tap Resend File to send it again.'
                        : 'This record is from an earlier browser session. Tap Resend File to pick the file and send it again.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] bg-[#111827] px-4 py-3">
                <button
                  type="button"
                  onClick={() => {
                    const rec = activeFileModal;
                    setActiveFileModal(null);
                    void handleResendRecord(rec);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-400/15 px-3.5 text-xs font-bold text-sky-300 hover:bg-sky-400/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Resend File
                </button>
                {fileUrl && (
                  <a
                    href={fileUrl}
                    download={activeFileModal.name}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-bold text-white hover:opacity-95"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Save / Open Copy
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setActiveFileModal(null)}
                  className="h-9 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.08]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* FORWARD TO DEVICE MODAL */}
      {forwardModalRecord && (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Forward to device"
          onClick={(e) => {
            if (e.target === e.currentTarget) setForwardModalRecord(null);
          }}
        >
          <div className="w-full max-w-[420px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0C1220] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#111827] px-4 py-3">
              <div className="flex items-center gap-2">
                <Forward className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-bold text-slate-50">Forward to…</h3>
              </div>
              <button
                type="button"
                onClick={() => setForwardModalRecord(null)}
                aria-label="Close forward modal"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border-b border-white/[0.06] bg-[#090D16] px-4 py-2.5 text-xs text-slate-400">
              {forwardModalRecord.kind === 'message'
                ? `"${(forwardModalRecord.text || forwardModalRecord.name).slice(0, 80)}"`
                : `📎 ${forwardModalRecord.name} (${formatBytes(forwardModalRecord.size)})`}
            </div>
            <div className="max-h-[50vh] space-y-1.5 overflow-y-auto p-3">
              <button
                type="button"
                onClick={() => {
                  const rec = forwardModalRecord;
                  setForwardModalRecord(null);
                  void sendExistingRecordToTarget(rec, null, { forwarded: true });
                }}
                className="flex w-full items-center gap-3 rounded-xl border border-sky-400/25 bg-sky-400/10 px-3 py-2.5 text-left transition-colors hover:bg-sky-400/20"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#06B6D4] text-[11px] font-bold text-white">
                  ALL
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-100">All Connected Devices</div>
                  <div className="text-[11px] text-slate-400">
                    Broadcast to all {peers.length} paired {peers.length === 1 ? 'device' : 'devices'}
                  </div>
                </div>
              </button>
              {peers.map((peer) => (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => {
                    const rec = forwardModalRecord;
                    setForwardModalRecord(null);
                    void sendExistingRecordToTarget(rec, peer.id, { forwarded: true });
                  }}
                  className="flex w-full items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-left transition-colors hover:border-emerald-400/35 hover:bg-white/[0.07]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-400/35 bg-emerald-400/15 text-xs font-bold text-emerald-300">
                    {initials(peer.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-100">{peer.name}</div>
                    <div className="truncate text-[11px] text-slate-400">
                      {peer.platform} · {transportLabel(peer.transport)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* RENAME FILE OR MESSAGE MODAL */}
      {renameModalRecord && (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Rename item"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRenameModalRecord(null);
          }}
        >
          <form
            onSubmit={(e) => void handleConfirmRename(e)}
            className="w-full max-w-[420px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0C1220] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#111827] px-4 py-3">
              <div className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-violet-400" />
                <h3 className="text-sm font-bold text-slate-50">
                  {renameModalRecord.kind === 'message' ? 'Rename / Edit Saved Message' : 'Rename File'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRenameModalRecord(null)}
                aria-label="Close rename modal"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <label
                htmlFor="rename-record-input"
                className="mb-1.5 block text-[11px] font-semibold text-slate-400"
              >
                {renameModalRecord.kind === 'message' ? 'New message text' : 'New file name'}
              </label>
              <input
                id="rename-record-input"
                type="text"
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className="h-10 w-full rounded-xl border border-white/[0.12] bg-[#090D16] px-3 text-xs font-medium text-slate-100 outline-none focus:border-sky-400"
              />
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenameModalRecord(null)}
                  className="h-9 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.08]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-bold text-white hover:opacity-95"
                >
                  Save Name
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
