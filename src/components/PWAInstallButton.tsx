import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install App LAJU"
        className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-[#A3E635] font-display text-xs font-extrabold text-[#111315] shadow-[0_0_18px_rgba(163,230,53,0.25)] transition hover:bg-[#bef264] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] ${
          compact ? 'min-h-[38px] px-3' : 'min-h-[40px] px-3.5'
        }`}
      >
        <Download size={14} strokeWidth={2.5} aria-hidden />
        <span className="whitespace-nowrap">Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Cara pasang LAJU di iOS"
          className={`inline-flex items-center justify-center gap-1.5 rounded-full border border-[#A3E635]/40 bg-[#A3E635]/15 font-display text-xs font-bold text-[#A3E635] transition hover:bg-[#A3E635]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A3E635] ${
            compact ? 'min-h-[38px] px-3' : 'min-h-[40px] px-3.5'
          }`}
        >
          <Download size={14} strokeWidth={2.3} aria-hidden />
          <span className="whitespace-nowrap">Install App</span>
        </button>

        {showIOSGuide && (() => {
          const modal = (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            >
              <div className="flex max-h-[90dvh] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#111315] text-zinc-100 shadow-2xl">
                <div className="flex-1 overflow-y-auto p-5 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <h3 id="ios-install-title" className="font-display text-base font-extrabold text-white">
                      Pasang LAJU di iPhone / iPad
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide(false)}
                      aria-label="Tutup panduan"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                    >
                      <X size={15} aria-hidden />
                    </button>
                  </div>
                  <ol className="mt-3 space-y-2 text-sm text-zinc-300">
                    <li className="flex items-start gap-2">
                      <span className="font-mono text-xs font-bold text-[#A3E635]">1.</span>
                      <span>
                        Ketuk ikon <strong className="inline-flex items-center gap-1 text-white">Bagikan <Share size={13} aria-hidden /></strong> di bilah Safari.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="font-mono text-xs font-bold text-[#A3E635]">2.</span>
                      <span>
                        Gulir ke bawah lalu pilih <strong className="text-white">Tambah ke Layar Utama (Add to Home Screen)</strong>.
                      </span>
                    </li>
                  </ol>
                </div>
                <div className="shrink-0 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    className="min-h-[44px] w-full rounded-xl bg-[#A3E635] font-display text-sm font-extrabold text-[#111315] hover:bg-[#bef264]"
                  >
                    Mengerti
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
        })()}
      </>
    );
  }

  return null;
}
