import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { formatDayMonth, type IsoDate } from '../plans/schedule';
import type {
  MissedScheduleAdvice,
  ScheduleAdherenceSummary,
  ScheduleStatus,
} from '../plans/scheduleAdherence';

interface AdherenceProgressBarProps {
  summary: ScheduleAdherenceSummary;
  programTitle?: string;
  selectedWeekStartIso?: IsoDate;
  onSelectWeek?: (weekStartIso: IsoDate) => void;
  advice: MissedScheduleAdvice | null;
  onApplyAdvice: (advice: MissedScheduleAdvice) => void;
}

const SESSION_DOT_COLOR: Record<ScheduleStatus, string> = {
  completed: 'bg-[#BEF264]',
  rescheduled: 'bg-amber-400',
  missed: 'bg-rose-500',
  skipped_safe: 'bg-zinc-500',
  upcoming: 'bg-[#27272E] ring-1 ring-white/15',
};

const ADVICE_CONTAINER_TONE: Record<MissedScheduleAdvice['tone'], string> = {
  good: 'border-[#BEF264]/30 bg-[#BEF264]/[0.06]',
  warn: 'border-amber-400/35 bg-amber-400/[0.07]',
  bad: 'border-rose-500/35 bg-rose-500/[0.08]',
};

const ADVICE_CTA_TONE: Record<MissedScheduleAdvice['tone'], string> = {
  good: 'bg-[#BEF264] text-[#09090B] hover:bg-[#d4fc82]',
  warn: 'bg-amber-400 text-[#09090B] hover:bg-amber-300',
  bad: 'bg-rose-500 text-white hover:bg-rose-400',
};

function adherenceBadgeTone(pct: number, dueCount: number): string {
  if (dueCount === 0 || pct >= 80) {
    return 'border-[#BEF264]/35 bg-[#BEF264]/10 text-[#BEF264]';
  }
  if (pct >= 60) {
    return 'border-amber-400/35 bg-amber-400/10 text-amber-300';
  }
  return 'border-rose-500/35 bg-rose-500/10 text-rose-400';
}

export default function AdherenceProgressBar({
  summary,
  programTitle,
  selectedWeekStartIso,
  onSelectWeek,
  advice,
  onApplyAdvice,
}: AdherenceProgressBarProps) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const currentCardRef = useRef<HTMLButtonElement>(null);
  const autoScrolledKeyRef = useRef<string>('');
  const [scrolledAway, setScrolledAway] = useState(false);

  const total = Math.max(1, summary.totalProgramSessions);
  const hasSessions = summary.totalProgramSessions > 0;
  const completedPct = hasSessions ? (summary.completedCount / total) * 100 : 0;
  const rescheduledPct = hasSessions ? (summary.rescheduledCount / total) * 100 : 0;
  const missedPct = hasSessions ? (summary.missedCount / total) * 100 : 0;

  const currentWeek =
    summary.weeksBreakdown.find((w) => w.isCurrentWeek) ??
    summary.weeksBreakdown[Math.max(0, summary.currentWeekNumber - 1)] ??
    null;

  const updateScrolledAway = useCallback(() => {
    const container = carouselRef.current;
    const card = currentCardRef.current;
    if (!container || !card) {
      setScrolledAway(false);
      return;
    }
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    const cardLeft = card.offsetLeft;
    const cardRight = cardLeft + card.offsetWidth;
    const isVisible = cardRight >= viewLeft + 16 && cardLeft <= viewRight - 16;
    setScrolledAway(!isVisible);
  }, []);

  const scrollToCurrentWeek = useCallback(
    (smooth = true) => {
      const container = carouselRef.current;
      const card = currentCardRef.current;
      if (!container || !card) return;
      const targetLeft = Math.max(
        0,
        card.offsetLeft - container.clientWidth / 2 + card.offsetWidth / 2,
      );
      container.scrollTo({
        left: targetLeft,
        behavior: smooth ? 'smooth' : 'auto',
      });
      if (currentWeek && onSelectWeek) {
        onSelectWeek(currentWeek.startDate);
      }
      window.setTimeout(updateScrolledAway, 260);
    },
    [currentWeek, onSelectWeek, updateScrolledAway],
  );

  // Smooth center scroll ke minggu berjalan saat pertama kali dibuka / program berubah
  useEffect(() => {
    if (!currentWeek) return;
    const key = `${summary.totalWeeks}:${currentWeek.startDate}`;
    if (autoScrolledKeyRef.current === key) return;
    autoScrolledKeyRef.current = key;
    const timer = window.setTimeout(() => {
      const container = carouselRef.current;
      const card = currentCardRef.current;
      if (!container || !card) return;
      const targetLeft = Math.max(
        0,
        card.offsetLeft - container.clientWidth / 2 + card.offsetWidth / 2,
      );
      container.scrollTo({ left: targetLeft, behavior: 'smooth' });
      window.setTimeout(updateScrolledAway, 300);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [currentWeek, summary.totalWeeks, updateScrolledAway]);

  const shiftCarousel = (dir: -1 | 1) => {
    const container = carouselRef.current;
    if (!container) return;
    const step = Math.max(200, Math.round(container.clientWidth * 0.65));
    container.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const subtitleText = hasSessions
    ? `${programTitle ? `${programTitle} · ` : ''}Minggu ${summary.currentWeekNumber} dari ${summary.totalWeeks} · Sisa ${summary.remainingSessionsCount} sesi`
    : 'Belum ada sesi latihan terjadwal di program aktif';

  return (
    <section aria-label="Progres dan kepatuhan program" className="space-y-3">
      <div className="rounded-2xl border border-white/[0.08] bg-[#151518] p-4 sm:p-5">
        {/* Header Kartu */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <TrendingUp size={15} strokeWidth={1.75} className="shrink-0 text-zinc-400" aria-hidden />
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Progres &amp; Kepatuhan
              </h2>
            </div>
            <p className="mt-1 text-xs text-zinc-300">{subtitleText}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${adherenceBadgeTone(
                summary.adherencePct,
                summary.dueSessionsCount,
              )}`}
            >
              {summary.adherencePct}% patuh
            </span>
            <span className="font-mono text-2xl font-extrabold tabular-nums text-white">
              {hasSessions ? `${summary.overallProgressPct}%` : '–'}
            </span>
          </div>
        </div>

        {/* Progress Bar Utama (0% - 100% Program Penuh) */}
        <div
          role="progressbar"
          aria-valuenow={hasSessions ? summary.overallProgressPct : 0}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progres keseluruhan program dari Minggu 1 hingga hari lomba"
          className="mt-3.5 flex h-2 w-full overflow-hidden rounded-full bg-white/[0.08]"
        >
          {completedPct > 0 && (
            <div
              className="h-full bg-[#C6F432] transition-all duration-300"
              style={{ width: `${completedPct}%` }}
              title={`Selesai: ${summary.completedCount} sesi`}
            />
          )}
          {rescheduledPct > 0 && (
            <div
              className="h-full bg-amber-400 transition-all duration-300"
              style={{ width: `${rescheduledPct}%` }}
              title={`Digeser: ${summary.rescheduledCount} sesi`}
            />
          )}
          {missedPct > 0 && (
            <div
              className="h-full bg-rose-500 transition-all duration-300"
              style={{ width: `${missedPct}%` }}
              title={`Terlewat: ${summary.missedCount} sesi`}
            />
          )}
        </div>

        {hasSessions && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-zinc-400 tabular-nums">
            <span>
              <strong className="font-mono text-zinc-200">
                {Number.isInteger(summary.completedTotal)
                  ? summary.completedTotal
                  : summary.completedTotal.toFixed(1).replace('.', ',')}
                /{summary.totalProgramSessions}
              </strong>{' '}
              sesi selesai
            </span>
            {summary.dueSessionsCount > 0 && (
              <span>
                Jatuh tempo:{' '}
                <strong className="font-mono text-zinc-200">{summary.dueSessionsCount} sesi</strong>
              </span>
            )}
          </div>
        )}

        {/* Peta Minggu Model Rolling Horizontal Carousel */}
        {summary.weeksBreakdown.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-white/[0.08] pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Peta Minggu (M1–M{summary.totalWeeks})
              </span>
              <div className="flex items-center gap-1.5">
                {scrolledAway && currentWeek && (
                  <button
                    type="button"
                    onClick={() => scrollToCurrentWeek(true)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#C6F432]/40 bg-[#C6F432]/10 px-2.5 text-[11px] font-semibold text-[#C6F432] transition hover:bg-[#C6F432]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                  >
                    <Crosshair size={13} strokeWidth={1.75} aria-hidden />
                    <span>Minggu Ini</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => shiftCarousel(-1)}
                  aria-label="Geser peta minggu ke kiri"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:border-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                >
                  <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => shiftCarousel(1)}
                  aria-label="Geser peta minggu ke kanan"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0C0E] text-zinc-300 transition hover:border-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432]"
                >
                  <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
                </button>
              </div>
            </div>

            <div
              ref={carouselRef}
              onScroll={updateScrolledAway}
              role="region"
              aria-label="Peta minggu rolling horizontal"
              className="flex snap-x snap-mandatory gap-2 overflow-x-auto scroll-smooth pb-1"
            >
              {summary.weeksBreakdown.map((week) => {
                const isSelected = selectedWeekStartIso === week.startDate;
                return (
                  <button
                    key={week.startDate}
                    ref={week.isCurrentWeek ? currentCardRef : undefined}
                    type="button"
                    onClick={() => onSelectWeek?.(week.startDate)}
                    aria-pressed={isSelected}
                    aria-label={`Minggu ${week.weekNumber} (${week.phaseLabel}), ${week.completedCount} dari ${week.totalCount} sesi selesai`}
                    className={`min-w-[112px] shrink-0 snap-center rounded-xl border p-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432] ${
                      week.isCurrentWeek
                        ? 'border-[#C6F432] bg-[#C6F432]/[0.08]'
                        : isSelected
                          ? 'border-white/30 bg-white/[0.04]'
                          : 'border-white/[0.08] bg-[#0C0C0E] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          week.isCurrentWeek ? 'text-[#C6F432]' : 'text-white'
                        }`}
                      >
                        M{week.weekNumber}
                      </span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-zinc-400">
                        {week.completedCount}/{week.totalCount}
                      </span>
                    </div>

                    <div className="mt-0.5 truncate text-[10px] font-medium text-zinc-400">
                      {week.phaseLabel} · {formatDayMonth(week.startDate)}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1" aria-hidden>
                      {week.sessions.length > 0 ? (
                        week.sessions.map((sess) => (
                          <span
                            key={sess.id}
                            className={`h-1.5 w-1.5 rounded-full ${
                              SESSION_DOT_COLOR[sess.status ?? 'upcoming']
                            }`}
                          />
                        ))
                      ) : (
                        <span className="text-[10px] text-zinc-500">Istirahat</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Legenda Status Eksplisit */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/[0.08] pt-2.5 text-[11px] font-medium text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full bg-[#C6F432]" />
            <span>Selesai</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full bg-amber-400" />
            <span>Digeser</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full bg-rose-500" />
            <span>Terlewat</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 rounded-full border border-white/20 bg-[#27272E]" />
            <span>Mendatang</span>
          </span>
        </div>
      </div>

      {/* Kartu Saran Penyesuaian Jadwal */}
      {advice && (
        <section
          aria-label="Saran Penyesuaian Jadwal"
          className={`rounded-2xl border p-4 sm:p-5 ${ADVICE_CONTAINER_TONE[advice.tone]}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                {advice.tone === 'good' ? (
                  <CheckCircle2 size={14} strokeWidth={1.75} className="text-[#C6F432]" aria-hidden />
                ) : (
                  <AlertTriangle
                    size={14}
                    strokeWidth={1.75}
                    className={advice.tone === 'bad' ? 'text-rose-400' : 'text-amber-300'}
                    aria-hidden
                  />
                )}
                <span className="uppercase tracking-wider text-zinc-200">
                  Saran Penyesuaian
                </span>
              </div>

              <h3 className="font-display text-sm font-bold text-white sm:text-base">
                {advice.title}
              </h3>

              <p className="text-xs leading-relaxed text-zinc-300">
                <span className="font-semibold text-white">Terlewat:</span>{' '}
                {advice.primaryMissedSession.name} ({formatDayMonth(advice.primaryMissedSession.date)}).{' '}
                {advice.diagnosis}
              </p>

              <p className="text-xs leading-relaxed text-zinc-200">{advice.recommendation}</p>
            </div>

            <button
              type="button"
              onClick={() => onApplyAdvice(advice)}
              className={`inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 font-display text-xs font-extrabold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6F432] sm:w-auto ${ADVICE_CTA_TONE[advice.tone]}`}
            >
              <Sparkles size={14} strokeWidth={1.75} aria-hidden />
              <span>{advice.actionLabel}</span>
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
