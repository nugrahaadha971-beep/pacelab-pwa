import type { WorkoutType } from '../analytics/types.ts';
import { MIN_WORK_BOUT_SEC } from '../engine/analytics/activityInsightsTypes.ts';
import type { Activity } from './core/activityModel.ts';
import type { Draft } from './core/toDraft.ts';

export type DetectedActivityCategory = 'run' | 'walk' | 'run_walk';
export type DetectionBadgeLabel = 'Lari' | 'Run-Walk' | 'Jalan Kaki' | 'Perlu Cek';
export type DetectionReasonSource = 'metadata' | 'heuristic' | 'default';

export interface ActivityCategoryDetection {
  category: DetectedActivityCategory;
  badgeLabel: DetectionBadgeLabel;
  reasonSource: DetectionReasonSource;
  recommendedWorkoutType: WorkoutType;
  walkIndicators: string[];
  isRunWalk: boolean;
  anomalies: string[];
  needsCheck: boolean;
  warningBanner: string | null;
}

const WALK_PACE_THRESHOLD_SEC = 690; // > 11:30 /km
const WALK_CADENCE_MAX_SPM = 125;    // < 125 spm
const WALK_HR_MAX_BPM = 115;         // < 115 bpm
const WALK_HR_MIN_DUR_SEC = 600;     // > 10 menit

const RUN_WALK_MIN_PACE_SEC = 510;   // 08:30 /km (mencakup 5K ~45 mnt / 09:00 /km)
const RUN_WALK_MAX_PACE_SEC = 720;   // 12:00 /km
const RUN_WALK_MIN_WALK_RATIO = 0.25;
const RUN_WALK_CAD_MIN_SPM = 125;
const RUN_WALK_CAD_MAX_SPM = 138;

const MIN_DISTANCE_KM = 0.3;
const MIN_DURATION_SEC = 180;
const MIN_PACE_SEC = 120;
const MAX_PACE_SEC = 1800;

function formatPaceCompact(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '–';
  const r = Math.round(sec);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

function hasStructuredIntervalLaps(intervalLaps: Activity['intervalLaps']): boolean {
  if (!intervalLaps || intervalLaps.length < 3) return false;
  const workLaps = intervalLaps.filter(
    (l) => l.stepType === 'run' && l.durationSec >= MIN_WORK_BOUT_SEC,
  );
  const recoverLaps = intervalLaps.filter((l) => l.stepType === 'recover' && l.durationSec >= 10);
  if (workLaps.length < 2 || recoverLaps.length < 1) return false;

  // Profil Easy + Strides: didominasi blok easy/run panjang (>= 600 dtk atau >= 65% total durasi)
  // dengan rep akselerasi singkat di akhir sesi (avg/median <= 45 dtk, jarak <= 0.25 km).
  const totalDur = intervalLaps.reduce(
    (s, l) => s + (Number.isFinite(l.durationSec) && l.durationSec > 0 ? l.durationSec : 0),
    0,
  );
  let lastLongIdx = -1;
  let longEasyDur = 0;
  for (let i = 0; i < intervalLaps.length; i++) {
    const l = intervalLaps[i];
    const isLongNonRecover =
      l.stepType !== 'recover' &&
      l.stepType !== 'cooldown' &&
      Number.isFinite(l.durationSec) &&
      l.durationSec >= 300;
    if (isLongNonRecover) {
      longEasyDur += l.durationSec;
      lastLongIdx = i;
    }
  }
  const hasDominantEasyBlock = totalDur > 0 && longEasyDur >= 600 && longEasyDur / totalDur >= 0.65;
  if (hasDominantEasyBlock && lastLongIdx >= 0) {
    const trailingRunReps = intervalLaps
      .slice(lastLongIdx + 1)
      .filter((l) => l.stepType === 'run' && Number.isFinite(l.durationSec) && l.durationSec > 0);
    if (trailingRunReps.length > 0) {
      const sortedDurs = trailingRunReps.map((l) => l.durationSec).sort((a, b) => a - b);
      const mid = Math.floor(sortedDurs.length / 2);
      const medianDur =
        sortedDurs.length % 2 === 1
          ? sortedDurs[mid]
          : (sortedDurs[mid - 1] + sortedDurs[mid]) / 2;
      const avgDur = sortedDurs.reduce((s, d) => s + d, 0) / sortedDurs.length;
      const allShortDist = trailingRunReps.every(
        (l) => !Number.isFinite(l.distanceKm) || l.distanceKm <= 0.25,
      );
      if (allShortDist && medianDur <= 45 && avgDur <= 45) {
        return false;
      }
    }
  }

  const workPaces = workLaps
    .map((l) => l.paceSec)
    .filter((p): p is number => p != null && Number.isFinite(p) && p > 0);
  const recoverPaces = recoverLaps
    .map((l) => l.paceSec)
    .filter((p): p is number => p != null && Number.isFinite(p) && p > 0);
  if (workPaces.length > 0 && recoverPaces.length > 0) {
    const avgWorkPace = workPaces.reduce((s, p) => s + p, 0) / workPaces.length;
    const avgRecoverPace = recoverPaces.reduce((s, p) => s + p, 0) / recoverPaces.length;
    if (avgRecoverPace < avgWorkPace * 1.15) return false;
  }
  return true;
}

/**
 * Mengevaluasi apakah berkas .FIT / .GPX terdeteksi sebagai Lari, Jalan Kaki (`walk`),
 * atau campuran Run-Walk, serta mendeteksi anomali data sebelum disimpan ke IndexedDB.
 */
export function detectActivityCategory(activity: Activity, draft: Draft): ActivityCategoryDetection {
  const walkIndicators: string[] = [];

  if (draft.avgPaceSecPerKm > WALK_PACE_THRESHOLD_SEC) {
    walkIndicators.push(`pace rata-rata ${formatPaceCompact(draft.avgPaceSecPerKm)} /km (> 11:30 /km)`);
  }
  if (draft.avgCadence != null && draft.avgCadence > 0 && draft.avgCadence < WALK_CADENCE_MAX_SPM) {
    walkIndicators.push(`kadens rendah ${Math.round(draft.avgCadence)} spm (< 125 spm)`);
  }
  if (
    draft.avgHr != null &&
    draft.avgHr > 0 &&
    draft.avgHr < WALK_HR_MAX_BPM &&
    draft.durationSec > WALK_HR_MIN_DUR_SEC
  ) {
    walkIndicators.push(`HR rendah ${Math.round(draft.avgHr)} bpm (< 115 bpm untuk durasi > 10 mnt)`);
  }

  const walkRatio =
    draft.walkSec != null && draft.durationSec > 0 ? draft.walkSec / draft.durationSec : 0;
  const inRunWalkPace =
    draft.avgPaceSecPerKm >= RUN_WALK_MIN_PACE_SEC && draft.avgPaceSecPerKm <= RUN_WALK_MAX_PACE_SEC;
  const hasRunWalkCadence =
    draft.avgCadence != null &&
    draft.avgCadence >= RUN_WALK_CAD_MIN_SPM &&
    draft.avgCadence <= RUN_WALK_CAD_MAX_SPM;
  const isRunWalk = inRunWalkPace && (walkRatio >= RUN_WALK_MIN_WALK_RATIO || hasRunWalkCadence);

  // Deteksi anomali data agar pengguna dapat meninjau sebelum disimpan
  const anomalies: string[] = [];
  if (draft.distanceKm < MIN_DISTANCE_KM) {
    anomalies.push(`Jarak sangat pendek (${draft.distanceKm.toFixed(2)} km < 0,30 km).`);
  }
  if (draft.durationSec < MIN_DURATION_SEC) {
    anomalies.push(`Durasi sangat singkat (${Math.max(1, Math.round(draft.durationSec / 60))} mnt < 3 mnt).`);
  }
  if (draft.avgPaceSecPerKm < MIN_PACE_SEC || draft.avgPaceSecPerKm > MAX_PACE_SEC) {
    anomalies.push(
      `Pace rata-rata di luar rentang wajar (${formatPaceCompact(draft.avgPaceSecPerKm)} /km).`,
    );
  }
  if (
    draft.elevationGain != null &&
    (draft.elevationGain > 2500 ||
      (draft.distanceKm > 0 && draft.elevationGain / draft.distanceKm > 150 && draft.elevationGain > 80))
  ) {
    anomalies.push(
      `Lonjakan elevasi tidak wajar (+${Math.round(draft.elevationGain)} m untuk ${draft.distanceKm.toFixed(2)} km).`,
    );
  }

  const isGenericSport =
    !activity.explicitSportMeta ||
    activity.sport === 'generic' ||
    activity.sport.startsWith('generic:') ||
    activity.sportKind === 'other';

  let category: DetectedActivityCategory = 'run';
  let reasonSource: DetectionReasonSource = 'default';

  if (activity.sportKind === 'walking') {
    category = 'walk';
    reasonSource = 'metadata';
  } else if (isGenericSport) {
    if (walkIndicators.length >= 2) {
      category = 'walk';
      reasonSource = 'heuristic';
    } else if (isRunWalk) {
      category = 'run_walk';
      reasonSource = 'heuristic';
    } else {
      category = 'run';
      reasonSource = 'default';
    }
  } else {
    // Metadata eksplisit menyebut running
    reasonSource = 'metadata';
    if (walkIndicators.length >= 2) {
      anomalies.push(
        `Metadata file tercatat sebagai lari (${activity.sport}), namun metrik menunjukkan indikasi jalan kaki (${walkIndicators.join(', ')}).`,
      );
      category = isRunWalk ? 'run_walk' : 'run';
    } else if (isRunWalk) {
      category = 'run_walk';
    } else {
      category = 'run';
    }
  }

  const needsCheck = anomalies.length > 0;
  const isStructuredInterval = category !== 'walk' && hasStructuredIntervalLaps(activity.intervalLaps);
  const recommendedWorkoutType: WorkoutType =
    category === 'walk' ? 'walk' : isStructuredInterval ? 'interval' : 'easy';

  let badgeLabel: DetectionBadgeLabel;
  if (needsCheck) {
    badgeLabel = 'Perlu Cek';
  } else if (category === 'walk') {
    badgeLabel = 'Jalan Kaki';
  } else if (category === 'run_walk') {
    badgeLabel = 'Run-Walk';
  } else {
    badgeLabel = 'Lari';
  }

  let warningBanner: string | null = null;
  if (category === 'walk') {
    warningBanner =
      'Aktivitas terdeteksi sebagai Jalan Kaki (pace > 11:30/km atau kadens < 125 spm). Jika disimpan sebagai Jalan Kaki, sesi ini tidak akan memengaruhi grafik Tren Pace Lari, EF, Prediksi Lomba, maupun Badge Lari.';
  } else if (category === 'run_walk') {
    warningBanner =
      'Terindikasi sesi Run-Walk / Campuran (pace 08:30–12:00/km dengan segmen jalan). Periksa kembali apakah sesi ini ingin disimpan sebagai Lari (Easy / Run-Walk) atau Jalan Kaki.';
  } else if (needsCheck) {
    warningBanner = anomalies[0];
  }

  return {
    category,
    badgeLabel,
    reasonSource,
    recommendedWorkoutType,
    walkIndicators,
    isRunWalk,
    anomalies,
    needsCheck,
    warningBanner,
  };
}
