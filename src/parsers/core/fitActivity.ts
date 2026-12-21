import {
  FIT_LAP_PAUSE_MAX_SPEED_MS,
  FIT_LAP_PAUSE_MIN_DT_SEC,
  MAX_DOUBLED_CADENCE_SPM,
} from '../../analytics/thresholds.ts';
import type { IntervalLap, LapSplit, LapStepType } from '../../analytics/types.ts';
import type { Activity, ActivityPoint, SportKind } from './activityModel.ts';
import { decodeFit, type FitMessage } from './fitDecoder.ts';
import { formatFitDeviceName } from './garminProducts.ts';
import {
  resolveSanitizedMaxCadence,
  resolveSanitizedMaxHr,
  sanitizeHrBpm,
  sanitizeSpeedMs,
} from './sensorSanitize.ts';

export const FIT_EPOCH_OFFSET = 631_065_600; // detik 1970-01-01 → 1989-12-31
const SEMICIRCLE_TO_DEG = 180 / 2 ** 31;

/** Daftar tabel `sport` FIT SDK (lengkap untuk aktivitas olahraga umum). */
export const FIT_SPORT: Readonly<Record<number, string>> = {
  0: 'generic',
  1: 'running',
  2: 'cycling',
  3: 'transition',
  4: 'fitness_equipment',
  5: 'swimming',
  6: 'basketball',
  7: 'soccer',
  8: 'tennis',
  9: 'american_football',
  10: 'training',
  11: 'walking',
  12: 'cross_country_skiing',
  13: 'alpine_skiing',
  14: 'snowboarding',
  15: 'rowing',
  16: 'mountaineering',
  17: 'hiking',
  18: 'multisport',
  19: 'paddling',
  20: 'flying',
  21: 'e_biking',
  22: 'motorcycling',
  23: 'boating',
  24: 'driving',
  25: 'golf',
  26: 'hang_gliding',
  27: 'horseback_riding',
  28: 'hunting',
  29: 'fishing',
  30: 'inline_skating',
  31: 'rock_climbing',
  32: 'sailing',
  33: 'ice_skating',
  34: 'sky_diving',
  35: 'snowshoeing',
  36: 'snowmobiling',
  37: 'stand_up_paddleboarding',
  38: 'surfing',
  39: 'wakeboarding',
  40: 'water_skiing',
  41: 'kayaking',
  42: 'rafting',
  43: 'windsurfing',
  44: 'kitesurfing',
  45: 'tactical',
  46: 'jumpmaster',
  47: 'boxing',
  48: 'floor_climbing',
  53: 'diving',
  62: 'hiit',
  64: 'racket',
  67: 'wheelchair_push_walk',
  68: 'wheelchair_push_run',
  69: 'meditation',
  76: 'pickleball',
  84: 'snorkeling',
};

/** Subset `sub_sport` FIT SDK yang relevan untuk membedakan lari/jalan. */
export const FIT_SUB_SPORT: Readonly<Record<number, string>> = {
  0: 'generic',
  1: 'treadmill',
  2: 'street',
  3: 'trail',
  4: 'track',
  5: 'spin',
  6: 'indoor_cycling',
  7: 'road',
  8: 'mountain',
  9: 'downhill',
  10: 'recumbent',
  11: 'cyclocross',
  12: 'hand_cycling',
  13: 'track_cycling',
  14: 'indoor_rowing',
  15: 'hiking',
  16: 'multi_sport',
  17: 'mixed_surface',
  18: 'virtual_activity',
  26: 'yoga',
  27: 'pilates',
  29: 'speed_walking',
  30: 'casual_walking',
  45: 'ultra_run',
  46: 'indoor_running',
  47: 'gravel_cycling',
};

const num = (msg: FitMessage | undefined, field: number): number | null => {
  if (!msg) return null;
  const v = msg[field];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** Normalisasi raw FIT step_length (0.1 mm sesuai FIT SDK scale 10, atau mm / cm) ke meter. */
export function normalizeStepLengthM(raw: number | null): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  let meters: number;
  if (raw >= 3000 && raw <= 30000) meters = raw / 10_000;
  else if (raw >= 300 && raw < 3000) meters = raw / 1000;
  else if (raw >= 30 && raw < 300) meters = raw / 100;
  else return null;
  return meters >= 0.3 && meters <= 2.8 ? Math.round(meters * 1000) / 1000 : null;
}

const deriveStepLengthM = (speedMs: number | null, cadSpm: number | null): number | null => {
  if (speedMs == null || !Number.isFinite(speedMs) || speedMs <= 0.3) return null;
  if (cadSpm == null || !Number.isFinite(cadSpm) || cadSpm <= 30) return null;
  const meters = speedMs / (cadSpm / 60);
  return meters >= 0.3 && meters <= 2.8 ? Math.round(meters * 1000) / 1000 : null;
};

export function sportKindOf(sportCode: number | null, subSportCode: number | null): SportKind {
  // sub_sport 0x0F (15) = hiking, 29/30 = speed/casual walking, atau sport 11/17 = walking/hiking masuk kategori jalan kaki
  if (
    sportCode === 11 ||
    sportCode === 17 ||
    subSportCode === 15 ||
    subSportCode === 29 ||
    subSportCode === 30 ||
    sportCode === 67
  ) {
    return 'walking';
  }
  if (sportCode === 1 || sportCode === 68) return 'running';
  if (sportCode === 2 || sportCode === 21) return 'cycling';
  if (sportCode === 5) return 'swimming';
  if (sportCode === 0 && (subSportCode === 1 || subSportCode === 2 || subSportCode === 3 || subSportCode === 4 || subSportCode === 45 || subSportCode === 46)) {
    return 'running';
  }
  return 'other';
}

export function fitStartMs(sess: FitMessage | undefined, firstRec: FitMessage | undefined): number | null {
  const s = num(sess, 2);
  if (s != null) return (s + FIT_EPOCH_OFFSET) * 1000;
  const ts = num(firstRec, 253);
  return ts != null ? (ts + FIT_EPOCH_OFFSET) * 1000 : null;
}

const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

const median = (a: number[]): number | null => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

type FitCadenceUnit = 'rpm_per_foot' | 'spm' | 'unknown';

/** Deteksi satuan kadens per aktivitas agar lonjakan/titik jalan tunggal tidak salah dikali 2. */
function detectFitCadenceUnit(
  sessAvgCad: number | null,
  recCads: number[],
  lapCads: number[],
): FitCadenceUnit {
  const sampleMed = median(recCads) ?? median(lapCads);
  if ((sessAvgCad != null && sessAvgCad > 0 && sessAvgCad < 120) || (sampleMed != null && sampleMed < 120)) {
    return 'rpm_per_foot';
  }
  if ((sessAvgCad != null && sessAvgCad >= 120) || (sampleMed != null && sampleMed >= 120)) {
    return 'spm';
  }
  return 'unknown';
}

function normalizeFitCadence(raw: number | null, unit: FitCadenceUnit): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  if (unit === 'rpm_per_foot') {
    const spm = raw * 2;
    return spm <= MAX_DOUBLED_CADENCE_SPM ? spm : null;
  }
  if (unit === 'spm') {
    return raw <= MAX_DOUBLED_CADENCE_SPM ? raw : null;
  }
  const spm = raw >= 120 ? raw : raw * 2;
  return spm <= MAX_DOUBLED_CADENCE_SPM ? spm : null;
}

const resolveMaxCadenceSpm = resolveSanitizedMaxCadence;
const normalizeFitHr = sanitizeHrBpm;
const resolveMaxHrBpm = resolveSanitizedMaxHr;

export function fitToActivity(buf: ArrayBuffer): Activity {
  const decoded = decodeFit(buf);
  const fileId = decoded.messages.find((m) => m.globalMsgNum === 0)?.fields;
  const sessions = decoded.messages.filter((m) => m.globalMsgNum === 18).map((m) => m.fields);
  const lapMsgs = decoded.messages.filter((m) => m.globalMsgNum === 19).map((m) => m.fields);
  const records = decoded.messages.filter((m) => m.globalMsgNum === 20).map((m) => m.fields);

  const sess = sessions[0];
  const sportCode = num(sess, 5);
  const subSportCode = num(sess, 6);
  const sport =
    sportCode != null
      ? subSportCode != null && FIT_SUB_SPORT[subSportCode] && subSportCode !== 0
        ? `${FIT_SPORT[sportCode] ?? `sport${sportCode}`}:${FIT_SUB_SPORT[subSportCode]}`
        : (FIT_SPORT[sportCode] ?? `sport${sportCode}`)
      : 'generic';
  const sportKind = sportKindOf(sportCode, subSportCode);
  const explicitSportMeta =
    (sportCode != null && sportCode !== 0 && sportCode !== 255) ||
    (sportCode === 0 && subSportCode != null && subSportCode !== 0 && subSportCode !== 255);

  const startedAtMs = fitStartMs(sess, records[0]);
  if (startedAtMs == null) throw new Error('Berkas FIT tanpa waktu.');

  const tsList = records.map((r) => num(r, 253)).filter((t): t is number => t != null);
  const maxRecDistM = Math.max(0, ...records.map((r) => (num(r, 5) ?? 0) / 100));
  const sessDistRaw = num(sess, 9);
  const distanceM = sessDistRaw != null ? sessDistRaw / 100 : maxRecDistM;

  // Prioritaskan field 7 (total_timer_time / waktu bergerak) lalu fallback ke field 8 (total_elapsed_time)
  const rawTimer = num(sess, 7);
  const rawElapsed = num(sess, 8);
  const timerSec = rawTimer != null && rawTimer > 0 ? rawTimer / 1000 : null;
  const elapsedSecRaw = rawElapsed != null ? rawElapsed / 1000 : null;
  const spanSec = tsList.length > 1 ? tsList[tsList.length - 1] - tsList[0] : 0;
  const movingSec = timerSec ?? elapsedSecRaw ?? spanSec;
  const elapsedSec = elapsedSecRaw ?? movingSec;

  if (distanceM <= 0 || movingSec <= 0) {
    throw new Error('Berkas FIT tidak berisi jarak yang valid.');
  }

  const hrs = records
    .map((r) => normalizeFitHr(num(r, 3)))
    .filter((x): x is number => x != null);
  const cads = records.map((r) => num(r, 4)).filter((x): x is number => x != null && x > 0);
  const lapCadRaws = lapMsgs.map((l) => num(l, 17)).filter((x): x is number => x != null && x > 0);
  const rawSessCad = num(sess, 18);
  const cadenceUnit = detectFitCadenceUnit(rawSessCad, cads, lapCadRaws);
  const avgCadRaw =
    rawSessCad != null && rawSessCad > 0
      ? normalizeFitCadence(rawSessCad, cadenceUnit)
      : mean(cads.map((c) => normalizeFitCadence(c, cadenceUnit)).filter((x): x is number => x != null));
  const avgCadenceSpm = avgCadRaw != null ? Math.round(avgCadRaw) : null;

  // Split per km dari record (mengabaikan jeda/auto-pause agar lap pace & kadens berbobot Δt akurat)
  const laps: LapSplit[] = [];
  let lapD0 = 0;
  let lapT0 = tsList[0];
  let hrSum = 0;
  let hrN = 0;
  let cadWeightSum = 0;
  let cadWeightDt = 0;
  let stepWeightSum = 0;
  let stepWeightDt = 0;
  let prevTs: number | undefined;
  let prevD: number | undefined;
  let lapPaused = 0;

  const points: ActivityPoint[] = [];
  for (const r of records) {
    const tsSec = num(r, 253);
    const distRaw = num(r, 5);
    const dM = distRaw != null ? distRaw / 100 : null;
    const hr = normalizeFitHr(num(r, 3));
    const cadRaw = num(r, 4);
    const cadSpm = normalizeFitCadence(cadRaw, cadenceUnit);
    const latRaw = num(r, 0);
    const lonRaw = num(r, 1);
    const eleRaw = num(r, 78) ?? num(r, 2);
    const spdRaw = num(r, 73) ?? num(r, 6);

    let speedMs: number | null = spdRaw != null ? spdRaw / 1000 : null;
    if (speedMs == null && prevTs !== undefined && prevD !== undefined && tsSec != null && dM != null) {
      const dt = tsSec - prevTs;
      if (dt > 0) speedMs = (dM - prevD) / dt;
    }
    speedMs = sanitizeSpeedMs(speedMs);

    const stepLengthM = normalizeStepLengthM(num(r, 85)) ?? deriveStepLengthM(speedMs, cadSpm);

    if (tsSec != null) {
      points.push({
        lat: latRaw != null ? latRaw * SEMICIRCLE_TO_DEG : null,
        lon: lonRaw != null ? lonRaw * SEMICIRCLE_TO_DEG : null,
        ele: eleRaw != null ? eleRaw / 5 - 500 : null,
        tMs: (tsSec + FIT_EPOCH_OFFSET) * 1000,
        distM: dM,
        hr,
        cadSpm,
        speedMs,
        seg: 0,
        ...(stepLengthM != null ? { stepLengthM } : {}),
      });
    }

    if (tsSec != null && dM != null) {
      let dt = 0;
      let isPause = false;
      if (prevTs !== undefined && prevD !== undefined) {
        dt = tsSec - prevTs;
        if (dt > FIT_LAP_PAUSE_MIN_DT_SEC && (dM - prevD) / dt < FIT_LAP_PAUSE_MAX_SPEED_MS) {
          lapPaused += dt;
          isPause = true;
        }
      }
      prevTs = tsSec;
      prevD = dM;
      if (hr != null) {
        hrSum += hr;
        hrN++;
      }
      if (!isPause && dt > 0) {
        if (cadSpm != null && cadSpm > 0) {
          cadWeightSum += cadSpm * dt;
          cadWeightDt += dt;
        }
        if (stepLengthM != null) {
          stepWeightSum += stepLengthM * dt;
          stepWeightDt += dt;
        }
      }
      if (dM - lapD0 >= 1000 && lapT0 !== undefined) {
        const lapDistM = dM - lapD0;
        const movingLapSec = Math.max(1, tsSec - lapT0 - lapPaused);
        laps.push({
          km: laps.length + 1,
          paceSec: (movingLapSec * 1000) / lapDistM,
          avgHr: hrN ? Math.round(hrSum / hrN) : null,
          distM: Math.round(lapDistM * 10) / 10,
          ...(cadWeightDt > 0 ? { avgCadence: Math.round(cadWeightSum / cadWeightDt) } : {}),
          ...(stepWeightDt > 0 ? { avgStepLengthM: Math.round((stepWeightSum / stepWeightDt) * 100) / 100 } : {}),
        });
        lapD0 = dM;
        lapT0 = tsSec;
        hrSum = 0;
        hrN = 0;
        cadWeightSum = 0;
        cadWeightDt = 0;
        stepWeightSum = 0;
        stepWeightDt = 0;
        lapPaused = 0;
      }
    }
  }

  // Flush sisa km terakhir parsial (>= 100 m, atau split pertama bila total < 1 km) selaras buildSplits
  if (prevTs !== undefined && prevD !== undefined && lapT0 !== undefined) {
    const remDistM = prevD - lapD0;
    if (remDistM >= 100 || (laps.length === 0 && remDistM > 0)) {
      const movingLapSec = Math.max(1, prevTs - lapT0 - lapPaused);
      laps.push({
        km: laps.length + 1,
        paceSec: (movingLapSec * 1000) / remDistM,
        avgHr: hrN ? Math.round(hrSum / hrN) : null,
        distM: Math.round(remDistM * 10) / 10,
        isPartial: true,
        ...(cadWeightDt > 0 ? { avgCadence: Math.round(cadWeightSum / cadWeightDt) } : {}),
        ...(stepWeightDt > 0 ? { avgStepLengthM: Math.round((stepWeightSum / stepWeightDt) * 100) / 100 } : {}),
      });
    }
  }

  // Ekstraksi pesan FIT `lap` (globalMsgNum 19) untuk Split per Lap (Interval)
  interface RawFitLapEntry {
    lap: number;
    rawIntensity: number | null;
    lapTrigger: number | null;
    wktStepIndex: number | null;
    durationSec: number;
    distanceKm: number;
    paceSec: number;
    avgHr: number | null;
    maxHr: number | null;
    avgCadence: number | null;
    avgStepLengthM: number | null;
    calories: number | null;
  }

  const rawIntervalLaps: RawFitLapEntry[] = [];
  let prevLapEndMs: number | null = startedAtMs;
  for (let i = 0; i < lapMsgs.length; i++) {
    const lap = lapMsgs[i];
    const lapTimerRaw = num(lap, 8);
    const lapElapsedRaw = num(lap, 7);
    const durSec =
      lapTimerRaw != null && lapTimerRaw > 0
        ? lapTimerRaw / 1000
        : lapElapsedRaw != null && lapElapsedRaw > 0
          ? lapElapsedRaw / 1000
          : 0;
    const distRaw = num(lap, 9);
    const lapDistM = distRaw != null ? distRaw / 100 : 0;
    const spdRaw = num(lap, 110) ?? num(lap, 13);
    const lapAvgSpeedMs = spdRaw != null && spdRaw > 0 ? spdRaw / 1000 : null;
    const lapCal = num(lap, 11);

    const startRaw = num(lap, 2);
    const endRaw = num(lap, 253);
    const lapStartMs: number | null = startRaw != null ? (startRaw + FIT_EPOCH_OFFSET) * 1000 : prevLapEndMs;
    const lapEndMs: number | null =
      endRaw != null
        ? (endRaw + FIT_EPOCH_OFFSET) * 1000
        : lapStartMs != null && lapElapsedRaw != null && lapElapsedRaw > 0
          ? lapStartMs + lapElapsedRaw
          : lapStartMs != null && durSec > 0
            ? lapStartMs + durSec * 1000
            : null;
    if (lapEndMs != null) prevLapEndMs = lapEndMs;

    const lapPts =
      lapStartMs != null && lapEndMs != null && lapEndMs >= lapStartMs
        ? points.filter((p) => p.tMs >= lapStartMs && p.tMs <= lapEndMs)
        : [];
    const ptHrs = lapPts
      .map((p) => normalizeFitHr(p.hr))
      .filter((x): x is number => x != null);
    const ptCads = lapPts.map((p) => p.cadSpm).filter((x): x is number => x != null && x > 0);
    const ptSteps = lapPts.map((p) => p.stepLengthM).filter((x): x is number => x != null && x > 0);

    const lapHrRaw = normalizeFitHr(num(lap, 15));
    const lapHr = lapHrRaw != null ? Math.round(lapHrRaw) : mean(ptHrs) != null ? Math.round(mean(ptHrs)!) : null;
    const ptMaxHr = ptHrs.length > 0 ? Math.round(Math.max(...ptHrs)) : null;
    const lapMaxHrRaw = normalizeFitHr(num(lap, 16));
    const lapMaxHr = lapMaxHrRaw != null ? Math.round(lapMaxHrRaw) : ptMaxHr;
    const lapCadRaw = num(lap, 17);
    const lapCadNorm = normalizeFitCadence(lapCadRaw, cadenceUnit);
    const lapCadSpm =
      lapCadNorm != null
        ? Math.round(lapCadNorm)
        : mean(ptCads) != null
          ? Math.round(mean(ptCads)!)
          : null;

    const effectiveSpeedMs = lapAvgSpeedMs ?? (lapDistM > 0 && durSec > 0 ? lapDistM / durSec : null);
    const paceSec =
      lapDistM > 0 && durSec > 0
        ? durSec / (lapDistM / 1000)
        : effectiveSpeedMs != null && effectiveSpeedMs > 0
          ? 1000 / effectiveSpeedMs
          : 0;

    const stepFromLap = normalizeStepLengthM(num(lap, 134) ?? num(lap, 115));
    const stepFromPts = mean(ptSteps);
    const stepDerived = deriveStepLengthM(effectiveSpeedMs, lapCadSpm);
    const rawStep = stepFromLap ?? stepFromPts ?? stepDerived;
    const avgStepLengthM =
      rawStep != null && rawStep >= 0.3 && rawStep <= 2.8 ? Math.round(rawStep * 100) / 100 : null;

    if (durSec > 0 || lapDistM > 0) {
      rawIntervalLaps.push({
        lap: rawIntervalLaps.length + 1,
        rawIntensity: num(lap, 23),
        lapTrigger: num(lap, 24),
        wktStepIndex: num(lap, 71),
        durationSec: Math.round(durSec),
        distanceKm: Math.round((lapDistM / 1000) * 1000) / 1000,
        paceSec: paceSec > 0 && Number.isFinite(paceSec) ? Math.round(paceSec * 10) / 10 : 0,
        avgHr: lapHr != null ? Math.round(lapHr) : null,
        maxHr: lapMaxHr,
        avgCadence: lapCadSpm,
        avgStepLengthM,
        calories: lapCal != null && lapCal >= 0 ? Math.round(lapCal) : null,
      });
    }
  }

  const hasExplicitStepMeta = rawIntervalLaps.some(
    (l) =>
      l.wktStepIndex != null ||
      (l.rawIntensity != null && (l.rawIntensity === 1 || l.rawIntensity === 2 || l.rawIntensity === 3 || l.rawIntensity === 4 || l.rawIntensity === 5)),
  );
  const nonFinalLaps = rawIntervalLaps.slice(0, Math.max(0, rawIntervalLaps.length - 1));
  const looksAutoDistanceLap =
    nonFinalLaps.length > 0 &&
    nonFinalLaps.every(
      (l) => l.lapTrigger === 2 || (l.lapTrigger == null && l.distanceKm >= 0.95 && l.distanceKm <= 1.05),
    );
  const paceCandidates = rawIntervalLaps
    .filter((l) => l.durationSec >= 10 && l.paceSec > 0 && Number.isFinite(l.paceSec))
    .map((l) => l.paceSec);
  const minLapPace = paceCandidates.length > 0 ? Math.min(...paceCandidates) : 0;
  const maxLapPace = paceCandidates.length > 0 ? Math.max(...paceCandidates) : 0;
  const hasPaceContrast =
    !hasExplicitStepMeta &&
    !looksAutoDistanceLap &&
    rawIntervalLaps.length >= 3 &&
    minLapPace > 0 &&
    maxLapPace >= minLapPace * 1.28;
  const contrastCutoffPace = hasPaceContrast ? Math.sqrt(minLapPace * maxLapPace) : 0;

  const intervalLaps: IntervalLap[] = rawIntervalLaps.map((l) => {
    let stepType: LapStepType = 'lap';
    if (hasExplicitStepMeta) {
      if (l.rawIntensity === 2) stepType = 'warmup';
      else if (l.rawIntensity === 3) stepType = 'cooldown';
      else if (l.rawIntensity === 1 || l.rawIntensity === 4) stepType = 'recover';
      else if (l.rawIntensity === 0 || l.rawIntensity === 5) stepType = 'run';
      else if (l.rawIntensity === 6) stepType = 'lap';
      else if (l.wktStepIndex != null) stepType = 'run';
    } else if (hasPaceContrast && l.paceSec > 0) {
      stepType = l.paceSec <= contrastCutoffPace ? 'run' : 'recover';
    }

    return {
      lap: l.lap,
      stepType,
      durationSec: l.durationSec,
      distanceKm: l.distanceKm,
      paceSec: l.paceSec,
      avgHr: l.avgHr,
      ...(l.maxHr != null ? { maxHr: l.maxHr } : {}),
      ...(l.avgCadence != null ? { avgCadence: l.avgCadence } : {}),
      ...(l.avgStepLengthM != null ? { avgStepLengthM: l.avgStepLengthM } : {}),
      ...(l.calories != null ? { calories: l.calories } : {}),
    };
  });

  const sessMaxCadRaw = num(sess, 19);
  const sessMaxCad = normalizeFitCadence(sessMaxCadRaw, cadenceUnit);
  const maxCadenceSpm = resolveMaxCadenceSpm(sessMaxCad, points);

  const sessStepM = normalizeStepLengthM(num(sess, 142) ?? num(sess, 134));
  const ptStepMean = mean(points.map((p) => p.stepLengthM).filter((x): x is number => x != null && x > 0));
  const avgStepLengthM =
    sessStepM != null
      ? Math.round(sessStepM * 100) / 100
      : ptStepMean != null
        ? Math.round(ptStepMean * 100) / 100
        : null;

  const sessCalories = num(sess, 11);
  const lapCaloriesSum = intervalLaps.reduce((s, l) => s + (l.calories ?? 0), 0);
  const calories =
    sessCalories != null && sessCalories >= 0
      ? Math.round(sessCalories)
      : intervalLaps.some((l) => l.calories != null)
        ? lapCaloriesSum
        : null;

  const devFields = decoded.messages.flatMap((m) =>
    m.developerFields.map((df) => ({ name: df.name, value: df.value, ...(df.units ? { units: df.units } : {}) })),
  );

  return {
    source: 'fit',
    sport,
    sportKind,
    explicitSportMeta,
    deviceName: formatFitDeviceName(num(fileId, 1), num(fileId, 2)),
    startedAtMs,
    distanceM,
    movingSec,
    elapsedSec,
    avgHr: (() => {
      const sHr = normalizeFitHr(num(sess, 16));
      if (sHr != null) return Math.round(sHr);
      const mHr = mean(hrs);
      return mHr != null ? Math.round(mHr) : null;
    })(),
    maxHr: resolveMaxHrBpm(normalizeFitHr(num(sess, 17)), points),
    avgCadenceSpm,
    ...(maxCadenceSpm != null ? { maxCadenceSpm } : {}),
    ...(avgStepLengthM != null ? { avgStepLengthM } : {}),
    ...(calories != null ? { calories } : {}),
    cadenceUnit,
    elevationGainM: num(sess, 22),
    eleThresholdM: 0,
    laps,
    ...(intervalLaps.length > 0 ? { intervalLaps } : {}),
    points,
    ...(devFields.length > 0 ? { developerFields: devFields } : {}),
  };
}
