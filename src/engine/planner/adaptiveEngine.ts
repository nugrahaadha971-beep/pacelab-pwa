// Mesin penyesuaian program otomatis. Murni (tanpa UI) agar bisa diuji dengan node:test.
import {
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  CHRONIC_BASELINE_MIN_TRIMP,
  DRIFT_GOOD_MAX_PCT,
  EF_DECLINE_PCT,
  SLEEP_LOW_THRESHOLD,
  SLEEP_MODERATE_ADAPT_THRESHOLD,
  SLEEP_PRIMA_THRESHOLD,
} from '../thresholds.ts';
import { calcWorkloadMetricsV2 } from '../analytics/workloadV2.ts';
import { DAY_MS, efficiencyFactor, steadyDrift } from '../analytics/workloadBase.ts';
import type { UserProfile, Workout } from '../types.ts';
import {
  adaptBeginnerSessionBySleepScore,
  beginnerDayPrimaryTargets,
  beginnerDayToStepStrings,
  beginnerStepsToWorkoutBlocks,
  dayNum,
  isoFromLocal,
  isValidIso,
  weekdayOf,
} from './schedule.ts';
import type { AdaptationDecisionStatus, Adjustment, DaySessionTemplate, IsoDate, PlanSession } from './schedule.ts';
import { calcHrZonePresetRange, hrRange, type HrMethod, zoneRestingHr } from '../core/hrZones.ts';

export { adaptBeginnerSessionBySleepScore };

export const ACWR_HIGH = ACWR_SWEET_SPOT_MAX;
const ACWR_HIGH_ID = String(ACWR_HIGH).replace('.', ','); // untuk teks alasan: 1,3
export const ACWR_LOW = ACWR_SWEET_SPOT_MIN;
export const EF_GAIN_PCT = 3;
export const DRIFT_LIMIT_PCT = DRIFT_GOOD_MAX_PCT;
export const HIGH_LOAD_CUT = 0.2;
export const PACE_UP_SEC = 4;
export const EASY_SLOW_SEC = 12;
export const VOLUME_ADD = 0.1;
export const VOLUME_ADD_MAX_MIN = 10;
export const EF_WINDOW_DAYS = 14;

export const BADGE = {
  high_load: 'Disesuaikan: Beban Tinggi (ACWR)',
  ef_up: 'Target Pace Ditingkatkan (+Efisiensi)',
  drift: 'Pace Easy Diperlambat (Cardiac Drift)',
  add_volume: 'Durasi Long Run Ditambah (Beban Rendah)',
  sleep_low: `Adaptasi Kurang Tidur (Sleep < ${SLEEP_LOW_THRESHOLD})`,
  sleep_moderate: `Adaptasi Sleep ${SLEEP_LOW_THRESHOLD}–${SLEEP_MODERATE_ADAPT_THRESHOLD - 1} (Easy 80%)`,
} as const;

export interface AdaptiveHrProfile {
  maxHr?: number | null;
  restingHr?: number | null;
  hrMethod?: HrMethod;
}

export interface Zone2Bounds {
  recoveryRange: [number, number];
  easyRange: [number, number];
  z2UpperLimit: number;
}

/** Hitung rentang Z1 pemulihan dan batas Z2 relatif dari profil HR pengguna (tanpa angka statis 135 bpm). */
export function resolveZone2Bounds(hrProfile?: AdaptiveHrProfile | null): Zone2Bounds | null {
  const maxHr = hrProfile?.maxHr;
  if (!maxHr || !Number.isFinite(maxHr) || maxHr <= 0) return null;
  const restHr =
    hrProfile?.restingHr != null && Number.isFinite(hrProfile.restingHr) && hrProfile.restingHr > 0
      ? zoneRestingHr({ restingHr: hrProfile.restingHr, hrMethod: hrProfile.hrMethod })
      : null;
  const z1 = calcHrZonePresetRange(1, maxHr, restHr);
  const z2 = calcHrZonePresetRange(2, maxHr, restHr);
  if (!z1 || !z2) return null;
  return {
    recoveryRange: [z1.min, z2.min],
    easyRange: [z2.min, z2.max],
    z2UpperLimit: z2.max,
  };
}

// ───────────────────────── Progresi pace menuju target PB ─────────────────────────

/**
 * weekPace = currentPace − (currentPace − targetPace) × (weekIndex / totalWeeks).
 * Bila proyeksi sudah sama/lebih cepat dari target, pace ditahan di pace target (rumus apa adanya akan "melambat" ke target).
 */
export function weekPace(currentPace: number, targetPace: number, weekIndex: number, totalWeeks: number): number {
  if (currentPace <= targetPace) return targetPace;
  const r = totalWeeks <= 0 ? 1 : Math.min(1, Math.max(0, weekIndex / totalWeeks));
  return currentPace - (currentPace - targetPace) * r;
}

export interface PbOutlook {
  gapSec: number; // proyeksi − target (detik); ≤ 0 = sudah di bawah target
  gapPct: number;
  perWeekSec: number | null; // perbaikan waktu per minggu yang dibutuhkan
  label: string;
}

/** ASUMSI: ambang label peluang (2/5/10% dari waktu target) tidak berasal dari blueprint; bisa disetel. */
export function pbOutlook(projectedSec: number, targetSec: number, weeksRemaining: number): PbOutlook {
  const gapSec = projectedSec - targetSec;
  const gapPct = (gapSec / targetSec) * 100;
  const label = gapSec <= 0 ? 'Proyeksi sudah di bawah target'
    : gapPct <= 2 ? 'Sangat realistis'
    : gapPct <= 5 ? 'Realistis'
    : gapPct <= 10 ? 'Menantang' : 'Sangat menantang';
  return { gapSec, gapPct, perWeekSec: gapSec > 0 && weeksRemaining > 0 ? gapSec / weeksRemaining : null, label };
}

// ───────────────────────── Evaluasi sesi terakhir & kesiapan terpadu ─────────────────────────

export interface AdaptiveInput {
  acwrRatio: number | null;
  ewmaChronic?: number | null;
  lastEf: number | null;
  avgEf14: number | null;
  lastDriftPct: number | null;
}

export interface AdaptiveDecision {
  highLoad: boolean;
  efUp: boolean;
  efGainPct: number | null;
  driftHigh: boolean;
  addVolume: boolean;
}

export function evaluateAdaptation(i: AdaptiveInput): AdaptiveDecision {
  const efGainPct = i.lastEf != null && i.avgEf14 != null && i.avgEf14 > 0 ? ((i.lastEf - i.avgEf14) / i.avgEf14) * 100 : null;
  const hasMatureChronic =
    i.ewmaChronic == null || !Number.isFinite(i.ewmaChronic) || i.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  return {
    highLoad: hasMatureChronic && i.acwrRatio != null && i.acwrRatio > ACWR_HIGH,
    efUp: efGainPct != null && efGainPct >= EF_GAIN_PCT - 1e-9,
    efGainPct,
    driftHigh: i.lastDriftPct != null && i.lastDriftPct > DRIFT_LIMIT_PCT,
    // Drift tidak diketahui (tanpa lap/HR) dianggap tidak melebihi ambang.
    addVolume: i.acwrRatio != null && i.acwrRatio < ACWR_LOW && (i.lastDriftPct == null || i.lastDriftPct <= DRIFT_LIMIT_PCT),
  };
}

export type UnifiedReadinessLevel = 'prima' | 'optimal' | 'waspada' | 'pemulihan' | 'unknown';

export interface ReadinessEvaluationInput {
  acwrRatio: number | null;
  ewmaChronic?: number | null;
  sleepScore: number | null | undefined;
  lastDriftPct: number | null;
  efGainPct?: number | null;
  lastEasyAvgHr?: number | null;
  hrProfile?: AdaptiveHrProfile | null;
}

export interface ReadinessEvaluation {
  level: UnifiedReadinessLevel;
  label: string;
  sleepStatus: 'prima' | 'cukup' | 'pemulihan' | 'unknown';
  zone2Bounds: Zone2Bounds | null;
  zone2MaxBpm: number | null;
  easyHrExceeded: boolean;
  reasons: string[];
}

/**
 * Aturan kesiapan terpadu (menggunakan batas HR relatif Zona 2 pengguna dan Sleep Score yang sadar status `null`).
 */
export function evaluateReadiness(input: ReadinessEvaluationInput): ReadinessEvaluation {
  const zone2Bounds = resolveZone2Bounds(input.hrProfile);
  const zone2MaxBpm = zone2Bounds?.z2UpperLimit ?? null;
  const easyHrExceeded =
    zone2MaxBpm != null &&
    input.lastEasyAvgHr != null &&
    Number.isFinite(input.lastEasyAvgHr) &&
    input.lastEasyAvgHr > zone2MaxBpm;

  const sleep =
    input.sleepScore != null && Number.isFinite(input.sleepScore)
      ? Math.max(1, Math.min(100, Math.round(input.sleepScore)))
      : null;

  const sleepStatus: ReadinessEvaluation['sleepStatus'] =
    sleep == null
      ? 'unknown'
      : sleep < SLEEP_LOW_THRESHOLD
        ? 'pemulihan'
        : sleep >= SLEEP_PRIMA_THRESHOLD
          ? 'prima'
          : 'cukup';

  const reasons: string[] = [];
  const hasMatureChronic =
    input.ewmaChronic == null ||
    !Number.isFinite(input.ewmaChronic) ||
    input.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
  const highAcwr =
    hasMatureChronic &&
    input.acwrRatio != null &&
    Number.isFinite(input.acwrRatio) &&
    input.acwrRatio > ACWR_HIGH;
  const highDrift = input.lastDriftPct != null && Number.isFinite(input.lastDriftPct) && input.lastDriftPct > DRIFT_LIMIT_PCT;
  const efDeclined = input.efGainPct != null && Number.isFinite(input.efGainPct) && input.efGainPct < EF_DECLINE_PCT;

  if (highAcwr) reasons.push(`ACWR ${input.acwrRatio!.toFixed(2)} melebihi ${ACWR_HIGH.toFixed(2)}.`);
  if (sleepStatus === 'pemulihan') reasons.push(`Sleep Score ${sleep}/100 (< ${SLEEP_LOW_THRESHOLD}): butuh pemulihan.`);
  else if (sleep != null && sleep < SLEEP_MODERATE_ADAPT_THRESHOLD) {
    reasons.push(`Sleep Score ${sleep}/100 (${SLEEP_LOW_THRESHOLD}–${SLEEP_MODERATE_ADAPT_THRESHOLD - 1}): hindari intensitas tinggi berlebih.`);
  } else if (sleepStatus === 'unknown') {
    reasons.push('Sleep Score belum diisi; tidak diasumsikan kesiapan optimal.');
  }
  if (easyHrExceeded) {
    reasons.push(`HR sesi santai terakhir (${Math.round(input.lastEasyAvgHr!)} bpm) melampaui batas atas Zona 2 (${zone2MaxBpm} bpm).`);
  }
  if (highDrift) reasons.push(`Cardiac drift ${input.lastDriftPct!.toFixed(1)}% (> ${DRIFT_LIMIT_PCT}%).`);
  if (efDeclined) reasons.push(`EF turun ${input.efGainPct!.toFixed(1)}% (< ${EF_DECLINE_PCT}%).`);

  if (highAcwr || sleepStatus === 'pemulihan') {
    return { level: 'pemulihan', label: 'Pemulihan', sleepStatus, zone2Bounds, zone2MaxBpm, easyHrExceeded, reasons };
  }
  if (
    easyHrExceeded ||
    highDrift ||
    efDeclined ||
    (sleep != null && sleep < SLEEP_MODERATE_ADAPT_THRESHOLD)
  ) {
    return { level: 'waspada', label: 'Waspada', sleepStatus, zone2Bounds, zone2MaxBpm, easyHrExceeded, reasons };
  }
  if (sleepStatus === 'unknown' && input.acwrRatio == null) {
    return { level: 'unknown', label: 'Belum Lengkap', sleepStatus, zone2Bounds, zone2MaxBpm, easyHrExceeded, reasons };
  }
  if (sleepStatus === 'prima') {
    return { level: 'prima', label: 'Prima', sleepStatus, zone2Bounds, zone2MaxBpm, easyHrExceeded, reasons };
  }
  return { level: 'optimal', label: 'Siap Terkontrol', sleepStatus, zone2Bounds, zone2MaxBpm, easyHrExceeded, reasons };
}

export interface LastSessionInfo { date: number; type: Workout['workoutType']; distanceKm: number }
export interface Gathered { input: AdaptiveInput; last: LastSessionInfo | null }

/** EF rata-rata = sesi ber-EF dalam 14 hari sebelum sesi terakhir (sesi terakhir tidak ikut dihitung). */
export function gatherAdaptiveInput(workouts: Workout[], profile: UserProfile, now: number): Gathered {
  const past = workouts.filter((w) => w.date <= now);
  const last = [...past].sort((a, b) => b.date - a.date)[0];
  const workload = calcWorkloadMetricsV2(workouts, profile, now);
  if (!last) {
    return {
      input: {
        acwrRatio: workload.ewmaAcwr,
        ewmaChronic: workload.ewmaChronic,
        lastEf: null,
        avgEf14: null,
        lastDriftPct: null,
      },
      last: null,
    };
  }
  const efOf = (w: Workout) => w.efficiencyFactor ?? efficiencyFactor(w);
  const base = past
    .filter((w) => w !== last && w.date > last.date - EF_WINDOW_DAYS * DAY_MS && w.date <= last.date)
    .map(efOf)
    .filter((v): v is number => v != null);
  return {
    input: {
      acwrRatio: workload.ewmaAcwr,
      ewmaChronic: workload.ewmaChronic,
      lastEf: efOf(last),
      avgEf14: base.length ? base.reduce((a, b) => a + b, 0) / base.length : null,
      lastDriftPct: steadyDrift(last),
    },
    last: { date: last.date, type: last.workoutType, distanceKm: last.distanceKm },
  };
}

// ───────────────────────── Penerapan pada jadwal ─────────────────────────

export interface AdaptationNote { code: Adjustment['code'] | 'ef_up_held'; badge: string; sessionId: string; reason: string }
export interface AdaptationResult { sessions: PlanSession[]; notes: AdaptationNote[] }

const mins = (n: number) => `${Math.round(n)} menit`;

/**
 * Terapkan aturan pada sesi *berikutnya* (tanggal ≥ hari ini, belum selesai, bukan hari lomba):
 *  1. ACWR > 1,3 → Speed berikutnya jadi Recovery Easy Run, durasi −20%. (Menang atas aturan 2.)
 *     Program MAF tidak punya sesi Speed, jadi untuknya berlaku 1b.
 *  1b. ACWR > 1,3 dan tidak ada Speed (program MAF) → durasi lari MAF berikutnya −20%; zona detak jantung tetap.
 *  2. EF terakhir ≥ rata-rata 14 hari +3% → pace Interval/Threshold (Speed berikutnya) −4 dtk/km.
 *  3. Drift > 5% → pace Easy Run berikutnya +12 dtk/km.
 *  4. ACWR < 0,8 dan drift ≤ 5% → Long Run berikutnya +10% (maks +10 menit); bonus tidak diberikan ke Recovery Run
 *     agar Easy tetap pendek dan Long Run tetap jelas lebih panjang.
 */
export function applyAdaptation(
  sessions: PlanSession[],
  d: AdaptiveDecision,
  todayIso: IsoDate,
  done: ReadonlySet<string>,
  maxHr?: number | null,
): AdaptationResult {
  const upcoming = sessions
    .filter((s) => s.kind !== 'race' && s.kind !== 'rest' && dayNum(s.date) >= dayNum(todayIso) && !done.has(s.id))
    .sort((a, b) => dayNum(a.date) - dayNum(b.date));
  const nextSpeed = upcoming.find((s) => s.kind === 'speed' && s.test !== 'maf'); // MAF Test bukan sesi kecepatan
  const nextMaf = upcoming.find((s) => s.zone === 'maf' && s.test !== 'maf'); // lari MAF berikutnya (bukan MAF Test)
  const nextEasy = upcoming.find((s) => s.kind === 'recovery');
  const nextLong = upcoming.find((s) => s.kind === 'long');

  const patch = new Map<string, PlanSession>();
  const notes: AdaptationNote[] = [];
  const edit = (s: PlanSession, f: (c: PlanSession) => PlanSession) => patch.set(s.id, f(patch.get(s.id) ?? { ...s }));
  const tag = (s: PlanSession, code: Adjustment['code'], reason: string) => {
    edit(s, (c) => ({ ...c, adjustments: [...(c.adjustments ?? []), { code, badge: BADGE[code], reason }] }));
    notes.push({ code, badge: BADGE[code], sessionId: s.id, reason });
  };

  if (d.highLoad && nextSpeed) {
    const base = nextSpeed.durationMin;
    edit(nextSpeed, (c) => ({
      ...c, kind: 'recovery', convertedFrom: 'speed', name: 'Recovery Easy Run', steps: [], note: undefined,
      zone: 'easy', hr: hrRange('easy', maxHr), test: undefined, repKm: undefined,
      adjDurationMin: base != null ? base * (1 - HIGH_LOAD_CUT) : undefined,
    }));
    tag(nextSpeed, 'high_load', `ACWR di atas ${ACWR_HIGH_ID}: sesi Speed diganti Recovery Easy Run${base != null ? `, durasi −${HIGH_LOAD_CUT * 100}% (${mins(base)} → ${mins(base * (1 - HIGH_LOAD_CUT))})` : ''}.`);
  } else if (d.efUp && nextSpeed) {
    edit(nextSpeed, (c) => ({ ...c, paceDeltaSec: (c.paceDeltaSec ?? 0) - PACE_UP_SEC }));
    tag(nextSpeed, 'ef_up', `EF sesi terakhir ${d.efGainPct?.toFixed(1)}% di atas rata-rata ${EF_WINDOW_DAYS} hari: target pace −${PACE_UP_SEC} dtk/km.`);
  }
  if (d.highLoad && !nextSpeed && nextMaf && nextMaf.durationMin != null) {
    const base = nextMaf.durationMin;
    edit(nextMaf, (c) => ({ ...c, adjDurationMin: base * (1 - HIGH_LOAD_CUT) }));
    tag(nextMaf, 'high_load', `ACWR di atas ${ACWR_HIGH_ID}: durasi lari MAF berikutnya −${HIGH_LOAD_CUT * 100}% (${mins(base)} → ${mins(base * (1 - HIGH_LOAD_CUT))}). Batas detak jantung tidak berubah.`);
  }
  if (d.highLoad && d.efUp && nextSpeed) {
    notes.push({ code: 'ef_up_held', badge: 'Kenaikan pace ditunda', sessionId: nextSpeed.id, reason: 'EF membaik, tetapi beban masih tinggi (ACWR); kenaikan pace ditunda.' });
  }

  if (d.driftHigh && nextEasy) {
    edit(nextEasy, (c) => ({ ...c, paceDeltaSec: (c.paceDeltaSec ?? 0) + EASY_SLOW_SEC }));
    tag(nextEasy, 'drift', `Cardiac drift sesi terakhir di atas ${DRIFT_LIMIT_PCT}%: pace Easy +${EASY_SLOW_SEC} dtk/km agar tetap aerobik.`);
  }

  if (d.addVolume && nextLong && nextLong.durationMin != null) {
    const add = Math.min(VOLUME_ADD_MAX_MIN, nextLong.durationMin * VOLUME_ADD);
    edit(nextLong, (c) => ({ ...c, adjDurationMin: (nextLong.durationMin as number) + add }));
    tag(nextLong, 'add_volume', `Beban rendah (ACWR < ${ACWR_LOW}) dan drift ≤ ${DRIFT_LIMIT_PCT}%: durasi Long Run +${mins(add)} (${mins(nextLong.durationMin)} → ${mins(nextLong.durationMin + add)}).`);
  }

  return { sessions: sessions.map((s) => patch.get(s.id) ?? s), notes };
}

// ───────────────────────── Kalibrasi dari Tes 3K ─────────────────────────

export const TEST3K_FACTOR = 1.72; // proyeksi 5K = waktu 3K × 1,72
export const TEST3K_MIN_KM = 2.8;
export const TEST3K_MAX_KM = 3.2;
export const TEST_RPE_MIN = 8;
export const TEST_HR_PCT = 0.88;

export interface Test3kCalibration {
  date: number;
  time3kSec: number; // waktu dinormalkan ke tepat 3 km
  pace3kSecPerKm: number;
  proj5kSec: number;
  pace5kSecPerKm: number;
}

/**
 * Cari catatan Tes 3K pada minggu tes [startIso, endIso]: jarak 2,8–3,2 km dan intensitas keras
 * (RPE ≥ 8 atau HR rata-rata ≥ 88% HR maks). Bila ada beberapa, dipakai yang tercepat.
 * Waktu dinormalkan proporsional ke 3,0 km.
 */
export function calibrateFrom3k(workouts: Workout[], maxHr: number | null, startIso: IsoDate, endIso: IsoDate): Test3kCalibration | null {
  let best: Test3kCalibration | null = null;
  for (const w of workouts) {
    const day = isoFromLocal(w.date);
    if (dayNum(day) < dayNum(startIso) || dayNum(day) > dayNum(endIso)) continue;
    if (w.distanceKm < TEST3K_MIN_KM || w.distanceKm > TEST3K_MAX_KM || w.durationSec <= 0) continue;
    const hard = (w.rpe != null && w.rpe >= TEST_RPE_MIN) || (maxHr != null && maxHr > 0 && w.avgHr != null && w.avgHr >= TEST_HR_PCT * maxHr);
    if (!hard) continue;
    const t3 = (w.durationSec * 3) / w.distanceKm;
    if (!best || t3 < best.time3kSec) {
      const proj = t3 * TEST3K_FACTOR;
      best = { date: w.date, time3kSec: t3, pace3kSecPerKm: t3 / 3, proj5kSec: proj, pace5kSecPerKm: proj / 5 };
    }
  }
  return best;
}

/** Pace interval = pace 3K dikurangi 10–20 dtk/km (ulangan 400 m lebih dekat ke −20). Mengembalikan [tercepat, terlambat]. */
export function intervalPaceRange(pace3kSecPerKm: number, repKm: number | undefined): [number, number] {
  const [a, b] = repKm != null && repKm <= 0.4 ? [20, 15] : [15, 10];
  return [pace3kSecPerKm - a, pace3kSecPerKm - b];
}

// ───────────────────────── Adaptasi Sleep Score (80:20) & Saran Pending ─────────────────────────

const WEEKDAY_LONG_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;

export function planSessionToDayTemplate(
  session: PlanSession,
  hrProfile?: AdaptiveHrProfile | null,
): DaySessionTemplate {
  const dow = weekdayOf(session.date) as DaySessionTemplate['dayOfWeek'];
  const bucket: DaySessionTemplate['bucket'] = session.kind === 'speed' ? 'high_20' : 'low_80';
  const z2Bounds = resolveZone2Bounds(hrProfile);
  const restHr =
    hrProfile?.restingHr != null && Number.isFinite(hrProfile.restingHr) && hrProfile.restingHr > 0
      ? zoneRestingHr({ restingHr: hrProfile.restingHr, hrMethod: hrProfile.hrMethod })
      : null;
  const z4Preset = hrProfile?.maxHr ? calcHrZonePresetRange(4, hrProfile.maxHr, restHr) : null;
  const fallbackHr: [number, number] =
    bucket === 'high_20'
      ? (z4Preset ? [z4Preset.min, z4Preset.max] : [152, 168])
      : (z2Bounds ? z2Bounds.easyRange : [125, 142]);
  const [hrMin, hrMax] = session.hr ?? fallbackHr;
  const [paceMin, paceMax] = session.pace ?? (bucket === 'high_20' ? [435, 495] : [555, 630]);
  const durationMin = Math.max(1, Math.round(session.adjDurationMin ?? session.durationMin ?? 25));

  return {
    dayOfWeek: dow,
    dayLabel: WEEKDAY_LONG_ID[dow] ?? '',
    isRestDay: false,
    bucket,
    title: session.name,
    totalDurationMin: durationMin,
    estimatedDistanceKm: session.distanceKm ?? Number((durationMin * 0.1).toFixed(1)),
    steps: [
      {
        phase: 'work',
        durationSec: durationMin * 60,
        targetHrMin: hrMin,
        targetHrMax: hrMax,
        targetPaceMinSecPerKm: paceMin,
        targetPaceMaxSecPerKm: paceMax,
        instruction: session.note ?? session.steps[0] ?? 'Ikuti target detak jantung sesuai zona.',
      },
    ],
    notes: session.note ?? '',
  };
}

/**
 * Adaptasikan satu sesi jadwal berdasarkan Sleep Score harian dengan mendelegasikan
 * ke `adaptBeginnerSessionBySleepScore(dayTpl, sleepScore, hrProfile)`.
 */
export function adaptPlanSessionBySleepScore(
  session: PlanSession,
  sleepScore: number | null | undefined,
  hrProfile?: AdaptiveHrProfile | null,
): PlanSession {
  if (
    session.kind === 'race' ||
    session.kind === 'rest' ||
    sleepScore == null ||
    !Number.isFinite(sleepScore) ||
    sleepScore >= SLEEP_MODERATE_ADAPT_THRESHOLD
  ) {
    return session;
  }

  const dayTemplate = planSessionToDayTemplate(session, hrProfile);
  const adaptedDay = adaptBeginnerSessionBySleepScore(dayTemplate, sleepScore, hrProfile);
  if (adaptedDay === dayTemplate) {
    return session;
  }

  const targets = beginnerDayPrimaryTargets(adaptedDay);
  const isSleepLow = sleepScore < SLEEP_LOW_THRESHOLD;
  const code: Adjustment['code'] = isSleepLow ? 'sleep_low' : 'sleep_moderate';
  const reason = isSleepLow
    ? `Sleep Score ${Math.round(sleepScore)} (< ${SLEEP_LOW_THRESHOLD}): sesi disarankan turun ke Jalan Santai 20 Menit untuk pemulihan.`
    : `Sleep Score ${Math.round(sleepScore)} (${SLEEP_LOW_THRESHOLD}–${SLEEP_MODERATE_ADAPT_THRESHOLD - 1}): sesi Quality 20% disarankan turun ke Easy 80% ringan.`;

  return {
    ...session,
    kind: 'recovery',
    zone: 'easy',
    convertedFrom: session.kind === 'speed' ? 'speed' : session.convertedFrom,
    name: adaptedDay.title,
    durationMin: adaptedDay.totalDurationMin,
    adjDurationMin: adaptedDay.totalDurationMin,
    distanceKm: adaptedDay.estimatedDistanceKm,
    hr: targets.hr,
    ...(targets.pace ? { pace: targets.pace } : {}),
    steps: beginnerDayToStepStrings(adaptedDay),
    structuredSteps: beginnerStepsToWorkoutBlocks(adaptedDay, `sleep-${session.id}`),
    note: adaptedDay.notes,
    adjustments: [...(session.adjustments ?? []), { code, badge: BADGE[code], reason }],
  };
}

export function applySleepScoreAdaptation(
  sessions: PlanSession[],
  sleepScores: Record<IsoDate, number | null | undefined> | undefined,
  done: ReadonlySet<string> = new Set(),
  hrProfile?: AdaptiveHrProfile | null,
): AdaptationResult {
  if (!sleepScores || Object.keys(sleepScores).length === 0) {
    return { sessions, notes: [] };
  }

  const notes: AdaptationNote[] = [];
  const nextSessions = sessions.map((s) => {
    if (s.kind === 'race' || s.kind === 'rest' || done.has(s.id)) return s;
    const score = sleepScores[s.date];
    if (typeof score !== 'number' || !Number.isFinite(score) || score >= SLEEP_MODERATE_ADAPT_THRESHOLD) return s;

    const adapted = adaptPlanSessionBySleepScore(s, score, hrProfile);
    if (adapted === s) return s;

    const lastAdj = adapted.adjustments?.[adapted.adjustments.length - 1];
    if (lastAdj) {
      notes.push({
        code: lastAdj.code,
        badge: lastAdj.badge,
        sessionId: s.id,
        reason: lastAdj.reason,
      });
    }
    return adapted;
  });

  return { sessions: nextSessions, notes };
}

export interface AdaptationSuggestion {
  id: string;
  sessionId: string;
  date: IsoDate;
  sessionName: string;
  code: Adjustment['code'];
  badge: string;
  reason: string;
  status: AdaptationDecisionStatus;
  proposedSession: PlanSession;
}

export interface BuildAdaptiveSuggestionsInput {
  sessions: PlanSession[];
  decision: AdaptiveDecision;
  todayIso: IsoDate;
  done: ReadonlySet<string>;
  sleepScores?: Record<IsoDate, number | null | undefined>;
  hrProfile?: AdaptiveHrProfile | null;
  decisions?: Record<string, 'accepted' | 'rejected'>;
}

/**
 * Bangun daftar saran adaptasi tanpa langsung memangkas/mengubah sesi jadwal aktif.
 * Sesi baru berubah jika saran berstatus `'accepted'` melalui `applyAcceptedSuggestions`.
 */
export function buildAdaptiveSuggestions(input: BuildAdaptiveSuggestionsInput): AdaptationSuggestion[] {
  const suggestions: AdaptationSuggestion[] = [];
  const baseById = new Map(input.sessions.map((s) => [s.id, s]));
  const loadAdapted = applyAdaptation(
    input.sessions,
    input.decision,
    input.todayIso,
    input.done,
    input.hrProfile?.maxHr,
  );
  const proposedMap = new Map<string, PlanSession>();

  for (const s of loadAdapted.sessions) {
    const orig = baseById.get(s.id);
    if (!orig || s === orig) continue;
    const lastAdj = s.adjustments?.[s.adjustments.length - 1];
    if (!lastAdj) continue;
    const suggestionId = `${s.id}:${lastAdj.code}`;
    proposedMap.set(s.id, s);
    suggestions.push({
      id: suggestionId,
      sessionId: s.id,
      date: s.date,
      sessionName: orig.name,
      code: lastAdj.code,
      badge: lastAdj.badge,
      reason: lastAdj.reason,
      status: input.decisions?.[suggestionId] ?? 'pending',
      proposedSession: s,
    });
  }

  const sleepResult = applySleepScoreAdaptation(
    input.sessions,
    input.sleepScores,
    input.done,
    input.hrProfile,
  );

  for (const s of sleepResult.sessions) {
    const orig = baseById.get(s.id);
    if (!orig || s === orig) continue;
    // Bila sesi sudah diganti oleh saran beban tinggi (high_load) pada langkah sebelumnya, jangan duplikasi pemotongan.
    if (proposedMap.get(s.id)?.adjustments?.some((a) => a.code === 'high_load')) continue;
    const lastAdj = s.adjustments?.[s.adjustments.length - 1];
    if (!lastAdj) continue;
    const suggestionId = `${s.id}:${lastAdj.code}`;
    suggestions.push({
      id: suggestionId,
      sessionId: s.id,
      date: s.date,
      sessionName: orig.name,
      code: lastAdj.code,
      badge: lastAdj.badge,
      reason: lastAdj.reason,
      status: input.decisions?.[suggestionId] ?? 'pending',
      proposedSession: s,
    });
  }

  return suggestions.sort((a, b) => dayNum(a.date) - dayNum(b.date));
}

/** Terapkan HANYA saran yang secara eksplisit disetujui pengguna (`status === 'accepted'`). */
export function applyAcceptedSuggestions(
  sessions: PlanSession[],
  suggestions: readonly AdaptationSuggestion[],
): PlanSession[] {
  const acceptedBySessionId = new Map<string, PlanSession>();
  for (const sug of suggestions) {
    if (sug.status === 'accepted') {
      acceptedBySessionId.set(sug.sessionId, sug.proposedSession);
    }
  }
  if (acceptedBySessionId.size === 0) return sessions;
  return sessions.map((s) => acceptedBySessionId.get(s.id) ?? s);
}

// ───────────────────────── Kepatuhan Sesi Kunci 14 Hari & Trigger Rekalibrasi Target ─────────────────────────

export const KEY_SESSION_COMPLIANCE_THRESHOLD_PCT = 70;
export const RECALIBRATION_TAPER_CUTOFF_DAYS = 14;
export const RECALIBRATION_MIN_PROGRAM_DAYS = 7;

export interface KeySessionComplianceResult {
  completedKeySessions: number;
  missedKeySessions: number;
  upcomingKeySessions: number;
  totalKeySessions: number;
  compliancePct: number;
  belowThreshold: boolean;
}

export interface TargetRecalibrationOption {
  id: 'maintenance_week' | 'repeat_block_week' | 'adjust_target_pace';
  title: string;
  description: string;
}

export interface TargetRecalibrationAdvice {
  suggested: boolean;
  suppressedByTaper: boolean;
  triggerSource: 'chronic_short_sleep' | 'low_key_compliance' | 'both' | null;
  reason: string | null;
  detailMetric: string | null;
  daysToRace: number | null;
  compliance: KeySessionComplianceResult;
  chronicShortSleep: boolean;
  options: TargetRecalibrationOption[];
}

/**
 * Hitung kepatuhan sesi kunci (speed / long) dalam 14 hari terakhir [todayIso - 14 .. todayIso].
 * - Memisahkan sesi kunci terjadwal yang belum waktunya (`upcoming`) dari sesi yang sudah terkonfirmasi `missed` / dibatalkan tidur.
 * - Sesi `upcoming` dan slot `skipped_safe` TIDAK dimasukkan ke penyebut rasio kepatuhan.
 * - Slot asal yang hanya dipindahkan via swap ke hari lain tidak dihitung ganda.
 */
export function evaluateKeySessionCompliance14d(
  sessions: ReadonlyArray<PlanSession>,
  todayIso: IsoDate,
): KeySessionComplianceResult {
  const todayDn = dayNum(todayIso);
  const minDn = todayDn - 14;

  let totalKeySessions = 0;
  let completedKeySessions = 0;
  let missedKeySessions = 0;
  let upcomingKeySessions = 0;

  for (const s of sessions) {
    const dn = dayNum(s.date);
    if (dn < minDn) continue;

    // Jika slot ini hanya vacated karena key session di-swap ke tanggal lain, hitung di tanggal tujuannya saja.
    if (s.sleepAdaptation?.swappedWithDate && (s.kind === 'rest' || s.kind === 'recovery')) {
      continue;
    }

    const origKind = s.sleepAdaptation?.originalSnapshot?.kind ?? s.convertedFrom ?? s.kind;
    const isCurrentKey = s.kind === 'speed' || s.kind === 'long';
    const isOrigKey = origKind === 'speed' || origKind === 'long';
    if (!isCurrentKey && !isOrigKey) continue;

    if (s.status === 'skipped_safe') {
      continue;
    }

    if (dn > todayDn) {
      upcomingKeySessions++;
      continue;
    }

    const wasCancelledBySleep =
      !isCurrentKey &&
      isOrigKey &&
      (s.sleepAdaptation?.mode === 'light' || s.sleepAdaptation?.mode === 'rest' || Boolean(s.convertedFrom));

    if (s.status === 'completed' && isCurrentKey) {
      completedKeySessions++;
      totalKeySessions++;
      continue;
    }

    if (s.status === 'missed' || wasCancelledBySleep) {
      missedKeySessions++;
      totalKeySessions++;
      continue;
    }

    // Sesi kunci yang masih terjadwal / belum terkonfirmasi missed tidak boleh menghukum rasio kepatuhan.
    upcomingKeySessions++;
  }

  const compliancePct =
    totalKeySessions > 0 ? Math.round((completedKeySessions / totalKeySessions) * 100) : 100;
  const belowThreshold =
    totalKeySessions > 0 && missedKeySessions > 0 && compliancePct < KEY_SESSION_COMPLIANCE_THRESHOLD_PCT;

  return {
    completedKeySessions,
    missedKeySessions,
    upcomingKeySessions,
    totalKeySessions,
    compliancePct,
    belowThreshold,
  };
}

/**
 * Evaluasi saran penyesuaian jadwal (read-only):
 * - Tidak muncul saat program baru dimulai (`completedSessions === 0` dan belum ada sesi kunci `missed`).
 * - Membutuhkan sampel minimal: program aktif >= 7 hari ATAU >= 1 sesi kunci berstatus `missed` terkonfirmasi.
 * - Aktif jika `chronicShortSleep` (>=3 hari tidur pendek dalam 7 hari) ATAU kepatuhan sesi kunci 14 hari < 70%.
 * - Dikecualikan jika `daysToRace <= 14` (fase taper akhir).
 */
export function evaluateTargetRecalibration(input: {
  sessions: ReadonlyArray<PlanSession>;
  todayIso: IsoDate;
  chronicShortSleep: boolean;
  raceIso?: IsoDate | null;
  programStartDate?: IsoDate | null;
}): TargetRecalibrationAdvice {
  const compliance = evaluateKeySessionCompliance14d(input.sessions, input.todayIso);
  const todayDn = dayNum(input.todayIso);
  const daysToRace =
    input.raceIso && isValidIso(input.raceIso)
      ? dayNum(input.raceIso) - todayDn
      : null;

  let completedSessionsCount = 0;
  let earliestSessionDn: number | null = null;
  for (const s of input.sessions) {
    if (s.status === 'completed' && s.kind !== 'rest') {
      completedSessionsCount++;
    }
    if (s.kind !== 'rest' && isValidIso(s.date)) {
      const dn = dayNum(s.date);
      if (earliestSessionDn == null || dn < earliestSessionDn) {
        earliestSessionDn = dn;
      }
    }
  }

  const startDn =
    input.programStartDate && isValidIso(input.programStartDate)
      ? dayNum(input.programStartDate)
      : earliestSessionDn;
  const programActiveDays = startDn != null ? Math.max(0, todayDn - startDn) : 0;
  const hasConfirmedMissedKey = compliance.missedKeySessions >= 1;
  const isFreshProgramStart = completedSessionsCount === 0 && !hasConfirmedMissedKey;
  const meetsMinSample = programActiveDays >= RECALIBRATION_MIN_PROGRAM_DAYS || hasConfirmedMissedKey;

  const hasLowCompliance = compliance.belowThreshold && hasConfirmedMissedKey;
  const rawTrigger = !isFreshProgramStart && meetsMinSample && (input.chronicShortSleep || hasLowCompliance);
  const suppressedByTaper =
    rawTrigger && daysToRace != null && daysToRace <= RECALIBRATION_TAPER_CUTOFF_DAYS;
  const suggested = rawTrigger && !suppressedByTaper;

  const triggerSource: TargetRecalibrationAdvice['triggerSource'] = !rawTrigger
    ? null
    : input.chronicShortSleep && hasLowCompliance
      ? 'both'
      : input.chronicShortSleep
        ? 'chronic_short_sleep'
        : 'low_key_compliance';

  const detailMetric =
    compliance.totalKeySessions > 0
      ? `Detail 14 hari: ${compliance.completedKeySessions}/${compliance.totalKeySessions} sesi utama selesai (${compliance.compliancePct}%)${compliance.missedKeySessions > 0 ? ` · ${compliance.missedKeySessions} terlewat` : ''}`
      : input.chronicShortSleep
        ? 'Detail 7 hari: tidur pendek (<5 jam) tercatat ≥3 kali'
        : null;

  if (!suggested) {
    return {
      suggested: false,
      suppressedByTaper,
      triggerSource,
      reason: null,
      detailMetric: null,
      daysToRace,
      compliance,
      chronicShortSleep: input.chronicShortSleep,
      options: [],
    };
  }

  let reason: string;
  if (input.chronicShortSleep && hasLowCompliance) {
    reason = `${compliance.missedKeySessions} sesi latihan utama sudah terlewat dan tidur kurang (<5 jam) tercatat ≥3 kali dalam 7 hari terakhir. Agar progres tetap aman, pilih cara melanjutkan jadwal:`;
  } else if (input.chronicShortSleep) {
    reason =
      'Tidur kurang (<5 jam) tercatat ≥3 kali dalam 7 hari terakhir. Agar pemulihan tetap aman, pilih cara melanjutkan jadwal:';
  } else {
    reason = `${compliance.missedKeySessions} sesi latihan utama sudah terlewat. Agar progres tetap aman, pilih cara melanjutkan jadwal:`;
  }

  const options: TargetRecalibrationOption[] = [
    {
      id: 'maintenance_week',
      title: 'Minggu Santai (Z1–Z2)',
      description: 'Lari ringan jaga kebugaran tanpa tambah beban.',
    },
  ];

  if (daysToRace == null || daysToRace > 28) {
    options.push({
      id: 'repeat_block_week',
      title: 'Ulangi Minggu Ini',
      description: 'Ulang menu latihan minggu ini di minggu depan.',
    });
  } else {
    options.push({
      id: 'adjust_target_pace',
      title: 'Longgarkan Target Pace',
      description: 'Sesuaikan target pace +2%–5% agar tetap realistis menuju hari H.',
    });
  }

  return {
    suggested: true,
    suppressedByTaper: false,
    triggerSource,
    reason,
    detailMetric,
    daysToRace,
    compliance,
    chronicShortSleep: input.chronicShortSleep,
    options,
  };
}
