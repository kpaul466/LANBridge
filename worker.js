/**
 * LANBridge Cloudflare Worker (runs alongside ./docs Static Assets)
 * - Serves the exact same ./docs portal as GitHub Pages via env.ASSETS
 * - Provides same-origin /download/app-release.apk streaming directly from GitHub Releases
 *   with proper Android APK MIME & Content-Disposition headers so downloads work in all
 *   browsers (Chrome, Edge, Safari, Google Lens Chrome Custom Tabs, and WebViews)
 * - Serves live /release-config.json and /.well-known/assetlinks.json for Android App Links
 */

const PLACEHOLDER_REPO = 'lanbridge-dev/lanbridge-share';

function sanitizeGitHubRepo(raw) {
  if (!raw) return null;
  const text = String(raw).trim();
  if (!text) return null;

  const urlMatch = text.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#]|$)/i);
  let owner = '';
  let repo = '';
  if (urlMatch) {
    owner = urlMatch[1].trim();
    repo = urlMatch[2].replace(/\.git$/i, '').trim();
  } else {
    const plain = text.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
    if (plain) {
      owner = plain[1].trim();
      repo = plain[2].replace(/\.git$/i, '').trim();
    }
  }

  if (!owner || !repo) return null;
  const combined = `${owner}/${repo}`;
  if (combined.toLowerCase() === PLACEHOLDER_REPO) return null;
  return combined;
}

async function resolveGitHubRepo(request, env, url) {
  // 1. Explicit query parameter (?gh=owner/repo)
  const fromQuery = sanitizeGitHubRepo(url.searchParams.get('gh'));
  if (fromQuery) return fromQuery;

  // 2. Cloudflare Worker environment variable (Settings -> Variables & Secrets)
  const fromEnv = sanitizeGitHubRepo(env && (env.LANBRIDGE_GITHUB_REPO || env.GITHUB_REPOSITORY));
  if (fromEnv) return fromEnv;

  // 3. Static docs/release-config.json stamped by GitHub Actions or sync-github-repo.mjs
  if (env && env.ASSETS) {
    try {
      const cfgReq = new Request(new URL('/release-config.json', url.origin).toString(), {
        method: 'GET',
      });
      const cfgRes = await env.ASSETS.fetch(cfgReq);
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        const fromCfg = sanitizeGitHubRepo(cfg && (cfg.githubRepo || cfg.apkUrl));
        if (fromCfg) return fromCfg;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

function buildApkReleaseUrl(repo) {
  return `https://github.com/${repo}/releases/latest/download/app-release.apk`;
}

function buildVersionReleaseUrl(repo) {
  return `https://github.com/${repo}/releases/latest/download/version.json`;
}

async function handleReleaseConfig(request, env, url) {
  const repo = await resolveGitHubRepo(request, env, url);
  const payload = repo
    ? {
        githubRepo: repo,
        apkUrl: buildApkReleaseUrl(repo),
        versionUrl: buildVersionReleaseUrl(repo),
      }
    : {
        githubRepo: '',
        apkUrl: '',
        versionUrl: '',
      };

  return new Response(JSON.stringify(payload, null, 2) + '\n', {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

async function handleApkDownload(request, env, url) {
  const repo = await resolveGitHubRepo(request, env, url);
  if (!repo) {
    const setupUrl = new URL('/', url.origin);
    setupUrl.searchParams.set('setup_repo', '1');
    return Response.redirect(setupUrl.toString(), 302);
  }

  const githubApkUrl = buildApkReleaseUrl(repo);

  // Stream the latest GitHub Release APK same-origin with proper Android APK download headers
  // so Chrome, Google Lens Custom Tabs, WebViews, and desktop browsers download it reliably.
  try {
    const fetchHeaders = new Headers({
      'User-Agent': 'LANBridge-Worker/1.0',
      Accept: 'application/vnd.android.package-archive, application/octet-stream, */*',
    });
    const range = request.headers.get('Range');
    if (range) fetchHeaders.set('Range', range);

    const upstream = await fetch(githubApkUrl, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: fetchHeaders,
      redirect: 'follow',
    });

    if (upstream.ok || upstream.status === 206) {
      const headers = new Headers();
      headers.set('Content-Type', 'application/vnd.android.package-archive');
      headers.set('Content-Disposition', 'attachment; filename="LANBridge-app-release.apk"');
      headers.set('Cache-Control', 'no-store, max-age=0');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('X-LANBridge-GitHub-Repo', repo);

      const contentLength = upstream.headers.get('Content-Length');
      if (contentLength) headers.set('Content-Length', contentLength);
      const acceptRanges = upstream.headers.get('Accept-Ranges');
      if (acceptRanges) headers.set('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('Content-Range');
      if (contentRange) headers.set('Content-Range', contentRange);

      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        headers,
      });
    }
  } catch {
    // Fall back to direct GitHub Releases redirect below
  }

  return Response.redirect(githubApkUrl, 302);
}

async function handleAssetLinks(request, env, url) {
  // 1. Prefer static docs/.well-known/assetlinks.json if present
  if (env && env.ASSETS) {
    try {
      const staticRes = await env.ASSETS.fetch(request);
      if (staticRes.ok) {
        const text = await staticRes.text();
        if (text.includes('com.lanbridge.share')) {
          return new Response(text, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
            },
          });
        }
      }
    } catch {
      // fall through to live GitHub release lookup
    }
  }

  // 2. Fetch live assetlinks.json published alongside app-release.apk in GitHub Releases
  const repo = await resolveGitHubRepo(request, env, url);
  if (repo) {
    try {
      const upstream = await fetch(
        `https://github.com/${repo}/releases/latest/download/assetlinks.json`,
        {
          headers: { 'User-Agent': 'LANBridge-Worker/1.0' },
          redirect: 'follow',
        }
      );
      if (upstream.ok) {
        const text = await upstream.text();
        if (text.includes('com.lanbridge.share')) {
          return new Response(text, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
            },
          });
        }
      }
    } catch {
      // ignore
    }
  }

  return new Response('[]\n', {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/release-config.json') {
      return handleReleaseConfig(request, env, url);
    }

    if (
      url.pathname === '/download/app-release.apk' ||
      url.pathname === '/download/latest.apk' ||
      url.pathname === '/app-release.apk'
    ) {
      return handleApkDownload(request, env, url);
    }

    if (url.pathname === '/.well-known/assetlinks.json') {
      return handleAssetLinks(request, env, url);
    }

    if (env && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not found', { status: 404 });
  },
};
