import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { Check, Copy, Download, FileCode2, FolderTree, Search } from 'lucide-react';
import { REPO_FILES, RepoFileEntry } from '../data/repoFiles';

interface RepositoryExplorerViewProps {
  selectedPath: string;
  onSelectPath: (path: string) => void;
  onNotify: (message: string) => void;
}

const CATEGORIES: Array<'All' | RepoFileEntry['category']> = [
  'All',
  'GitHub Pages Web',
  'Android Kotlin & Compose',
  'CI/CD & Docs',
];

export const RepositoryExplorerView: React.FC<RepositoryExplorerViewProps> = ({
  selectedPath,
  onSelectPath,
  onNotify,
}) => {
  const [category, setCategory] = useState<'All' | RepoFileEntry['category']>('All');
  const [query, setQuery] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return REPO_FILES.filter((file) => {
      if (category !== 'All' && file.category !== category) return false;
      if (!q) return true;
      return (
        file.path.toLowerCase().includes(q) ||
        file.summary.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const activeFile =
    REPO_FILES.find((f) => f.path === selectedPath) || filteredFiles[0] || REPO_FILES[0];

  const handleCopySource = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      onNotify(`Copied ${activeFile.path}`);
      setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      onNotify('Unable to copy to clipboard');
    }
  };

  const handleDownloadZip = async () => {
    setIsExportingZip(true);
    try {
      const zip = new JSZip();
      const rootFolder = zip.folder('lanbridge-share');
      if (rootFolder) {
        for (const file of REPO_FILES) {
          rootFolder.file(file.path, file.content);
        }
        // Bundle generated PNG icons into docs/icons/ for installable GitHub Pages PWA
        const pwaIcons = [
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'apple-touch-icon.png',
        ];
        await Promise.all(
          pwaIcons.map(async (iconName) => {
            try {
              const res = await fetch(`./${iconName}`);
              if (res.ok) {
                const buf = await res.arrayBuffer();
                rootFolder.file(`docs/icons/${iconName}`, buf);
              }
            } catch {
              // Ignore if unavailable during offline export
            }
          })
        );
        // Ensure GitHub Pages opens the QR homepage even if source is set to /(root) instead of /docs
        rootFolder.file('.nojekyll', '');
        rootFolder.file(
          'index.html',
          `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta http-equiv="refresh" content="0; url=./docs/" />\n  <title>LANBridge</title>\n  <script>window.location.replace('./docs/' + window.location.search + window.location.hash);</script>\n</head>\n<body style="background:#090D16;color:#F8FAFC;font-family:sans-serif;display:grid;place-items:center;min-height:100vh;margin:0">\n  <a href="./docs/" style="color:#38BDF8">Open LANBridge QR Portal</a>\n</body>\n</html>\n`
        );
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'lanbridge-share.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      onNotify('Downloaded lanbridge-share.zip');
    } catch (err) {
      console.error('ZIP export failed:', err);
      onNotify('Failed to generate ZIP archive');
    } finally {
      setIsExportingZip(false);
    }
  };

  const lineCount = activeFile.content.split('\n').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-50">
            Complete Repository Bundle
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {REPO_FILES.length} production files · GitHub Pages static app, Android Gradle/Kotlin project, and GitHub Actions APK pipeline
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={isExportingZip}
          className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          {isExportingZip ? 'Packaging ZIP…' : 'Download Repository ZIP'}
        </button>
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#111827] p-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                category === cat
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files…"
            className="h-9 w-full rounded-xl border border-white/[0.08] bg-[#111827] pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-400/60"
          />
        </div>
      </div>

      {/* Split Explorer & Source Viewer */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* File Tree Sidebar */}
        <aside className="rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-4 backdrop-blur-xl lg:col-span-4">
          <div className="mb-3 flex items-center gap-2 px-2 text-xs font-semibold text-slate-400">
            <FolderTree className="h-3.5 w-3.5 text-sky-400" />
            <span>lanbridge-share/</span>
          </div>

          <ul className="max-h-[560px] space-y-1 overflow-y-auto pr-1">
            {filteredFiles.map((file) => {
              const isSelected = file.path === activeFile.path;
              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => onSelectPath(file.path)}
                    className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-sky-400/15 text-sky-300 ring-1 ring-sky-400/35'
                        : 'text-slate-300 hover:bg-white/[0.04] hover:text-slate-100'
                    }`}
                  >
                    <FileCode2 className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
                    <span className="min-w-0 flex-1 break-all font-mono text-[11px] leading-snug">
                      {file.path}
                    </span>
                  </button>
                </li>
              );
            })}
            {filteredFiles.length === 0 && (
              <li className="px-3 py-6 text-center text-xs text-slate-500">
                No repository files match "{query}".
              </li>
            )}
          </ul>
        </aside>

        {/* Code Viewer */}
        <section className="flex min-w-0 flex-col overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#111827]/80 backdrop-blur-xl lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-semibold text-sky-400">
                {activeFile.path}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                {activeFile.summary} · {lineCount} lines
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopySource}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.05] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.1]"
            >
              {copiedPath === activeFile.path ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedPath === activeFile.path ? 'Copied' : 'Copy File'}
            </button>
          </div>

          <div className="max-h-[560px] overflow-auto bg-[#090D16]/90 p-5">
            <pre className="font-mono text-xs leading-relaxed text-slate-200">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
};
