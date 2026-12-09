import { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCheck, TrendingUp, X } from 'lucide-react';
import type { UserProfile, Workout } from '../analytics/types';
import { type CycleDecisionStatus } from '../analytics/progressSummary';
import { ACWR_SWEET_SPOT_MAX, COMPLIANCE_PASS_PCT, EASY_RATIO_RANGE } from '../analytics/thresholds';
import { currentVdot, defaultWeeklyKmFor, velocityFor, ZONE_FRACTION } from '../analytics/predictor';
import { DAY_MS } from '../analytics/workload';
import { resolveMaxHr, zoneRestingHr } from '../plans/hrZones';
import {
  applyCustomProgramToSchedule,
  customProgramToPlanSessions,
  getActiveCustomProgram,
  saveCustomProgram,
  setActiveCustomProgramId,
  type CustomProgram,
} from '../plans/customProgramStore';
import {
  applyProgramProgressionDecision,
  evaluateProgramProgression,
  suggestNextCycleStartDate,
  type LevelUpOption,
} from '../plans/programProgressionEngine';
import {
  applyScheduleState,
  buildPlan,
  dayNum,
  flattenPlan,
  isoFromRaceTs,
  type PlanSession,
} from '../plans/schedule';
import { loadScheduleState, saveScheduleState } from '../plans/scheduleStore';
import { todayStr } from './format';

const CYCLE_BADGE_STYLE: Record<CycleDecisionStatus, string> = {
  deload: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  consolidate: 'border-amber-400/40 bg-amber-400/15 text-amber-300',
  level_up: 'border-[#BEF264]/45 bg-[#BEF264]/15 text-[#BEF264]',
};

export default function ProgramEvaluationCard({
  profile,
  workouts,
  activeProgram: propActiveProgram,
  scheduleVersion = 0,
  onProgramApplied,
  className = '',
}: {
  profile: UserProfile;
  workouts: Workout[];
  activeProgram?: CustomProgram | null;
  scheduleVersion?: number;
  onProgramApplied?: () => void;
  className?: string;
}) {
  const [loadedProgram, setLoadedProgram] = useState<CustomProgram | null>(null);
  const [levelUpVar, setLevelUpVar] = useState<LevelUpOption>('volume');
  const [actionError, setActionError] = useState<string | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionNotice, setDecisionNotice] = useState<string | null>(null);
  const [rejectedProgramId, setRejectedProgramId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (propActiveProgram !== undefined) {
      setLoadedProgram(propActiveProgram);
      return;
    }
    getActiveCustomProgram()
      .then((prog) => {
        if (!cancelled) setLoadedProgram(prog);
      })
      .catch(() => {
        if (!cancelled) setLoadedProgram(null);
      });
    return () => {
      cancelled = true;
    };
  }, [propActiveProgram, scheduleVersion]);

  const activeProgram = propActiveProgram !== undefined ? propActiveProgram : loadedProgram;
  const todayIso = todayStr();

  const scheduleContext = useMemo(() => {
    const now = Date.now();
    const st = loadScheduleState();
    const raceIso = profile.targetRaceDate > 0 ? isoFromRaceTs(profile.targetRaceDate) : null;
    const maxHr = resolveMaxHr(profile, workouts);
    const restingHr = zoneRestingHr(profile);
    const last28 = workouts.filter((w) => w.workoutType !== 'walk' && w.date <= now && now - w.date <= 28 * DAY_MS);
    const weeklyKm = last28.reduce((s, w) => s + w.distanceKm, 0) / 4;
    const vd = currentVdot(workouts, now);
    const easyPace = vd != null ? 60000 / velocityFor(vd, ZONE_FRACTION.easy) : 360;
    const maxWeeklyKm =
      profile.weeklyTargetKm ?? defaultWeeklyKmFor(profile.targetDistance, profile.customDistanceKm);

    let flat: PlanSession[] = [];
    if (st.customOnly && (st.customSessions?.length ?? 0) > 0) {
      flat = [...(st.customSessions ?? [])]
        .map((item) => ({ ...item, date: st.overrides[item.id] ?? item.date }))
        .sort((a, b) => dayNum(a.date) - dayNum(b.date));
    } else if (activeProgram && activeProgram.weeks.length > 0) {
      flat = customProgramToPlanSessions(activeProgram, maxHr, restingHr);
    } else if (raceIso) {
      const base = buildPlan({
        raceIso,
        todayIso,
        days: st.days,
        raceName: `${profile.targetDistance} · Hari Lomba`,
        startWeeklyKm: weeklyKm,
        maxWeeklyKm,
        easyPaceSecPerKm: easyPace,
        curriculum: 'custom',
        maxHr,
      });
      const applied = applyScheduleState(base, st, raceIso);
      flat = flattenPlan(applied);
    } else {
      flat = [...(st.customSessions ?? [])]
        .map((item) => ({ ...item, date: st.overrides[item.id] ?? item.date }))
        .sort((a, b) => dayNum(a.date) - dayNum(b.date));
    }

    const { adherence, evaluation } = evaluateProgramProgression({
      program: activeProgram,
      sessions: flat,
      workouts,
      doneMap: st.done,
      profile,
      todayIso,
      nowMs: now,
    });

    const targets = flat.filter((s) => s.kind !== 'race');

    return {
      maxHr,
      restingHr,
      targets,
      adherence,
      evaluation,
    };
  }, [profile, workouts, activeProgram, todayIso, scheduleVersion]);

  const { maxHr, restingHr, targets, adherence, evaluation } = scheduleContext;
  const compliancePct = evaluation.adherencePct;

  useEffect(() => {
    if (levelUpVar === 'tier_up' && !evaluation.canPromoteTier) {
      setLevelUpVar('volume');
    }
  }, [levelUpVar, evaluation.canPromoteTier]);

  const handleDecision = async (action: 'accept' | 'reject') => {
    if (!activeProgram) return;
    setDecisionBusy(true);
    setDecisionNotice(null);
    setActionError(null);
    try {
      const nextStartDate = suggestNextCycleStartDate(activeProgram, todayIso);
      const outcome = applyProgramProgressionDecision(activeProgram, evaluation, {
        action,
        levelUpMode: evaluation.status === 'level_up' ? levelUpVar : undefined,
        nextStartDate,
      });

      if (action === 'reject' || !outcome.nextProgram) {
        setRejectedProgramId(activeProgram.id);
        setDecisionNotice(
          'Saran kenaikan/penyesuaian ditolak. Jadwal aktif saat ini tetap dipertahankan tanpa perubahan.',
        );
        return;
      }

      await saveCustomProgram(outcome.completedSource);
      const savedNext = await saveCustomProgram(outcome.nextProgram);
      setActiveCustomProgramId(savedNext.id);

      const nextSchedule = applyCustomProgramToSchedule(loadScheduleState(), savedNext, maxHr, restingHr);
      saveScheduleState(nextSchedule);

      setLoadedProgram(savedNext);
      setRejectedProgramId(null);
      setDecisionNotice(
        `Siklus baru "${savedNext.name}" (${savedNext.totalWeeks} minggu) aktif mulai ${savedNext.startDate}.`,
      );
      onProgramApplied?.();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal menerapkan keputusan progresi siklus.',
      );
    } finally {
      setDecisionBusy(false);
    }
  };

  const displayScore = compliancePct;
  const scoreTone =
    displayScore == null
      ? 'text-white'
      : displayScore >= COMPLIANCE_PASS_PCT
        ? 'text-[#BEF264]'
        : displayScore >= 50
          ? 'text-amber-400'
          : 'text-rose-400';

  const isRejectedCurrent = activeProgram != null && rejectedProgramId === activeProgram.id;

  return (
    <section aria-label="Evaluasi Progres dan Auto-Progression" className={`sport-card p-5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <ClipboardCheck size={16} className="text-[#BEF264]" aria-hidden />
            <h2 className="font-display text-base font-bold text-white">
              Evaluasi Progres &amp; Auto-Progression
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {activeProgram
              ? `Program aktif: ${activeProgram.name} · Level generasi ${activeProgram.generationLevel}`
              : 'Keputusan akhir siklus dihitung deterministik dari kepatuhan, rasio 80:20, ACWR, dan tren EF GAP-setara.'}
          </p>
        </div>
      </div>

      {/* Ringkasan Deterministik Siklus */}
      <div className="mt-4 space-y-3 rounded-2xl border border-white/[0.08] bg-[#18181D] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp size={15} className="text-sky-400" aria-hidden />
            <span className="text-xs font-bold text-zinc-200">Rekomendasi Akhir Siklus</span>
          </div>
          <span
            className={`inline-flex items-center rounded-xl border px-3 py-1 text-xs font-extrabold ${CYCLE_BADGE_STYLE[evaluation.status]}`}
          >
            {evaluation.label}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-white/[0.06] bg-[#121215] px-3 py-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Kepatuhan Jadwal</div>
            <div className={`mt-0.5 font-mono text-xl font-extrabold tabular-nums ${scoreTone}`}>
              {compliancePct != null ? `${compliancePct}%` : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {adherence.doneCount}/{adherence.scheduledEvaluatedCount} sesi · Syarat ≥ {COMPLIANCE_PASS_PCT}%
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#121215] px-3 py-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Rasio 80:20 Aktual</div>
            <div
              className={`mt-0.5 font-mono text-xl font-extrabold tabular-nums ${
                evaluation.actualLowPct == null
                  ? 'text-white'
                  : evaluation.inEasyRange
                    ? 'text-[#BEF264]'
                    : 'text-amber-300'
              }`}
            >
              {evaluation.actualLowPct != null
                ? `${evaluation.actualLowPct}:${evaluation.actualHighPct}`
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Rentang santai {EASY_RATIO_RANGE[0]}–{EASY_RATIO_RANGE[1]}%
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#121215] px-3 py-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Beban ACWR</div>
            <div className="mt-0.5 font-mono text-xl font-extrabold tabular-nums text-white">
              {evaluation.acwrRatio != null ? evaluation.acwrRatio.toFixed(2) : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              Batas deload &gt; {ACWR_SWEET_SPOT_MAX.toFixed(2)}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#121215] px-3 py-2.5">
            <div className="text-[11px] font-medium text-zinc-400">Tren EF (GAP-setara)</div>
            <div className="mt-0.5 font-mono text-xl font-extrabold tabular-nums text-sky-400">
              {evaluation.efDeltaPct != null
                ? `${evaluation.efDeltaPct >= 0 ? '+' : ''}${evaluation.efDeltaPct.toFixed(1)}%`
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              {evaluation.efComparableCount} sesi pembanding
              {adherence.efExcludedOutliers > 0
                ? ` · ${adherence.efExcludedOutliers} outlier dikecualikan`
                : ''}
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-zinc-200">{evaluation.recommendation}</p>

        {evaluation.status === 'level_up' && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-[11px] font-semibold text-zinc-400">
              Pilih 1 variabel naik level:
            </span>
            <button
              type="button"
              onClick={() => setLevelUpVar('volume')}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition ${
                levelUpVar === 'volume'
                  ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                  : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/20'
              }`}
            >
              Volume +8–10%
            </button>
            <button
              type="button"
              onClick={() => setLevelUpVar('pace')}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition ${
                levelUpVar === 'pace'
                  ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                  : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/20'
              }`}
            >
              Pace −5–10 dtk/km
            </button>
            {evaluation.canPromoteTier && evaluation.nextTierLabel && (
              <button
                type="button"
                onClick={() => setLevelUpVar('tier_up')}
                className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition ${
                  levelUpVar === 'tier_up'
                    ? 'border-[#BEF264]/50 bg-[#BEF264]/15 text-[#BEF264]'
                    : 'border-white/10 bg-[#121215] text-zinc-300 hover:border-white/20'
                }`}
              >
                Naik ke {evaluation.nextTierLabel}
              </button>
            )}
          </div>
        )}

        {activeProgram && !isRejectedCurrent && (
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              disabled={decisionBusy}
              onClick={() => handleDecision('accept')}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#BEF264] px-4 text-xs font-extrabold text-[#09090B] transition hover:bg-[#d4fc82] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <Check size={15} strokeWidth={2.5} aria-hidden />
              <span>
                {decisionBusy
                  ? 'Menerapkan…'
                  : evaluation.status === 'deload'
                    ? 'Terima Deload −15%'
                    : evaluation.status === 'consolidate'
                      ? 'Terima Konsolidasi Siklus'
                      : levelUpVar === 'tier_up' && evaluation.nextTierLabel
                        ? `Terima & Naik ke ${evaluation.nextTierLabel}`
                        : levelUpVar === 'pace'
                          ? 'Terima & Percepat Pace'
                          : 'Terima & Naikkan Volume'}
              </span>
            </button>

            <button
              type="button"
              disabled={decisionBusy}
              onClick={() => handleDecision('reject')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#121215] px-4 text-xs font-bold text-zinc-200 transition hover:border-white/30 hover:text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BEF264]"
            >
              <X size={14} aria-hidden />
              <span>Tolak</span>
            </button>
          </div>
        )}

        {decisionNotice && (
          <p className="rounded-xl border border-[#BEF264]/30 bg-[#BEF264]/10 px-3 py-2 text-xs font-medium text-[#BEF264]">
            {decisionNotice}
          </p>
        )}
      </div>

      {!activeProgram && targets.length > 0 && (
        <p className="mt-2.5 text-xs text-zinc-400">
          Aktifkan salah satu preset 80:20 atau program kustom di tab Program untuk membuka penerapan otomatis siklus berikutnya (Terima / Tolak).
        </p>
      )}

      {targets.length === 0 && (
        <p className="mt-2.5 text-xs text-zinc-400">
          Tambahkan minimal 1 sesi di tab Jadwal agar skor kepatuhan jadwal dapat dihitung.
        </p>
      )}

      {actionError && (
        <p
          role="alert"
          className="mt-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
        >
          {actionError}
        </p>
      )}
    </section>
  );
}
