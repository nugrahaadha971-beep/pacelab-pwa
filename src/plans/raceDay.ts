// Utilitas murni untuk Mode Hari H Lomba (Race Day Mode).
// Mendeteksi fase Pra/Pasca-Lomba berdasarkan tanggal target profil (UTC) vs tanggal lokal perangkat,
// menyusun strategi pacing Negative Split 3 fase, dan mengevaluasi hasil/split lomba.
import type { RaceDistance, UserProfile, Workout } from '../analytics/types.ts';
import { distanceToKm } from '../analytics/predictor.ts';
import { safeDivide, tanakaMaxHr } from '../analytics/workload.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr } from './hrZones.ts';
import { fmtPace } from './pace.ts';
import { isoFromLocal, isoFromRaceTs } from './scheduleDates.ts';
import { fmtKmMark, RACE_DAY_GOLDEN_RULE } from './raceDayPacing.ts';

export * from './raceDayPacing.ts';

export type RaceDayPhase = 'pre' | 'post';

/** Jarak minimal sesi lari pada hari H agar dianggap menyelesaikan lomba target (85%). */
export const RACE_DISTANCE_MATCH_RATIO = 0.85;

/** Prefix kunci localStorage untuk checklist interaktif per tanggal lomba. */
export const RACE_DAY_CHECKLIST_PREFIX = 'laju.raceday.checklist.';

export interface PacingPhase {
  id: 'start' | 'cruise' | 'push';
  rangeLabel: string;
  title: string;
  label: string;
  startKm: number;
  endKm: number;
  deltaSecPerKm: number;
  paceSecPerKm: number;
  paceLabel: string;
  description: string;
  tone: 'sky' | 'lime' | 'amber';
}

export interface NegativeSplitPlan {
  targetDistance: RaceDistance | string;
  targetDistanceKm: number;
  targetTimeSec: number;
  targetPaceSecPerKm: number;
  targetPaceLabel: string;
  goldenRule: string;
  phases: [PacingPhase, PacingPhase, PacingPhase];
}

export interface RaceSplitComparison {
  km: number;
  label: string;
  actualPaceSec: number;
  actualPaceLabel: string;
  targetPaceSec: number;
  targetPaceLabel: string;
  deltaSec: number;
  statusLabel: string;
  onTarget: boolean;
}

export interface RaceSplitEvaluation {
  splits: RaceSplitComparison[];
  firstHalfPaceSec: number | null;
  secondHalfPaceSec: number | null;
  isNegativeSplit: boolean;
  splitSummaryLabel: string;
}

export interface RaceHrTarget {
  zoneLabel: 'Z4–Z5';
  minBpm: number;
  maxBpm: number;
  rangeLabel: string;
  methodLabel: '% HRR' | '% HRmaks';
}

export interface RaceDayState {
  phase: RaceDayPhase;
  isPreview: boolean;
  raceDateIso: string;
  todayIso: string;
  targetDistance: RaceDistance;
  targetDistanceKm: number;
  targetTimeSec: number;
  plan: NegativeSplitPlan;
  raceWorkout: Workout | null;
  diffFromTargetSec: number | null;
  isPersonalBest: boolean;
  splitEvaluation: RaceSplitEvaluation | null;
}

export interface RaceDayOptions {
  now?: number;
  todayIso?: string;
  previewPhase?: RaceDayPhase | null;
}

/** Format selisih waktu aktual terhadap target (negatif = lebih cepat dari target). */
export function formatTargetDiff(diffSec: number): string {
  const rounded = Math.round(diffSec);
  if (rounded === 0) return 'Tepat sesuai target';
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  if (abs < 60) return `${sign}${abs} dtk dari target`;
  const min = Math.floor(abs / 60);
  const sec = abs % 60;
  if (min < 60) {
    return sec === 0
      ? `${sign}${min} mnt dari target`
      : `${sign}${min} mnt ${sec} dtk dari target`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${sign}${hr} jam ${remMin} mnt dari target`;
}

function computePhaseBounds(
  distance: RaceDistance | string,
  km: number,
): Array<{ rangeLabel: string; startKm: number; endKm: number }> {
  const upper = typeof distance === 'string' ? distance.trim().toUpperCase() : '';
  if (upper === '5K') {
    return [
      { rangeLabel: 'KM 1 – 2', startKm: 0, endKm: 2 },
      { rangeLabel: 'KM 3 – 4', startKm: 2, endKm: 4 },
      { rangeLabel: 'KM 5', startKm: 4, endKm: km },
    ];
  }
  if (upper === '10K') {
    return [
      { rangeLabel: 'KM 1 – 3', startKm: 0, endKm: 3 },
      { rangeLabel: 'KM 4 – 8', startKm: 3, endKm: 8 },
      { rangeLabel: 'KM 9 – 10', startKm: 8, endKm: km },
    ];
  }
  if (upper === '21.1K') {
    return [
      { rangeLabel: 'KM 1 – 6', startKm: 0, endKm: 6 },
      { rangeLabel: 'KM 7 – 16', startKm: 6, endKm: 16 },
      { rangeLabel: 'KM 17 – 21,1', startKm: 16, endKm: km },
    ];
  }
  if (upper === '42.2K') {
    return [
      { rangeLabel: 'KM 1 – 12', startKm: 0, endKm: 12 },
      { rangeLabel: 'KM 13 – 33', startKm: 12, endKm: 33 },
      { rangeLabel: 'KM 34 – 42,2', startKm: 33, endKm: km },
    ];
  }

  if (km < 3) {
    const b1 = Math.round(km * 0.28 * 10) / 10;
    const b2 = Math.round(km * 0.78 * 10) / 10;
    const endLabel = fmtKmMark(km);
    return [
      { rangeLabel: `0 – ${fmtKmMark(b1)} km`, startKm: 0, endKm: b1 },
      { rangeLabel: `${fmtKmMark(b1)} – ${fmtKmMark(b2)} km`, startKm: b1, endKm: b2 },
      { rangeLabel: `${fmtKmMark(b2)} – ${endLabel} km`, startKm: b2, endKm: km },
    ];
  }

  const ceilKm = Math.ceil(km);
  const p1End = Math.max(1, Math.min(ceilKm - 2, Math.round(km * 0.28)));
  const p2Start = p1End + 1;
  const p2End = Math.max(p2Start, Math.min(ceilKm - 1, Math.round(km * 0.78)));
  const p3Start = p2End + 1;
  const endLabel = fmtKmMark(km);

  return [
    {
      rangeLabel: p1End === 1 ? 'KM 1' : `KM 1 – ${p1End}`,
      startKm: 0,
      endKm: p1End,
    },
    {
      rangeLabel: p2Start === p2End ? `KM ${p2Start}` : `KM ${p2Start} – ${p2End}`,
      startKm: p1End,
      endKm: p2End,
    },
    {
      rangeLabel: p3Start >= ceilKm ? `KM ${endLabel}` : `KM ${p3Start} – ${endLabel}`,
      startKm: p2End,
      endKm: km,
    },
  ];
}

/**
 * Susun strategi pacing Negative Split 3 fase dari jarak & target waktu finish:
 * - Fase 1 (25–30% awal): +5 s/d +6 dtk/km lebih santai (Kontrol Adrenalin)
 * - Fase 2 (~50% tengah): tepat di rata-rata target pace (Cruise Stabil)
 * - Fase 3 (20–25% akhir): -8 s/d -10 dtk/km lebih cepat (All-Out Push)
 */
export function buildNegativeSplitPlan(
  targetDistance: RaceDistance | string,
  targetTimeSec: number,
  customDistanceKm?: number,
): NegativeSplitPlan {
  const targetDistanceKm = distanceToKm(targetDistance, customDistanceKm);
  const safeTimeSec =
    Number.isFinite(targetTimeSec) && targetTimeSec > 0
      ? Math.round(targetTimeSec)
      : Math.round(targetDistanceKm * 360);
  const targetPaceSecPerKm = safeDivide(safeTimeSec, targetDistanceKm, 360);

  const slowDelta = targetDistanceKm <= 6 ? 5 : 6;
  const fastDelta = targetDistanceKm >= 21 ? -8 : -10;

  const startPace = Math.round(targetPaceSecPerKm + slowDelta);
  const cruisePace = Math.round(targetPaceSecPerKm);
  const pushPace = Math.max(150, Math.round(targetPaceSecPerKm + fastDelta));

  const [b1, b2, b3] = computePhaseBounds(targetDistance, targetDistanceKm);
  const finalKickCue =
    targetDistanceKm <= 6
      ? 'Keluarkan sisa tenaga di 800 m terakhir menuju garis finish.'
      : targetDistanceKm <= 12
        ? 'Naikkan cadence secara bertahap dan percepat di 2 km terakhir.'
        : 'Dorong ritme bertahap bila napas dan kaki masih terkontrol menuju finish.';

  const phases: [PacingPhase, PacingPhase, PacingPhase] = [
    {
      id: 'start',
      rangeLabel: b1.rangeLabel,
      title: 'Kontrol Adrenalin',
      label: `${b1.rangeLabel} · Kontrol Adrenalin`,
      startKm: b1.startKm,
      endKm: b1.endKm,
      deltaSecPerKm: slowDelta,
      paceSecPerKm: startPace,
      paceLabel: `${fmtPace(startPace)} /km`,
      description: 'Tahan diri di kerumunan start, jaga napas ritmis agar energi tidak habis di awal.',
      tone: 'sky',
    },
    {
      id: 'cruise',
      rangeLabel: b2.rangeLabel,
      title: 'Cruise Stabil',
      label: `${b2.rangeLabel} · Cruise Stabil`,
      startKm: b2.startKm,
      endKm: b2.endKm,
      deltaSecPerKm: 0,
      paceSecPerKm: cruisePace,
      paceLabel: `${fmtPace(cruisePace)} /km`,
      description:
        targetDistanceKm >= 10
          ? 'Kunci pace rata-rata, jaga postur tegak, dan ambil air singkat di water station.'
          : 'Masuk ke ritme target, jaga ayunan lengan rileks dan postur tetap tegak.',
      tone: 'lime',
    },
    {
      id: 'push',
      rangeLabel: b3.rangeLabel,
      title: 'All-Out Push',
      label: `${b3.rangeLabel} · All-Out Push`,
      startKm: b3.startKm,
      endKm: b3.endKm,
      deltaSecPerKm: pushPace - cruisePace,
      paceSecPerKm: pushPace,
      paceLabel: `${fmtPace(pushPace)} /km`,
      description: finalKickCue,
      tone: 'amber',
    },
  ];

  return {
    targetDistance,
    targetDistanceKm,
    targetTimeSec: safeTimeSec,
    targetPaceSecPerKm,
    targetPaceLabel: `${fmtPace(targetPaceSecPerKm)} /km`,
    goldenRule: RACE_DAY_GOLDEN_RULE,
    phases,
  };
}

function targetPaceForKm(plan: NegativeSplitPlan, kmNumber: number): number {
  for (const phase of plan.phases) {
    if (kmNumber <= phase.endKm + 1e-6) return phase.paceSecPerKm;
  }
  return plan.phases[2].paceSecPerKm;
}

/** Evaluasi split per kilometer aktual dibanding strategi 3 fase dan deteksi Negative Split. */
export function evaluateRaceSplits(workout: Workout, plan: NegativeSplitPlan): RaceSplitEvaluation {
  const validLaps = (workout.laps ?? []).filter(
    (lap) => Number.isFinite(lap.km) && lap.km > 0 && Number.isFinite(lap.paceSec) && lap.paceSec > 0,
  );

  const splits: RaceSplitComparison[] = validLaps.map((lap, idx) => {
    const targetSec = targetPaceForKm(plan, lap.km);
    const actualSec = Math.round(lap.paceSec);
    const deltaSec = actualSec - targetSec;
    const isLast = idx === validLaps.length - 1 && validLaps.length >= 2;
    const inFirstPhase = lap.km <= plan.phases[0].endKm + 1e-6;

    let statusLabel = 'On Pace';
    let onTarget = true;
    if (isLast && deltaSec <= -4) {
      statusLabel = 'Strong Kick';
    } else if (deltaSec <= -8 && inFirstPhase) {
      statusLabel = 'Agak Cepat';
      onTarget = false;
    } else if (deltaSec <= -4) {
      statusLabel = 'Neg. Split';
    } else if (deltaSec <= 3) {
      statusLabel = inFirstPhase ? 'Terkontrol' : 'On Pace';
    } else if (deltaSec <= 8) {
      statusLabel = 'Stabil';
    } else {
      statusLabel = 'Melambat';
      onTarget = false;
    }

    return {
      km: lap.km,
      label: `KM ${lap.km}`,
      actualPaceSec: actualSec,
      actualPaceLabel: `${fmtPace(actualSec)} /km`,
      targetPaceSec: targetSec,
      targetPaceLabel: fmtPace(targetSec),
      deltaSec,
      statusLabel,
      onTarget,
    };
  });

  let firstHalfPaceSec: number | null = null;
  let secondHalfPaceSec: number | null = null;
  let isNegativeSplit = false;

  if (validLaps.length >= 2) {
    const mid = Math.floor(validLaps.length / 2);
    const first = validLaps.slice(0, mid);
    const second = validLaps.slice(validLaps.length - mid);
    firstHalfPaceSec = Math.round(first.reduce((s, l) => s + l.paceSec, 0) / first.length);
    secondHalfPaceSec = Math.round(second.reduce((s, l) => s + l.paceSec, 0) / second.length);
    isNegativeSplit = secondHalfPaceSec < firstHalfPaceSec;
  } else if (workout.splitRatio != null && Number.isFinite(workout.splitRatio) && workout.splitRatio > 0) {
    isNegativeSplit = workout.splitRatio < 1;
  }

  let splitSummaryLabel = 'Perlu Data Split';
  if (firstHalfPaceSec != null && secondHalfPaceSec != null) {
    const diff = secondHalfPaceSec - firstHalfPaceSec;
    if (diff < 0) splitSummaryLabel = 'Negative Split ✓';
    else if (diff <= 3) splitSummaryLabel = 'Even Split';
    else splitSummaryLabel = 'Positive Split';
  } else if (isNegativeSplit) {
    splitSummaryLabel = 'Negative Split ✓';
  }

  return {
    splits,
    firstHalfPaceSec,
    secondHalfPaceSec,
    isNegativeSplit,
    splitSummaryLabel,
  };
}

function findRaceWorkoutOnDate(
  workouts: ReadonlyArray<Workout>,
  raceDateIso: string,
  minDistanceKm: number,
): Workout | null {
  const matches = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      Number.isFinite(w.date) &&
      isoFromLocal(w.date) === raceDateIso &&
      Number.isFinite(w.distanceKm) &&
      w.distanceKm >= minDistanceKm &&
      Number.isFinite(w.durationSec) &&
      w.durationSec > 0,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const aRace = a.workoutType === 'race' ? 1 : 0;
    const bRace = b.workoutType === 'race' ? 1 : 0;
    if (aRace !== bRace) return bRace - aRace;
    if (b.distanceKm !== a.distanceKm) return b.distanceKm - a.distanceKm;
    return b.date - a.date;
  });
  return matches[0];
}

function checkIsPersonalBest(
  raceWorkout: Workout,
  workouts: ReadonlyArray<Workout>,
  targetDistanceKm: number,
): boolean {
  const minComparableKm = targetDistanceKm * 0.95;
  const maxComparableKm = targetDistanceKm * 1.15;
  if (raceWorkout.distanceKm < minComparableKm) return false;

  const priorTimes = workouts
    .filter(
      (w) =>
        w !== raceWorkout &&
        w.workoutType !== 'walk' &&
        Number.isFinite(w.date) &&
        w.date < raceWorkout.date &&
        Number.isFinite(w.distanceKm) &&
        w.distanceKm >= minComparableKm &&
        w.distanceKm <= maxComparableKm &&
        Number.isFinite(w.durationSec) &&
        w.durationSec > 0,
    )
    .map((w) => w.durationSec);

  if (priorTimes.length === 0) return false;
  return raceWorkout.durationSec < Math.min(...priorTimes);
}

/**
 * Deteksi otomatis status Mode Hari H Lomba:
 * - `null`: bukan hari H target lomba (dan tidak dalam mode pratinjau manual).
 * - `'pre'`: hari H, belum ada sesi lari >= 85% jarak target lomba.
 * - `'post'`: hari H, sudah tercatat sesi lari lomba (>= 85% jarak target).
 */
export function getRaceDayState(
  profile: UserProfile | null | undefined,
  workouts: ReadonlyArray<Workout>,
  opts: RaceDayOptions = {},
): RaceDayState | null {
  if (!profile) return null;
  const now = opts.now ?? Date.now();
  const todayIso = opts.todayIso ?? isoFromLocal(now);
  const hasRaceDate = Number.isFinite(profile.targetRaceDate) && profile.targetRaceDate > 0;
  const raceDateIso = hasRaceDate ? isoFromRaceTs(profile.targetRaceDate) : todayIso;
  const isRaceDay = hasRaceDate && todayIso === raceDateIso;

  if (!isRaceDay && !opts.previewPhase) return null;

  const plan = buildNegativeSplitPlan(
    profile.targetDistance,
    profile.targetTimeSec,
    profile.customDistanceKm,
  );
  const minDistanceKm = plan.targetDistanceKm * RACE_DISTANCE_MATCH_RATIO;
  const raceWorkout = findRaceWorkoutOnDate(workouts, raceDateIso, minDistanceKm);

  const phase: RaceDayPhase = opts.previewPhase ?? (raceWorkout ? 'post' : 'pre');
  const isPreview = !isRaceDay && opts.previewPhase != null;

  const diffFromTargetSec =
    raceWorkout != null ? Math.round(raceWorkout.durationSec - plan.targetTimeSec) : null;
  const isPersonalBest =
    raceWorkout != null ? checkIsPersonalBest(raceWorkout, workouts, plan.targetDistanceKm) : false;
  const splitEvaluation = raceWorkout != null ? evaluateRaceSplits(raceWorkout, plan) : null;

  return {
    phase,
    isPreview,
    raceDateIso,
    todayIso,
    targetDistance: profile.targetDistance,
    targetDistanceKm: plan.targetDistanceKm,
    targetTimeSec: plan.targetTimeSec,
    plan,
    raceWorkout,
    diffFromTargetSec,
    isPersonalBest,
    splitEvaluation,
  };
}

/** Rentang zona target detak jantung lomba (Z4–Z5) sesuai metode HR aktif pada profil (% HRR / % HRmaks). */
export function getRaceHrTarget(
  profile: UserProfile,
  workouts: ReadonlyArray<Workout>,
): RaceHrTarget | null {
  const resolved = resolveMaxHr(profile, [...workouts]);
  const maxHr = resolved ?? (profile.age > 0 ? tanakaMaxHr(profile.age) : null);
  const restHr = zoneRestingHr(profile);
  const z4 = calcHrZonePresetRange(4, maxHr, restHr);
  const z5 = calcHrZonePresetRange(5, maxHr, restHr);
  if (!z4 || !z5) return null;
  return {
    zoneLabel: 'Z4–Z5',
    minBpm: z4.min,
    maxBpm: z5.max,
    rangeLabel: `${z4.min}–${z5.max} bpm`,
    methodLabel: z4.method === 'hrr' ? '% HRR' : '% HRmaks',
  };
}

export const getRaceDayChecklistKey = (raceDateIso: string): string =>
  `${RACE_DAY_CHECKLIST_PREFIX}${raceDateIso}`;

export function loadRaceChecklist(raceDateIso: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(getRaceDayChecklistKey(raceDateIso));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRaceChecklist(raceDateIso: string, checked: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(getRaceDayChecklistKey(raceDateIso), JSON.stringify(checked));
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}

/** Prefix kunci localStorage agar pop-up sambutan Hari H otomatis tampil sekali per tanggal lomba. */
export const RACE_DAY_WELCOMED_PREFIX = 'laju.raceday.welcomed.';

export const getRaceDayWelcomedKey = (raceDateIso: string): string =>
  `${RACE_DAY_WELCOMED_PREFIX}${raceDateIso}`;

export function hasWelcomedRaceDay(raceDateIso: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getRaceDayWelcomedKey(raceDateIso)) === '1';
  } catch {
    return false;
  }
}

export function markRaceDayWelcomed(raceDateIso: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(getRaceDayWelcomedKey(raceDateIso), '1');
  } catch {
    // Abaikan bila localStorage tidak tersedia.
  }
}
