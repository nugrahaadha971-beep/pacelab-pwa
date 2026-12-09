import type { LapSplit } from '../../analytics/types.ts';
import type { Activity, ActivityPoint, SportKind } from './activityModel.ts';
import { decodeFit, type FitMessage } from './fitDecoder.ts';
import { formatFitDeviceName } from './garminProducts.ts';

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

export function fitToActivity(buf: ArrayBuffer): Activity {
  const decoded = decodeFit(buf);
  const fileId = decoded.messages.find((m) => m.globalMsgNum === 0)?.fields;
  const sessions = decoded.messages.filter((m) => m.globalMsgNum === 18).map((m) => m.fields);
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

  const hrs = records.map((r) => num(r, 3)).filter((x): x is number => x != null);
  const cads = records.map((r) => num(r, 4)).filter((x): x is number => x != null);
  const rawSessCad = num(sess, 18);
  const cadPerFoot = rawSessCad ?? mean(cads);
  const avgCadenceSpm = cadPerFoot != null ? Math.round(cadPerFoot >= 120 ? cadPerFoot : cadPerFoot * 2) : null;

  // Split per km dari record (mengabaikan jeda/auto-pause agar lap pace akurat)
  const laps: LapSplit[] = [];
  let lapD0 = 0;
  let lapT0 = tsList[0];
  let hrSum = 0;
  let hrN = 0;
  let prevTs: number | undefined;
  let prevD: number | undefined;
  let lapPaused = 0;

  const points: ActivityPoint[] = [];
  for (const r of records) {
    const tsSec = num(r, 253);
    const distRaw = num(r, 5);
    const dM = distRaw != null ? distRaw / 100 : null;
    const hr = num(r, 3);
    const cadRaw = num(r, 4);
    const cadSpm = cadRaw != null ? (cadRaw >= 120 ? cadRaw : cadRaw * 2) : null;
    const latRaw = num(r, 0);
    const lonRaw = num(r, 1);
    const eleRaw = num(r, 78) ?? num(r, 2);
    const spdRaw = num(r, 73) ?? num(r, 6);

    let speedMs: number | null = spdRaw != null ? spdRaw / 1000 : null;
    if (speedMs == null && prevTs !== undefined && prevD !== undefined && tsSec != null && dM != null) {
      const dt = tsSec - prevTs;
      if (dt > 0) speedMs = (dM - prevD) / dt;
    }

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
      });
    }

    if (tsSec != null && dM != null) {
      if (prevTs !== undefined && prevD !== undefined) {
        const dt = tsSec - prevTs;
        if (dt > 10 && (dM - prevD) / dt < 0.5) lapPaused += dt;
      }
      prevTs = tsSec;
      prevD = dM;
      if (hr != null) {
        hrSum += hr;
        hrN++;
      }
      if (dM - lapD0 >= 1000 && lapT0 !== undefined) {
        const movingLapSec = Math.max(1, tsSec - lapT0 - lapPaused);
        laps.push({
          km: laps.length + 1,
          paceSec: (movingLapSec * 1000) / (dM - lapD0),
          avgHr: hrN ? Math.round(hrSum / hrN) : null,
        });
        lapD0 = dM;
        lapT0 = tsSec;
        hrSum = 0;
        hrN = 0;
        lapPaused = 0;
      }
    }
  }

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
    avgHr: num(sess, 16) ?? (mean(hrs) != null ? Math.round(mean(hrs)!) : null),
    maxHr: num(sess, 17) ?? (hrs.length ? Math.max(...hrs) : null),
    avgCadenceSpm,
    cadenceUnit: cadPerFoot != null ? (cadPerFoot >= 120 ? 'spm' : 'rpm_per_foot') : 'unknown',
    elevationGainM: num(sess, 22),
    eleThresholdM: 0,
    laps,
    points,
    ...(devFields.length > 0 ? { developerFields: devFields } : {}),
  };
}
