#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const docsDir = path.join(rootDir, 'docs');
const indexHtmlPath = path.join(docsDir, 'index.html');
const releaseConfigPath = path.join(docsDir, 'release-config.json');

function parseGitHubRepo(raw) {
  if (!raw) return null;
  const text = String(raw);
  if (!text.trim()) return null;

  // Match https://...github.com/owner/repo(.git) or git@github.com:owner/repo(.git) anywhere in text
  const urlMatches = text.matchAll(
    /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?=[\s#?/"'<>]|$)/gi
  );
  for (const m of urlMatches) {
    const owner = m[1].trim();
    const repo = m[2].replace(/\.git$/i, '').trim();
    if (
      owner &&
      repo &&
      owner.toLowerCase() !== 'lanbridge-dev' &&
      owner.toLowerCase() !== 'settings' &&
      owner.toLowerCase() !== 'topics'
    ) {
      return `${owner}/${repo}`;
    }
  }

  // Match plain owner/repo (single token)
  const plainMatch = text.trim().match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (plainMatch) {
    const owner = plainMatch[1].trim();
    const repo = plainMatch[2].replace(/\.git$/i, '').trim();
    if (owner && repo && owner.toLowerCase() !== 'lanbridge-dev') {
      return `${owner}/${repo}`;
    }
  }

  return null;
}

function readFileSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8');
  } catch {
    // ignore
  }
  return '';
}

function detectRepo() {
  // 1. Explicit environment override or GitHub Actions / Cloudflare CI env vars
  const envCandidates = [
    process.env.LANBRIDGE_GITHUB_REPO,
    process.env.GITHUB_REPOSITORY,
    process.env.CF_PAGES_REPO_OWNER && process.env.CF_PAGES_REPO_NAME
      ? `${process.env.CF_PAGES_REPO_OWNER}/${process.env.CF_PAGES_REPO_NAME}`
      : null,
    process.env.WORKERS_CI_REPO_OWNER && process.env.WORKERS_CI_REPO_NAME
      ? `${process.env.WORKERS_CI_REPO_OWNER}/${process.env.WORKERS_CI_REPO_NAME}`
      : null,
  ];
  for (const candidate of envCandidates) {
    const parsed = parseGitHubRepo(candidate);
    if (parsed) return parsed;
  }

  // 2. Scan .git/config & .git/FETCH_HEAD directly (handles worktree .git pointer files & bypasses safe.directory)
  let gitDir = path.join(rootDir, '.git');
  try {
    if (fs.existsSync(gitDir) && fs.statSync(gitDir).isFile()) {
      const pointer = readFileSafe(gitDir).match(/gitdir:\s*(.+)/i);
      if (pointer && pointer[1]) {
        gitDir = path.resolve(rootDir, pointer[1].trim());
      }
    }
  } catch {
    // ignore
  }
  for (const gitMetaFile of ['config', 'FETCH_HEAD']) {
    const parsed = parseGitHubRepo(readFileSafe(path.join(gitDir, gitMetaFile)));
    if (parsed) return parsed;
  }

  // 3. Fallback to git CLI with safe.directory='*'
  for (const cmd of [
    'git -c safe.directory=* config --get remote.origin.url',
    'git -c safe.directory=* remote -v',
  ]) {
    try {
      const out = execSync(cmd, {
        cwd: rootDir,
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
      });
      const parsed = parseGitHubRepo(out);
      if (parsed) return parsed;
    } catch {
      // ignore if git unavailable or no .git dir
    }
  }

  // 4. Scan remaining process.env values for a github.com/owner/repo URL
  for (const [k, v] of Object.entries(process.env)) {
    if (!v || k.startsWith('npm_')) continue;
    if (String(v).toLowerCase().includes('github.com')) {
      const parsed = parseGitHubRepo(v);
      if (parsed) return parsed;
    }
  }

  // 5. Preserve existing non-placeholder docs/release-config.json if present
  try {
    const existingRaw = readFileSafe(releaseConfigPath);
    if (existingRaw) {
      const existing = JSON.parse(existingRaw);
      const parsed = parseGitHubRepo(existing && (existing.githubRepo || existing.apkUrl));
      if (parsed) return parsed;
    }
  } catch {
    // ignore
  }

  return null;
}

const repo = detectRepo();
if (!repo) {
  console.log(
    '[sync-github-repo] No GitHub repository detected automatically. If deploying on Cloudflare without git remote metadata, set build env var LANBRIDGE_GITHUB_REPO=owner/LANBridge.'
  );
  process.exit(0);
}

const apkUrl = `https://github.com/${repo}/releases/latest/download/app-release.apk`;
const versionUrl = `https://github.com/${repo}/releases/latest/download/version.json`;

// 1. Write docs/release-config.json
const configPayload = {
  githubRepo: repo,
  apkUrl,
  versionUrl,
};
fs.writeFileSync(releaseConfigPath, JSON.stringify(configPayload, null, 2) + '\n', 'utf8');

// 2. Stamp <meta name="lanbridge-github-repo"> and #apkLink href in docs/index.html
if (fs.existsSync(indexHtmlPath)) {
  let html = fs.readFileSync(indexHtmlPath, 'utf8');
  if (/<meta\s+name="lanbridge-github-repo"\s+content="[^"]*"\s*\/>/i.test(html)) {
    html = html.replace(
      /<meta\s+name="lanbridge-github-repo"\s+content="[^"]*"\s*\/>/i,
      `<meta name="lanbridge-github-repo" content="${repo}" />`
    );
  }
  html = html.replace(
    /href="https:\/\/github\.com\/[^"\/]+\/[^"\/]+\/releases\/latest\/download\/app-release\.apk"/g,
    `href="${apkUrl}"`
  );
  fs.writeFileSync(indexHtmlPath, html, 'utf8');
}

console.log(`[sync-github-repo] Configured GitHub release repository: ${repo} -> ${apkUrl}`);

// 3. Optionally sync Android App Links assetlinks.json from the latest GitHub release
// so Google Lens / Android 12+ opens the installed LANBridge app directly without a browser hop.
const assetLinksUrl = `https://github.com/${repo}/releases/latest/download/assetlinks.json`;
if (typeof fetch === 'function') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(assetLinksUrl, { redirect: 'follow', signal: controller.signal });
    if (res.ok) {
      const text = await res.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.some((entry) => entry?.target?.package_name === 'com.lanbridge.share')) {
        const wellKnownDir = path.join(docsDir, '.well-known');
        fs.mkdirSync(wellKnownDir, { recursive: true });
        fs.writeFileSync(
          path.join(wellKnownDir, 'assetlinks.json'),
          JSON.stringify(parsed, null, 2) + '\n',
          'utf8'
        );
        console.log('[sync-github-repo] Synced docs/.well-known/assetlinks.json for Android App Links');
      }
    }
  } catch {
    // Non-fatal: release may not have assetlinks.json yet on first build
  } finally {
    clearTimeout(timer);
  }
}
