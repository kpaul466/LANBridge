/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';
import { Download } from 'lucide-react';
import { TransferBridgeView } from './components/TransferBridgeView';
import { AndroidArchitectureView } from './components/AndroidArchitectureView';
import { RepositoryExplorerView } from './components/RepositoryExplorerView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

type ActiveTab = 'bridge' | 'android' | 'repository';

function detectInitialGitHubRepo(): { user: string; repo: string } {
  const ghParam = new URLSearchParams(window.location.search).get('gh');
  if (ghParam && ghParam.includes('/')) {
    const [u, r] = ghParam.split('/').map((s) => s.trim());
    if (u && r) return { user: u, repo: r };
  }
  const { hostname, pathname } = window.location;
  if (hostname.endsWith('.github.io')) {
    const user = hostname.replace('.github.io', '').trim();
    const repo = pathname.split('/').filter(Boolean)[0] || 'lanbridge-share';
    if (user) return { user, repo };
  }
  return { user: 'lanbridge-dev', repo: 'lanbridge-share' };
}

export default function App() {
  const initialRepo = detectInitialGitHubRepo();
  const [activeTab, setActiveTab] = useState<ActiveTab>('bridge');
  const [githubUser, setGithubUser] = useState(initialRepo.user);
  const [githubRepo, setGithubRepo] = useState(initialRepo.repo);
  const [selectedRepoFile, setSelectedRepoFile] = useState('docs/app.js');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const apkDownloadUrl = `https://github.com/${githubUser}/${githubRepo}/releases/latest/download/app-release.apk`;

  const notify = useCallback((message: string) => {
    setToastMessage(message);
    window.setTimeout(() => {
      setToastMessage((current) => (current === message ? null : current));
    }, 2600);
  }, []);

  const handleOpenRepoFile = (path: string) => {
    setSelectedRepoFile(path);
    setActiveTab('repository');
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#050911] text-slate-100">
      {/* Subtle Ambient Atmospheric Orbs for Glass Refraction */}
      <div
        className="pointer-events-none fixed -left-40 -top-44 h-[560px] w-[560px] rounded-full bg-emerald-500/[0.14] blur-[140px]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none fixed -bottom-52 -right-32 h-[540px] w-[540px] rounded-full bg-sky-500/[0.13] blur-[140px]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none fixed left-1/2 top-1/3 h-[420px] w-[420px] -translate-x-1/2 rounded-full bg-teal-500/[0.06] blur-[150px]"
        aria-hidden="true"
      />

      {/* Top Navigation Bar (Strict 3-Zone Frosted Glass Contract) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.09] bg-[#070C17]/65 backdrop-blur-2xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#bridge"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('bridge');
            }}
            className="shrink-0 whitespace-nowrap text-lg font-bold tracking-tight text-slate-50"
          >
            LANBridge
          </a>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('bridge')}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'bridge'
                  ? 'border-b-2 border-emerald-400 text-slate-50'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Transfer Bridge
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('android')}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'android'
                  ? 'border-b-2 border-emerald-400 text-slate-50'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Android &amp; CI
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('repository')}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'repository'
                  ? 'border-b-2 border-emerald-400 text-slate-50'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Repository
            </button>
          </nav>

          {/* Zone 3: Install PC App + Primary Action */}
          <div className="flex shrink-0 items-center gap-2.5">
            <PWAInstallButton onNotify={notify} />
            <a
              href={apkDownloadUrl}
              download
              className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 shadow-lg shadow-emerald-950/40 transition-all hover:bg-emerald-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download APK</span>
              <span className="font-mono text-[11px] opacity-85">v1.1.0</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main
        className={`relative z-10 mx-auto ${
          activeTab === 'bridge' ? 'max-w-[1440px] px-4 py-4' : 'max-w-6xl px-6 py-8 pb-20'
        }`}
      >
        {/* Keep TransferBridgeView mounted so switching tabs preserves active WebRTC room & peers */}
        <div className={activeTab === 'bridge' ? 'block' : 'hidden'}>
          <TransferBridgeView
            githubUser={githubUser}
            githubRepo={githubRepo}
            onUpdateRepoConfig={(u, r) => {
              setGithubUser(u);
              setGithubRepo(r);
            }}
            apkDownloadUrl={apkDownloadUrl}
            onNotify={notify}
          />
        </div>

        {activeTab === 'android' && (
          <AndroidArchitectureView onOpenFile={handleOpenRepoFile} />
        )}

        {activeTab === 'repository' && (
          <RepositoryExplorerView
            selectedPath={selectedRepoFile}
            onSelectPath={setSelectedRepoFile}
            onNotify={notify}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 border-t border-white/[0.08]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-6 py-5 text-xs text-slate-500 sm:flex-row sm:items-center">
          <span>LANBridge · Serverless WebRTC &amp; Local LAN File Transfer</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => handleOpenRepoFile('README.md')}
              className="text-slate-400 transition-colors hover:text-sky-400"
            >
              Setup Guide
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => handleOpenRepoFile('.github/workflows/build-apk.yml')}
              className="text-slate-400 transition-colors hover:text-sky-400"
            >
              CI/CD Workflow
            </button>
          </div>
        </div>
      </footer>

      {/* Offline Connectivity Indicator */}
      <OfflineIndicator />

      {/* Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 rounded-xl border border-sky-400/35 bg-[#111827] px-4 py-2.5 text-xs font-medium text-slate-100 shadow-2xl shadow-black/50"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
