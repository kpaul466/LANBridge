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
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  // Match https://github.com/owner/repo(.git) or git@github.com:owner/repo(.git)
  const urlMatch = trimmed.match(/github\.com[:/]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i);
  if (urlMatch) {
    const owner = urlMatch[1].trim();
    const repo = urlMatch[2].trim();
    if (owner && repo && owner.toLowerCase() !== 'lanbridge-dev') {
      return `${owner}/${repo}`;
    }
  }

  // Match plain owner/repo
  const plainMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (plainMatch) {
    const owner = plainMatch[1].trim();
    const repo = plainMatch[2].replace(/\.git$/i, '').trim();
    if (owner && repo && owner.toLowerCase() !== 'lanbridge-dev') {
      return `${owner}/${repo}`;
    }
  }

  return null;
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

  // 2. Git remote origin URL (present in Cloudflare Workers Git Builds & local clones)
  try {
    const remoteUrl = execSync('git config --get remote.origin.url', {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    const parsed = parseGitHubRepo(remoteUrl);
    if (parsed) return parsed;
  } catch {
    // No .git directory (e.g. sandbox environment) — fall through gracefully
  }

  // 3. Preserve existing non-placeholder docs/release-config.json if present
  try {
    if (fs.existsSync(releaseConfigPath)) {
      const existing = JSON.parse(fs.readFileSync(releaseConfigPath, 'utf8'));
      const parsed = parseGitHubRepo(existing && existing.githubRepo);
      if (parsed) return parsed;
    }
  } catch {
    // Ignore parse errors
  }

  return null;
}

const repo = detectRepo();
if (!repo) {
  console.log('[sync-github-repo] No GitHub repository metadata detected; keeping existing docs config.');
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

console.log(`[sync-github-repo] Configured GitHub release repository: ${repo}`);
