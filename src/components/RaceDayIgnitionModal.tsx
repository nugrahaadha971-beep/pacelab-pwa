import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Flame, X } from 'lucide-react';
import type { UserProfile, Workout } from '../engine/types';
import { fmtPace } from '../engine/format';
import { formatClockHms, type RaceDayState } from '../engine/planner/raceDay';
import { calcAllShoesMileage } from '../engine/analytics/shoeMileage';
import { loadShoes } from '../storage/shoeStore';
import { useAppEngine } from '../hooks/useAppEngineContext';
import { useDialog } from './useDialog';

interface RaceDayIgnitionModalProps {
  open: boolean;
  state: RaceDayState;
  profile: UserProfile;
  workouts: ReadonlyArray<Workout>;
  onClose: () => void;
  onConfirmEnter: () => void;
  onCheckGear: () => void;
}

const dec = (n: number, digits = 2) => n.toFixed(digits).replace('.', ',');

export default function RaceDayIgnitionModal({
  open,
  state,
  profile,
  workouts,
  onClose,
  onConfirmEnter,
  onCheckGear,
}: RaceDayIgnitionModalProps) {
  const dialogRef = useDialog<HTMLDivElement>(onClose, open);
  const engineCtx = useAppEngine();

  const primaryShoeName = useMemo(() => {
    const entries = calcAllShoesMileage(workouts, loadShoes());
    const found = entries.find((e) => e.shoe.isDefault) ?? entries[0] ?? null;
    return found ? found.shoe.name : 'Atur di tab Profil';
  }, [workouts]);

  const ratio = engineCtx?.analytics.workload.ewmaAcwr ?? null;
  const acwrBadge = useMemo(() => {
    if (ratio == null) {
      return {
        text: 'Data latihan terbatas',
        cls: 'bg-zinc-500/15 text-zinc-300',
      };
    }
    const rText = dec(ratio, 2);
    if (ratio > 1.3) {
      return {
        text: `Jaga Ritme (ACWR ${rText})`,
        cls: 'bg-amber-500/15 text-amber-300',
      };
    }
    if (ratio >= 0.7 && ratio <= 0.95) {
      return {
        text: `Siap Tanding (ACWR ${rText})`,
        cls: 'bg-emerald-500/15 text-emerald-400',
      };
    }
    if (ratio > 0.95) {
      return {
        text: `Zona Aman (ACWR ${rText})`,
        cls: 'bg-[#BEF264]/15 text-[#BEF264]',
      };
    }
    return {
      text: `Sangat Segar (ACWR ${rText})`,
      cls: 'bg-sky-500/15 text-sky-300',
    };
  }, [workouts, profile]);

  if (!open) return null;

  const phase1 = state.plan.phases[0];

  const modalContent = (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* Ambient Warm Fire Glow di Belakang Kartu */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-80 w-80 rounded-full bg-gradient-to-tr from-red-600/45 via-orange-500/40 to-amber-300/35 blur-3xl"
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ignition-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="ignition-modal-card relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-[28px] border-2 border-orange-400/65 bg-[#121215]/95 shadow-[0_0_60px_rgba(249,115,22,0.48)]"
      >
        {/* Header Kobaran Api SVG 3 Lapis + Partikel Bara */}
        <div className="relative flex h-28 w-full items-end justify-center overflow-hidden bg-gradient-to-b from-red-950/85 via-orange-950/45 to-[#121215]">
          <span aria-hidden="true" className="ember ember-m1" />
          <span aria-hidden="true" className="ember ember-m2" />
          <span aria-hidden="true" className="ember ember-m3" />
          <span aria-hidden="true" className="ember ember-m4" />
          <span aria-hidden="true" className="ember ember-m5" />

          <svg
            aria-hidden="true"
            className="h-24 w-56 drop-shadow-[0_0_20px_rgba(249,115,22,0.9)]"
            viewBox="0 0 200 110"
            fill="none"
          >
            <path
              className="flame-outer"
              d="M25 110 C18 82, 40 60, 50 42 C54 64, 68 62, 72 30 C82 12, 96 5, 102 1 C104 22, 118 28, 124 12 C136 28, 140 52, 146 42 C160 58, 180 82, 175 110 Z"
              fill="#DC2626"
              fillOpacity="0.92"
            />
            <path
              className="flame-mid"
              d="M44 110 C40 86, 58 68, 66 52 C70 68, 82 62, 88 36 C95 20, 103 16, 106 14 C108 32, 118 36, 124 24 C132 42, 134 62, 140 54 C150 68, 158 88, 154 110 Z"
              fill="#F97316"
            />
            <path
              className="flame-core"
              d="M66 110 C64 92, 76 78, 84 64 C88 76, 94 70, 100 44 C105 58, 112 64, 116 52 C124 68, 136 86, 134 110 Z"
              fill="#FEF08A"
            />
          </svg>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup sambutan Hari H"
            className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-full border border-orange-400/35 bg-black/60 text-zinc-200 transition hover:border-orange-300/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {/* Konten Utama Pop-Up */}
        <div className="space-y-4 px-5 pb-5 pt-1 text-center">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-400/50 bg-gradient-to-r from-red-500/25 via-orange-500/30 to-amber-400/25 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
              <Flame size={13} className="text-amber-300" aria-hidden />
              <span>HARI H LOMBA! SAATNYA GASPOL!</span>
            </span>
            <h2
              id="ignition-modal-title"
              className="font-display text-2xl font-extrabold tracking-tight text-white"
            >
              Target Lomba {state.targetDistance} Utama
            </h2>
            <p className="text-xs leading-relaxed text-zinc-300">
              Semua keringat latihan siap dibayar lunas di lintasan pagi ini.
            </p>
          </div>

          {/* Target Waktu & Pace Kotak Fokus */}
          <dl className="grid grid-cols-2 gap-2.5 rounded-2xl border border-orange-500/35 bg-[#18181D] p-3">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Target Waktu
              </dt>
              <dd className="mt-0.5 font-mono text-xl font-extrabold tabular-nums text-[#BEF264]">
                {formatClockHms(state.plan.targetTimeSec)}
              </dd>
            </div>
            <div className="border-l border-white/10 pl-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Target Pace
              </dt>
              <dd className="mt-0.5 font-mono text-xl font-extrabold tabular-nums text-amber-300">
                {fmtPace(state.plan.targetPaceSecPerKm)}{' '}
                <span className="font-sans text-[11px] font-normal text-zinc-400">/km</span>
              </dd>
            </div>
          </dl>

          {/* 3 Ringkasan Cepat */}
          <div className="space-y-2 text-left">
            <div className="sport-subcard flex items-center justify-between gap-2 px-3 py-2.5">
              <span className="text-xs text-zinc-400">1. Fase 1 Start Tenang</span>
              <span className="font-mono text-xs font-bold tabular-nums text-amber-300">
                {phase1.paceLabel} ({phase1.rangeLabel})
              </span>
            </div>
            <div className="sport-subcard flex items-center justify-between gap-2 px-3 py-2.5">
              <span className="shrink-0 text-xs text-zinc-400">2. Sepatu Utama</span>
              <span className="truncate text-right text-xs font-bold text-white">
                {primaryShoeName}
              </span>
            </div>
            <div className="sport-subcard flex items-center justify-between gap-2 px-3 py-2.5">
              <span className="text-xs text-zinc-400">3. Status Kebugaran</span>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${acwrBadge.cls}`}>
                {acwrBadge.text}
              </span>
            </div>
          </div>

          {/* Dua Tombol Aksi */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={onConfirmEnter}
              className="min-h-[48px] w-full rounded-2xl bg-gradient-to-r from-orange-500 via-amber-400 to-[#BEF264] px-4 py-3 font-display text-sm font-extrabold text-zinc-950 shadow-lg shadow-orange-500/35 transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              Siap Gas! Masuk Layar Lomba
            </button>
            <button
              type="button"
              onClick={onCheckGear}
              className="min-h-[44px] w-full rounded-2xl border border-orange-400/25 bg-white/5 px-4 py-2 text-xs font-bold text-zinc-200 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              Cek Perlengkapan
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
