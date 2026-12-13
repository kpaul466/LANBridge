import React, { useState } from 'react';
import { MonitorDown } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ onNotify?: (msg: string) => void }> = ({ onNotify }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok && onNotify) onNotify('LANBridge PC App installed for offline use!');
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-400/35 bg-sky-500/12 px-3 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20"
        title="Install LANBridge as an offline-ready desktop app"
      >
        <MonitorDown className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Install PC App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-50">
              {isIOS ? 'Install on iPhone / iPad' : 'Install LANBridge PC App'}
            </h3>
            {isIOS ? (
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                1. Tap the <strong>Share</strong> button in Safari.<br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Click the <strong>Install</strong> icon in your browser&apos;s address bar (Chrome or Edge) or open the browser menu and select <strong>Install LANBridge</strong>. Once installed, the app opens offline without internet and connects to your phone&apos;s local Wi-Fi IP.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-xl bg-white/10 py-2 text-xs font-semibold text-slate-100 hover:bg-white/15"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};
