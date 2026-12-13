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

    const envRepo = String((env && env.GITHUB_REPO) || '').trim();
    const validEnvRepo = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(envRepo) && envRepo !== 'lanbridge-dev/lanbridge-share'
      ? envRepo
      : '';

    // Health check used by PC web portal & Android app to auto-detect Cloudflare Worker relay & GitHub APK repo
    if (path === '/api/health' || path === '/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'lanbridge-cloudflare-worker',
          relay: 'durable-objects-ws',
          wsPath: '/ws',
          apkProxy: true,
          githubRepo: validEnvRepo || null,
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

    // GitHub Release metadata proxy: GET /api/release?repo=owner/repo (defaults to env.GITHUB_REPO)
    if (path === '/api/release') {
      const repo = String(url.searchParams.get('repo') || validEnvRepo).trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo === 'lanbridge-dev/lanbridge-share') {
        return new Response(JSON.stringify({ ok: false, error: 'Missing or invalid GitHub repo (set GITHUB_REPO or pass ?repo=owner/repo)' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        });
      }
      const proxyApkUrl = `${url.origin}/api/apk?repo=${encodeURIComponent(repo)}`;
      try {
        const directRes = await fetch(
          `https://github.com/${repo}/releases/latest/download/version.json`,
          {
            redirect: 'follow',
            headers: { 'User-Agent': 'LANBridge-Cloudflare-Worker/1.0', Accept: 'application/json' },
          }
        );
        if (directRes.ok) {
          const parsed = await directRes.json();
          return new Response(
            JSON.stringify({
              versionCode: Number(parsed.versionCode) || 0,
              versionName: String(parsed.versionName || ''),
              apkUrl: proxyApkUrl,
              directGitHubApkUrl:
                parsed.apkUrl || `https://github.com/${repo}/releases/latest/download/app-release.apk`,
              githubRepo: repo,
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'public, max-age=120',
                ...CORS_HEADERS,
              },
            }
          );
        }
        const apiRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
          headers: {
            'User-Agent': 'LANBridge-Cloudflare-Worker/1.0',
            Accept: 'application/vnd.github+json',
          },
        });
        if (!apiRes.ok) {
          return new Response(JSON.stringify({ ok: false, error: `Upstream HTTP ${apiRes.status}` }), {
            status: 502,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
          });
        }
        const data = await apiRes.json();
        const body = String(data.body || '');
        const match = body.match(/<!--\s*LANBRIDGE_VERSION:(\{.*?\})\s*-->/);
        let versionCode = -1;
        let versionName = String(data.name || '').replace(/^.*v/i, '').trim();
        if (match && match[1]) {
          try {
            const meta = JSON.parse(match[1]);
            if (Number(meta.versionCode) > 0) versionCode = Number(meta.versionCode);
            if (meta.versionName) versionName = String(meta.versionName);
          } catch (_e) {}
        }
        const apkAsset = Array.isArray(data.assets)
          ? data.assets.find((a) => a && typeof a.name === 'string' && a.name.endsWith('.apk'))
          : null;
        return new Response(
          JSON.stringify({
            versionCode,
            versionName: versionName || `1.${Math.max(1, versionCode)}.0`,
            apkUrl: proxyApkUrl,
            directGitHubApkUrl:
              (apkAsset && apkAsset.browser_download_url) ||
              `https://github.com/${repo}/releases/latest/download/app-release.apk`,
            githubRepo: repo,
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=120',
              ...CORS_HEADERS,
            },
          }
        );
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: String((err && err.message) || 'proxy error') }), {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        });
      }
    }

    // GitHub Actions APK download stream proxy: GET/HEAD /api/apk?repo=owner/repo or /download/app-release.apk
    if (path === '/api/apk' || path === '/download/app-release.apk') {
      const repo = String(url.searchParams.get('repo') || validEnvRepo).trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo === 'lanbridge-dev/lanbridge-share') {
        return new Response(
          JSON.stringify({ ok: false, error: 'Missing or invalid GitHub repo (set GITHUB_REPO or pass ?repo=owner/repo)' }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
          }
        );
      }
      try {
        const upstream = await fetch(
          `https://github.com/${repo}/releases/latest/download/app-release.apk`,
          {
            method: request.method === 'HEAD' ? 'HEAD' : 'GET',
            redirect: 'follow',
            headers: { 'User-Agent': 'LANBridge-Cloudflare-Worker/1.0' },
          }
        );
        if (!upstream.ok) {
          return new Response(JSON.stringify({ ok: false, error: `Upstream HTTP ${upstream.status}` }), {
            status: 502,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
          });
        }
        const headers = new Headers(CORS_HEADERS);
        headers.set('Content-Type', 'application/vnd.android.package-archive');
        headers.set('Content-Disposition', 'attachment; filename="LANBridge-app-release.apk"');
        headers.set('Cache-Control', 'no-store');
        const contentLen = upstream.headers.get('Content-Length');
        if (contentLen) headers.set('Content-Length', contentLen);
        return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: String((err && err.message) || 'apk proxy error') }), {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        });
      }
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
