/**
 * LANBridge Multi-Channel P2P Engine (Cloudflare Workers DO + 4 Public Relays):
 * - Optional Cloudflare Workers Durable Objects WebSocket Relay (wss://<worker>/ws?room=<ROOM>) -> lowest latency & instant presence replay
 * - Plain HTTPS SSE Relay (https://ntfy.sh/lanbridge-v2-<ROOM>/sse?since=60s) -> Port 443 with 60s instant replay!
 * - Zero-dependency MQTT 3.1.1 over WSS (3 public brokers: shiftr.io:443, emqx:8084, hivemq:8884)
 * - Automatic Native WebRTC P2P upgrade (RTCPeerConnection + RTCDataChannel binary streaming)
 * - Seamless WebSocket / MQTT / HTTPS relay fallback if NAT/firewall blocks UDP WebRTC
 * - Same-origin BroadcastChannel for instant local browser tab testing
 */

export function normalizeCloudflareRelayUrl(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  let url = trimmed;
  if (/^https:\/\//i.test(url)) {
    url = 'wss://' + url.slice(8);
  } else if (/^http:\/\//i.test(url)) {
    url = 'ws://' + url.slice(7);
  } else if (!/^wss?:\/\//i.test(url)) {
    url = 'wss://' + url;
  }
  url = url.split('#')[0].split('?')[0].replace(/\/+$/, '');
  if (!/\/ws$/i.test(url) && !/\/api\/ws$/i.test(url)) {
    url = url + '/ws';
  }
  return url;
}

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
}

export interface IncomingChatMessage {
  id: string;
  text: string;
  senderName?: string;
  attachedFiles?: string[];
  timestamp?: number;
}

export interface TransportCallbacks {
  onPeersChange: (peers: BridgePeer[], newlyDetectedPeer?: BridgePeer) => void;
  onBrokerStatusChange?: (connectedBrokers: number) => void;
  onIncomingFileMeta: (meta: IncomingFileMeta, peerId: string, peerName: string) => void;
  onIncomingFileChunk: (transferId: string, chunk: Uint8Array) => void;
  onIncomingFileDone: (transferId: string) => void;
  onIncomingMessage?: (msg: IncomingChatMessage, peerId: string, peerName: string) => void;
  onAppUpdatePush?: (payload: { versionCode: number; versionName: string; apkUrl: string }) => void;
  onPeerGithubRepo?: (repo: string) => void;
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
  private cfRelayUrl: string | null = null;
  private cfWs: WebSocket | null = null;
  private cfReady = false;
  private cfPingTimer: number | null = null;
  private cfReconnectTimer: number | null = null;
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

  constructor(
    roomId: string,
    localName: string,
    localPlatform: string,
    callbacks: TransportCallbacks,
    cloudflareRelayUrl?: string | null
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
    this.cfRelayUrl = normalizeCloudflareRelayUrl(cloudflareRelayUrl);

    this.connectBroadcastChannel();
    if (this.cfRelayUrl) {
      this.openCloudflareRelay();
    }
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

  public setCloudflareRelayUrl(rawUrl: string | null): void {
    const normalized = normalizeCloudflareRelayUrl(rawUrl);
    if (normalized === this.cfRelayUrl) return;
    this.cfRelayUrl = normalized;
    this.closeCloudflareRelay();
    if (!this.destroyed && this.cfRelayUrl) {
      this.openCloudflareRelay();
    } else {
      this.emitBrokerCount();
    }
  }

  public isCloudflareRelayReady(): boolean {
    return this.cfReady;
  }

  public reconnectNow(): void {
    if (this.destroyed) return;
    if (this.cfRelayUrl && !this.cfReady && (!this.cfWs || this.cfWs.readyState >= WebSocket.CLOSING)) {
      this.openCloudflareRelay();
    }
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
    attachedFiles: string[] = []
  ): { id: string; timestamp: number } | null {
    const cleaned = text.trim();
    if (!cleaned) return null;
    const targets = targetPeerId
      ? ([this.peers.get(targetPeerId)].filter(Boolean) as BridgePeer[])
      : Array.from(this.peers.values());
    if (targets.length === 0) return null;

    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const timestamp = Date.now();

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
          },
          true,
          false
        );
      }
    }
    return { id, timestamp };
  }

  public async sendFile(
    file: File,
    transferId: string,
    targetPeerId: string | null,
    onProgress: (progressPct: number, speedMbps: number) => void,
    caption?: string
  ): Promise<{ finalSpeedMbps: number }> {
    const targets = targetPeerId
      ? ([this.peers.get(targetPeerId)].filter(Boolean) as BridgePeer[])
      : Array.from(this.peers.values());

    if (targets.length === 0) {
      return { finalSpeedMbps: 0 };
    }

    const meta: IncomingFileMeta = {
      id: transferId,
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      senderName: this.localName,
      caption: caption?.trim() || undefined,
    };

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
      this.publishSignal({ type: 'file-meta', target: p.id, meta });
    }

    // 2. Stream chunks (64 KB P2P/local, 48 KB CF Worker WS, 24 KB MQTT, 2 KB emergency HTTPS fallback)
    const hasWsRelay = this.cfReady || this.brokers.some((b) => b.ready);
    const useHttpsChunkFallback = relayTargets.length > 0 && !hasWsRelay;
    const chunkSize = useHttpsChunkFallback
      ? 2048
      : this.cfReady && relayTargets.length > 0
        ? 48 * 1024
        : relayTargets.length > 0
          ? 24 * 1024
          : 64 * 1024;
    const startedAt = performance.now();
    let offset = 0;
    let latestSpeed = 0;

    while (offset < file.size) {
      const sliceBuf = await file.slice(offset, offset + chunkSize).arrayBuffer();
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
            chunk: chunkBytes,
          });
        }
      }

      if (relayTargets.length > 0) {
        const b64 = bytesToBase64(chunkBytes);
        for (const p of relayTargets) {
          this.publishSignal(
            { type: 'file-chunk', target: p.id, id: transferId, b64 },
            useHttpsChunkFallback
          );
        }
        // Smooth pacing over relay (faster over dedicated Cloudflare Worker DO)
        await new Promise((r) => setTimeout(r, useHttpsChunkFallback ? 45 : this.cfReady ? 8 : 18));
      }

      offset += chunkBytes.byteLength;
      const elapsedSec = Math.max((performance.now() - startedAt) / 1000, 0.05);
      latestSpeed = offset / (1024 * 1024) / elapsedSec;
      const pct = file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;
      onProgress(pct, latestSpeed);
    }

    // 3. Send completion marker
    for (const p of p2pTargets) {
      const dc = this.rtcSessions.get(p.id)?.dc;
      if (dc?.readyState === 'open') {
        await this.waitForDcDrain(dc);
        dc.send(JSON.stringify({ t: 'file-done', id: transferId }));
      }
    }
    for (const p of localTargets) {
      this.bc?.postMessage({ type: 'file-done', from: this.clientId, target: p.id, id: transferId });
    }
    for (const p of relayTargets) {
      this.publishSignal({ type: 'file-done', target: p.id, id: transferId });
    }

    return { finalSpeedMbps: latestSpeed };
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    if (this.pruneTimer !== null) window.clearInterval(this.pruneTimer);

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

    this.closeCloudflareRelay();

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

  private emitPeers(newlyDetected?: BridgePeer): void {
    this.callbacks.onPeersChange(Array.from(this.peers.values()), newlyDetected);
  }

  private emitBrokerCount(): void {
    const openMqtt = this.brokers.filter((b) => b.ready).length;
    this.callbacks.onBrokerStatusChange?.(openMqtt + (this.ntfyReady ? 1 : 0) + (this.cfReady ? 1 : 0));
  }

  private closeCloudflareRelay(): void {
    if (this.cfReconnectTimer !== null) {
      window.clearTimeout(this.cfReconnectTimer);
      this.cfReconnectTimer = null;
    }
    if (this.cfPingTimer !== null) {
      window.clearInterval(this.cfPingTimer);
      this.cfPingTimer = null;
    }
    try {
      this.cfWs?.close();
    } catch {
      // ignore
    }
    this.cfWs = null;
    this.cfReady = false;
  }

  private openCloudflareRelay(): void {
    if (this.destroyed || !this.cfRelayUrl) return;
    this.closeCloudflareRelay();
    try {
      const sep = this.cfRelayUrl.includes('?') ? '&' : '?';
      const ws = new WebSocket(`${this.cfRelayUrl}${sep}room=${encodeURIComponent(this.roomId)}`);
      this.cfWs = ws;

      ws.onopen = () => {
        if (this.destroyed || this.cfWs !== ws) return;
        this.cfReady = true;
        this.emitBrokerCount();
        this.announceHello();
        window.setTimeout(() => {
          if (!this.destroyed && this.peers.size === 0) this.announceHello();
        }, 1200);
        this.cfPingTimer = window.setInterval(() => {
          if (this.cfWs === ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send('ping');
            } catch {
              // ignore
            }
          }
        }, 20000);
      };

      ws.onmessage = (ev) => {
        if (this.destroyed || this.cfWs !== ws) return;
        if (typeof ev.data === 'string') {
          if (ev.data === 'pong') return;
          this.handleSignalPayload(ev.data);
        }
      };

      ws.onclose = () => {
        if (this.cfWs !== ws) return;
        this.cfReady = false;
        if (this.cfPingTimer !== null) {
          window.clearInterval(this.cfPingTimer);
          this.cfPingTimer = null;
        }
        this.emitBrokerCount();
        if (!this.destroyed && this.cfRelayUrl) {
          this.cfReconnectTimer = window.setTimeout(() => this.openCloudflareRelay(), 2000);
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
      if (!this.destroyed && this.cfRelayUrl) {
        this.cfReconnectTimer = window.setTimeout(() => this.openCloudflareRelay(), 2500);
      }
    }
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
      } else if (msg.type === 'chat-msg' && typeof msg.text === 'string') {
        const p = this.peers.get(msg.from);
        this.callbacks.onIncomingMessage?.(
          {
            id: String(msg.id || `msg-${Date.now()}`),
            text: msg.text,
            senderName: msg.senderName || p?.name,
            attachedFiles: Array.isArray(msg.attachedFiles) ? msg.attachedFiles : undefined,
            timestamp: Number(msg.timestamp) || Date.now(),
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
    if (this.cfReady && this.cfWs?.readyState === WebSocket.OPEN) {
      try {
        this.cfWs.send(packet);
      } catch {
        // ignore
      }
    }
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
    if (typeof msg.mid === 'string' && this.markSeen(msg.mid)) return;

    const peerId = msg.from;
    const msgType = String(msg.type || '');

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
      if (typeof msg.githubRepo === 'string' && msg.githubRepo.includes('/')) {
        this.callbacks.onPeerGithubRepo?.(msg.githubRepo.trim());
      }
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
      this.callbacks.onIncomingFileMeta(msg.meta as IncomingFileMeta, peerId, peer?.name || 'Connected Device');
      return;
    }

    if (msgType === 'file-chunk' && typeof msg.id === 'string' && typeof msg.b64 === 'string') {
      const peer = this.peers.get(peerId);
      if (peer) peer.lastSeen = Date.now();
      this.callbacks.onIncomingFileChunk(msg.id, base64ToBytes(msg.b64));
      return;
    }

    if (msgType === 'file-done' && typeof msg.id === 'string') {
      this.callbacks.onIncomingFileDone(msg.id);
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
          } else if (msg.t === 'chat-msg' && typeof msg.text === 'string') {
            this.callbacks.onIncomingMessage?.(
              {
                id: String(msg.id || `msg-${Date.now()}`),
                text: msg.text,
                senderName: typeof msg.senderName === 'string' ? msg.senderName : peer?.name,
                attachedFiles: Array.isArray(msg.attachedFiles) ? msg.attachedFiles : undefined,
                timestamp: Number(msg.timestamp) || Date.now(),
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
