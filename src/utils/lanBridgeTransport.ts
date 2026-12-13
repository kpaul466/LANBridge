/**
 * LANBridge Multi-Channel P2P Engine (4 Parallel Relays):
 * - Plain HTTPS SSE Relay (https://ntfy.sh/lanbridge-v2-<ROOM>/sse?since=60s) -> Port 443 with 60s instant replay!
 * - Zero-dependency MQTT 3.1.1 over WSS (3 public brokers: shiftr.io:443, emqx:8084, hivemq:8884)
 * - Automatic Native WebRTC P2P upgrade (RTCPeerConnection + RTCDataChannel binary streaming)
 * - Seamless MQTT / HTTPS relay fallback if NAT/firewall blocks UDP WebRTC or WebSockets
 * - Same-origin BroadcastChannel for instant local browser tab testing
 */

export interface MqttBrokerSpec {
  url: string;
  username?: string;
  password?: string;
}

export const MQTT_BROKERS: MqttBrokerSpec[] = [
  { url: 'wss://public.cloud.shiftr.io', username: 'public', password: 'public' },
  { url: 'wss://broker.emqx.io:8084/mqtt' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
];

export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

export interface BridgePeer {
  id: string;
  deviceKey?: string;
  name: string;
  platform: string;
  transport: 'p2p' | 'relay' | 'local';
  versionCode?: number | null;
  versionName?: string | null;
  updatePushed?: boolean;
  joinedAt: number;
  lastSeen: number;
}

export interface IncomingFileMeta {
  id: string;
  name: string;
  size: number;
  mime: string;
  senderName?: string;
  caption?: string;
  chunkSize?: number;
  totalChunks?: number;
  replyToSender?: string;
  replyToText?: string;
  forwarded?: boolean;
}

export interface IncomingChatMessage {
  id: string;
  text: string;
  senderName?: string;
  attachedFiles?: string[];
  timestamp?: number;
  replyToSender?: string;
  replyToText?: string;
  forwarded?: boolean;
}

export interface SendOptions {
  replyToSender?: string;
  replyToText?: string;
  forwarded?: boolean;
  overrideFileName?: string;
}

export interface TransportCallbacks {
  onPeersChange: (peers: BridgePeer[], newlyDetectedPeer?: BridgePeer) => void;
  onBrokerStatusChange?: (connectedBrokers: number) => void;
  onIncomingFileMeta: (meta: IncomingFileMeta, peerId: string, peerName: string) => void;
  onIncomingFileChunk: (transferId: string, chunk: Uint8Array) => void;
  onIncomingFileDone: (transferId: string) => void;
  onIncomingFileFail?: (transferId: string, reason: string) => void;
  onIncomingMessage?: (msg: IncomingChatMessage, peerId: string, peerName: string) => void;
  onAppUpdatePush?: (payload: { versionCode: number; versionName: string; apkUrl: string }) => void;
}

const MQTT_CHUNK_BYTES = 16 * 1024;
const P2P_CHUNK_BYTES = 64 * 1024;
const HTTPS_FALLBACK_CHUNK_BYTES = 2048;
const WINDOW_CHUNKS = 16;
const MAX_WS_BUFFERED_BYTES = 256 * 1024;
const MAX_RECOVERY_ROUNDS = 6;
const INCOMING_IDLE_TIMEOUT_MS = 28000;

interface IncomingFileSession {
  id: string;
  peerId: string;
  expectedSize: number;
  chunkSize: number;
  totalChunks: number;
  nextSeq: number;
  receivedBytes: number;
  receivedSeqs: Set<number>;
  pendingChunks: Map<number, Uint8Array>;
  chunksSinceAck: number;
  doneReceived: boolean;
  finalized: boolean;
  isIndexed: boolean;
  idleTimer: number | null;
}

interface PeerAckState {
  ackSeq: number;
  receivedBytes: number;
  done: boolean;
  missing: number[];
  error: string | null;
  ackCapable: boolean;
  lastUpdateAt: number;
}

interface OutgoingTransferState {
  id: string;
  peers: Map<string, PeerAckState>;
  waiters: Array<() => void>;
}

/* ===================== MINIMAL MQTT 3.1.1 CODEC ===================== */
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeVarInt(n: number): number[] {
  const out: number[] = [];
  let val = n;
  do {
    let b = val % 128;
    val = Math.floor(val / 128);
    if (val > 0) b |= 128;
    out.push(b);
  } while (val > 0);
  return out;
}

function encodeMqttStr(str: string): Uint8Array {
  const bytes = textEncoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.length;
  const res = new Uint8Array(new ArrayBuffer(total));
  let off = 0;
  for (const p of parts) {
    res.set(p, off);
    off += p.length;
  }
  return res;
}

function buildMqttConnect(clientId: string, username?: string, password?: string): Uint8Array<ArrayBuffer> {
  let flags = 0x02; // Clean session
  const plParts: Uint8Array[] = [encodeMqttStr(clientId)];
  if (username) {
    flags |= 0x80;
    plParts.push(encodeMqttStr(username));
  }
  if (password) {
    flags |= 0x40;
    plParts.push(encodeMqttStr(password));
  }
  const vh = concatBytes([encodeMqttStr('MQTT'), new Uint8Array([4, flags, 0, 60])]);
  const pl = concatBytes(plParts);
  const rem = encodeVarInt(vh.length + pl.length);
  return concatBytes([new Uint8Array([0x10, ...rem]), vh, pl]);
}

function buildMqttSubscribe(packetId: number, topic: string): Uint8Array<ArrayBuffer> {
  const vh = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const pl = concatBytes([encodeMqttStr(topic), new Uint8Array([0])]);
  const rem = encodeVarInt(vh.length + pl.length);
  return concatBytes([new Uint8Array([0x82, ...rem]), vh, pl]);
}

function buildMqttPublish(topic: string, text: string, retain = false): Uint8Array<ArrayBuffer> {
  const vh = encodeMqttStr(topic);
  const pl = textEncoder.encode(text);
  const rem = encodeVarInt(vh.length + pl.length);
  return concatBytes([new Uint8Array([retain ? 0x31 : 0x30, ...rem]), vh, pl]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function packBinaryChunk(transferId: string, chunk: Uint8Array): Uint8Array<ArrayBuffer> {
  const idBytes = textEncoder.encode(transferId);
  const out = new Uint8Array(new ArrayBuffer(2 + idBytes.length + chunk.byteLength));
  out[0] = (idBytes.length >> 8) & 0xff;
  out[1] = idBytes.length & 0xff;
  out.set(idBytes, 2);
  out.set(chunk, 2 + idBytes.length);
  return out;
}

function unpackBinaryChunk(raw: ArrayBuffer): { id: string; chunk: Uint8Array } | null {
  const view = new Uint8Array(raw);
  if (view.byteLength < 3) return null;
  const idLen = (view[0] << 8) | view[1];
  if (2 + idLen > view.byteLength) return null;
  const id = textDecoder.decode(view.subarray(2, 2 + idLen));
  const chunk = view.subarray(2 + idLen);
  return { id, chunk };
}

interface BrokerLink {
  spec: MqttBrokerSpec;
  ws: WebSocket | null;
  ready: boolean;
  buffer: Uint8Array;
  reconnectTimer: number | null;
  pingTimer: number | null;
}

interface RtcSession {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingIce: RTCIceCandidateInit[];
  remoteSet: boolean;
}

export class LanBridgeTransport {
  public readonly clientId: string;
  private readonly roomId: string;
  private readonly topic: string;
  private readonly ntfyTopic: string;
  private readonly callbacks: TransportCallbacks;
  private localName: string;
  private localPlatform: string;
  private destroyed = false;

  private brokers: BrokerLink[] = [];
  private ntfySource: EventSource | null = null;
  private ntfyReady = false;
  private lastNtfyHelloAt = 0;
  private latestReleaseInfo: {
    versionCode: number;
    versionName: string;
    apkUrl: string;
    githubRepo?: string;
  } | null = null;
  private bc: BroadcastChannel | null = null;
  private peers = new Map<string, BridgePeer>();
  private rtcSessions = new Map<string, RtcSession>();
  private seenMsgIds = new Set<string>();
  private seenMsgQueue: string[] = [];
  private heartbeatTimer: number | null = null;
  private pruneTimer: number | null = null;
  private preferredBrokerIndex = 0;
  private activeOutgoingCount = 0;
  private incomingSessions = new Map<string, IncomingFileSession>();
  private outgoingTransfers = new Map<string, OutgoingTransferState>();
  private outgoingTargets = new Map<string, string[]>();
  private cancelledTransfers = new Set<string>();

  constructor(
    roomId: string,
    localName: string,
    localPlatform: string,
    callbacks: TransportCallbacks
  ) {
    let persistedId: string | null = null;
    try {
      persistedId = sessionStorage.getItem('lanbridge_tab_client_id');
      if (!persistedId) {
        persistedId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        sessionStorage.setItem('lanbridge_tab_client_id', persistedId);
      }
    } catch {
      persistedId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    }
    this.clientId = persistedId;
    this.roomId = roomId.trim().toUpperCase();
    this.topic = `lanbridge/v2/${this.roomId}`;
    this.ntfyTopic = `lanbridge-v2-${this.roomId}`;
    this.localName = localName;
    this.localPlatform = localPlatform;
    this.callbacks = callbacks;

    this.connectBroadcastChannel();
    this.connectNtfySse();
    this.connectMqttBrokers();

    // Fast 4.5s heartbeat while waiting for phone, relaxes to 9s once paired
    let tickCount = 0;
    this.heartbeatTimer = window.setInterval(() => {
      if (this.destroyed) return;
      tickCount += 1;
      if (this.peers.size === 0 || tickCount % 2 === 0) {
        this.announceHello();
      }
    }, 4500);

    // Prune stale peers that haven't sent heartbeat in 45s (if not actively open on P2P)
    this.pruneTimer = window.setInterval(() => {
      if (this.destroyed) return;
      const now = Date.now();
      let changed = false;
      this.peers.forEach((peer, id) => {
        const rtc = this.rtcSessions.get(id);
        const dcOpen = rtc?.dc?.readyState === 'open';
        if (!dcOpen && now - peer.lastSeen > 45000) {
          this.peers.delete(id);
          this.closeRtcSession(id);
          changed = true;
        }
      });
      if (changed) this.emitPeers();
    }, 10000);
  }

  public updateLocalName(name: string): void {
    this.localName = name;
    this.announceHello();
  }

  public updateReleaseInfo(info: {
    versionCode: number;
    versionName: string;
    apkUrl: string;
    githubRepo?: string;
  }): void {
    this.latestReleaseInfo = info;
    if (!this.destroyed) {
      this.announceHello();
    }
  }

  public reconnectNow(): void {
    if (this.destroyed) return;
    if (!this.ntfySource || this.ntfySource.readyState === EventSource.CLOSED) {
      this.connectNtfySse();
    }
    for (const b of this.brokers) {
      if (!b.ready && (!b.ws || b.ws.readyState >= WebSocket.CLOSING)) {
        this.openBroker(b);
      }
    }
    this.announceHello();
  }

  public markPeerUpdatePushed(peerId: string): void {
    const p = this.peers.get(peerId);
    if (p) {
      p.updatePushed = true;
      this.emitPeers();
    }
  }

  public sendUpdatePush(
    peerId: string,
    payload: { versionCode: number; versionName: string; apkUrl: string; githubRepo?: string }
  ): void {
    const rtc = this.rtcSessions.get(peerId);
    if (rtc?.dc?.readyState === 'open') {
      try {
        rtc.dc.send(JSON.stringify({ t: 'app-update', ...payload }));
      } catch {
        // fall through to signaling
      }
    }
    this.publishSignal({ type: 'app-update', target: peerId, payload }, true, false);
  }

  public sendMessage(
    text: string,
    targetPeerId: string | null,
    attachedFiles: string[] = [],
    options?: SendOptions
  ): { id: string; timestamp: number } | null {
    const cleaned = text.trim();
    if (!cleaned) return null;
    const targets = targetPeerId
      ? ([this.peers.get(targetPeerId)].filter(Boolean) as BridgePeer[])
      : Array.from(this.peers.values());
    if (targets.length === 0) return null;

    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const timestamp = Date.now();
    const replyMeta: Record<string, unknown> = {};
    if (options?.replyToSender?.trim()) replyMeta.replyToSender = options.replyToSender.trim();
    if (options?.replyToText?.trim()) replyMeta.replyToText = options.replyToText.trim();
    if (options?.forwarded) replyMeta.forwarded = true;

    for (const peer of targets) {
      if (peer.transport === 'local') {
        this.bc?.postMessage({
          type: 'chat-msg',
          id,
          from: this.clientId,
          target: peer.id,
          senderName: this.localName,
          text: cleaned,
          attachedFiles,
          timestamp,
          ...replyMeta,
        });
      } else {
        const rtc = this.rtcSessions.get(peer.id);
        if (rtc?.dc?.readyState === 'open') {
          try {
            rtc.dc.send(
              JSON.stringify({
                t: 'chat-msg',
                id,
                senderName: this.localName,
                text: cleaned,
                attachedFiles,
                timestamp,
                ...replyMeta,
              })
            );
          } catch {
            // fall through to signaling
          }
        }
        this.publishSignal(
          {
            type: 'chat-msg',
            id,
            target: peer.id,
            senderName: this.localName,
            text: cleaned,
            attachedFiles,
            timestamp,
            ...replyMeta,
          },
          true,
          false
        );
      }
    }
    return { id, timestamp };
  }

  public cancelTransfer(transferId: string, reason = 'Cancelled'): boolean {
    if (!transferId) return false;
    this.cancelledTransfers.add(transferId);
    let affected = false;

    const outState = this.outgoingTransfers.get(transferId);
    if (outState) {
      affected = true;
      for (const ps of outState.peers.values()) {
        ps.error = reason;
      }
      this.notifyAckWaiters(outState);
    }

    const trackedPeerIds = this.outgoingTargets.get(transferId);
    if (trackedPeerIds && trackedPeerIds.length > 0) {
      affected = true;
      for (const pid of trackedPeerIds) {
        const peer = this.peers.get(pid);
        if (peer?.transport === 'local') {
          this.bc?.postMessage({
            type: 'file-cancel',
            from: this.clientId,
            target: pid,
            id: transferId,
            reason,
          });
        } else {
          const dc = this.rtcSessions.get(pid)?.dc;
          if (dc?.readyState === 'open') {
            try {
              dc.send(JSON.stringify({ t: 'file-cancel', id: transferId, reason }));
            } catch {
              // fall through
            }
          }
          this.publishSignal(
            { type: 'file-cancel', target: pid, id: transferId, reason },
            true,
            false
          );
        }
      }
    }

    const inSession = this.incomingSessions.get(transferId);
    if (inSession) {
      affected = true;
      inSession.finalized = true;
      if (inSession.idleTimer !== null) window.clearTimeout(inSession.idleTimer);
      this.incomingSessions.delete(transferId);
      const peer = this.peers.get(inSession.peerId);
      if (peer?.transport === 'local') {
        this.bc?.postMessage({
          type: 'file-cancel',
          from: this.clientId,
          target: inSession.peerId,
          id: transferId,
          reason,
        });
      } else {
        const dc = this.rtcSessions.get(inSession.peerId)?.dc;
        if (dc?.readyState === 'open') {
          try {
            dc.send(JSON.stringify({ t: 'file-cancel', id: transferId, reason }));
          } catch {
            // fall through
          }
        }
        this.publishSignal(
          { type: 'file-cancel', target: inSession.peerId, id: transferId, reason },
          true,
          false
        );
      }
      this.callbacks.onIncomingFileFail?.(transferId, reason);
    }

    return affected;
  }

  public hasActiveTransfers(): boolean {
    return this.activeOutgoingCount > 0 || this.incomingSessions.size > 0;
  }

  public async sendFile(
    file: File,
    transferId: string,
    targetPeerId: string | null,
    onProgress: (progressPct: number, speedMbps: number) => void,
    caption?: string,
    options?: SendOptions
  ): Promise<{ finalSpeedMbps: number; ok: boolean; error?: string }> {
    const targets = targetPeerId
      ? ([this.peers.get(targetPeerId)].filter(Boolean) as BridgePeer[])
      : Array.from(this.peers.values());

    if (targets.length === 0) {
      return { finalSpeedMbps: 0, ok: false, error: 'No connected peer available' };
    }

    const p2pTargets: BridgePeer[] = [];
    const localTargets: BridgePeer[] = [];
    const relayTargets: BridgePeer[] = [];

    for (const peer of targets) {
      if (peer.transport === 'local') {
        localTargets.push(peer);
      } else if (this.rtcSessions.get(peer.id)?.dc?.readyState === 'open') {
        p2pTargets.push(peer);
      } else {
        relayTargets.push(peer);
      }
    }

    const hasMqttBroker = this.brokers.some((b) => b.ready);
    const useHttpsChunkFallback = relayTargets.length > 0 && !hasMqttBroker;
    const chunkSize = useHttpsChunkFallback
      ? HTTPS_FALLBACK_CHUNK_BYTES
      : relayTargets.length > 0
        ? MQTT_CHUNK_BYTES
        : P2P_CHUNK_BYTES;
    const totalChunks = file.size > 0 ? Math.ceil(file.size / chunkSize) : 0;
    const effectiveName = options?.overrideFileName?.trim() || file.name;

    const meta: IncomingFileMeta = {
      id: transferId,
      name: effectiveName,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      senderName: this.localName,
      caption: caption?.trim() || undefined,
      chunkSize,
      totalChunks,
      ...(options?.replyToSender?.trim() ? { replyToSender: options.replyToSender.trim() } : {}),
      ...(options?.replyToText?.trim() ? { replyToText: options.replyToText.trim() } : {}),
      ...(options?.forwarded ? { forwarded: true } : {}),
    };

    const outgoingState: OutgoingTransferState | null =
      relayTargets.length > 0
        ? {
            id: transferId,
            peers: new Map(
              relayTargets.map((p) => [
                p.id,
                {
                  ackSeq: -1,
                  receivedBytes: 0,
                  done: false,
                  missing: [],
                  error: null,
                  ackCapable: false,
                  lastUpdateAt: Date.now(),
                },
              ])
            ),
            waiters: [],
          }
        : null;

    if (outgoingState) {
      this.outgoingTransfers.set(transferId, outgoingState);
    }
    this.outgoingTargets.set(
      transferId,
      targets.map((t) => t.id)
    );

    this.activeOutgoingCount += 1;
    let latestSpeed = 0;

    try {
      if (this.cancelledTransfers.has(transferId)) {
        return { finalSpeedMbps: 0, ok: false, error: 'Cancelled' };
      }

      // 1. Send metadata
      for (const p of p2pTargets) {
        const dc = this.rtcSessions.get(p.id)?.dc;
        if (dc?.readyState === 'open') {
          dc.send(JSON.stringify({ t: 'file-meta', meta }));
        }
      }
      for (const p of localTargets) {
        this.bc?.postMessage({ type: 'file-meta', from: this.clientId, target: p.id, meta });
      }
      for (const p of relayTargets) {
        this.publishSignal({ type: 'file-meta', target: p.id, meta }, true, false);
      }

      if (relayTargets.length > 0) {
        // Give receiver a brief head-start to initialize file session & send initial ACK
        await this.sleep(80);
      }

      // 2. Stream indexed chunks with sliding-window backpressure
      const startedAt = performance.now();
      let sentBytes = 0;

      for (let seq = 0; seq < totalChunks; seq++) {
        if (this.destroyed) {
          return { finalSpeedMbps: latestSpeed, ok: false, error: 'Connection closed' };
        }
        if (this.cancelledTransfers.has(transferId)) {
          return { finalSpeedMbps: latestSpeed, ok: false, error: 'Cancelled' };
        }
        const start = seq * chunkSize;
        const end = Math.min(start + chunkSize, file.size);
        const sliceBuf = await file.slice(start, end).arrayBuffer();
        const chunkBytes = new Uint8Array(sliceBuf);

        if (p2pTargets.length > 0) {
          const packed = packBinaryChunk(transferId, chunkBytes);
          for (const p of p2pTargets) {
            const dc = this.rtcSessions.get(p.id)?.dc;
            if (dc?.readyState === 'open') {
              await this.waitForDcDrain(dc);
              dc.send(packed);
            }
          }
        }

        if (localTargets.length > 0 && this.bc) {
          for (const p of localTargets) {
            this.bc.postMessage({
              type: 'file-chunk',
              from: this.clientId,
              target: p.id,
              id: transferId,
              seq,
              total: totalChunks,
              chunk: chunkBytes,
            });
          }
        }

        if (relayTargets.length > 0 && outgoingState) {
          // Sliding-window backpressure for ACK-capable receivers so public brokers never drop chunks
          await this.waitForWindowRoom(outgoingState, seq);
          const b64 = bytesToBase64(chunkBytes);
          for (const p of relayTargets) {
            await this.publishChunkReliable(
              { type: 'file-chunk', target: p.id, id: transferId, seq, total: totalChunks, b64 },
              useHttpsChunkFallback
            );
          }
          await this.sleep(useHttpsChunkFallback ? 42 : 8);
        }

        sentBytes += chunkBytes.byteLength;
        const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
        latestSpeed = sentBytes / (1024 * 1024) / elapsedSec;
        const rawPct = file.size > 0 ? Math.round((sentBytes / file.size) * 100) : 100;
        // Hold at 99% until relay receiver verifies 100% receipt
        const pct = relayTargets.length > 0 ? Math.min(99, rawPct) : Math.min(100, rawPct);
        onProgress(pct, latestSpeed);
      }

      // 3. Send completion marker
      for (const p of p2pTargets) {
        const dc = this.rtcSessions.get(p.id)?.dc;
        if (dc?.readyState === 'open') {
          await this.waitForDcDrain(dc);
          dc.send(JSON.stringify({ t: 'file-done', id: transferId, totalChunks, size: file.size }));
        }
      }
      for (const p of localTargets) {
        this.bc?.postMessage({
          type: 'file-done',
          from: this.clientId,
          target: p.id,
          id: transferId,
          totalChunks,
          size: file.size,
        });
      }
      for (const p of relayTargets) {
        this.publishSignal(
          { type: 'file-done', target: p.id, id: transferId, totalChunks, size: file.size },
          true,
          false
        );
      }

      // 4. Verify & automatically retransmit any dropped chunks over public relays
      if (relayTargets.length > 0 && outgoingState) {
        const verified = await this.verifyAndRecoverRelayTransfer(
          file,
          transferId,
          chunkSize,
          totalChunks,
          relayTargets,
          outgoingState,
          useHttpsChunkFallback
        );
        if (!verified.ok) {
          return { finalSpeedMbps: latestSpeed, ok: false, error: verified.error || 'Receiver did not confirm full file' };
        }
      }

      if (this.cancelledTransfers.has(transferId)) {
        return { finalSpeedMbps: latestSpeed, ok: false, error: 'Cancelled' };
      }

      onProgress(100, latestSpeed);
      return { finalSpeedMbps: latestSpeed, ok: true };
    } finally {
      this.activeOutgoingCount = Math.max(0, this.activeOutgoingCount - 1);
      if (outgoingState) {
        this.outgoingTransfers.delete(transferId);
      }
      this.outgoingTargets.delete(transferId);
      this.cancelledTransfers.delete(transferId);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    if (this.pruneTimer !== null) window.clearInterval(this.pruneTimer);

    for (const session of this.incomingSessions.values()) {
      if (session.idleTimer !== null) window.clearTimeout(session.idleTimer);
    }
    this.incomingSessions.clear();
    for (const st of this.outgoingTransfers.values()) {
      st.waiters.splice(0).forEach((fn) => fn());
    }
    this.outgoingTransfers.clear();

    this.clearRetainedPresence();
    this.publishSignal({ type: 'leave' });
    if (this.bc) {
      try {
        this.bc.postMessage({ type: 'leave', from: this.clientId });
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }

    if (this.ntfySource) {
      try {
        this.ntfySource.close();
      } catch {
        // ignore
      }
      this.ntfySource = null;
      this.ntfyReady = false;
    }

    for (const id of Array.from(this.rtcSessions.keys())) {
      this.closeRtcSession(id);
    }

    for (const b of this.brokers) {
      if (b.reconnectTimer !== null) window.clearTimeout(b.reconnectTimer);
      if (b.pingTimer !== null) window.clearInterval(b.pingTimer);
      try {
        b.ws?.close();
      } catch {
        // ignore
      }
      b.ws = null;
      b.ready = false;
    }
    this.brokers = [];
    this.peers.clear();
  }

  /* ===================== INTERNAL MQTT + HTTPS SSE + BC + WEBRTC ===================== */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  private waitForDcDrain(dc: RTCDataChannel): Promise<void> {
    if (dc.bufferedAmount < 512 * 1024) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (dc.readyState !== 'open' || dc.bufferedAmount < 256 * 1024) {
          resolve();
        } else {
          window.setTimeout(check, 12);
        }
      };
      check();
    });
  }

  private pickPrimaryBroker(): BrokerLink | null {
    if (this.brokers.length === 0) return null;
    for (let offset = 0; offset < this.brokers.length; offset++) {
      const idx = (this.preferredBrokerIndex + offset) % this.brokers.length;
      const b = this.brokers[idx];
      if (b.ready && b.ws?.readyState === WebSocket.OPEN) {
        this.preferredBrokerIndex = idx;
        return b;
      }
    }
    return null;
  }

  private async waitForBrokerDrain(broker: BrokerLink): Promise<void> {
    let waited = 0;
    while (
      !this.destroyed &&
      broker.ready &&
      broker.ws?.readyState === WebSocket.OPEN &&
      broker.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES &&
      waited < 6000
    ) {
      await this.sleep(16);
      waited += 16;
    }
  }

  private async publishChunkReliable(
    body: Record<string, unknown>,
    useHttpsFallback: boolean
  ): Promise<void> {
    const packet = JSON.stringify({
      ...body,
      from: this.clientId,
      mid: `${this.clientId.slice(-5)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    });

    if (!useHttpsFallback) {
      const primary = this.pickPrimaryBroker();
      if (primary && primary.ws?.readyState === WebSocket.OPEN) {
        await this.waitForBrokerDrain(primary);
        if (primary.ready && primary.ws?.readyState === WebSocket.OPEN) {
          try {
            primary.ws.send(buildMqttPublish(this.topic, packet, false));
            return;
          } catch {
            this.preferredBrokerIndex = (this.preferredBrokerIndex + 1) % Math.max(1, this.brokers.length);
          }
        }
      }
      // Failover to any other ready broker
      for (const b of this.brokers) {
        if (b.ready && b.ws?.readyState === WebSocket.OPEN) {
          await this.waitForBrokerDrain(b);
          try {
            b.ws.send(buildMqttPublish(this.topic, packet, false));
            return;
          } catch {
            // try next
          }
        }
      }
    }

    if (textEncoder.encode(packet).byteLength <= 3800) {
      await fetch(`https://ntfy.sh/${this.ntfyTopic}`, {
        method: 'POST',
        body: packet,
      }).catch(() => {});
    }
  }

  private waitForAckSignal(state: OutgoingTransferState, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const idx = state.waiters.indexOf(done);
        if (idx >= 0) state.waiters.splice(idx, 1);
        resolve();
      };
      const timer = window.setTimeout(done, timeoutMs);
      state.waiters.push(done);
    });
  }

  private notifyAckWaiters(state: OutgoingTransferState): void {
    const list = state.waiters.splice(0);
    for (const fn of list) fn();
  }

  private async waitForWindowRoom(state: OutgoingTransferState, nextSeq: number): Promise<void> {
    const deadline = Date.now() + 8000;
    while (!this.destroyed && Date.now() < deadline) {
      let minAck = Infinity;
      let hasAckCapable = false;
      for (const ps of state.peers.values()) {
        if (ps.ackCapable && !ps.done && !ps.error) {
          hasAckCapable = true;
          if (ps.ackSeq < minAck) minAck = ps.ackSeq;
        }
      }
      if (!hasAckCapable || nextSeq - minAck < WINDOW_CHUNKS * 2) return;
      await this.waitForAckSignal(state, 180);
    }
  }

  private async verifyAndRecoverRelayTransfer(
    file: File,
    transferId: string,
    chunkSize: number,
    totalChunks: number,
    relayTargets: BridgePeer[],
    state: OutgoingTransferState,
    useHttpsFallback: boolean
  ): Promise<{ ok: boolean; error?: string }> {
    for (let round = 0; round < MAX_RECOVERY_ROUNDS; round++) {
      if (this.destroyed) return { ok: false, error: 'Connection closed' };
      if (this.cancelledTransfers.has(transferId)) return { ok: false, error: 'Cancelled' };

      // Wait up to 3.5s for ACKs or missing-chunk requests from receivers
      const waitDeadline = Date.now() + (round === 0 ? 3500 : 4000);
      while (!this.destroyed && !this.cancelledTransfers.has(transferId) && Date.now() < waitDeadline) {
        const peerStates = Array.from(state.peers.values());
        const anyError = peerStates.find((ps) => ps.error);
        if (anyError) return { ok: false, error: anyError.error || 'Receiver reported transfer error' };

        const allDone = peerStates.every((ps) => ps.done);
        if (allDone) return { ok: true };

        const anyMissing = peerStates.some((ps) => !ps.done && ps.missing.length > 0);
        if (anyMissing) break;

        await this.waitForAckSignal(state, 250);
      }

      const peerStates = Array.from(state.peers.values());
      if (peerStates.every((ps) => ps.done)) return { ok: true };

      // Backward compatibility: if no receiver ever spoke file-ack (legacy peer), accept flushed send after first wait
      const anyAckCapable = peerStates.some((ps) => ps.ackCapable);
      if (!anyAckCapable && round >= 0) {
        return { ok: true };
      }

      // Collect missing chunk indices per peer and retransmit them
      let retransmittedAny = false;
      for (const p of relayTargets) {
        const ps = state.peers.get(p.id);
        if (!ps || ps.done || !ps.ackCapable) continue;
        const missingList = ps.missing.splice(0);
        if (missingList.length > 0) {
          retransmittedAny = true;
          for (const seq of missingList) {
            if (seq < 0 || seq >= totalChunks) continue;
            const start = seq * chunkSize;
            const end = Math.min(start + chunkSize, file.size);
            const sliceBuf = await file.slice(start, end).arrayBuffer();
            const b64 = bytesToBase64(new Uint8Array(sliceBuf));
            await this.publishChunkReliable(
              { type: 'file-chunk', target: p.id, id: transferId, seq, total: totalChunks, b64 },
              useHttpsFallback
            );
            await this.sleep(useHttpsFallback ? 40 : 12);
          }
          // Re-send file-done after retransmitting missing chunks
          this.publishSignal(
            { type: 'file-done', target: p.id, id: transferId, totalChunks, size: file.size },
            true,
            false
          );
        } else {
          // Re-ping file-done in case previous file-done packet was dropped
          this.publishSignal(
            { type: 'file-done', target: p.id, id: transferId, totalChunks, size: file.size },
            true,
            false
          );
        }
      }

      if (!retransmittedAny) {
        await this.waitForAckSignal(state, 1800);
        if (Array.from(state.peers.values()).every((ps) => ps.done)) return { ok: true };
      }
    }

    const finalStates = Array.from(state.peers.values());
    if (finalStates.every((ps) => ps.done || !ps.ackCapable)) {
      return { ok: true };
    }
    return { ok: false, error: 'Transfer incomplete — receiver did not receive all chunks. Tap Resend.' };
  }

  private startIncomingSession(meta: IncomingFileMeta, peerId: string, peerName: string): void {
    const existing = this.incomingSessions.get(meta.id);
    if (existing) {
      if (existing.idleTimer !== null) window.clearTimeout(existing.idleTimer);
    }
    const chunkSize = Number(meta.chunkSize) > 0 ? Number(meta.chunkSize) : MQTT_CHUNK_BYTES;
    const totalChunks =
      typeof meta.totalChunks === 'number' && meta.totalChunks >= 0
        ? meta.totalChunks
        : meta.size > 0
          ? Math.ceil(meta.size / chunkSize)
          : 0;

    const session: IncomingFileSession = {
      id: meta.id,
      peerId,
      expectedSize: Math.max(0, Number(meta.size) || 0),
      chunkSize,
      totalChunks,
      nextSeq: 0,
      receivedBytes: 0,
      receivedSeqs: new Set<number>(),
      pendingChunks: new Map<number, Uint8Array>(),
      chunksSinceAck: 0,
      doneReceived: false,
      finalized: false,
      isIndexed: typeof meta.totalChunks === 'number',
      idleTimer: null,
    };
    this.incomingSessions.set(meta.id, session);
    this.resetIncomingWatchdog(session);
    this.callbacks.onIncomingFileMeta(meta, peerId, peerName);

    // Send initial ACK so sender knows we speak reliable v2.3 protocol
    this.sendFileAck(session, false);
  }

  private resetIncomingWatchdog(session: IncomingFileSession): void {
    if (session.idleTimer !== null) window.clearTimeout(session.idleTimer);
    session.idleTimer = window.setTimeout(() => {
      if (session.finalized || this.destroyed) return;
      session.finalized = true;
      this.incomingSessions.delete(session.id);
      this.sendFileAck(session, false, undefined, 'Transfer timed out before all chunks arrived');
      this.callbacks.onIncomingFileFail?.(session.id, 'Transfer timed out — incomplete file discarded');
    }, INCOMING_IDLE_TIMEOUT_MS);
  }

  private handleIncomingChunk(transferId: string, bytes: Uint8Array, seq: number | null, total: number | null): void {
    const session = this.incomingSessions.get(transferId);
    if (!session) {
      // Legacy fallback without registered session
      this.callbacks.onIncomingFileChunk(transferId, bytes);
      return;
    }
    if (session.finalized) return;
    this.resetIncomingWatchdog(session);

    if (typeof total === 'number' && total > 0 && session.totalChunks === 0) {
      session.totalChunks = total;
    }

    if (seq === null || !Number.isFinite(seq) || seq < 0) {
      // Legacy unindexed sender
      session.receivedBytes += bytes.byteLength;
      this.callbacks.onIncomingFileChunk(transferId, bytes);
      return;
    }

    session.isIndexed = true;
    // Deduplicate strictly per-transfer by sequence index
    if (seq < session.nextSeq || session.receivedSeqs.has(seq)) {
      return;
    }
    session.receivedSeqs.add(seq);
    session.pendingChunks.set(seq, bytes);
    session.chunksSinceAck += 1;

    // Flush any contiguous in-order chunks to the consumer
    while (session.pendingChunks.has(session.nextSeq)) {
      const nextBytes = session.pendingChunks.get(session.nextSeq)!;
      session.pendingChunks.delete(session.nextSeq);
      session.receivedBytes += nextBytes.byteLength;
      session.nextSeq += 1;
      this.callbacks.onIncomingFileChunk(transferId, nextBytes);
    }

    if (session.doneReceived) {
      this.tryFinalizeOrRequestMissing(session);
    } else if (session.chunksSinceAck >= WINDOW_CHUNKS) {
      session.chunksSinceAck = 0;
      this.sendFileAck(session, false);
    }
  }

  private handleIncomingDone(transferId: string, totalChunks: number | null, expectedSize: number | null): void {
    const session = this.incomingSessions.get(transferId);
    if (!session) {
      this.callbacks.onIncomingFileDone(transferId);
      return;
    }
    if (session.finalized) return;
    if (typeof totalChunks === 'number' && totalChunks >= 0) {
      session.totalChunks = totalChunks;
    }
    if (typeof expectedSize === 'number' && expectedSize >= 0) {
      session.expectedSize = expectedSize;
    }
    session.doneReceived = true;
    this.resetIncomingWatchdog(session);
    this.tryFinalizeOrRequestMissing(session);
  }

  private tryFinalizeOrRequestMissing(session: IncomingFileSession): void {
    if (session.finalized) return;

    if (!session.isIndexed) {
      // Legacy unindexed sender: verify byte count before finalizing
      session.finalized = true;
      if (session.idleTimer !== null) window.clearTimeout(session.idleTimer);
      this.incomingSessions.delete(session.id);
      if (session.expectedSize > 0 && session.receivedBytes < session.expectedSize) {
        this.sendFileAck(session, false, undefined, 'Incomplete file received');
        this.callbacks.onIncomingFileFail?.(
          session.id,
          `Incomplete file (${session.receivedBytes}/${session.expectedSize} bytes)`
        );
      } else {
        this.sendFileAck(session, true);
        this.callbacks.onIncomingFileDone(session.id);
      }
      return;
    }

    const allSeqsReceived = session.nextSeq >= session.totalChunks && session.pendingChunks.size === 0;
    const sizeComplete = session.expectedSize <= 0 || session.receivedBytes >= session.expectedSize;

    if (allSeqsReceived && sizeComplete) {
      session.finalized = true;
      if (session.idleTimer !== null) window.clearTimeout(session.idleTimer);
      this.incomingSessions.delete(session.id);
      this.sendFileAck(session, true);
      this.callbacks.onIncomingFileDone(session.id);
      return;
    }

    // Request up to 64 missing chunk indices at a time
    const missing: number[] = [];
    for (let s = session.nextSeq; s < session.totalChunks && missing.length < 64; s++) {
      if (!session.receivedSeqs.has(s)) {
        missing.push(s);
      }
    }
    if (missing.length > 0) {
      this.sendFileAck(session, false, missing);
    }
  }

  private sendFileAck(
    session: IncomingFileSession,
    done: boolean,
    missing?: number[],
    error?: string
  ): void {
    this.publishSignal(
      {
        type: 'file-ack',
        target: session.peerId,
        id: session.id,
        ackSeq: session.nextSeq - 1,
        receivedBytes: session.receivedBytes,
        done,
        ...(missing && missing.length > 0 ? { missing } : {}),
        ...(error ? { error } : {}),
      },
      true,
      false
    );
  }

  private handleIncomingFileAck(peerId: string, msg: Record<string, unknown>): void {
    const id = typeof msg.id === 'string' ? msg.id : '';
    if (!id) return;
    const st = this.outgoingTransfers.get(id);
    if (!st) return;
    const ps = st.peers.get(peerId);
    if (!ps) return;
    ps.ackCapable = true;
    ps.lastUpdateAt = Date.now();
    if (typeof msg.ackSeq === 'number' && msg.ackSeq > ps.ackSeq) {
      ps.ackSeq = msg.ackSeq;
    }
    if (typeof msg.receivedBytes === 'number' && msg.receivedBytes > ps.receivedBytes) {
      ps.receivedBytes = msg.receivedBytes;
    }
    if (msg.done === true) {
      ps.done = true;
      ps.missing = [];
    }
    if (Array.isArray(msg.missing)) {
      const nums = msg.missing
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0);
      if (nums.length > 0) {
        ps.missing = Array.from(new Set([...ps.missing, ...nums]));
      }
    }
    if (typeof msg.error === 'string' && msg.error.trim()) {
      ps.error = msg.error.trim();
    }
    this.notifyAckWaiters(st);
  }

  private emitPeers(newlyDetected?: BridgePeer): void {
    this.callbacks.onPeersChange(Array.from(this.peers.values()), newlyDetected);
  }

  private emitBrokerCount(): void {
    const openMqtt = this.brokers.filter((b) => b.ready).length;
    this.callbacks.onBrokerStatusChange?.(openMqtt + (this.ntfyReady ? 1 : 0));
  }

  private markSeen(mid: string): boolean {
    if (!mid) return false;
    if (this.seenMsgIds.has(mid)) return true;
    this.seenMsgIds.add(mid);
    this.seenMsgQueue.push(mid);
    if (this.seenMsgQueue.length > 600) {
      const old = this.seenMsgQueue.shift();
      if (old) this.seenMsgIds.delete(old);
    }
    return false;
  }

  private connectBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(`lanbridge-room-${this.roomId}`);
    this.bc = bc;
    bc.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.from === this.clientId) return;
      if (msg.target && msg.target !== this.clientId) return;

      if (msg.type === 'hello' || msg.type === 'hello-ack') {
        const existed = this.peers.has(msg.from);
        const peer: BridgePeer = {
          id: msg.from,
          name: msg.name || 'Browser Tab',
          platform: msg.platform || 'Browser',
          transport: 'local',
          joinedAt: existed ? this.peers.get(msg.from)!.joinedAt : Date.now(),
          lastSeen: Date.now(),
        };
        this.peers.set(msg.from, peer);
        if (msg.type === 'hello') {
          bc.postMessage({
            type: 'hello-ack',
            from: this.clientId,
            target: msg.from,
            name: this.localName,
            platform: this.localPlatform,
          });
        }
        this.emitPeers(existed ? undefined : peer);
      } else if (msg.type === 'leave') {
        this.peers.delete(msg.from);
        this.emitPeers();
      } else if (msg.type === 'file-meta') {
        const p = this.peers.get(msg.from);
        this.callbacks.onIncomingFileMeta(msg.meta, msg.from, p?.name || 'Browser Tab');
      } else if (msg.type === 'file-chunk') {
        const bytes = msg.chunk instanceof Uint8Array ? msg.chunk : new Uint8Array(msg.chunk);
        this.callbacks.onIncomingFileChunk(msg.id, bytes);
      } else if (msg.type === 'file-done') {
        this.callbacks.onIncomingFileDone(msg.id);
      } else if (msg.type === 'file-cancel' && typeof msg.id === 'string') {
        this.handleRemoteFileCancel(msg.id, typeof msg.reason === 'string' ? msg.reason : 'Cancelled by peer');
      } else if (msg.type === 'chat-msg' && typeof msg.text === 'string') {
        const p = this.peers.get(msg.from);
        this.callbacks.onIncomingMessage?.(
          {
            id: String(msg.id || `msg-${Date.now()}`),
            text: msg.text,
            senderName: msg.senderName || p?.name,
            attachedFiles: Array.isArray(msg.attachedFiles) ? msg.attachedFiles : undefined,
            timestamp: Number(msg.timestamp) || Date.now(),
            replyToSender: typeof msg.replyToSender === 'string' ? msg.replyToSender : undefined,
            replyToText: typeof msg.replyToText === 'string' ? msg.replyToText : undefined,
            forwarded: msg.forwarded === true,
          },
          msg.from,
          p?.name || 'Browser Tab'
        );
      }
    };

    bc.postMessage({
      type: 'hello',
      from: this.clientId,
      name: this.localName,
      platform: this.localPlatform,
    });
  }

  private connectNtfySse(): void {
    if (this.destroyed || typeof EventSource === 'undefined') return;
    if (this.ntfySource) {
      try {
        this.ntfySource.close();
      } catch {
        // ignore
      }
      this.ntfySource = null;
    }
    this.ntfyReady = false;

    try {
      // ?since=60s immediately replays recent Android hello packets so neither side waits!
      const es = new EventSource(`https://ntfy.sh/${this.ntfyTopic}/sse?since=60s`);
      this.ntfySource = es;

      es.onopen = () => {
        if (this.destroyed || this.ntfySource !== es) return;
        this.ntfyReady = true;
        this.emitBrokerCount();
        this.announceHello();
        window.setTimeout(() => {
          if (!this.destroyed) this.announceHello();
        }, 1200);
      };

      es.onmessage = (ev) => {
        if (this.destroyed || this.ntfySource !== es) return;
        try {
          const envelope = JSON.parse(String(ev.data || '')) as { event?: string; message?: string };
          if (envelope.event === 'message' && typeof envelope.message === 'string') {
            this.handleSignalPayload(envelope.message);
          }
        } catch {
          // ignore keepalive frames
        }
      };

      es.onerror = () => {
        if (this.ntfySource !== es) return;
        this.ntfyReady = false;
        this.emitBrokerCount();
      };
    } catch {
      this.ntfyReady = false;
    }
  }

  private connectMqttBrokers(): void {
    this.brokers = MQTT_BROKERS.map((spec) => ({
      spec,
      ws: null,
      ready: false,
      buffer: new Uint8Array(0),
      reconnectTimer: null,
      pingTimer: null,
    }));
    for (const broker of this.brokers) {
      this.openBroker(broker);
    }
  }

  private openBroker(broker: BrokerLink): void {
    if (this.destroyed) return;
    if (broker.reconnectTimer !== null) {
      window.clearTimeout(broker.reconnectTimer);
      broker.reconnectTimer = null;
    }
    if (broker.pingTimer !== null) {
      window.clearInterval(broker.pingTimer);
      broker.pingTimer = null;
    }
    try {
      broker.ws?.close();
    } catch {
      // ignore
    }
    broker.ready = false;
    broker.buffer = new Uint8Array(0);

    try {
      const ws = new WebSocket(broker.spec.url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      broker.ws = ws;

      ws.onopen = () => {
        if (this.destroyed || broker.ws !== ws) return;
        const cid = `lb-${this.clientId.slice(-10)}-${Math.random().toString(36).slice(2, 6)}`;
        ws.send(buildMqttConnect(cid, broker.spec.username, broker.spec.password));
      };

      ws.onmessage = (ev) => {
        if (this.destroyed || broker.ws !== ws) return;
        const incoming = new Uint8Array(ev.data as ArrayBuffer);
        broker.buffer = concatBytes([broker.buffer, incoming]);
        broker.buffer = this.parseMqttBuffer(broker, broker.buffer);
      };

      ws.onclose = () => {
        if (broker.ws !== ws) return;
        broker.ready = false;
        if (broker.pingTimer !== null) {
          window.clearInterval(broker.pingTimer);
          broker.pingTimer = null;
        }
        this.emitBrokerCount();
        if (!this.destroyed) {
          broker.reconnectTimer = window.setTimeout(() => this.openBroker(broker), 2500);
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    } catch {
      if (!this.destroyed) {
        broker.reconnectTimer = window.setTimeout(() => this.openBroker(broker), 3000);
      }
    }
  }

  private parseMqttBuffer(broker: BrokerLink, buf: Uint8Array): Uint8Array {
    let off = 0;
    while (off < buf.length) {
      if (off + 2 > buf.length) break;
      const type = buf[off] >> 4;
      const flags = buf[off] & 0x0f;
      let mult = 1;
      let len = 0;
      let idx = off + 1;
      let b = 0;
      let incomplete = false;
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

      const end = idx + len;
      if (type === 2) {
        // CONNACK -> verify RC == 0, then subscribe
        const rc = idx + 1 < end ? buf[idx + 1] : 1;
        if (rc !== 0) {
          try {
            broker.ws?.close();
          } catch {
            // ignore
          }
          return new Uint8Array(0);
        }
        if (broker.ws?.readyState === WebSocket.OPEN) {
          broker.ws.send(buildMqttSubscribe(1, this.topic));
          broker.ws.send(buildMqttSubscribe(2, `${this.topic}/p/+`));
          broker.pingTimer = window.setInterval(() => {
            if (broker.ws?.readyState === WebSocket.OPEN) {
              broker.ws.send(new Uint8Array([0xc0, 0x00]));
            }
          }, 22000);
        }
      } else if (type === 9) {
        // SUBACK -> subscription live, burst hello immediately!
        if (!broker.ready) {
          broker.ready = true;
          this.emitBrokerCount();
          this.announceHello();
          window.setTimeout(() => {
            if (!this.destroyed && this.peers.size === 0) this.announceHello();
          }, 1200);
          window.setTimeout(() => {
            if (!this.destroyed && this.peers.size === 0) this.announceHello();
          }, 3200);
        }
      } else if (type === 3) {
        // PUBLISH
        const tLen = (buf[idx] << 8) | buf[idx + 1];
        let pStart = idx + 2 + tLen;
        const qos = (flags >> 1) & 3;
        if (qos > 0) pStart += 2;
        if (pStart <= end) {
          const payloadText = textDecoder.decode(buf.subarray(pStart, end));
          this.handleSignalPayload(payloadText);
        }
      }
      off = end;
    }
    return buf.subarray(off);
  }

  private clearRetainedPresence(): void {
    const clearPacket = buildMqttPublish(`${this.topic}/p/${this.clientId}`, '', true);
    for (const broker of this.brokers) {
      if (broker.ready && broker.ws?.readyState === WebSocket.OPEN) {
        try {
          broker.ws.send(clearPacket);
        } catch {
          // ignore
        }
      }
    }
  }

  private publishSignal(
    body: Record<string, unknown>,
    includeNtfy = true,
    retainPresence = false
  ): void {
    const packet = JSON.stringify({
      ...body,
      from: this.clientId,
      mid: `${this.clientId.slice(-5)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    });
    const encoded = buildMqttPublish(this.topic, packet, false);
    const retainedEncoded = retainPresence
      ? buildMqttPublish(`${this.topic}/p/${this.clientId}`, packet, true)
      : null;
    for (const broker of this.brokers) {
      if (broker.ready && broker.ws?.readyState === WebSocket.OPEN) {
        try {
          broker.ws.send(encoded);
          if (retainedEncoded) broker.ws.send(retainedEncoded);
        } catch {
          // ignore
        }
      }
    }
    // Simple CORS POST to ntfy.sh (NO custom headers -> zero preflight, works over port 443)
    if (includeNtfy && textEncoder.encode(packet).byteLength <= 3800) {
      fetch(`https://ntfy.sh/${this.ntfyTopic}`, {
        method: 'POST',
        body: packet,
      }).catch(() => {});
    }
  }

  private announceHello(targetId?: string): void {
    const now = Date.now();
    let sendNtfy = Boolean(targetId);
    if (!targetId && now - this.lastNtfyHelloAt >= 4000) {
      this.lastNtfyHelloAt = now;
      sendNtfy = true;
    }
    const rel = this.latestReleaseInfo;
    this.publishSignal(
      {
        type: targetId ? 'hello-ack' : 'hello',
        target: targetId || null,
        name: this.localName,
        platform: this.localPlatform,
        deviceKey: this.clientId,
        ...(rel
          ? {
              latestVersionCode: rel.versionCode,
              latestVersionName: rel.versionName,
              apkUrl: rel.apkUrl,
              githubRepo: rel.githubRepo,
            }
          : {}),
      },
      sendNtfy,
      !targetId
    );
    if (this.bc) {
      try {
        this.bc.postMessage({
          type: targetId ? 'hello-ack' : 'hello',
          from: this.clientId,
          target: targetId || null,
          name: this.localName,
          platform: this.localPlatform,
          deviceKey: this.clientId,
        });
      } catch {
        // ignore
      }
    }
  }

  private handleSignalPayload(rawText: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!msg || typeof msg.from !== 'string' || msg.from === this.clientId) return;
    if (msg.target && msg.target !== this.clientId) return;

    const peerId = msg.from;
    const msgType = String(msg.type || '');

    // Do NOT run fixed-size seenMsgIds cache on file-chunk / file-ack (large files have >1000 chunks
    // and chunks are deduplicated per-transfer strictly by seq index!).
    if (msgType !== 'file-chunk' && msgType !== 'file-ack') {
      if (typeof msg.mid === 'string' && this.markSeen(msg.mid)) return;
    }

    if (msgType === 'hello' || msgType === 'hello-ack') {
      const prev = this.peers.get(peerId);
      const resolvedName =
        (typeof msg.name === 'string' && msg.name.trim()) || prev?.name || `Device ${peerId.slice(-5)}`;
      const resolvedPlatform =
        (typeof msg.platform === 'string' && msg.platform.trim()) || prev?.platform || 'Device';
      const incomingKey =
        typeof msg.deviceKey === 'string' && msg.deviceKey.trim()
          ? msg.deviceKey.trim()
          : prev?.deviceKey;
      const incomingVersionCode = msg.versionCode ? Number(msg.versionCode) : prev?.versionCode ?? null;

      // Deduplicate phone after app update/restart
      let replacedExisting = false;
      let ignoreStaleOldReplay = false;
      this.peers.forEach((existingPeer, existingId) => {
        if (existingId === peerId) return;
        const sameKey = Boolean(incomingKey && existingPeer.deviceKey && existingPeer.deviceKey === incomingKey);
        const sameIdentity =
          existingPeer.name.trim().toLowerCase() === resolvedName.toLowerCase() &&
          existingPeer.platform.trim().toLowerCase() === resolvedPlatform.toLowerCase();
        if (sameKey || sameIdentity) {
          if (
            existingPeer.versionCode &&
            incomingVersionCode &&
            incomingVersionCode < existingPeer.versionCode
          ) {
            ignoreStaleOldReplay = true;
            return;
          }
          this.peers.delete(existingId);
          this.closeRtcSession(existingId);
          replacedExisting = true;
        }
      });
      if (ignoreStaleOldReplay) return;

      const isNew = !prev && !replacedExisting;
      const rtc = this.rtcSessions.get(peerId);
      const transport: BridgePeer['transport'] = rtc?.dc?.readyState === 'open' ? 'p2p' : 'relay';
      const updated: BridgePeer = {
        id: peerId,
        deviceKey: incomingKey,
        name: resolvedName,
        platform: resolvedPlatform,
        transport,
        versionCode: incomingVersionCode,
        versionName: msg.versionName ? String(msg.versionName) : prev?.versionName ?? null,
        updatePushed: Boolean(prev?.updatePushed),
        joinedAt: prev?.joinedAt ?? Date.now(),
        lastSeen: Date.now(),
      };
      this.peers.set(peerId, updated);
      this.emitPeers(isNew ? updated : undefined);

      if (msgType === 'hello') {
        this.announceHello(peerId);
      }

      // Deterministic WebRTC initiator avoids SDP glare
      if (this.clientId < peerId) {
        const existing = this.rtcSessions.get(peerId);
        if (
          !existing ||
          existing.pc.connectionState === 'failed' ||
          existing.pc.connectionState === 'closed'
        ) {
          this.initiateWebRtc(peerId);
        }
      }
      return;
    }

    if (msgType === 'leave') {
      this.peers.delete(peerId);
      this.closeRtcSession(peerId);
      this.emitPeers();
      return;
    }

    if (msgType === 'rtc-offer' && msg.sdp) {
      this.handleRtcOffer(peerId, msg.sdp as RTCSessionDescriptionInit);
      return;
    }

    if (msgType === 'rtc-answer' && msg.sdp) {
      this.handleRtcAnswer(peerId, msg.sdp as RTCSessionDescriptionInit);
      return;
    }

    if (msgType === 'rtc-ice' && msg.candidate) {
      this.handleRtcIce(peerId, msg.candidate as RTCIceCandidateInit);
      return;
    }

    if (msgType === 'file-meta' && msg.meta) {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      this.startIncomingSession(msg.meta as IncomingFileMeta, peerId, peer?.name || 'Connected Device');
      return;
    }

    if (msgType === 'file-chunk' && typeof msg.id === 'string' && typeof msg.b64 === 'string') {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      const seq = typeof msg.seq === 'number' ? msg.seq : null;
      const total = typeof msg.total === 'number' ? msg.total : null;
      this.handleIncomingChunk(msg.id, base64ToBytes(msg.b64), seq, total);
      return;
    }

    if (msgType === 'file-done' && typeof msg.id === 'string') {
      const total = typeof msg.totalChunks === 'number' ? msg.totalChunks : null;
      const expectedSize = typeof msg.size === 'number' ? msg.size : null;
      this.handleIncomingDone(msg.id, total, expectedSize);
      return;
    }

    if (msgType === 'file-ack') {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      this.handleIncomingFileAck(peerId, msg);
      return;
    }

    if (msgType === 'file-cancel' && typeof msg.id === 'string') {
      this.handleRemoteFileCancel(msg.id, typeof msg.reason === 'string' ? msg.reason : 'Cancelled by peer');
      return;
    }

    if (msgType === 'chat-msg' && typeof msg.text === 'string') {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      this.callbacks.onIncomingMessage?.(
        {
          id: typeof msg.id === 'string' ? msg.id : `msg-${Date.now()}`,
          text: msg.text,
          senderName: typeof msg.senderName === 'string' ? msg.senderName : peer?.name,
          attachedFiles: Array.isArray(msg.attachedFiles) ? (msg.attachedFiles as string[]) : undefined,
          timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
          replyToSender: typeof msg.replyToSender === 'string' ? msg.replyToSender : undefined,
          replyToText: typeof msg.replyToText === 'string' ? msg.replyToText : undefined,
          forwarded: msg.forwarded === true,
        },
        peerId,
        peer?.name || 'Connected Device'
      );
      return;
    }

    if (msgType === 'app-update' && msg.payload) {
      this.callbacks.onAppUpdatePush?.(
        msg.payload as { versionCode: number; versionName: string; apkUrl: string }
      );
    }
  }

  private handleRemoteFileCancel(transferId: string, reason: string): void {
    this.cancelledTransfers.add(transferId);
    const outState = this.outgoingTransfers.get(transferId);
    if (outState) {
      for (const ps of outState.peers.values()) {
        ps.error = reason;
      }
      this.notifyAckWaiters(outState);
    }
    const inSession = this.incomingSessions.get(transferId);
    if (inSession) {
      inSession.finalized = true;
      if (inSession.idleTimer !== null) window.clearTimeout(inSession.idleTimer);
      this.incomingSessions.delete(transferId);
    }
    this.callbacks.onIncomingFileFail?.(transferId, reason);
  }

  private createRtcSession(peerId: string): RtcSession {
    this.closeRtcSession(peerId);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const session: RtcSession = { pc, dc: null, pendingIce: [], remoteSet: false };
    this.rtcSessions.set(peerId, session);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !this.destroyed) {
        this.publishSignal({
          type: 'rtc-ice',
          target: peerId,
          candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        const peer = this.peers.get(peerId);
        if (peer && peer.transport === 'p2p') {
          peer.transport = 'relay';
          this.emitPeers();
        }
      }
    };

    return session;
  }

  private wireDataChannel(peerId: string, session: RtcSession, dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer';
    session.dc = dc;

    dc.onopen = () => {
      const peer = this.peers.get(peerId);
      if (peer) {
        peer.transport = 'p2p';
        peer.lastSeen = Date.now();
        this.emitPeers();
      }
    };

    dc.onclose = () => {
      const peer = this.peers.get(peerId);
      if (peer && peer.transport === 'p2p') {
        peer.transport = 'relay';
        this.emitPeers();
      }
    };

    dc.onmessage = (ev) => {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();

      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.t === 'file-meta' && msg.meta) {
            this.callbacks.onIncomingFileMeta(msg.meta, peerId, peer?.name || 'Connected Device');
          } else if (msg.t === 'file-done' && msg.id) {
            this.callbacks.onIncomingFileDone(String(msg.id));
          } else if (msg.t === 'file-cancel' && msg.id) {
            this.handleRemoteFileCancel(String(msg.id), typeof msg.reason === 'string' ? msg.reason : 'Cancelled by peer');
          } else if (msg.t === 'chat-msg' && typeof msg.text === 'string') {
            this.callbacks.onIncomingMessage?.(
              {
                id: String(msg.id || `msg-${Date.now()}`),
                text: msg.text,
                senderName: typeof msg.senderName === 'string' ? msg.senderName : peer?.name,
                attachedFiles: Array.isArray(msg.attachedFiles) ? msg.attachedFiles : undefined,
                timestamp: Number(msg.timestamp) || Date.now(),
                replyToSender: typeof msg.replyToSender === 'string' ? msg.replyToSender : undefined,
                replyToText: typeof msg.replyToText === 'string' ? msg.replyToText : undefined,
                forwarded: msg.forwarded === true,
              },
              peerId,
              peer?.name || 'Connected Device'
            );
          } else if (msg.t === 'app-update' && msg.apkUrl) {
            this.callbacks.onAppUpdatePush?.({
              versionCode: Number(msg.versionCode || 0),
              versionName: String(msg.versionName || ''),
              apkUrl: String(msg.apkUrl),
            });
          }
        } catch {
          // ignore malformed control JSON
        }
      } else if (ev.data instanceof ArrayBuffer) {
        const unpacked = unpackBinaryChunk(ev.data);
        if (unpacked) {
          this.callbacks.onIncomingFileChunk(unpacked.id, unpacked.chunk);
        }
      }
    };
  }

  private async initiateWebRtc(peerId: string): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      const session = this.createRtcSession(peerId);
      const dc = session.pc.createDataChannel('lanbridge', { ordered: true });
      this.wireDataChannel(peerId, session, dc);
      const offer = await session.pc.createOffer();
      await session.pc.setLocalDescription(offer);
      this.publishSignal({
        type: 'rtc-offer',
        target: peerId,
        sdp: { type: offer.type, sdp: offer.sdp },
      });
    } catch {
      // Relay transport continues seamlessly if WebRTC fails
    }
  }

  private async handleRtcOffer(peerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      const session = this.createRtcSession(peerId);
      session.pc.ondatachannel = (ev) => {
        this.wireDataChannel(peerId, session, ev.channel);
      };
      await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      session.remoteSet = true;
      for (const c of session.pendingIce.splice(0)) {
        await session.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      const answer = await session.pc.createAnswer();
      await session.pc.setLocalDescription(answer);
      this.publishSignal({
        type: 'rtc-answer',
        target: peerId,
        sdp: { type: answer.type, sdp: answer.sdp },
      });
    } catch {
      // Relay fallback remains active
    }
  }

  private async handleRtcAnswer(peerId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const session = this.rtcSessions.get(peerId);
    if (!session || session.pc.signalingState !== 'have-local-offer') return;
    try {
      await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      session.remoteSet = true;
      for (const c of session.pendingIce.splice(0)) {
        await session.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  private async handleRtcIce(peerId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const session = this.rtcSessions.get(peerId);
    if (!session) return;
    if (!session.remoteSet) {
      session.pendingIce.push(candidate);
      return;
    }
    await session.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  private closeRtcSession(peerId: string): void {
    const session = this.rtcSessions.get(peerId);
    if (!session) return;
    this.rtcSessions.delete(peerId);
    try {
      session.dc?.close();
    } catch {
      // ignore
    }
    try {
      session.pc.close();
    } catch {
      // ignore
    }
  }
}
