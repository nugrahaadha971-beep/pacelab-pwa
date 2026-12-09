import type { UserProfile, Workout } from './types.ts';
import { efficiencyFactor } from './workload.ts';
import { dayNum, getMondayIso, isoFromLocal } from '../plans/scheduleDates.ts';
import type { IsoDate } from '../plans/scheduleDates.ts';

export type AchievementId =
  | 'single_distance'
  | 'total_distance'
  | 'z2_discipline'
  | 'vo2_max'
  | 'run_economy'
  | 'cadence_mastery'
  | 'consistency_streak'
  | 'early_dusk_runner'
  | 'time_on_feet'
  | 'record_5k';

export type AchievementTierLevel = 0 | 1 | 2 | 3 | 4;
export type AchievementUnlockedLevel = 1 | 2 | 3 | 4;

export type AchievementIconName =
  | 'Trophy'
  | 'Medal'
  | 'HeartPulse'
  | 'Flame'
  | 'Gauge'
  | 'Footprints'
  | 'CalendarCheck'
  | 'Sunrise'
  | 'Timer'
  | 'Zap';

export interface AchievementTierSpec {
  level: AchievementUnlockedLevel;
  tierName: 'Perunggu' | 'Perak' | 'Emas' | 'Berlian';
  targetValue: number;
  targetLabel: string;
}

export interface AchievementDefinition {
  id: AchievementId;
  title: string;
  subtitle: string;
  description: string;
  criteriaText: string;
  icon: AchievementIconName;
  unit: string;
  tiers: readonly [
    AchievementTierSpec,
    AchievementTierSpec,
    AchievementTierSpec,
    AchievementTierSpec,
  ];
}

export interface AchievementRecord {
  id: AchievementId;
  level: AchievementUnlockedLevel;
  unlockedAt: number;
  levelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>>;
  notifiedLevel: AchievementTierLevel;
}

export interface AchievementTierProgress {
  level: AchievementUnlockedLevel;
  tierName: 'Perunggu' | 'Perak' | 'Emas' | 'Berlian';
  pillLabel: string;
  targetValue: number;
  targetLabel: string;
  unlocked: boolean;
  unlockedAt: number | null;
}

export interface AchievementStatus {
  id: AchievementId;
  title: string;
  subtitle: string;
  description: string;
  criteriaText: string;
  icon: AchievementIconName;
  level: AchievementTierLevel;
  previousLevel: AchievementTierLevel;
  tierName: 'Terkunci' | 'Perunggu' | 'Perak' | 'Emas' | 'Berlian';
  tierPillLabel: string;
  isMax: boolean;
  unlocked: boolean;
  unlockedAt: number | null;
  notifiedLevel: AchievementTierLevel;
  notified: boolean;
  nextLevel: AchievementUnlockedLevel | null;
  nextTargetLabel: string | null;
  progressCurrent: number;
  progressTarget: number;
  progressPct: number;
  progressLabel: string;
  detailNote: string;
  tiers: AchievementTierProgress[];
}

export const TIER_NAMES: Record<AchievementTierLevel, 'Terkunci' | 'Perunggu' | 'Perak' | 'Emas' | 'Berlian'> = {
  0: 'Terkunci',
  1: 'Perunggu',
  2: 'Perak',
  3: 'Emas',
  4: 'Berlian',
};

export const TIER_PILL_LABELS: Record<AchievementTierLevel, string> = {
  0: 'Terkunci',
  1: 'Lv.1 Perunggu',
  2: 'Lv.2 Perak',
  3: 'Lv.3 Emas',
  4: 'Lv.4 Berlian',
};

const makeTiers = (
  t1: [number, string],
  t2: [number, string],
  t3: [number, string],
  t4: [number, string],
): [AchievementTierSpec, AchievementTierSpec, AchievementTierSpec, AchievementTierSpec] => [
  { level: 1, tierName: 'Perunggu', targetValue: t1[0], targetLabel: t1[1] },
  { level: 2, tierName: 'Perak', targetValue: t2[0], targetLabel: t2[1] },
  { level: 3, tierName: 'Emas', targetValue: t3[0], targetLabel: t3[1] },
  { level: 4, tierName: 'Berlian', targetValue: t4[0], targetLabel: t4[1] },
];

export const ACHIEVEMENT_DEFINITIONS: ReadonlyArray<AchievementDefinition> = [
  {
    id: 'single_distance',
    title: 'Penjelajah Jarak',
    subtitle: 'Single Run Distance',
    description: 'Menuntaskan jarak terjauh dalam satu sesi lari tunggal.',
    criteriaText: 'Capai jarak 3 km, 5 km, 10 km, hingga 21,1 km (Half Marathon) dalam satu sesi lari.',
    icon: 'Trophy',
    unit: 'km',
    tiers: makeTiers(
      [3, '3 km'],
      [5, '5 km'],
      [10, '10 km'],
      [21.09, '21,1 km (Half Marathon)'],
    ),
  },
  {
    id: 'total_distance',
    title: 'Klub Kilometer',
    subtitle: 'Total Distance',
    description: 'Mengumpulkan akumulasi total jarak lari sepanjang riwayat latihan.',
    criteriaText: 'Total akumulasi jarak lari (eksklusif Jalan Kaki) mencapai 25, 50, 100, hingga 250 km.',
    icon: 'Medal',
    unit: 'km',
    tiers: makeTiers([25, '25 km'], [50, '50 km'], [100, '100 km'], [250, '250 km']),
  },
  {
    id: 'z2_discipline',
    title: 'Disiplin Zona 2',
    subtitle: 'Aerobic Base',
    description: 'Membangun fondasi aerobik lewat lari santai dengan detak jantung terkendali.',
    criteriaText: 'Selesaikan sesi Easy / Long Run durasi ≥ 25 menit dengan rata-rata HR ≤ 144 bpm.',
    icon: 'HeartPulse',
    unit: 'sesi',
    tiers: makeTiers([3, '3 sesi'], [10, '10 sesi'], [25, '25 sesi'], [50, '50 sesi']),
  },
  {
    id: 'vo2_max',
    title: 'VO2 Max Booster',
    subtitle: 'High Intensity',
    description: 'Melatih kapasitas oksigen maksimal melalui latihan kecepatan atau Zona HR 4–5.',
    criteriaText: 'Selesaikan sesi Interval / Tempo, atau total durasi Zona HR 4–5 ≥ 8 menit dalam 1 sesi.',
    icon: 'Flame',
    unit: 'sesi',
    tiers: makeTiers([2, '2 sesi'], [5, '5 sesi'], [12, '12 sesi'], [25, '25 sesi']),
  },
  {
    id: 'run_economy',
    title: 'Run Economy',
    subtitle: 'Efficiency Factor',
    description: 'Meningkatkan efisiensi kecepatan terhadap detak jantung pada rekaman .FIT.',
    criteriaText: 'Capai nilai Efficiency Factor (EF) ≥ 0,68–0,80 pada sesi .FIT minimal 2 km.',
    icon: 'Gauge',
    unit: 'EF',
    tiers: makeTiers([0.68, 'EF ≥ 0,68'], [0.72, 'EF ≥ 0,72'], [0.76, 'EF ≥ 0,76'], [0.80, 'EF ≥ 0,80']),
  },
  {
    id: 'cadence_mastery',
    title: 'Mesin Kadens',
    subtitle: 'Cadence Mastery',
    description: 'Menjaga irama langkah cepat dan efisien sepanjang sesi lari.',
    criteriaText: 'Capai rata-rata kadens ≥ 145–172 spm dalam satu sesi lari minimal 2 km.',
    icon: 'Footprints',
    unit: 'spm',
    tiers: makeTiers(
      [145, '≥ 145 spm'],
      [155, '≥ 155 spm'],
      [165, '≥ 165 spm'],
      [172, '≥ 172 spm'],
    ),
  },
  {
    id: 'consistency_streak',
    title: 'Konsistensi Mingguan',
    subtitle: 'Consistency Streak',
    description: 'Menjaga ritme latihan rutin minimal tiga kali berlari dalam seminggu.',
    criteriaText: 'Kumpulkan jumlah minggu (Senin–Minggu) dengan minimal 3 sesi lari tercatat.',
    icon: 'CalendarCheck',
    unit: 'minggu',
    tiers: makeTiers([1, '1 minggu'], [3, '3 minggu'], [6, '6 minggu'], [12, '12 minggu']),
  },
  {
    id: 'early_dusk_runner',
    title: 'Pejuang Subuh / Sore',
    subtitle: 'Early & Dusk Runner',
    description: 'Konsisten berlari pada jendela waktu pagi subuh atau sore hari.',
    criteriaText: 'Selesaikan sesi lari yang dimulai pukul 04:30–07:00 atau 16:30–18:30 waktu lokal.',
    icon: 'Sunrise',
    unit: 'sesi',
    tiers: makeTiers([3, '3 sesi'], [10, '10 sesi'], [25, '25 sesi'], [50, '50 sesi']),
  },
  {
    id: 'time_on_feet',
    title: 'Ketahanan Durasi',
    subtitle: 'Time on Feet',
    description: 'Melatih daya tahan tubuh berada di lintasan dalam satu sesi tunggal.',
    criteriaText: 'Capai durasi lari terlama dalam satu sesi dari 30 menit hingga 90 menit.',
    icon: 'Timer',
    unit: 'menit',
    tiers: makeTiers([30, '30 menit'], [45, '45 menit'], [60, '60 menit'], [90, '90 menit']),
  },
  {
    id: 'record_5k',
    title: 'Pengejar Rekor 5K',
    subtitle: '5K Pace Milestone',
    description: 'Menajamkan catatan waktu tempuh 5 kilometer dari sesi minimal 5 km.',
    criteriaText: 'Catat waktu tempuh ekuivalen 5K tercepat (dari sesi ≥ 5 km) hingga ≤ 35:00.',
    icon: 'Zap',
    unit: 'waktu',
    tiers: makeTiers(
      [3000, '≤ 50:00'],
      [2700, '≤ 45:00'],
      [2400, '≤ 40:00'],
      [2100, '≤ 35:00'],
    ),
  },
];

const fmtNum = (n: number, digits = 1): string => n.toFixed(digits).replace('.', ',');
const clampPct = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));
const fmtMmSs = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

export function mergeAchievementRecords(
  a: ReadonlyArray<AchievementRecord>,
  b: ReadonlyArray<AchievementRecord>,
): AchievementRecord[] {
  const map = new Map<AchievementId, AchievementRecord>();
  for (const r of [...a, ...b]) {
    const prev = map.get(r.id);
    if (!prev) {
      map.set(r.id, {
        ...r,
        levelUnlockedAt: { ...r.levelUnlockedAt },
      });
      continue;
    }
    const level = Math.max(prev.level, r.level) as AchievementUnlockedLevel;
    const levelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>> = {};
    for (const t of [1, 2, 3, 4] as const) {
      const pTs = prev.levelUnlockedAt?.[t];
      const cTs = r.levelUnlockedAt?.[t];
      if (pTs != null && cTs != null) levelUnlockedAt[t] = Math.min(pTs, cTs);
      else if (pTs != null) levelUnlockedAt[t] = pTs;
      else if (cTs != null) levelUnlockedAt[t] = cTs;
    }
    const notifiedLevel = Math.min(
      level,
      Math.max(prev.notifiedLevel, r.notifiedLevel),
    ) as AchievementTierLevel;
    map.set(r.id, {
      id: r.id,
      level,
      unlockedAt: Math.min(prev.unlockedAt, r.unlockedAt),
      levelUnlockedAt,
      notifiedLevel,
    });
  }
  return [...map.values()];
}

function z45DurationSec(w: Workout, maxHr: number | null): number {
  if (!Number.isFinite(w.durationSec) || w.durationSec <= 0) return 0;
  if (w.hrZonePct && w.hrZonePct.length === 5) {
    const pct = (w.hrZonePct[3] ?? 0) + (w.hrZonePct[4] ?? 0);
    if (Number.isFinite(pct) && pct > 0) {
      return (w.durationSec * pct) / 100;
    }
  }
  if (maxHr != null && maxHr > 0) {
    const threshold = 0.8 * maxHr;
    if (w.laps.length > 0) {
      const lapSec = w.laps.reduce(
        (sum, lap) =>
          lap.avgHr != null && lap.avgHr >= threshold && lap.paceSec > 0 ? sum + lap.paceSec : sum,
        0,
      );
      if (lapSec > 0) return lapSec;
    }
    if (w.avgHr != null && w.avgHr >= threshold) {
      return w.durationSec;
    }
  }
  return 0;
}

function isEarlyOrDuskTime(ts: number): boolean {
  const dt = new Date(ts);
  const mins = dt.getHours() * 60 + dt.getMinutes();
  const isDawn = mins >= 270 && mins <= 420; // 04:30 – 07:00
  const isDusk = mins >= 990 && mins <= 1110; // 16:30 – 18:30
  return isDawn || isDusk;
}

interface ComputedEval {
  computedLevel: AchievementTierLevel;
  computedLevelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>>;
  metricValue: number | null;
  progressCurrentForTier: (nextTarget: number) => number;
  progressPctForTier: (level: AchievementTierLevel, nextTarget: number | null) => number;
  progressLabelForTier: (level: AchievementTierLevel, nextTier: AchievementTierSpec | null) => string;
  detailNoteForTier: (level: AchievementTierLevel, nextTier: AchievementTierSpec | null) => string;
}

function evalHigherIsBetter(
  def: AchievementDefinition,
  events: ReadonlyArray<{ date: number; value: number }>,
  mode: 'max' | 'count' | 'sum',
  formatValue: (v: number) => string,
  emptyNote: string,
): ComputedEval {
  const levelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>> = {};
  let bestOrTotal = 0;

  for (const ev of events) {
    if (!Number.isFinite(ev.value) || ev.value <= 0) continue;
    if (mode === 'max') {
      if (ev.value > bestOrTotal) bestOrTotal = ev.value;
    } else if (mode === 'sum') {
      bestOrTotal += ev.value;
    } else {
      bestOrTotal += 1;
    }

    const compareVal = Number(bestOrTotal.toFixed(6));
    for (const t of def.tiers) {
      if (compareVal >= t.targetValue && levelUnlockedAt[t.level] === undefined) {
        levelUnlockedAt[t.level] = ev.date;
      }
    }
  }

  let computedLevel: AchievementTierLevel = 0;
  for (const t of def.tiers) {
    if (levelUnlockedAt[t.level] !== undefined) computedLevel = t.level;
  }

  return {
    computedLevel,
    computedLevelUnlockedAt: levelUnlockedAt,
    metricValue: bestOrTotal,
    progressCurrentForTier: (nextTarget) => Math.min(nextTarget, Number(bestOrTotal.toFixed(2))),
    progressPctForTier: (level, nextTarget) => {
      if (level >= 4 || nextTarget == null) return 100;
      return clampPct((bestOrTotal / Math.max(0.0001, nextTarget)) * 100);
    },
    progressLabelForTier: (level, nextTier) => {
      if (level >= 4 || !nextTier) return `${formatValue(bestOrTotal)} · MAX`;
      return `${formatValue(bestOrTotal)} / ${nextTier.targetLabel}`;
    },
    detailNoteForTier: (level, nextTier) => {
      if (bestOrTotal <= 0) return emptyNote;
      if (level >= 4 || !nextTier) {
        return `Pencapaian tertinggi diraih dengan catatan ${formatValue(bestOrTotal)} (Level 4 Berlian).`;
      }
      return `Tercatat ${formatValue(bestOrTotal)} · target Lv.${nextTier.level} (${nextTier.tierName}): ${nextTier.targetLabel}.`;
    },
  };
}

export interface EvaluateAchievementsInput {
  workouts: ReadonlyArray<Workout>;
  profile?: Pick<UserProfile, 'maxHr'> | null;
  existing?: ReadonlyArray<AchievementRecord>;
  now?: number;
}

export function evaluateAchievementsFromData(input: EvaluateAchievementsInput): {
  statuses: AchievementStatus[];
  records: AchievementRecord[];
  newlyUnlocked: AchievementStatus[];
  totalLevelsUnlocked: number;
  maxLevelsTotal: number;
} {
  const now = input.now ?? Date.now();
  const maxHr = input.profile?.maxHr && Number.isFinite(input.profile.maxHr) ? input.profile.maxHr : null;
  const existingMap = new Map<AchievementId, AchievementRecord>();
  for (const rec of input.existing ?? []) {
    existingMap.set(rec.id, rec);
  }

  // Eksklusif sesi lari (kecualikan aktivitas 'walk')
  const runWorkouts = [...input.workouts]
    .filter((w) => w.workoutType !== 'walk' && Number.isFinite(w.date) && w.date <= now)
    .sort((a, b) => a.date - b.date);

  const defMap = new Map<AchievementId, AchievementDefinition>(ACHIEVEMENT_DEFINITIONS.map((d) => [d.id, d]));

  // 1. Penjelajah Jarak
  const evalSingleDistance = evalHigherIsBetter(
    defMap.get('single_distance')!,
    runWorkouts.map((w) => ({ date: w.date, value: w.distanceKm })),
    'max',
    (v) => `${fmtNum(v, 1)} km`,
    'Belum ada sesi lari yang tercatat.',
  );

  // 2. Klub Kilometer
  const evalTotalDistance = evalHigherIsBetter(
    defMap.get('total_distance')!,
    runWorkouts.map((w) => ({ date: w.date, value: w.distanceKm })),
    'sum',
    (v) => `${fmtNum(v, 1)} km`,
    'Belum ada akumulasi jarak lari yang tercatat.',
  );

  // 3. Disiplin Zona 2 (Easy / Long Run >= 25 menit dengan avgHr <= 144 bpm)
  const z2Events = runWorkouts
    .filter(
      (w) =>
        (w.workoutType === 'easy' || w.workoutType === 'long_run') &&
        w.durationSec >= 1500 &&
        w.avgHr != null &&
        Number.isFinite(w.avgHr) &&
        w.avgHr > 0 &&
        w.avgHr <= 144,
    )
    .map((w) => ({ date: w.date, value: 1 }));
  const evalZ2 = evalHigherIsBetter(
    defMap.get('z2_discipline')!,
    z2Events,
    'count',
    (v) => `${Math.round(v)} sesi`,
    'Belum ada sesi Easy/Long Run ≥ 25 menit dengan HR ≤ 144 bpm.',
  );

  // 4. VO2 Max Booster (Interval/Tempo ATAU durasi HR Z4-Z5 >= 8 menit)
  const vo2Events = runWorkouts
    .filter((w) => w.workoutType === 'interval' || w.workoutType === 'tempo' || z45DurationSec(w, maxHr) >= 480)
    .map((w) => ({ date: w.date, value: 1 }));
  const evalVo2 = evalHigherIsBetter(
    defMap.get('vo2_max')!,
    vo2Events,
    'count',
    (v) => `${Math.round(v)} sesi`,
    'Belum ada sesi Interval/Tempo atau Zona HR 4–5 ≥ 8 menit.',
  );

  // 5. Run Economy (EF pada sesi .FIT >= 2 km)
  const efEvents: Array<{ date: number; value: number }> = [];
  for (const w of runWorkouts) {
    if (w.source !== 'fit' || !Number.isFinite(w.distanceKm) || w.distanceKm < 2) continue;
    const ef = w.efficiencyFactor ?? efficiencyFactor(w);
    if (ef != null && Number.isFinite(ef) && ef > 0) {
      efEvents.push({ date: w.date, value: ef });
    }
  }
  const evalRunEconomy = evalHigherIsBetter(
    defMap.get('run_economy')!,
    efEvents,
    'max',
    (v) => `EF ${fmtNum(v, 2)}`,
    'Belum ada sesi .FIT ≥ 2 km dengan data Efisiensi Aerobik.',
  );

  // 6. Mesin Kadens (avgCadence pada sesi >= 2 km)
  const cadEvents = runWorkouts
    .filter(
      (w) =>
        Number.isFinite(w.distanceKm) &&
        w.distanceKm >= 2 &&
        w.avgCadence != null &&
        Number.isFinite(w.avgCadence) &&
        w.avgCadence > 0,
    )
    .map((w) => ({ date: w.date, value: w.avgCadence as number }));
  const evalCadence = evalHigherIsBetter(
    defMap.get('cadence_mastery')!,
    cadEvents,
    'max',
    (v) => `${Math.round(v)} spm`,
    'Belum ada sesi lari ≥ 2 km dengan data kadens rata-rata.',
  );

  // 7. Konsistensi Mingguan (jumlah minggu dengan >= 3 sesi lari)
  const weekRuns = new Map<IsoDate, { count: number; thirdAt: number | null }>();
  for (const w of runWorkouts) {
    const mon = getMondayIso(isoFromLocal(w.date));
    const cur = weekRuns.get(mon) ?? { count: 0, thirdAt: null };
    cur.count += 1;
    if (cur.count === 3) cur.thirdAt = w.date;
    weekRuns.set(mon, cur);
  }
  const qualifiedWeekEvents = [...weekRuns.entries()]
    .filter(([, info]) => info.count >= 3 && info.thirdAt != null)
    .sort((a, b) => dayNum(a[0]) - dayNum(b[0]))
    .map(([, info]) => ({ date: info.thirdAt as number, value: 1 }));
  const evalConsistency = evalHigherIsBetter(
    defMap.get('consistency_streak')!,
    qualifiedWeekEvents,
    'count',
    (v) => `${Math.round(v)} minggu`,
    'Belum ada minggu dengan minimal 3 sesi lari tercatat.',
  );

  // 8. Pejuang Subuh / Sore (04:30-07:00 atau 16:30-18:30)
  const dawnDuskEvents = runWorkouts
    .filter((w) => isEarlyOrDuskTime(w.date))
    .map((w) => ({ date: w.date, value: 1 }));
  const evalDawnDusk = evalHigherIsBetter(
    defMap.get('early_dusk_runner')!,
    dawnDuskEvents,
    'count',
    (v) => `${Math.round(v)} sesi`,
    'Belum ada sesi lari yang dimulai pada 04:30–07:00 atau 16:30–18:30.',
  );

  // 9. Ketahanan Durasi (durasi terlama dalam menit)
  const durationEvents = runWorkouts
    .filter((w) => Number.isFinite(w.durationSec) && w.durationSec > 0)
    .map((w) => ({ date: w.date, value: w.durationSec / 60 }));
  const evalTimeOnFeet = evalHigherIsBetter(
    defMap.get('time_on_feet')!,
    durationEvents,
    'max',
    (v) => `${Math.round(v)} menit`,
    'Belum ada durasi lari yang tercatat.',
  );

  // 10. Pengejar Rekor 5K (waktu 5K tercepat dari sesi >= 5 km)
  const record5kDef = defMap.get('record_5k')!;
  const record5kUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>> = {};
  let best5kSec: number | null = null;
  for (const w of runWorkouts) {
    if (!Number.isFinite(w.distanceKm) || w.distanceKm < 5 || !Number.isFinite(w.durationSec) || w.durationSec <= 0) {
      continue;
    }
    const eq5k = (w.durationSec / w.distanceKm) * 5;
    if (!Number.isFinite(eq5k) || eq5k <= 0) continue;
    if (best5kSec === null || eq5k < best5kSec) {
      best5kSec = eq5k;
    }
    for (const t of record5kDef.tiers) {
      if (eq5k <= t.targetValue && record5kUnlockedAt[t.level] === undefined) {
        record5kUnlockedAt[t.level] = w.date;
      }
    }
  }
  let record5kLevel: AchievementTierLevel = 0;
  for (const t of record5kDef.tiers) {
    if (record5kUnlockedAt[t.level] !== undefined) record5kLevel = t.level;
  }
  const evalRecord5k: ComputedEval = {
    computedLevel: record5kLevel,
    computedLevelUnlockedAt: record5kUnlockedAt,
    metricValue: best5kSec,
    progressCurrentForTier: () => (best5kSec != null ? Math.round(best5kSec) : 0),
    progressPctForTier: (level, nextTarget) => {
      if (level >= 4 || nextTarget == null) return 100;
      if (best5kSec == null) return 0;
      if (level === 0) {
        if (best5kSec <= nextTarget) return 100;
        const baseline = 3900; // 65:00
        if (best5kSec >= baseline) return 8;
        return Math.max(8, clampPct(((baseline - best5kSec) / (baseline - nextTarget)) * 100));
      }
      const prevTarget = record5kDef.tiers[level - 1].targetValue;
      return Math.max(8, clampPct(((prevTarget - best5kSec) / Math.max(1, prevTarget - nextTarget)) * 100));
    },
    progressLabelForTier: (level, nextTier) => {
      if (best5kSec == null) return nextTier ? `Target ${nextTier.targetLabel}` : 'Belum ada ≥ 5 km';
      if (level >= 4 || !nextTier) return `${fmtMmSs(best5kSec)} · MAX`;
      return `${fmtMmSs(best5kSec)} → ${nextTier.targetLabel}`;
    },
    detailNoteForTier: (level, nextTier) => {
      if (best5kSec == null) {
        return 'Selesaikan sesi lari minimal 5,0 km untuk mencatat waktu 5K tercepat.';
      }
      if (level >= 4 || !nextTier) {
        return `Rekor ekuivalen 5K terbaik ${fmtMmSs(best5kSec)} (Level 4 Berlian tercapai).`;
      }
      return `Waktu 5K terbaik saat ini ${fmtMmSs(best5kSec)} · target Lv.${nextTier.level} (${nextTier.tierName}): ${nextTier.targetLabel}.`;
    },
  };

  const evalById: Record<AchievementId, ComputedEval> = {
    single_distance: evalSingleDistance,
    total_distance: evalTotalDistance,
    z2_discipline: evalZ2,
    vo2_max: evalVo2,
    run_economy: evalRunEconomy,
    cadence_mastery: evalCadence,
    consistency_streak: evalConsistency,
    early_dusk_runner: evalDawnDusk,
    time_on_feet: evalTimeOnFeet,
    record_5k: evalRecord5k,
  };

  const statuses: AchievementStatus[] = [];
  const records: AchievementRecord[] = [];
  const newlyUnlocked: AchievementStatus[] = [];
  let totalLevelsUnlocked = 0;

  for (const def of ACHIEVEMENT_DEFINITIONS) {
    const res = evalById[def.id];
    const prev = existingMap.get(def.id);
    const prevLevel: AchievementTierLevel = prev?.level ?? 0;
    const effectiveLevel = Math.max(res.computedLevel, prevLevel) as AchievementTierLevel;
    totalLevelsUnlocked += effectiveLevel;

    const levelUnlockedAt: Partial<Record<AchievementUnlockedLevel, number>> = {};
    for (const t of def.tiers) {
      if (t.level <= effectiveLevel) {
        levelUnlockedAt[t.level] =
          prev?.levelUnlockedAt?.[t.level] ??
          res.computedLevelUnlockedAt[t.level] ??
          prev?.unlockedAt ??
          now;
      }
    }

    const unlockedAt =
      effectiveLevel > 0
        ? (levelUnlockedAt[effectiveLevel as AchievementUnlockedLevel] ?? prev?.unlockedAt ?? now)
        : null;

    const notifiedLevel = prev
      ? (Math.min(effectiveLevel, prev.notifiedLevel) as AchievementTierLevel)
      : (0 as AchievementTierLevel);

    if (effectiveLevel > 0 && unlockedAt !== null) {
      records.push({
        id: def.id,
        level: effectiveLevel as AchievementUnlockedLevel,
        unlockedAt,
        levelUnlockedAt,
        notifiedLevel,
      });
    }

    const nextTier: AchievementTierSpec | null =
      effectiveLevel < 4
        ? ((def.tiers as ReadonlyArray<AchievementTierSpec>)[effectiveLevel] ?? null)
        : null;
    const nextLevel = nextTier ? nextTier.level : null;
    const nextTargetVal = nextTier ? nextTier.targetValue : def.tiers[3].targetValue;

    const tiersProgress: AchievementTierProgress[] = def.tiers.map((t) => ({
      level: t.level,
      tierName: t.tierName,
      pillLabel: TIER_PILL_LABELS[t.level],
      targetValue: t.targetValue,
      targetLabel: t.targetLabel,
      unlocked: t.level <= effectiveLevel,
      unlockedAt: t.level <= effectiveLevel ? (levelUnlockedAt[t.level] ?? null) : null,
    }));

    const status: AchievementStatus = {
      id: def.id,
      title: def.title,
      subtitle: def.subtitle,
      description: def.description,
      criteriaText: def.criteriaText,
      icon: def.icon,
      level: effectiveLevel,
      previousLevel: notifiedLevel,
      tierName: TIER_NAMES[effectiveLevel],
      tierPillLabel: TIER_PILL_LABELS[effectiveLevel],
      isMax: effectiveLevel === 4,
      unlocked: effectiveLevel > 0,
      unlockedAt,
      notifiedLevel,
      notified: notifiedLevel >= effectiveLevel,
      nextLevel,
      nextTargetLabel: nextTier ? nextTier.targetLabel : null,
      progressCurrent:
        effectiveLevel >= 4 ? def.tiers[3].targetValue : res.progressCurrentForTier(nextTargetVal),
      progressTarget: nextTargetVal,
      progressPct: res.progressPctForTier(effectiveLevel, nextTier ? nextTier.targetValue : null),
      progressLabel: res.progressLabelForTier(effectiveLevel, nextTier),
      detailNote: res.detailNoteForTier(effectiveLevel, nextTier),
      tiers: tiersProgress,
    };

    statuses.push(status);
    if (effectiveLevel > notifiedLevel) {
      newlyUnlocked.push(status);
    }
  }

  return {
    statuses,
    records,
    newlyUnlocked,
    totalLevelsUnlocked,
    maxLevelsTotal: ACHIEVEMENT_DEFINITIONS.length * 4,
  };
}
