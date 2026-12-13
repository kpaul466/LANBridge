#!/usr/bin/env node
/**
 * LANBridge Build-Time GitHub Repository Auto-Detector
 *
 * Runs automatically via [build] in wrangler.toml during Cloudflare Workers Builds
 * and local `npx wrangler deploy`. Extracts "owner/repo" from env vars or git remote
 * origin so `/api/apk` and QR downloads work with ZERO manual configuration.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const PLACEHOLDER_REPO = 'lanbridge-dev/lanbridge-share';
const VALID_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function normalizeRepoSlug(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Direct owner/repo
  if (VALID_SLUG.test(trimmed)) {
    return trimmed === PLACEHOLDER_REPO ? '' : trimmed;
  }

  // GitHub HTTPS / token HTTPS / SSH URLs:
  // https://github.com/owner/repo.git
  // https://x-access-token:ghs_xxx@github.com/owner/repo.git
  // git@github.com:owner/repo.git
  // ssh://git@github.com/owner/repo.git
  const match = trimmed.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (match && match[1] && match[2]) {
    const slug = `${match[1]}/${match[2]}`;
    return slug === PLACEHOLDER_REPO ? '' : slug;
  }

  return '';
}

function detectFromGit() {
  try {
    const remoteUrl = execSync('git config --get remote.origin.url', {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    const fromOrigin = normalizeRepoSlug(remoteUrl);
    if (fromOrigin) return fromOrigin;
  } catch {
    // Not a git checkout or no origin remote
  }

  try {
    const remotes = execSync('git remote -v', {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    });
    for (const line of remotes.split(/\r?\n/)) {
      const slug = normalizeRepoSlug(line);
      if (slug) return slug;
    }
  } catch {
    // Ignore
  }

  return '';
}

function readExistingBuildConfig(configPath) {
  try {
    if (!fs.existsSync(configPath)) return '';
    const content = fs.readFileSync(configPath, 'utf8');
    const match = content.match(/DETECTED_GITHUB_REPO\s*=\s*['"]([^'"]+)['"]/);
    return match ? normalizeRepoSlug(match[1]) : '';
  } catch {
    return '';
  }
}

const buildConfigPath = path.join(rootDir, 'cloudflare', 'build-config.js');
const docsRepoConfigPath = path.join(rootDir, 'docs', 'repo-config.json');

const candidates = [
  process.env.GITHUB_REPO,
  process.env.GITHUB_REPOSITORY,
  process.env.LANBRIDGE_GITHUB_REPO,
  process.env.CF_PAGES_REPO_OWNER && process.env.CF_PAGES_REPO_NAME
    ? `${process.env.CF_PAGES_REPO_OWNER}/${process.env.CF_PAGES_REPO_NAME}`
    : '',
  detectFromGit(),
  readExistingBuildConfig(buildConfigPath),
];

let detectedRepo = '';
for (const candidate of candidates) {
  const slug = normalizeRepoSlug(candidate);
  if (slug) {
    detectedRepo = slug;
    break;
  }
}

fs.mkdirSync(path.dirname(buildConfigPath), { recursive: true });
fs.writeFileSync(
  buildConfigPath,
  `// Auto-generated at build time by scripts/inject-github-repo.mjs\nexport const DETECTED_GITHUB_REPO = ${JSON.stringify(detectedRepo)};\n`,
  'utf8'
);

if (fs.existsSync(path.dirname(docsRepoConfigPath))) {
  fs.writeFileSync(
    docsRepoConfigPath,
    `${JSON.stringify({ githubRepo: detectedRepo }, null, 2)}\n`,
    'utf8'
  );
}

if (detectedRepo) {
  console.log(`[LANBridge] Auto-detected GitHub Actions APK repo: ${detectedRepo}`);
} else {
  console.log('[LANBridge] No GitHub repo detected at build time; runtime GITHUB_REPO env var or UI setting will be used.');
}
