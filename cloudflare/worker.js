/**
 * LANBridge Cloudflare Workers + Durable Objects Real-Time Relay & Static Portal
 *
 * Features:
 * - Serves the full installable PC PWA (/docs) via Cloudflare Workers Static Assets
 * - Port 443 WebSocket relay (/ws?room=XXXXXXXX) powered by Hibernatable Durable Objects
 * - Instant room presence replay: new PC/Android peers receive active room peers immediately on connect
 * - Supports targeted & broadcast JSON signaling, real-time messages, and high-speed file chunks
 * - CORS-enabled /api/health endpoint for automatic detection by PC portal and Android app
 *
 * Deploy with: npx wrangler deploy
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Upgrade, Connection',
};

function sanitizeRoomId(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Health check used by PC web portal & Android app to auto-detect Cloudflare Worker relay
    if (path === '/api/health' || path === '/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'lanbridge-cloudflare-worker',
          relay: 'durable-objects-ws',
          wsPath: '/ws',
          timestamp: Date.now(),
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...CORS_HEADERS,
          },
        }
      );
    }

    // WebSocket room relay: wss://<worker>/ws?room=ROOMCODE (or /api/ws?room=ROOMCODE)
    if (path === '/ws' || path === '/api/ws') {
      const roomId = sanitizeRoomId(url.searchParams.get('room'));
      if (!roomId || roomId.length < 4) {
        return new Response(JSON.stringify({ ok: false, error: 'Missing or invalid room parameter' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        });
      }

      if (!env.ROOM_RELAY) {
        return new Response(JSON.stringify({ ok: false, error: 'ROOM_RELAY Durable Object not bound' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        });
      }

      const id = env.ROOM_RELAY.idFromName(roomId);
      const stub = env.ROOM_RELAY.get(id);
      return stub.fetch(request);
    }

    // Serve static PWA portal from ./docs via Workers Assets binding
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response(
      'LANBridge Cloudflare Worker Relay is running. Connect WebSockets to /ws?room=YOUR_ROOM',
      {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS_HEADERS },
      }
    );
  },
};

/**
 * Hibernatable Durable Object handling one LANBridge room.
 * Keeps active peer presence in socket attachments so hibernation wakes seamlessly with zero lost peers.
 */
export class RoomRelay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response(
        JSON.stringify({
          ok: true,
          connectedSockets: this.ctx.getWebSockets().length,
          hint: 'Upgrade to WebSocket to join this LANBridge room.',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        }
      );
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Use Hibernatable WebSocket API so 1-hour+ sessions consume zero idle CPU
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      clientId: null,
      deviceKey: null,
      lastHelloJson: null,
      connectedAt: Date.now(),
    });

    // Immediately replay all currently connected peers' latest hello packets to the newly joined peer
    const existingSockets = this.ctx.getWebSockets();
    for (const sock of existingSockets) {
      if (sock === server) continue;
      try {
        const meta = sock.deserializeAttachment();
        if (meta && meta.lastHelloJson) {
          server.send(meta.lastHelloJson);
        }
      } catch (_err) {
        // Ignore stale sockets
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    // Handle keep-alive ping text
    if (typeof message === 'string') {
      if (message === 'ping') {
        try {
          ws.send('pong');
        } catch (_err) {}
        return;
      }

      let parsed = null;
      try {
        parsed = JSON.parse(message);
      } catch (_err) {
        return;
      }
      if (!parsed || typeof parsed !== 'object') return;

      const fromId = typeof parsed.from === 'string' ? parsed.from : null;
      const targetId = typeof parsed.target === 'string' && parsed.target.trim() ? parsed.target.trim() : null;
      const msgType = String(parsed.type || '');

      // Track socket identity & latest hello payload for instant presence replay + deduplication
      if (fromId) {
        let meta = null;
        try {
          meta = ws.deserializeAttachment();
        } catch (_err) {}
        const updatedMeta = {
          clientId: fromId,
          deviceKey: typeof parsed.deviceKey === 'string' ? parsed.deviceKey : (meta && meta.deviceKey) || null,
          lastHelloJson:
            msgType === 'hello' || msgType === 'hello-ack'
              ? JSON.stringify({ ...parsed, type: 'hello', target: null })
              : (meta && meta.lastHelloJson) || null,
          connectedAt: (meta && meta.connectedAt) || Date.now(),
        };
        try {
          ws.serializeAttachment(updatedMeta);
        } catch (_err) {}
      }

      const sockets = this.ctx.getWebSockets();
      for (const peerSock of sockets) {
        if (peerSock === ws) continue;
        try {
          if (targetId) {
            const pMeta = peerSock.deserializeAttachment();
            // Send if socket matches target OR hasn't announced its clientId yet
            if (pMeta && pMeta.clientId && pMeta.clientId !== targetId) {
              continue;
            }
          }
          peerSock.send(message);
        } catch (_err) {
          try {
            peerSock.close(1011, 'Send failed');
          } catch (_e2) {}
        }
      }
      return;
    }

    // Binary pass-through (if future binary chunks are sent directly)
    const sockets = this.ctx.getWebSockets();
    for (const peerSock of sockets) {
      if (peerSock === ws) continue;
      try {
        peerSock.send(message);
      } catch (_err) {}
    }
  }

  async webSocketClose(ws) {
    this.notifyPeerLeave(ws);
  }

  async webSocketError(ws) {
    this.notifyPeerLeave(ws);
  }

  notifyPeerLeave(ws) {
    let meta = null;
    try {
      meta = ws.deserializeAttachment();
    } catch (_err) {}
    if (!meta || !meta.clientId) return;

    const leavePacket = JSON.stringify({
      type: 'leave',
      from: meta.clientId,
      mid: 'cf-leave-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    });

    const sockets = this.ctx.getWebSockets();
    for (const peerSock of sockets) {
      if (peerSock === ws) continue;
      try {
        peerSock.send(leavePacket);
      } catch (_err) {}
    }
  }
}
