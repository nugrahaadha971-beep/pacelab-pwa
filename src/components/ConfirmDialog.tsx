import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import { Button } from './ui';
import { useDialog } from './useDialog';

/**
 * Dialog konfirmasi di dalam aplikasi, pengganti `confirm()` bawaan browser.
 * Dirender via portal di `document.body` agar tidak terjebak stacking context modal induk.
 * Fokus awal jatuh pada tombol Batal (pilihan yang aman).
 */
export default function ConfirmDialog({
  id,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  id: string;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useDialog<HTMLDivElement>(onCancel);
  const dialog = (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 px-6 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-judul`}
        aria-describedby={`${id}-isi`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#151518] p-5 shadow-2xl"
      >
        <div
          aria-hidden
          className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/10 text-rose-400"
        >
          <AlertTriangle size={20} strokeWidth={1.75} />
        </div>
        <h2 id={`${id}-judul`} className="mt-3 font-display text-lg font-bold text-white">
          {title}
        </h2>
        <div id={`${id}-isi`} className="mt-1 text-sm leading-relaxed text-zinc-300">
          {children}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button variant="secondary" onClick={onCancel}>
            Batal
          </Button>
          <Button variant="danger-solid" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
