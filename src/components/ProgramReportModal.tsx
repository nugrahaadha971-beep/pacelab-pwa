import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Copy, Loader2, Sparkles, X } from 'lucide-react';
import type { CustomProgram } from '../plans/customProgramTypes';
import { DAY_LABEL_ID } from '../plans/customProgramTypes';
import {
  formatProgramReportText,
  generateNextProgramDraft,
  type ProgramDraftBranch,
  type ProgramReport,
} from '../utils/programReport';

function formatTimeSec(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '—';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatPace(secPerKm: number | null | undefined): string {
  if (secPerKm == null || !Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
  const total = Math.round(secPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}/km`;
}

function formatPct(share: number | null): string {
  if (share == null || !Number.isFinite(share)) return '—';
  return `${Math.round(share * 100)}%`;
}

function formatSigned(val: number | null, suffix = ''): string {
  if (val == null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val}${suffix}`;
}

function formatSignedSec(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const r = Math.round(sec);
  const sign = r > 0 ? '+' : r < 0 ? '-' : '';
  return `${sign}${Math.abs(r)} dtk`;
}

function branchLabel(branch: ProgramDraftBranch): string {
  switch (branch) {
    case 'level_up':
      return 'Naik Level Target';
    case 'repeat_sharpen':
      return 'Ulang & Pertajam Kualitas';
    default:
      return 'Blok Pondasi Z2';
  }
}

export default function ProgramReportModal({
  open,
  report,
  program,
  onClose,
  onApplyDraft,
}: {
  open: boolean;
  report: ProgramReport;
  program: CustomProgram;
  onClose: () => void;
  onApplyDraft: (draft: CustomProgram) => Promise<void> | void;
}) {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<CustomProgram | null>(null);
  const [applying, setApplying] = useState(false);

  const summaryText = useMemo(() => formatProgramReportText(report), [report]);

  if (!open) return null;

  const statusColorClass =
    report.targetStatus === 'tercapai'
      ? 'text-accent'
      : report.targetStatus === 'hampir'
        ? 'text-amber-300'
        : report.targetStatus === 'belum_tercapai'
          ? 'text-rose-300'
          : 'text-zinc-300';

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summaryText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = summaryText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleCreateDraft = () => {
    setDraft(generateNextProgramDraft(report, program));
  };

  const handleConfirmApply = async () => {
    if (!draft || applying) return;
    setApplying(true);
    try {
      await onApplyDraft(draft);
      setDraft(null);
    } finally {
      setApplying(false);
    }
  };

  const handleClose = () => {
    setDraft(null);
    onClose();
  };

  const draftRunDays = draft
    ? [0, 1, 2, 3, 4, 5, 6]
        .filter((d) => !draft.restDays.includes(d))
        .map((d) => DAY_LABEL_ID[d]?.slice(0, 3))
        .join(', ')
    : '';

  const draftWeek1Sessions = draft?.importedSessions?.filter((s) => s.weekNo === 1) ?? [];

  const modal = (
    <div
      className="sheet-backdrop-in fixed inset-0 z-[90] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={draft ? 'Pratinjau Draf Program Berikutnya' : 'Laporan Hasil Program'}
    >
      <div className="sheet-panel-in flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-white/[0.08] bg-[#151518] text-zinc-100 sm:rounded-2xl">
        {/* Header */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold text-white">
              {draft ? 'Pratinjau Program Berikutnya' : 'Laporan Hasil Program'}
            </h2>
            <p className="mt-0.5 truncate text-xs tabular-nums text-zinc-400">
              {draft
                ? `${branchLabel(report.recommendedBranch)} · ${draft.totalWeeks} minggu`
                : `${report.startDate} – ${report.endDate} · ${report.totalWeeks} minggu`}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup laporan program"
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        </header>

        {/* Body */}
        {!draft ? (
          <div className="min-h-0 flex-1 divide-y divide-white/[0.08] overflow-y-auto overscroll-contain px-5">
            {/* 1. Ringkasan Hero */}
            <section className="space-y-4 py-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg font-bold tracking-tight text-white">
                    {report.programName}
                  </h3>
                  <span className={`text-xs font-semibold tabular-nums ${statusColorClass}`}>
                    {report.targetStatusLabel}
                    {report.targetDiffSec != null ? ` · ${formatSignedSec(report.targetDiffSec)}` : ''}
                  </span>
                </div>
                {report.targetTimeSec != null && (
                  <p className="text-xs tabular-nums text-zinc-400">
                    Target {report.targetDistanceKm}K · {formatTimeSec(report.targetTimeSec)}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs text-zinc-400">Adherence</div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {report.adherence.adherencePct}%
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs text-zinc-400">Jarak</div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {report.adherence.actualKm}
                    <span className="ml-0.5 text-xs font-normal text-zinc-400">km</span>
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs text-zinc-400">Sesi</div>
                  <div className="font-mono text-2xl font-bold tabular-nums text-white">
                    {report.adherence.completedSessions}
                    <span className="text-sm font-normal text-zinc-400">
                      /{report.adherence.plannedSessions}
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-xs tabular-nums text-zinc-400">
                Rencana {report.adherence.plannedKm} km · Durasi aktual {report.adherence.totalDurationMin} menit
              </p>
            </section>

            {/* 2. Perbandingan Aerobik (Awal vs Akhir) */}
            <section className="space-y-3 py-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Efisiensi Aerobik
                </h3>
                <span className="text-xs text-zinc-400">
                  {report.aerobicComparison.early.label} vs {report.aerobicComparison.late.label}
                </span>
              </div>

              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/[0.08] text-zinc-400">
                    <th className="py-2 font-medium">Metrik</th>
                    <th className="py-2 text-right font-medium">Awal</th>
                    <th className="py-2 text-right font-medium">Akhir</th>
                    <th className="py-2 text-right font-medium">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  <tr>
                    <td className="py-2.5 text-zinc-300">EF (m/mnt÷HR)</td>
                    <td className="py-2.5 text-right font-mono text-zinc-200">
                      {report.aerobicComparison.early.avgEf?.toFixed(2) ?? '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono text-white">
                      {report.aerobicComparison.late.avgEf?.toFixed(2) ?? '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono text-zinc-300">
                      {report.aerobicComparison.efDelta != null
                        ? formatSigned(Number(report.aerobicComparison.efDelta.toFixed(2)))
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 text-zinc-300">Rata-rata HR Z2</td>
                    <td className="py-2.5 text-right font-mono text-zinc-200">
                      {report.aerobicComparison.early.avgHr != null
                        ? `${report.aerobicComparison.early.avgHr}`
                        : '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono text-white">
                      {report.aerobicComparison.late.avgHr != null
                        ? `${report.aerobicComparison.late.avgHr}`
                        : '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono text-zinc-300">
                      {formatSigned(report.aerobicComparison.hrDelta, ' bpm')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 text-zinc-300">WalkShare</td>
                    <td className="py-2.5 text-right font-mono text-zinc-200">
                      {formatPct(report.aerobicComparison.early.avgWalkShare)}
                    </td>
                    <td className="py-2.5 text-right font-mono text-white">
                      {formatPct(report.aerobicComparison.late.avgWalkShare)}
                    </td>
                    <td className="py-2.5 text-right font-mono text-zinc-300">
                      {report.aerobicComparison.walkShareDelta != null
                        ? formatSigned(Math.round(report.aerobicComparison.walkShareDelta * 100), '%')
                        : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>

            {/* 3. Jejak Sesi Kualitas */}
            <section className="space-y-2.5 py-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Jejak Sesi Kualitas
                </h3>
                <span className="text-xs tabular-nums text-zinc-400">
                  {report.qualitySessions.length} sesi
                </span>
              </div>

              {report.qualitySessions.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Belum ada sesi interval atau tempo tercatat pada periode program ini.
                </p>
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {report.qualitySessions.map((q, idx) => (
                    <li
                      key={`${q.date}-${idx}`}
                      className="flex items-baseline justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-zinc-100">{q.title}</div>
                        <div className="mt-0.5 tabular-nums text-zinc-400">
                          {q.date} · {q.workoutType === 'interval' ? 'Interval' : 'Tempo'}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums text-zinc-200">
                        <div>{formatPace(q.avgPaceSecPerKm)}</div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          HR {q.avgHr ?? '—'}
                          {q.rpe != null ? ` · RPE ${q.rpe}` : ''}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 4. Validasi Checkpoint & Race Day */}
            <section className="space-y-2.5 py-4">
              <h3 className="font-display text-sm font-semibold text-white">
                Validasi Checkpoint & Race Day
              </h3>
              {!report.validation.checkpoint && !report.validation.race ? (
                <p className="text-xs text-zinc-400">
                  Belum ada hasil checkpoint maupun lomba utama tercatat untuk program ini.
                </p>
              ) : (
                <dl className="divide-y divide-white/[0.06] text-xs tabular-nums">
                  {report.validation.checkpoint && (
                    <>
                      <div className="flex items-baseline justify-between gap-3 py-2">
                        <dt className="text-zinc-400">
                          {report.validation.checkpoint.name} ({report.validation.checkpoint.distanceKm}K)
                        </dt>
                        <dd className="font-mono text-zinc-100">
                          {formatTimeSec(report.validation.checkpoint.actualTimeSec)}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3 py-2">
                        <dt className="text-zinc-400">
                          Prediksi Riegel ({report.targetDistanceKm}K)
                        </dt>
                        <dd className="font-mono text-zinc-100">
                          {formatTimeSec(report.validation.checkpoint.predictedRaceSec)}
                        </dd>
                      </div>
                    </>
                  )}
                  {report.validation.race && (
                    <div className="flex items-baseline justify-between gap-3 py-2">
                      <dt className="text-zinc-400">
                        Aktual Race ({report.validation.race.distanceKm}K)
                      </dt>
                      <dd className="text-right font-mono text-white">
                        {formatTimeSec(report.validation.race.actualTimeSec)}
                        {report.validation.race.targetTimeSec != null && (
                          <span className="ml-2 text-zinc-400">
                            vs {formatTimeSec(report.validation.race.targetTimeSec)}
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </section>

            {/* 5. Rekomendasi Selanjutnya */}
            <section className="space-y-1.5 py-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Rekomendasi Selanjutnya
                </h3>
                <span className="text-xs font-medium text-accent">
                  {branchLabel(report.recommendedBranch)}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-zinc-300">{report.recommendation}</p>
            </section>
          </div>
        ) : (
          <div className="min-h-0 flex-1 divide-y divide-white/[0.08] overflow-y-auto overscroll-contain px-5">
            <section className="space-y-3 py-4">
              <div>
                <h3 className="font-display text-lg font-bold text-white">{draft.name}</h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  Draf ini tidak akan menimpa jadwal lama sebelum kamu menekan tombol{' '}
                  <span className="text-zinc-200">Terapkan Program Baru</span>.
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs tabular-nums">
                <div>
                  <dt className="text-zinc-400">Mulai – Selesai</dt>
                  <dd className="mt-0.5 font-mono text-zinc-100">
                    {draft.startDate} – {draft.endDate}
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-400">Durasi & Sesi</dt>
                  <dd className="mt-0.5 font-mono text-zinc-100">
                    {draft.totalWeeks} minggu · {draft.importedSessions?.length ?? 0} sesi
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-400">Hari Lari</dt>
                  <dd className="mt-0.5 text-zinc-100">{draftRunDays || '—'}</dd>
                </div>
                <div>
                  <dt className="text-zinc-400">Target Waktu</dt>
                  <dd className="mt-0.5 font-mono text-zinc-100">
                    {draft.targetTimeSec ? formatTimeSec(draft.targetTimeSec) : 'Fokus Aerobik'}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="space-y-2 py-4">
              <h4 className="font-display text-sm font-semibold text-white">
                Contoh Sesi Minggu 1
              </h4>
              <ul className="divide-y divide-white/[0.06] text-xs">
                {draftWeek1Sessions.map((s) => (
                  <li key={s.id} className="flex items-baseline justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-zinc-100">{s.name}</div>
                      <div className="mt-0.5 tabular-nums text-zinc-400">{s.date}</div>
                    </div>
                    <div className="shrink-0 font-mono tabular-nums text-zinc-300">
                      {s.distanceKm != null ? `${s.distanceKm} km` : `${s.durationMin ?? '—'} mnt`}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}

        {/* Sticky Footer */}
        <footer className="flex shrink-0 items-center gap-2.5 border-t border-white/[0.08] bg-[#151518] px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {!draft ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#0C0C0E] px-4 text-xs font-semibold text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {copied ? (
                  <>
                    <Check size={14} strokeWidth={2} className="text-accent" aria-hidden />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} strokeWidth={1.75} aria-hidden />
                    <span>Salin Ringkasan</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleCreateDraft}
                className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-4 text-xs font-bold text-[#0C0C0E] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Sparkles size={14} strokeWidth={1.75} aria-hidden />
                <span>Buat Program Berikutnya</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setDraft(null)}
                disabled={applying}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#0C0C0E] px-4 text-xs font-semibold text-zinc-200 transition hover:border-white/25 hover:text-white disabled:opacity-50"
              >
                <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
                <span>Kembali</span>
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmApply()}
                disabled={applying}
                className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-4 text-xs font-bold text-[#0C0C0E] transition hover:brightness-105 disabled:opacity-60"
              >
                {applying && <Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />}
                <span>{applying ? 'Menerapkan…' : 'Terapkan Program Baru'}</span>
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
