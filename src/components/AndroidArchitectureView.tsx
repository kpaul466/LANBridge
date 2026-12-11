import React from 'react';
import {
  ArrowRight,
  Camera,
  Cpu,
  GitBranch,
  HardDriveDownload,
  Radio,
  ShieldCheck,
} from 'lucide-react';

interface AndroidArchitectureViewProps {
  onOpenFile: (path: string) => void;
}

const MODULES = [
  {
    title: 'Share Sheet, File Picker & Onboarding',
    file: 'android/app/src/main/java/com/lanbridge/share/MainActivity.kt',
    icon: ShieldCheck,
    detail:
      'Registers in Android’s system Share menu (ACTION_SEND & ACTION_SEND_MULTIPLE), provides in-app Photos/Video, Documents, and Any Files selectors, and handles lanbridge://pair deep links.',
    specs: 'API 26–35 · System Share Sheet · Material 3',
  },
  {
    title: 'mDNS Wi-Fi Discovery Engine',
    file: 'android/app/src/main/java/com/lanbridge/share/LanDiscoveryEngine.kt',
    icon: Radio,
    detail:
      'Holds a WifiManager.MulticastLock so mDNS packets survive Android Doze/power management. Broadcasts and sequentially resolves _lanbridge._tcp. peers on the local subnet.',
    specs: 'NsdManager · MulticastLock · StateFlow',
  },
  {
    title: 'TCP Streaming, Custom Folder & Saved History',
    file: 'android/app/src/main/java/com/lanbridge/share/SocketTransferManager.kt',
    icon: HardDriveDownload,
    detail:
      'Streams 64 KB chunks over an embedded ServerSocket directly into a user-configured SAF folder (or Downloads/LANBridge) and persists Sent/Received transfer history across restarts.',
    specs: '64 KB Chunks · SAF Folder Picker · Saved History',
  },
  {
    title: 'In-App CameraX + ML Kit QR Scanner',
    file: 'android/app/src/main/java/com/lanbridge/share/QrScannerScreen.kt',
    icon: Camera,
    detail:
      'Live CameraX PreviewView paired with Google ML Kit Barcode Scanning (FORMAT_QR_CODE), flashlight toggle, framing reticle, and intent:// / lanbridge:// URI extraction.',
    specs: 'CameraX 1.4.1 · ML Kit 17.3.0',
  },
  {
    title: 'Automated GitHub Actions APK Release',
    file: '.github/workflows/build-apk.yml',
    icon: GitBranch,
    detail:
      'Builds with JDK 17 + Android SDK, caches Gradle dependencies, signs with a PKCS12 keystore, renames to app-release.apk, and updates the permanent latest GitHub Release.',
    specs: 'JDK 17 · Gradle 8.10.2 · gh-release@v2',
  },
  {
    title: 'Cyber-Minimalist Material 3 Theme',
    file: 'android/app/src/main/java/com/lanbridge/share/ui/theme/Theme.kt',
    icon: Cpu,
    detail:
      'Shared visual constitution matching the web portal: Obsidian Canvas (#090D16), Frosted Slate (#111827), Electric Cyan (#38BDF8), Indigo-Cyan gradient, and 20dp rounded cards.',
    specs: 'Compose BOM 2024.12.01 · Dark Scheme',
  },
];

export const AndroidArchitectureView: React.FC<AndroidArchitectureViewProps> = ({ onOpenFile }) => {
  return (
    <div className="space-y-8">
      <div className="max-w-2xl space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-50 [text-wrap:balance]">
          Native Android Engine &amp; Automated Release Pipeline
        </h1>
        <p className="text-sm leading-relaxed text-slate-400 sm:text-base">
          Every Gradle script, AndroidManifest permission, Kotlin source file, and CI workflow is generated in full—ready to push straight to GitHub for instant APK publishing.
        </p>
      </div>

      {/* Binary Framing Protocol Diagram */}
      <section className="rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-6 backdrop-blur-xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">TCP Binary Framing Protocol</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Streaming wire format implemented in SocketTransferManager.kt for multi-gigabyte files without memory buffering
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenFile('android/app/src/main/java/com/lanbridge/share/SocketTransferManager.kt')}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 text-xs font-medium text-sky-400 transition-colors hover:border-sky-400/40"
          >
            Inspect Protocol Code
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="rounded-2xl border border-indigo-500/30 bg-[#090D16]/75 p-4 md:col-span-3">
            <div className="font-mono text-xs font-semibold text-indigo-400">Frame 01 · 4 Bytes</div>
            <div className="mt-1 text-sm font-semibold text-slate-100">HeaderLength</div>
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              Big-endian Int32 via DataOutputStream.writeInt()
            </p>
          </div>
          <div className="rounded-2xl border border-sky-400/30 bg-[#090D16]/75 p-4 md:col-span-4">
            <div className="font-mono text-xs font-semibold text-sky-400">Frame 02 · UTF-8 JSON</div>
            <div className="mt-1 text-sm font-semibold text-slate-100">Transfer Metadata</div>
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              {`{"fileName", "fileSize", "mimeType", "senderName"}`}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-500/30 bg-[#090D16]/75 p-4 md:col-span-5">
            <div className="font-mono text-xs font-semibold text-emerald-400">Frame 03 · 64 KB Chunks</div>
            <div className="mt-1 text-sm font-semibold text-slate-100">Raw File Byte Stream</div>
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              Direct copy to MediaStore Downloads/LANBridge/
            </p>
          </div>
        </div>
      </section>

      {/* Architecture Module Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((mod) => {
          const Icon = mod.icon;
          return (
            <article
              key={mod.file}
              className="flex flex-col justify-between rounded-[20px] border border-white/[0.08] bg-[#111827]/80 p-5 backdrop-blur-xl transition-colors hover:border-sky-400/35"
            >
              <div>
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-sky-400/10 text-sky-400">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="text-base font-semibold text-slate-100">{mod.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{mod.detail}</p>
              </div>

              <div className="mt-5 space-y-3 border-t border-white/[0.07] pt-4">
                <div className="font-mono text-[11px] text-slate-500">{mod.specs}</div>
                <button
                  type="button"
                  onClick={() => onOpenFile(mod.file)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400 transition-colors hover:text-sky-300"
                >
                  Open {mod.file.split('/').pop()}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
