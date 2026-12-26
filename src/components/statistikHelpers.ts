// Fungsi murni pengolah data Statistik, grafik Cubic Bezier, blok split per-km, dan ringkasan 80/20.
// Tanpa ketergantungan DOM agar dapat diuji langsung di node:test.
import {
  calcZoneWeightedTrimpV2,
  classifyHrZoneIndex,
  resolveHrBoundsV2,
} from '../analytics/engineV2.ts';
import { computeWeightedHalfSplit } from '../analytics/sessionAnalysis.ts';
import {
  EASY_RATIO_RANGE,
  MAX_VALID_HR_BPM,
  MIN_VALID_HR_BPM,
} from '../analytics/thresholds.ts';
import type { UserProfile, Workout, WorkoutType } from '../analytics/types.ts';
import { DAY_MS, efficiencyFactor, safeDivide } from '../analytics/workload.ts';
import { fmtPace } from '../plans/pace.ts';
import { isoFromLocal } from '../plans/scheduleDates.ts';
import { calcAllShoesMileage, type ShoeItem, type ShoeStatus } from '../plans/shoeStore.ts';

export type TrendMetric = 'pace' | 'trimp' | 'ef';
export type TrendRangeDays = 14 | 28 | 90;

export interface Consistency14DaysSummary {
  sessions: number;
  totalKm: number;
  activeDots: boolean[]; // 14 hari dari terlama (H-13) hingga hari ini (H-0)
}

export type Intensity8020Status = 'insufficient' | 'balanced' | 'too_hard' | 'base_building';

export interface Intensity8020Summary {
  easyPct: number;
  hardPct: number;
  hasData: boolean;
  totalMinutes: number;
  intensityStatus: Intensity8020Status;
  statusLabel: string;
  isIdeal: boolean;
}

export interface TrendChartPoint {
  id: string;
  dateMs: number;
  shortLabel: string;
  dateFull: string;
  title: string;
  value: number;
  valStr: string;
  norm: number;
  hrStr: string;
  deltaStr: string;
  deltaPositive: boolean;
}

export interface TrendChartSeries {
  points: TrendChartPoint[];
  avgNorm: number;
  avgLabel: string;
  hasData: boolean;
}

export type SplitBlockZone = 'steady' | 'target' | 'push';

export interface WorkoutSplitBlock {
  kmLabel: string;
  kmNum: number;
  paceSec: number;
  paceStr: string;
  hr: number | null;
  zone: SplitBlockZone;
  isFastest: boolean;
  deltaSec: number;
  widthPct: number;
}

export interface WorkoutSplitAnalysis {
  blocks: WorkoutSplitBlock[];
  isEstimated: boolean;
  strategyLabel: string;
  strategyTone: 'good' | 'info' | 'warn';
  avgPaceSec: number;
  avgBarWidthPct: number;
}

export interface ActiveShoeSummary {
  id: string;
  name: string;
  totalKm: number;
  maxKm: number;
  pctUsed: number;
  pctRemaining: number;
  status: ShoeStatus;
}

const TYPE_TITLE_ID: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  tempo: 'Tempo Run',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Race Day',
  walk: 'Jalan Kaki',
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const SHORT_DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function isValidRun(w: Workout, now: number): boolean {
  return (
    w.workoutType !== 'walk' &&
    Number.isFinite(w.date) &&
    w.date <= now &&
    Number.isFinite(w.distanceKm) &&
    w.distanceKm > 0 &&
    Number.isFinite(w.durationSec) &&
    w.durationSec > 0
  );
}

export function fmtShortDateChart(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

export function fmtFullDateId(ts: number): string {
  const d = new Date(ts);
  return `${SHORT_DAYS[d.getDay()]}, ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtShortWeekdayDate(ts: number): string {
  const d = new Date(ts);
  return `${SHORT_DAYS[d.getDay()]}, ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
}

export function fmtCompactDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0:00';
  const sec = Math.round(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatWorkoutDisplayTitle(w: Pick<Workout, 'workoutType' | 'distanceKm' | 'note'>): string {
  const cleanNote = w.note?.trim();
  const base = TYPE_TITLE_ID[w.workoutType] ?? 'Lari';
  if (cleanNote) {
    const snippet = cleanNote.length > 44 ? `${cleanNote.slice(0, 41)}...` : cleanNote;
    return snippet;
  }
  if (w.workoutType === 'walk') {
    return `Jalan Kaki ${w.distanceKm.toFixed(2).replace(/\.00$/, '')} km`;
  }
  return `${base} ${w.distanceKm.toFixed(2).replace(/\.00$/, '')} km`;
}

export function build14DayConsistencyDots(
  workouts: ReadonlyArray<Workout>,
  now = Date.now(),
): Consistency14DaysSummary {
  const runs = workouts.filter((w) => isValidRun(w, now) && w.date >= now - 14 * DAY_MS);
  const activeDaySet = new Set(runs.map((w) => isoFromLocal(w.date)));
  const activeDots: boolean[] = [];

  for (let offset = 13; offset >= 0; offset--) {
    const dayIso = isoFromLocal(now - offset * DAY_MS);
    activeDots.push(activeDaySet.has(dayIso));
  }

  const totalKm = Math.round(runs.reduce((s, w) => s + w.distanceKm, 0) * 10) / 10;
  return {
    sessions: runs.length,
    totalKm,
    activeDots,
  };
}

export function calc8020IntensitySplit(
  workouts: ReadonlyArray<Workout>,
  profile: UserProfile,
  now = Date.now(),
): Intensity8020Summary {
  const cutoff = now - 28 * DAY_MS;
  const runs = workouts.filter((w) => isValidRun(w, now) && w.date > cutoff);

  if (runs.length === 0) {
    return {
      easyPct: 0,
      hardPct: 0,
      hasData: false,
      totalMinutes: 0,
      intensityStatus: 'insufficient',
      statusLabel: 'Belum ada data lari',
      isIdeal: false,
    };
  }

  const hrBounds = resolveHrBoundsV2(profile, runs);
  const { maxHr, restingHr: restHr, hrMethod } = hrBounds;

  let easySec = 0;
  let hardSec = 0;

  for (const w of runs) {
    if (w.hrZonePct && w.hrZonePct.length === 5) {
      const zSum = w.hrZonePct.reduce((a, b) => a + b, 0);
      if (zSum > 0) {
        const easyShare = (w.hrZonePct[0] + w.hrZonePct[1]) / zSum;
        easySec += w.durationSec * easyShare;
        hardSec += w.durationSec * (1 - easyShare);
        continue;
      }
    }

    const hrLaps = w.laps.filter((l) => l.avgHr != null && l.avgHr > 0 && l.paceSec > 0);
    if (hrLaps.length > 0) {
      let lapEasySec = 0;
      let lapTotalSec = 0;
      for (const lap of hrLaps) {
        const distKm =
          lap.distM != null && Number.isFinite(lap.distM) && lap.distM > 0 ? lap.distM / 1000 : 1;
        const lapDur = lap.paceSec * distKm;
        const zoneIdx = classifyHrZoneIndex(lap.avgHr as number, restHr, maxHr, hrMethod);
        lapTotalSec += lapDur;
        if (zoneIdx <= 1) lapEasySec += lapDur;
      }
      if (lapTotalSec > 0) {
        const share = lapEasySec / lapTotalSec;
        easySec += w.durationSec * share;
        hardSec += w.durationSec * (1 - share);
        continue;
      }
    }

    if (w.avgHr != null && w.avgHr > 0) {
      const zoneIdx = classifyHrZoneIndex(w.avgHr, restHr, maxHr, hrMethod);
      if (zoneIdx <= 1) {
        easySec += w.durationSec;
      } else {
        hardSec += w.durationSec;
      }
      continue;
    }

    // Fallback tanpa HR: gunakan tipe sesi
    if (w.workoutType === 'easy' || w.workoutType === 'long_run') {
      easySec += w.durationSec;
    } else {
      hardSec += w.durationSec;
    }
  }

  const totalSec = easySec + hardSec;
  if (totalSec <= 0) {
    return {
      easyPct: 0,
      hardPct: 0,
      hasData: false,
      totalMinutes: 0,
      intensityStatus: 'insufficient',
      statusLabel: 'Belum ada data lari',
      isIdeal: false,
    };
  }

  const [easyMinPct, easyMaxPct] = EASY_RATIO_RANGE;
  const easyPct = Math.round((easySec / totalSec) * 100);
  const hardPct = Math.max(0, 100 - easyPct);
  let intensityStatus: Intensity8020Status;
  let isIdeal = false;
  let statusLabel: string;

  if (easyPct >= easyMinPct && easyPct <= easyMaxPct) {
    intensityStatus = 'balanced';
    isIdeal = true;
    statusLabel = `Ideal ${easyMinPct}–${easyMaxPct}% Mudah`;
  } else if (easyPct > easyMaxPct) {
    intensityStatus = 'base_building';
    isIdeal = false;
    statusLabel = `Fondasi Aerobik (>${easyMaxPct}%)`;
  } else {
    intensityStatus = 'too_hard';
    isIdeal = false;
    statusLabel = easyPct >= 60 ? 'Perlu lebih santai' : 'Terlalu keras';
  }

  return {
    easyPct,
    hardPct,
    hasData: true,
    totalMinutes: Math.round(totalSec / 60),
    intensityStatus,
    statusLabel,
    isIdeal,
  };
}

function normalizeLinear(val: number, min: number, max: number, invert = false): number {
  if (!Number.isFinite(val)) return 52;
  const span = max - min;
  if (span <= 1e-6) return 56;
  const rawRatio = (val - min) / span;
  const ratio = invert ? 1 - rawRatio : rawRatio;
  return Math.round(Math.max(18, Math.min(86, 20 + ratio * 64)));
}

export function buildTrendChartSeries(
  workouts: ReadonlyArray<Workout>,
  profile: UserProfile,
  metric: TrendMetric,
  rangeDays: TrendRangeDays,
  now = Date.now(),
): TrendChartSeries {
  const cutoff = now - rangeDays * DAY_MS;
  const runs = workouts
    .filter((w) => isValidRun(w, now) && w.date >= cutoff)
    .sort((a, b) => a.date - b.date);

  interface RawPoint {
    id: string;
    dateMs: number;
    shortLabel: string;
    dateFull: string;
    title: string;
    value: number;
    hr: number | null;
  }

  const rawPoints: RawPoint[] = [];

  const hrBounds = resolveHrBoundsV2(profile, runs);

  for (const w of runs) {
    let val: number | null = null;
    if (metric === 'pace') {
      val = w.avgPaceSecPerKm > 0 && Number.isFinite(w.avgPaceSecPerKm) ? w.avgPaceSecPerKm : null;
    } else if (metric === 'trimp') {
      const t = calcZoneWeightedTrimpV2(w, hrBounds);
      val = Number.isFinite(t) && t > 0 ? t : null;
    } else {
      const ef = w.efficiencyFactor ?? efficiencyFactor(w);
      val = ef != null && Number.isFinite(ef) && ef > 0 ? ef : null;
    }
    if (val == null) continue;

    rawPoints.push({
      id: `${w.id ?? w.date}`,
      dateMs: w.date,
      shortLabel: fmtShortDateChart(w.date),
      dateFull: fmtShortWeekdayDate(w.date),
      title: formatWorkoutDisplayTitle(w),
      value: val,
      hr: w.avgHr != null && w.avgHr > 0 ? Math.round(w.avgHr) : null,
    });
  }

  if (rawPoints.length === 0) {
    return { points: [], avgNorm: 50, avgLabel: 'Avg –', hasData: false };
  }

  // Batasi maksimal 10 titik terbaru agar SVG 340px tidak sesak pada perangkat mobile
  const capped = rawPoints.length > 10 ? rawPoints.slice(-10) : rawPoints;
  const values = capped.map((p) => p.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const avgVal = safeDivide(values.reduce((s, v) => s + v, 0), values.length, values[0]);

  const invert = metric === 'pace';
  const points: TrendChartPoint[] = capped.map((p) => {
    const norm = normalizeLinear(p.value, minVal, maxVal, invert);
    const hrStr = p.hr != null ? `${p.hr} bpm` : 'Tanpa HR';

    if (metric === 'pace') {
      const diffSec = Math.round(p.value - avgVal);
      const deltaStr =
        diffSec === 0
          ? 'Sesuai rata-rata'
          : diffSec < 0
            ? `${diffSec} dtk vs avg`
            : `+${diffSec} dtk vs avg`;
      return {
        id: p.id,
        dateMs: p.dateMs,
        shortLabel: p.shortLabel,
        dateFull: p.dateFull,
        title: p.title,
        value: p.value,
        valStr: `${fmtPace(p.value)} /km`,
        norm,
        hrStr,
        deltaStr,
        deltaPositive: diffSec <= 0,
      };
    }

    if (metric === 'trimp') {
      const diffPct = avgVal > 0 ? Math.round(((p.value - avgVal) / avgVal) * 100) : 0;
      const rounded = Math.round(p.value);
      return {
        id: p.id,
        dateMs: p.dateMs,
        shortLabel: p.shortLabel,
        dateFull: p.dateFull,
        title: p.title,
        value: p.value,
        valStr: `${rounded} pts`,
        norm,
        hrStr,
        deltaStr: diffPct === 0 ? 'Rata-rata beban' : `${diffPct > 0 ? '+' : ''}${diffPct}% vs avg`,
        deltaPositive: diffPct >= -10 && diffPct <= 35,
      };
    }

    const diffPct = avgVal > 0 ? ((p.value - avgVal) / avgVal) * 100 : 0;
    const diffRounded = Math.round(diffPct * 10) / 10;
    return {
      id: p.id,
      dateMs: p.dateMs,
      shortLabel: p.shortLabel,
      dateFull: p.dateFull,
      title: p.title,
      value: p.value,
      valStr: `${p.value.toFixed(2).replace('.', ',')} EF`,
      norm,
      hrStr,
      deltaStr:
        Math.abs(diffRounded) < 0.2
          ? 'Stabil di rata-rata'
          : `${diffRounded > 0 ? '+' : ''}${diffRounded.toFixed(1).replace('.', ',')}% vs avg`,
      deltaPositive: diffRounded >= 0,
    };
  });

  const avgNorm = normalizeLinear(avgVal, minVal, maxVal, invert);
  const avgLabel =
    metric === 'pace'
      ? `Avg ${fmtPace(avgVal)} /km`
      : metric === 'trimp'
        ? `Avg ${Math.round(avgVal)} pts`
        : `Avg ${avgVal.toFixed(2).replace('.', ',')}`;

  return {
    points,
    avgNorm,
    avgLabel,
    hasData: true,
  };
}

export function buildSmoothBezierPath(pts: ReadonlyArray<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cpx1 = p0.x + (p1.x - p0.x) * 0.42;
    const cpy1 = p0.y;
    const cpx2 = p0.x + (p1.x - p0.x) * 0.58;
    const cpy2 = p1.y;
    d += ` C ${cpx1.toFixed(1)} ${cpy1.toFixed(1)}, ${cpx2.toFixed(1)} ${cpy2.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export function getSplitBarWidthPct(paceSec: number, allPaces: ReadonlyArray<number>): number {
  if (allPaces.length === 0) return 72;
  const slowest = Math.max(...allPaces);
  const fastest = Math.min(...allPaces);
  const span = Math.max(25, slowest - fastest + 18);
  const ratio = (slowest + 12 - paceSec) / span;
  return Math.round(Math.max(46, Math.min(96, 48 + ratio * 48)));
}

function classifySplitZone(
  paceSec: number,
  avgPaceSec: number,
  fastestPaceSec: number,
): SplitBlockZone {
  if (paceSec <= fastestPaceSec + 2 && paceSec <= avgPaceSec - 8) return 'push';
  if (paceSec <= avgPaceSec + 2) return 'target';
  return 'steady';
}

/** Menghasilkan blok split per-km dari data `workout.laps`, atau estimasi deterministik bila input manual tidak memiliki lap. */
export function buildWorkoutSplitAnalysis(
  workout: Workout,
): WorkoutSplitAnalysis {
  const validLaps = workout.laps.filter((l) => Number.isFinite(l.paceSec) && l.paceSec > 0);
  const baseAvgPace =
    workout.avgPaceSecPerKm > 0 && Number.isFinite(workout.avgPaceSecPerKm)
      ? Math.round(workout.avgPaceSecPerKm)
      : Math.round(safeDivide(workout.durationSec, Math.max(0.5, workout.distanceKm), 360));

  let rawBlocks: Array<{ kmNum: number; kmLabel: string; paceSec: number; hr: number | null; distM: number }> = [];
  let isEstimated = false;

  if (validLaps.length > 0) {
    rawBlocks = validLaps.map((l, idx) => {
      const kmNum = l.km || idx + 1;
      const distM = l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
      const isPartial = l.isPartial === true && l.distM != null && l.distM < 995;
      const kmLabel = isPartial
        ? `KM ${kmNum} (${(distM / 1000).toFixed(2).replace('.', ',')} km)`
        : `KM ${kmNum}`;
      const validHr =
        l.avgHr != null &&
        Number.isFinite(l.avgHr) &&
        l.avgHr >= MIN_VALID_HR_BPM &&
        l.avgHr <= MAX_VALID_HR_BPM
          ? Math.round(l.avgHr)
          : null;
      return {
        kmNum,
        kmLabel,
        paceSec: Math.round(l.paceSec),
        hr: validHr,
        distM,
      };
    });
  } else {
    isEstimated = true;
    const count = Math.max(1, Math.min(12, Math.round(workout.distanceKm)));
    const baseHr =
      workout.avgHr != null &&
      Number.isFinite(workout.avgHr) &&
      workout.avgHr >= MIN_VALID_HR_BPM &&
      workout.avgHr <= MAX_VALID_HR_BPM
        ? Math.round(workout.avgHr)
        : null;

    if (count === 1) {
      rawBlocks = [
        {
          kmNum: 1,
          kmLabel: 'KM 1',
          paceSec: baseAvgPace,
          hr: baseHr,
          distM: 1000,
        },
      ];
    } else {
      // Bentuk profil progresi alami di sekitar avgPaceSecPerKm sehingga total tetap seimbang
      const spread = workout.workoutType === 'race' || workout.workoutType === 'tempo' ? 14 : 10;
      const paces: number[] = [];
      for (let i = 0; i < count; i++) {
        const progress = i / (count - 1); // 0 -> 1
        // Awal lebih santai (+spread), akhir sedikit lebih cepat (-spread)
        const offset = Math.round(spread * (1 - 2 * progress));
        paces.push(Math.max(150, baseAvgPace + offset));
      }
      rawBlocks = paces.map((p, idx) => {
        const progress = idx / (count - 1);
        const hrDrift = baseHr != null ? Math.round((progress - 0.45) * 14) : null;
        return {
          kmNum: idx + 1,
          kmLabel: `KM ${idx + 1}`,
          paceSec: p,
          hr: baseHr != null && hrDrift != null ? baseHr + hrDrift : null,
          distM: 1000,
        };
      });
    }
  }

  const allPaces = rawBlocks.map((b) => b.paceSec);
  const fastestPace = Math.min(...allPaces);
  const fastestIdx = rawBlocks.findIndex((b) => b.paceSec === fastestPace);

  const avgPaceSec = (() => {
    if (validLaps.length === 0) return baseAvgPace;
    const substantial = rawBlocks.filter((b) => b.distM >= 500);
    const pool = substantial.length >= 2 ? substantial : rawBlocks;
    const totalDist = pool.reduce((s, b) => s + b.distM, 0);
    const weightedSum = pool.reduce((s, b) => s + b.paceSec * b.distM, 0);
    return Math.round(safeDivide(weightedSum, totalDist, baseAvgPace));
  })();

  const blocks: WorkoutSplitBlock[] = rawBlocks.map((b, idx) => ({
    kmLabel: b.kmLabel,
    kmNum: b.kmNum,
    paceSec: b.paceSec,
    paceStr: fmtPace(b.paceSec),
    hr: b.hr,
    zone: classifySplitZone(b.paceSec, avgPaceSec, fastestPace),
    isFastest: idx === fastestIdx && rawBlocks.length > 1,
    deltaSec: Math.round(b.paceSec - avgPaceSec),
    widthPct: getSplitBarWidthPct(b.paceSec, allPaces),
  }));

  let strategyLabel = 'Ritme Stabil';
  let strategyTone: 'good' | 'info' | 'warn' = 'info';

  if (workout.workoutType === 'interval') {
    strategyLabel = 'Interval / Kecepatan';
    strategyTone = 'warn';
  } else if (blocks.length >= 2) {
    let delta: number | null = null;
    if (!isEstimated && validLaps.length >= 2) {
      delta = computeWeightedHalfSplit(validLaps).splitDeltaSec;
    }
    if (delta == null) {
      const mid = Math.floor(blocks.length / 2);
      const firstAvg = safeDivide(
        blocks.slice(0, mid).reduce((s, b) => s + b.paceSec, 0),
        mid,
        avgPaceSec,
      );
      const secondAvg = safeDivide(
        blocks.slice(mid).reduce((s, b) => s + b.paceSec, 0),
        blocks.length - mid,
        avgPaceSec,
      );
      delta = secondAvg - firstAvg;
    }
    if (delta <= -4) {
      strategyLabel = 'Negative Split ✓';
      strategyTone = 'good';
    } else if (delta <= 6) {
      strategyLabel = 'Even Split Stabil';
      strategyTone = 'info';
    } else {
      strategyLabel = 'Positive Split';
      strategyTone = 'warn';
    }
  } else if (workout.workoutType === 'walk') {
    strategyLabel = 'Pemulihan Aktif';
    strategyTone = 'info';
  }

  return {
    blocks,
    isEstimated,
    strategyLabel,
    strategyTone,
    avgPaceSec,
    avgBarWidthPct: getSplitBarWidthPct(avgPaceSec, allPaces),
  };
}

export interface HistoryMiniPaceItem {
  key: string;
  label: string;
  paceStr: string;
}

export interface HistoryMiniPaceStrip {
  visible: boolean;
  items: HistoryMiniPaceItem[];
  totalValidSplits: number;
  overflowCount: number;
  isNeutralOrderLabel: boolean;
}

/**
 * Membangun data mini pace strip netral (Opsi B) untuk kartu Riwayat.
 * - Menampilkan strip hanya bila tersedia >= 2 lap valid asli dari `workout.laps`.
 * - Lap 1 km murni memakai label `KM1`, `KM2`, dst.
 * - Sesi interval atau lap non-1 km / parsial memakai label urutan netral `S1`, `S2`, dst.
 * - Maksimal 6 item ditampilkan; sisanya diringkas sebagai `overflowCount` (`+N split`).
 */
export function buildHistoryMiniPaceStrip(
  workout: Pick<Workout, 'workoutType' | 'laps'>,
  maxVisible = 6,
): HistoryMiniPaceStrip {
  const validLaps = workout.laps.filter((l) => Number.isFinite(l.paceSec) && l.paceSec > 0);
  if (validLaps.length < 2) {
    return {
      visible: false,
      items: [],
      totalValidSplits: validLaps.length,
      overflowCount: 0,
      isNeutralOrderLabel: false,
    };
  }

  const limit = Math.max(2, Math.floor(maxVisible));
  const isInterval = workout.workoutType === 'interval';
  const hasAnyNonKmLap = validLaps.some(
    (l) =>
      l.isPartial === true ||
      (l.distM != null && Number.isFinite(l.distM) && (l.distM < 900 || l.distM > 1100)),
  );
  const allNeutral = isInterval || validLaps.every(
    (l) =>
      l.isPartial === true ||
      (l.distM != null && Number.isFinite(l.distM) && (l.distM < 900 || l.distM > 1100)),
  );

  const shown = validLaps.slice(0, limit);
  const items: HistoryMiniPaceItem[] = shown.map((lap, idx) => {
    const seq = idx + 1;
    const isNonFullKm =
      lap.isPartial === true ||
      (lap.distM != null && Number.isFinite(lap.distM) && (lap.distM < 900 || lap.distM > 1100));
    const useNeutral = allNeutral || isNonFullKm;
    const num = lap.km > 0 ? lap.km : seq;
    const label = useNeutral ? `S${seq}` : `KM${num}`;
    return {
      key: `${label}-${seq}`,
      label,
      paceStr: fmtPace(Math.round(lap.paceSec)),
    };
  });

  return {
    visible: true,
    items,
    totalValidSplits: validLaps.length,
    overflowCount: Math.max(0, validLaps.length - items.length),
    isNeutralOrderLabel: hasAnyNonKmLap || isInterval,
  };
}

export function getActiveShoeSummary(
  workouts: ReadonlyArray<Workout>,
  shoes: ReadonlyArray<ShoeItem>,
): ActiveShoeSummary | null {
  const entries = calcAllShoesMileage(workouts, shoes);
  if (entries.length === 0) return null;
  const selected = entries.find((e) => e.shoe.isDefault) ?? entries[0];
  const pctUsed = Math.min(100, Math.max(0, Math.round(selected.pct * 10) / 10));
  const pctRemaining = Math.max(0, Math.round(100 - pctUsed));
  return {
    id: selected.shoe.id,
    name: selected.shoe.name,
    totalKm: selected.totalKm,
    maxKm: selected.shoe.maxKm,
    pctUsed,
    pctRemaining,
    status: selected.status,
  };
}
