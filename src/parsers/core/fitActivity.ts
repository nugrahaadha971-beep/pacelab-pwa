import {
  FIT_LAP_PAUSE_MAX_SPEED_MS,
  FIT_LAP_PAUSE_MIN_DT_SEC,
  MAX_DOUBLED_CADENCE_SPM,
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_SPEED_MS,
} from '../../analytics/thresholds.ts';
import type { IntervalLap, LapSplit, LapStepType } from '../../analytics/types.ts';
import type { Activity, ActivityPoint, SportKind } from './activityModel.ts';
import { decodeFit, type FitMessage } from './fitDecoder.ts';
import { formatFitDeviceName } from './garminProducts.ts';
import {
  derivePlausibleStepLengthM,
  detectCadenceUnitWithStride,
  isPlausibleStepLengthM,
  reconcileStepLengthM,
  resolveSanitizedMaxCadence,
  resolveSanitizedMaxHr,
  sanitizeCadenceSeries,
  sanitizeCadenceSpm,
  sanitizeHrBpm,
  sanitizeHrSeries,
  sanitizeSpeedMs,
} from './sensorSanitize.ts';

const FULL_LAP_MIN_DIST_M = 990;
const MICRO_LAP_MAX_SEC = 15;
const MICRO_LAP_MAX_DIST_M = 10;
const SUMMARY_CAD_DROP_DIFF_SPM = 10;
const SUMMARY_CAD_SPIKE_DIFF_SPM = 25;
const MIN_PLAUSIBLE_LAP_PACE_SEC = 1000 / MAX_VALID_SPEED_MS;
const MAX_PLAUSIBLE_LAP_PACE_SEC = 3600;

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

/** Normalisasi raw FIT step_length (0.1 mm sesuai FIT SDK scale 10, atau mm / cm) ke meter dengan validasi silang kecepatan/kadens. */
export function normalizeStepLengthM(
  raw: number | null,
  speedMs?: number | null,
  cadSpm?: number | null,
): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  let meters: number;
  if (raw >= 3000 && raw <= 30000) meters = raw / 10_000;
  else if (raw >= 300 && raw < 3000) meters = raw / 1000;
  else if (raw >= 30 && raw < 300) meters = raw / 100;
  else return null;
  if (!isPlausibleStepLengthM(meters, speedMs)) return null;
  if (speedMs != null && cadSpm != null) {
    const derived = derivePlausibleStepLengthM(speedMs, cadSpm);
    if (derived != null) {
      const absErr = Math.abs(meters - derived);
      const relErr = derived > 0 ? absErr / derived : 0;
      if (absErr > 0.12 && relErr > 0.25) return null;
    }
  }
  return Math.round(meters * 1000) / 1000;
}

const deriveStepLengthM = derivePlausibleStepLengthM;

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

type FitCadenceUnit = 'rpm_per_foot' | 'spm' | 'unknown';

function normalizeFitCadence(raw: number | null, unit: FitCadenceUnit): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  if (unit === 'rpm_per_foot') {
    const spm = raw * 2;
    return spm <= MAX_DOUBLED_CADENCE_SPM ? sanitizeCadenceSpm(spm, 30) : null;
  }
  if (unit === 'spm') {
    return sanitizeCadenceSpm(raw, 30);
  }
  const spm = raw >= 120 ? raw : raw * 2;
  return spm <= MAX_DOUBLED_CADENCE_SPM ? sanitizeCadenceSpm(spm, 30) : null;
}

function chooseConsistentCadence(summaryCad: number | null, movingPtCad: number | null): number | null {
  if (summaryCad == null) return movingPtCad != null ? Math.round(movingPtCad) : null;
  if (movingPtCad == null) return Math.round(summaryCad);
  if (
    movingPtCad - summaryCad >= SUMMARY_CAD_DROP_DIFF_SPM ||
    summaryCad - movingPtCad >= SUMMARY_CAD_SPIKE_DIFF_SPM
  ) {
    return Math.round(movingPtCad);
  }
  return Math.round(summaryCad);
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

  // Profil FIT `session`: field 7 = total_elapsed_time, field 8 = total_timer_time (waktu bergerak/timer)
  const rawElapsed = num(sess, 7);
  const rawTimer = num(sess, 8);
  const timerSec = rawTimer != null && rawTimer > 0 ? rawTimer / 1000 : null;
  const elapsedSecRaw = rawElapsed != null ? rawElapsed / 1000 : null;
  const spanSec = tsList.length > 1 ? tsList[tsList.length - 1] - tsList[0] : 0;
  const movingSec = timerSec ?? elapsedSecRaw ?? spanSec;
  const elapsedSec = elapsedSecRaw ?? movingSec;

  if (distanceM <= 0 || movingSec <= 0) {
    throw new Error('Berkas FIT tidak berisi jarak yang valid.');
  }

  const sanitizedRecHrs = sanitizeHrSeries(records.map((r) => num(r, 3)));
  const cads = records.map((r) => num(r, 4)).filter((x): x is number => x != null && x > 0);
  const lapCadRaws = lapMsgs
    .map((l) => num(l, 17))
    .filter((x): x is number => x != null && x > 0 && x <= MAX_VALID_CADENCE_SPM);
  const recSpeedSamples: number[] = [];
  let spdPrevTs: number | undefined;
  let spdPrevD: number | undefined;
  for (const r of records) {
    const tsSec = num(r, 253);
    const distRaw = num(r, 5);
    const dM = distRaw != null ? distRaw / 100 : null;
    const spdRaw = num(r, 73) ?? num(r, 6);
    let sp: number | null = spdRaw != null ? spdRaw / 1000 : null;
    if (sp == null && spdPrevTs !== undefined && spdPrevD !== undefined && tsSec != null && dM != null) {
      const dt = tsSec - spdPrevTs;
      if (dt > 0) sp = (dM - spdPrevD) / dt;
    }
    sp = sanitizeSpeedMs(sp);
    if (sp != null && sp >= 0.5) recSpeedSamples.push(sp);
    if (tsSec != null) spdPrevTs = tsSec;
    if (dM != null) spdPrevD = dM;
  }
  const rawSessCad = num(sess, 18);
  const sessSpeedFallback = distanceM > 0 && movingSec > 0 ? distanceM / movingSec : null;
  const cadenceUnit = detectCadenceUnitWithStride({
    sportKind,
    summaryCad: rawSessCad,
    sampleCads: cads.length > 0 ? cads : lapCadRaws,
    sampleSpeedsMs: recSpeedSamples.length > 0 ? recSpeedSamples : sessSpeedFallback != null ? [sessSpeedFallback] : [],
  });

  // Split per km dari record (mengabaikan jeda/auto-pause agar lap pace, HR & kadens berbobot Δt akurat)
  const laps: LapSplit[] = [];
  let lapD0 = 0;
  let lapT0 = tsList[0];
  let hrWeightSum = 0;
  let hrWeightDt = 0;
  let hrRawSum = 0;
  let hrRawN = 0;
  let cadWeightSum = 0;
  let cadWeightDt = 0;
  let stepWeightSum = 0;
  let stepWeightDt = 0;
  let sessCadWeightSum = 0;
  let sessCadWeightDt = 0;
  let sessStepWeightSum = 0;
  let sessStepWeightDt = 0;
  let sessHrWeightSum = 0;
  let sessHrWeightDt = 0;
  let prevTs: number | undefined;
  let prevD: number | undefined;
  let prevHr: number | null = null;
  let lapPaused = 0;

  const sanitizedRecCads = sanitizeCadenceSeries(
    records.map((r) => normalizeFitCadence(num(r, 4), cadenceUnit)),
  );

  const points: ActivityPoint[] = [];
  for (let ri = 0; ri < records.length; ri++) {
    const r = records[ri];
    const tsSec = num(r, 253);
    const distRaw = num(r, 5);
    const dM = distRaw != null ? distRaw / 100 : null;
    const hr = sanitizedRecHrs[ri];
    const cadSpm = sanitizedRecCads[ri];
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

    const stepLengthM =
      normalizeStepLengthM(num(r, 85), speedMs, cadSpm) ?? deriveStepLengthM(speedMs, cadSpm);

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
      const isMovingTick = !isPause && (speedMs == null || speedMs >= FIT_LAP_PAUSE_MAX_SPEED_MS);
      if (!isPause && hr != null) {
        if (dt > 0) {
          const pairHr = prevHr != null ? (prevHr + hr) / 2 : hr;
          hrWeightSum += pairHr * dt;
          hrWeightDt += dt;
          // Bila record pertama (prevTs) valid & baru saja melangkah, ikut bobotkan dengan dt yang sama
          if (sessHrWeightDt === 0 && prevHr != null && hrRawN === 1) {
            sessHrWeightSum += prevHr * dt;
            sessHrWeightDt += dt;
          }
          sessHrWeightSum += hr * dt;
          sessHrWeightDt += dt;
        }
        hrRawSum += hr;
        hrRawN++;
      }
      prevHr = isPause ? null : hr;
      if (isMovingTick && dt > 0) {
        if (cadSpm != null && cadSpm > 0) {
          cadWeightSum += cadSpm * dt;
          cadWeightDt += dt;
          sessCadWeightSum += cadSpm * dt;
          sessCadWeightDt += dt;
        }
        if (stepLengthM != null) {
          stepWeightSum += stepLengthM * dt;
          stepWeightDt += dt;
          sessStepWeightSum += stepLengthM * dt;
          sessStepWeightDt += dt;
        }
      }
      if (dM - lapD0 >= 1000 && lapT0 !== undefined) {
        const lapDistM = dM - lapD0;
        const movingLapSec = Math.max(1, tsSec - lapT0 - lapPaused);
        const lapAvgHr =
          hrWeightDt > 0
            ? Math.round(hrWeightSum / hrWeightDt)
            : hrRawN > 0
              ? Math.round(hrRawSum / hrRawN)
              : null;
        laps.push({
          km: laps.length + 1,
          paceSec: (movingLapSec * 1000) / lapDistM,
          avgHr: lapAvgHr,
          distM: Math.round(lapDistM * 10) / 10,
          ...(cadWeightDt > 0 ? { avgCadence: Math.round(cadWeightSum / cadWeightDt) } : {}),
          ...(stepWeightDt > 0 ? { avgStepLengthM: Math.round((stepWeightSum / stepWeightDt) * 100) / 100 } : {}),
        });
        lapD0 = dM;
        lapT0 = tsSec;
        hrWeightSum = 0;
        hrWeightDt = 0;
        hrRawSum = 0;
        hrRawN = 0;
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
      const lapAvgHr =
        hrWeightDt > 0
          ? Math.round(hrWeightSum / hrWeightDt)
          : hrRawN > 0
            ? Math.round(hrRawSum / hrRawN)
            : null;
      const isPartial = remDistM < FULL_LAP_MIN_DIST_M;
      laps.push({
        km: laps.length + 1,
        paceSec: (movingLapSec * 1000) / remDistM,
        avgHr: lapAvgHr,
        distM: Math.round(remDistM * 10) / 10,
        ...(isPartial ? { isPartial: true } : {}),
        ...(cadWeightDt > 0 ? { avgCadence: Math.round(cadWeightSum / cadWeightDt) } : {}),
        ...(stepWeightDt > 0 ? { avgStepLengthM: Math.round((stepWeightSum / stepWeightDt) * 100) / 100 } : {}),
      });
    }
  }

  const unweightedMovingCads = points
    .filter((p) => p.cadSpm != null && p.cadSpm > 0 && (p.speedMs == null || p.speedMs >= FIT_LAP_PAUSE_MAX_SPEED_MS))
    .map((p) => p.cadSpm as number);
  const movingPtCad =
    sessCadWeightDt > 0
      ? sessCadWeightSum / sessCadWeightDt
      : mean(unweightedMovingCads);
  const sessCadNorm = rawSessCad != null && rawSessCad > 0 ? normalizeFitCadence(rawSessCad, cadenceUnit) : null;
  const avgCadenceSpm = chooseConsistentCadence(sessCadNorm, movingPtCad);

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
    const lapDistM = distRaw != null && distRaw > 0 ? distRaw / 100 : 0;
    const spdRaw = num(lap, 110) ?? num(lap, 13);
    const lapAvgSpeedMs = sanitizeSpeedMs(spdRaw != null && spdRaw > 0 ? spdRaw / 1000 : null);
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

    const isLastLap = i === lapMsgs.length - 1;
    const lapPts =
      lapStartMs != null && lapEndMs != null && lapEndMs >= lapStartMs
        ? points.filter((p) => p.tMs >= lapStartMs && (isLastLap ? p.tMs <= lapEndMs : p.tMs < lapEndMs))
        : [];
    const ptHrs: number[] = [];
    let lapPtHrWSum = 0;
    let lapPtHrWDt = 0;
    let lapPtCadWSum = 0;
    let lapPtCadWDt = 0;
    let lapPtStepWSum = 0;
    let lapPtStepWDt = 0;
    const lapMovingCads: number[] = [];
    const lapMovingSteps: number[] = [];

    for (let k = 0; k < lapPts.length; k++) {
      const p = lapPts[k];
      const pHr = normalizeFitHr(p.hr);
      const dt = k > 0 ? Math.max(0, (p.tMs - lapPts[k - 1].tMs) / 1000) : 0;
      const isPause =
        dt > FIT_LAP_PAUSE_MIN_DT_SEC &&
        p.speedMs != null &&
        p.speedMs < FIT_LAP_PAUSE_MAX_SPEED_MS;
      const isMoving = !isPause && (p.speedMs == null || p.speedMs >= FIT_LAP_PAUSE_MAX_SPEED_MS);
      if (pHr != null) {
        ptHrs.push(pHr);
        if (!isPause && dt > 0) {
          lapPtHrWSum += pHr * dt;
          lapPtHrWDt += dt;
        }
      }
      if (isMoving && p.cadSpm != null && p.cadSpm > 0) {
        lapMovingCads.push(p.cadSpm);
        if (dt > 0) {
          lapPtCadWSum += p.cadSpm * dt;
          lapPtCadWDt += dt;
        }
      }
      if (isMoving && p.stepLengthM != null && isPlausibleStepLengthM(p.stepLengthM, p.speedMs)) {
        lapMovingSteps.push(p.stepLengthM);
        if (dt > 0) {
          lapPtStepWSum += p.stepLengthM * dt;
          lapPtStepWDt += dt;
        }
      }
    }

    const lapHrRaw = normalizeFitHr(num(lap, 15));
    const ptHrAvg = lapPtHrWDt > 0 ? lapPtHrWSum / lapPtHrWDt : mean(ptHrs);
    const lapHr = lapHrRaw != null ? Math.round(lapHrRaw) : ptHrAvg != null ? Math.round(ptHrAvg) : null;
    const ptMaxHr = ptHrs.length > 0 ? Math.round(Math.max(...ptHrs)) : null;
    const lapMaxHrRaw = normalizeFitHr(num(lap, 16));
    const lapMaxHr = lapMaxHrRaw != null ? Math.round(lapMaxHrRaw) : ptMaxHr;
    const lapCadRaw = num(lap, 17);
    const lapCadNorm = normalizeFitCadence(lapCadRaw, cadenceUnit);
    const lapPtCadAvg = lapPtCadWDt > 0 ? lapPtCadWSum / lapPtCadWDt : mean(lapMovingCads);
    const lapCadSpm = chooseConsistentCadence(lapCadNorm, lapPtCadAvg);

    const effectiveSpeedMs = lapAvgSpeedMs ?? sanitizeSpeedMs(lapDistM > 0 && durSec > 0 ? lapDistM / durSec : null);
    const rawPaceSec =
      lapDistM > 0 && durSec > 0
        ? durSec / (lapDistM / 1000)
        : effectiveSpeedMs != null && effectiveSpeedMs > 0
          ? 1000 / effectiveSpeedMs
          : 0;
    const paceSec =
      rawPaceSec > 0 &&
      Number.isFinite(rawPaceSec) &&
      rawPaceSec >= MIN_PLAUSIBLE_LAP_PACE_SEC &&
      rawPaceSec <= MAX_PLAUSIBLE_LAP_PACE_SEC
        ? rawPaceSec
        : 0;

    const rawStepFromLap = normalizeStepLengthM(num(lap, 134) ?? num(lap, 115), effectiveSpeedMs, lapCadSpm);
    const stepFromPts = lapPtStepWDt > 0 ? lapPtStepWSum / lapPtStepWDt : mean(lapMovingSteps);
    const validPtStep =
      stepFromPts != null && isPlausibleStepLengthM(stepFromPts, effectiveSpeedMs) ? stepFromPts : null;
    const stepResolved =
      effectiveSpeedMs == null && (lapDistM === 0 || durSec === 0)
        ? null
        : (rawStepFromLap != null ? reconcileStepLengthM(rawStepFromLap, effectiveSpeedMs, lapCadSpm) : null) ??
          validPtStep ??
          deriveStepLengthM(effectiveSpeedMs, lapCadSpm);
    const avgStepLengthM =
      stepResolved != null ? Math.round(stepResolved * 100) / 100 : null;

    const isMicroCooldownLap = durSec <= MICRO_LAP_MAX_SEC && lapDistM <= MICRO_LAP_MAX_DIST_M;
    if (!isMicroCooldownLap && (durSec > 0 || lapDistM > 0)) {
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

  const isKnownIntensity = (raw: number | null): boolean => raw != null && raw >= 0 && raw <= 6;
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

  // Fallback kontras pace khusus lap Garmin ber-wktStepIndex saat intensity kosong/non-standar
  const unknownWktCandidates = rawIntervalLaps
    .filter((l) => l.wktStepIndex != null && !isKnownIntensity(l.rawIntensity) && l.durationSec >= 10 && l.paceSec > 0 && Number.isFinite(l.paceSec))
    .map((l) => l.paceSec);
  const minUnknownPace = unknownWktCandidates.length > 0 ? Math.min(...unknownWktCandidates) : 0;
  const maxUnknownPace = unknownWktCandidates.length > 0 ? Math.max(...unknownWktCandidates) : 0;
  const hasUnknownWktContrast =
    hasExplicitStepMeta &&
    !looksAutoDistanceLap &&
    unknownWktCandidates.length >= 3 &&
    minUnknownPace > 0 &&
    maxUnknownPace >= minUnknownPace * 1.28;
  const unknownWktCutoffPace = hasUnknownWktContrast ? Math.sqrt(minUnknownPace * maxUnknownPace) : 0;

  const intervalLaps: IntervalLap[] = rawIntervalLaps.map((l) => {
    let stepType: LapStepType = 'lap';
    if (hasExplicitStepMeta) {
      if (l.rawIntensity === 2) stepType = 'warmup';
      else if (l.rawIntensity === 3) stepType = 'cooldown';
      else if (l.rawIntensity === 1 || l.rawIntensity === 4) stepType = 'recover';
      else if (l.rawIntensity === 0 || l.rawIntensity === 5) stepType = 'run';
      else if (l.rawIntensity === 6) stepType = 'lap';
      else if (l.wktStepIndex != null && hasUnknownWktContrast && l.paceSec > 0) {
        stepType = l.paceSec <= unknownWktCutoffPace ? 'run' : 'recover';
      } else if (l.wktStepIndex != null) stepType = 'lap';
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

  const sessStepRawM = normalizeStepLengthM(num(sess, 142) ?? num(sess, 134), sessSpeedFallback, avgCadenceSpm);
  const ptStepMean =
    sessStepWeightDt > 0
      ? sessStepWeightSum / sessStepWeightDt
      : mean(points.map((p) => p.stepLengthM).filter((x): x is number => x != null && x > 0));
  const validSessPtStep =
    ptStepMean != null && isPlausibleStepLengthM(ptStepMean, sessSpeedFallback) ? ptStepMean : null;
  const sessStepResolved =
    (sessStepRawM != null ? reconcileStepLengthM(sessStepRawM, sessSpeedFallback, avgCadenceSpm) : null) ??
    validSessPtStep ??
    deriveStepLengthM(sessSpeedFallback, avgCadenceSpm);
  const avgStepLengthM =
    sessStepResolved != null ? Math.round(sessStepResolved * 100) / 100 : null;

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
      if (sessHrWeightDt > 0) return Math.round(sessHrWeightSum / sessHrWeightDt);
      const validHrs = sanitizedRecHrs.filter((x): x is number => x != null);
      const mHr = mean(validHrs);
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
