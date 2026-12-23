import { PAUSE_GAP_SEC } from '../../analytics/activityInsightsTypes.ts';
import {
  MAX_VALID_CADENCE_SPM,
  MAX_VALID_SPEED_MS,
} from '../../analytics/thresholds.ts';
import type { LapSplit } from '../../analytics/types.ts';
import type { Activity, ActivityPoint, CadenceUnit, SportKind } from './activityModel.ts';
import {
  derivePlausibleStepLengthM,
  detectCadenceUnitWithStride,
  resolveSanitizedMaxCadence,
  resolveSanitizedMaxHr,
  sanitizeCadenceSpm,
  sanitizeElevationSeries,
  sanitizeHrSeries,
} from './sensorSanitize.ts';

const FULL_LAP_MIN_DIST_M = 990;

/**
 * Ambang histeresis elevasi bawaan 3 m: meredam jitter GPS datar (0 m pada osilasi ±0.6–1.5 m),
 * tetap menangkap overpass (+3–4 m) dan tanjakan berbukit (+50 m → 49 m).
 * Spike 1-tick > 10 m ditolak oleh `sanitizeElevationSeries` sebelum akumulasi gain.
 * Trade-off: osilasi bolak-balik ekstrem tepat ±1.5 m (p2p 3.0 m) tiap tick masih bisa lolos;
 * validasi lapangan pada rute berbukit GPX nyata terhadap `total_ascent` perangkat tetap disarankan.
 */
export const DEFAULT_ELE_THRESHOLD_M = 3;

/**
 * ASUMSI (Item 6): Batas kecepatan tidak wajar (lonjakan GPS) & noise GPS saat berhenti.
 * `DEFAULT_GPX_SEGMENT_GAP_SEC` memisahkan segmen `<trkseg>` panjang (300 dtk), sementara
 * akumulasi lap per-km memakai `PAUSE_GAP_SEC` (30 dtk) agar lap tidak melintasi jeda panjang.
 */
export const DEFAULT_GPX_SEGMENT_GAP_SEC = 300;
export const DEFAULT_GPX_MAX_SPEED_MS = MAX_VALID_SPEED_MS;
export const DEFAULT_MIN_MOVE_SPEED_MS = 0.5;
export const DEFAULT_MIN_NOISE_STEP_M = 2;

export interface GpxPointInput {
  lat: number;
  lon: number;
  ele: number | null;
  t: number;
  hr: number | null;
  cad: number | null;
  seg?: number;
}

export interface GpxParseOptions {
  /** Ambang histeresis elevasi (meter). Default 3 m (belum tervalidasi di rute berbukit). */
  eleThresholdM?: number;
  /**
   * ASUMSI (Item 4): Heuristik kadens GPX menganggap nilai bergerak (< 120 saat speed >= 1.5 m/s)
   * adalah per-kaki (dikali 2), kecuali `cadenceUnit: 'spm'` disetel eksplisit dari metadata.
   * Perlu konfirmasi terhadap angka Garmin Connect nyata.
   */
  cadenceUnit?: 'auto' | 'spm' | 'per_foot';
  segmentGapSec?: number;
  maxSpeedMs?: number;
  minMoveSpeedMs?: number;
  minNoiseStepM?: number;
}

const R = 6_371_000;
export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const toSpm = (raw: number): number => (raw >= 120 ? raw : raw * 2);

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripCommentsAndUnwrapCdata(xml: string): string {
  if (!xml.includes('<!--') && !xml.includes('<![CDATA[')) return xml;
  // Hapus komentar XML dan buka isi <![CDATA[...]]> tanpa regex backtracking berat
  let out = '';
  let i = 0;
  while (i < xml.length) {
    const commentIdx = xml.indexOf('<!--', i);
    const cdataIdx = xml.indexOf('<![CDATA[', i);
    let nextIdx = -1;
    let kind: 'comment' | 'cdata' | null = null;
    if (commentIdx !== -1 && (cdataIdx === -1 || commentIdx < cdataIdx)) {
      nextIdx = commentIdx;
      kind = 'comment';
    } else if (cdataIdx !== -1) {
      nextIdx = cdataIdx;
      kind = 'cdata';
    }
    if (nextIdx === -1 || kind === null) {
      out += xml.slice(i);
      break;
    }
    out += xml.slice(i, nextIdx);
    if (kind === 'comment') {
      const end = xml.indexOf('-->', nextIdx + 4);
      if (end === -1) break;
      i = end + 3;
    } else {
      const end = xml.indexOf(']]>', nextIdx + 9);
      if (end === -1) {
        out += xml.slice(nextIdx + 9);
        break;
      }
      out += xml.slice(nextIdx + 9, end);
      i = end + 3;
    }
  }
  return out;
}

function readAttr(tagAttrText: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tagAttrText);
  return m ? decodeXmlEntities((m[1] ?? m[2] ?? '').trim()) : null;
}

function readTagText(body: string, localNames: readonly string[]): string | null {
  for (const name of localNames) {
    const re = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}>`, 'i');
    const m = re.exec(body);
    if (m) return decodeXmlEntities(m[1].trim());
  }
  return null;
}

function numOrNull(s: string | null): number | null {
  if (s == null || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Pemindai GPX murni tanpa DOMParser (tahan variasi urutan atribut, komentar, CDATA, entitas, multi-<trk>, & berkas besar). */
export function parseGpxXmlPoints(xmlRaw: string): { trkType: string; points: GpxPointInput[]; cadenceUnitMeta: 'spm' | null } {
  const xml = stripCommentsAndUnwrapCdata(xmlRaw);

  // Cek apakah metadata/extensions eksplisit menyebut satuan spm
  const headSlice = xml.slice(0, Math.min(xml.length, 4000)).toLowerCase();
  const cadenceUnitMeta = headSlice.includes('cadenceunit="spm"') || headSlice.includes("cadenceunit='spm'") ? 'spm' : null;

  const points: GpxPointInput[] = [];
  let trkType = '';

  const pushTrkptBlock = (block: string, segIdx?: number) => {
    let cursor = 0;
    while (cursor < block.length) {
      const open = block.indexOf('<trkpt', cursor);
      if (open === -1) break;
      const openEnd = block.indexOf('>', open + 6);
      if (openEnd === -1) break;
      const attrs = block.slice(open + 6, openEnd);
      const isSelfClosing = attrs.endsWith('/');
      let inner = '';
      if (isSelfClosing) {
        cursor = openEnd + 1;
      } else {
        const close = block.indexOf('</trkpt>', openEnd + 1);
        if (close === -1) break;
        inner = block.slice(openEnd + 1, close);
        cursor = close + 8;
      }

      const lat = Number(readAttr(attrs, 'lat'));
      const lon = Number(readAttr(attrs, 'lon'));
      const tStr = readTagText(inner, ['time']);
      const t = tStr ? Date.parse(tStr) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(t)) continue;

      points.push({
        lat,
        lon,
        ele: numOrNull(readTagText(inner, ['ele'])),
        t,
        hr: numOrNull(readTagText(inner, ['hr'])),
        cad: numOrNull(readTagText(inner, ['cad'])),
        ...(segIdx !== undefined ? { seg: segIdx } : {}),
      });
    }
  };

  let segIdx = 0;
  let foundTrk = false;
  let foundAnySeg = false;
  let trkCursor = 0;
  while (trkCursor < xml.length) {
    const relStart = xml.slice(trkCursor).search(/<trk(?:\s|>)/i);
    if (relStart === -1) break;
    const trkStart = trkCursor + relStart;
    const trkEnd = xml.indexOf('</trk>', trkStart);
    if (trkEnd === -1) break;
    foundTrk = true;
    const trkBody = xml.slice(trkStart, trkEnd);
    if (!trkType) {
      const firstSeg = trkBody.search(/<trkseg(?:\s|>)/i);
      const trkHeader = firstSeg >= 0 ? trkBody.slice(0, firstSeg) : trkBody.slice(0, Math.min(trkBody.length, 2000));
      trkType = (readTagText(trkHeader, ['type']) ?? '').toLowerCase();
    }

    let segCursor = 0;
    let foundSegInTrk = false;
    while (segCursor < trkBody.length) {
      const segOpen = trkBody.indexOf('<trkseg', segCursor);
      if (segOpen === -1) break;
      const segOpenEnd = trkBody.indexOf('>', segOpen + 7);
      if (segOpenEnd === -1) break;
      const segClose = trkBody.indexOf('</trkseg>', segOpenEnd + 1);
      if (segClose === -1) break;
      foundSegInTrk = true;
      foundAnySeg = true;
      pushTrkptBlock(trkBody.slice(segOpenEnd + 1, segClose), segIdx++);
      segCursor = segClose + 9;
    }
    if (!foundSegInTrk) {
      pushTrkptBlock(trkBody, segIdx++);
      foundAnySeg = true;
    }
    trkCursor = trkEnd + 6;
  }

  if (!foundTrk && !foundAnySeg) {
    pushTrkptBlock(xml);
  }

  return { trkType, points, cadenceUnitMeta };
}



export function gpxPointsToActivity(
  pts: ReadonlyArray<GpxPointInput>,
  opts: GpxParseOptions & { trkType?: string; cadenceUnitMeta?: 'spm' | null } = {},
): Activity {
  if (pts.length < 2) throw new Error('Jejak GPS terlalu sedikit atau tanpa waktu.');

  const eleThresholdM = opts.eleThresholdM ?? DEFAULT_ELE_THRESHOLD_M;
  const segmentGapSec = opts.segmentGapSec ?? DEFAULT_GPX_SEGMENT_GAP_SEC;
  const maxSpeedMs = opts.maxSpeedMs ?? DEFAULT_GPX_MAX_SPEED_MS;
  const minMoveSpeedMs = opts.minMoveSpeedMs ?? DEFAULT_MIN_MOVE_SPEED_MS;
  const minNoiseStepM = opts.minNoiseStepM ?? DEFAULT_MIN_NOISE_STEP_M;

  const rawType = (opts.trkType ?? '').trim();
  const isWalkMeta = /walk|hik(?:e|ing)|trek|jalan/i.test(rawType);
  const isRunMeta = /run|jog|trail|marathon|treadmill|lari/i.test(rawType);
  const explicitSportMeta = isWalkMeta || isRunMeta;
  const detectedType = rawType || 'running';
  const sportKind: SportKind = isWalkMeta ? 'walking' : 'running';

  // Deteksi satuan kadens berbasis jenis olahraga + kendala panjang langkah fisik
  const movingCadSamples: number[] = [];
  const movingSpeedSamples: number[] = [];
  const fallbackCadSamples: number[] = [];
  const fallbackSpeedSamples: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a.seg !== undefined && b.seg !== undefined && a.seg !== b.seg) continue;
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > segmentGapSec) continue;
    const d = haversineM(a, b);
    const speed = d / dt;
    if (speed <= maxSpeedMs && speed >= minMoveSpeedMs) {
      if (speed >= 1.5) {
        movingSpeedSamples.push(speed);
        if (b.cad != null && b.cad > 0) movingCadSamples.push(b.cad);
      } else {
        fallbackSpeedSamples.push(speed);
        if (b.cad != null && b.cad > 0) fallbackCadSamples.push(b.cad);
      }
    }
  }
  const hasFastSamples = movingCadSamples.length > 0;
  let cadenceUnit: CadenceUnit = 'unknown';
  let cadFactor = 1;
  if (opts.cadenceUnit === 'spm' || opts.cadenceUnitMeta === 'spm') {
    cadenceUnit = 'spm';
    cadFactor = 1;
  } else if (opts.cadenceUnit === 'per_foot') {
    cadenceUnit = 'rpm_per_foot';
    cadFactor = 2;
  } else {
    cadenceUnit = detectCadenceUnitWithStride({
      sportKind,
      sampleCads: hasFastSamples ? movingCadSamples : fallbackCadSamples,
      sampleSpeedsMs: hasFastSamples ? movingSpeedSamples : fallbackSpeedSamples,
    });
    cadFactor = cadenceUnit === 'rpm_per_foot' ? 2 : 1;
  }

  const sanitizedHrs = sanitizeHrSeries(pts.map((p) => p.hr));
  const sanitizedEles = sanitizeElevationSeries(
    pts.map((p) => p.ele),
    pts.map((p) => p.seg),
  );

  let distM = 0;
  let movingSec = 0;
  let elevGainM = 0;
  let hrWeightSum = 0;
  let hrWeightDt = 0;
  let cadWeightSum = 0;
  let cadWeightDt = 0;
  let stepWeightSum = 0;
  let stepWeightDt = 0;
  let eleAnchor: number | null = sanitizedEles[0];

  const sanitizeCad = (raw: number | null | undefined): number | null => {
    if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
    const spm = raw * cadFactor;
    return spm <= MAX_VALID_CADENCE_SPM ? sanitizeCadenceSpm(spm, 30) : null;
  };

  // Lap per km dengan interpolasi waktu linear di setiap batas 1.000 m & bobot Δt (paritas FIT)
  const laps: LapSplit[] = [];
  let lapDistM = 0;
  let lapMovingSec = 0;
  let lapElapsedSec = 0;
  let lapHrWeightSum = 0;
  let lapHrWeightDt = 0;
  let lapCadWeightSum = 0;
  let lapCadWeightDt = 0;
  let lapStepWeightSum = 0;
  let lapStepWeightDt = 0;

  const firstHr = sanitizedHrs[0];
  const firstCad = sanitizeCad(pts[0].cad);

  const activityPoints: ActivityPoint[] = [
    {
      lat: pts[0].lat,
      lon: pts[0].lon,
      ele: sanitizedEles[0],
      tMs: pts[0].t,
      distM: 0,
      hr: firstHr,
      cadSpm: firstCad,
      speedMs: null,
      seg: pts[0].seg ?? 0,
    },
  ];

  let currentSeg = pts[0].seg ?? 0;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const rawD = haversineM(a, b);
    const dt = (b.t - a.t) / 1000;
    const rawSpeed = dt > 0 ? rawD / dt : 0;

    const ptHr = sanitizedHrs[i];
    const ptCad = sanitizeCad(b.cad);

    const ptEle = sanitizedEles[i];
    const isExplicitSegChange = a.seg !== undefined && b.seg !== undefined && a.seg !== b.seg;
    const isGapOrSpike = dt <= 0 || dt > segmentGapSec || rawSpeed > maxSpeedMs;

    if (isExplicitSegChange || isGapOrSpike) {
      currentSeg += 1;
      if (ptEle != null) eleAnchor = ptEle;
      activityPoints.push({
        lat: b.lat,
        lon: b.lon,
        ele: ptEle,
        tMs: b.t,
        distM,
        hr: ptHr,
        cadSpm: ptCad,
        speedMs: 0,
        seg: currentSeg,
      });
      continue;
    }

    // Abaikan noise pergeseran GPS saat berhenti (speed < 0.5 m/s dan jarak langkah < 2 m)
    const isStopNoise = rawSpeed < minMoveSpeedMs && rawD < minNoiseStepM;
    const stepD = isStopNoise ? 0 : rawD;
    const stepSpeed = dt > 0 ? stepD / dt : 0;
    const isPauseGap = dt > PAUSE_GAP_SEC && stepSpeed < minMoveSpeedMs;
    const isMoving = dt > 0 && !isPauseGap && stepSpeed >= minMoveSpeedMs;

    if (!isPauseGap) {
      distM += stepD;
    }
    if (isMoving) movingSec += dt;

    if (ptEle != null) {
      if (eleAnchor == null) {
        eleAnchor = ptEle;
      } else if (ptEle - eleAnchor >= eleThresholdM) {
        elevGainM += ptEle - eleAnchor;
        eleAnchor = ptEle;
      } else if (eleAnchor - ptEle >= eleThresholdM) {
        eleAnchor = ptEle;
      }
    }

    const validPtStepM = isMoving ? derivePlausibleStepLengthM(stepSpeed, ptCad) : null;

    if (!isPauseGap && dt > 0) {
      if (ptHr != null) {
        hrWeightSum += ptHr * dt;
        hrWeightDt += dt;
      }
      if (isMoving && ptCad != null) {
        cadWeightSum += ptCad * dt;
        cadWeightDt += dt;
      }
      if (validPtStepM != null) {
        stepWeightSum += validPtStepM * dt;
        stepWeightDt += dt;
      }
    }

    activityPoints.push({
      lat: b.lat,
      lon: b.lon,
      ele: ptEle,
      tMs: b.t,
      distM,
      hr: ptHr,
      cadSpm: ptCad,
      speedMs: isPauseGap ? 0 : stepSpeed,
      seg: currentSeg,
      ...(validPtStepM != null ? { stepLengthM: validPtStepM } : {}),
    });

    // Jangan masukkan jeda > PAUSE_GAP_SEC ke akumulasi lap per-km agar pace & metrik lap tidak bias
    if (isPauseGap) {
      continue;
    }

    // Akumulasi lap dengan interpolasi linear pada batas tepat 1.000 m dan bobot Δt
    let remD = stepD;
    let remMove = isMoving ? dt : 0;
    let remElapsed = dt;
    while (remD > 0 && lapDistM + remD >= 1000) {
      const need = 1000 - lapDistM;
      const frac = need / remD;
      const sliceMove = remMove * frac;
      const sliceElapsed = remElapsed * frac;
      const sliceHrW = ptHr != null ? sliceElapsed : 0;
      const sliceCadW = isMoving && ptCad != null ? sliceElapsed : 0;
      const sliceStepW = validPtStepM != null ? sliceElapsed : 0;

      const curHrSum = lapHrWeightSum + (ptHr ?? 0) * sliceHrW;
      const curHrDt = lapHrWeightDt + sliceHrW;
      const curCadSum = lapCadWeightSum + (ptCad ?? 0) * sliceCadW;
      const curCadDt = lapCadWeightDt + sliceCadW;
      const curStepSum = lapStepWeightSum + (validPtStepM ?? 0) * sliceStepW;
      const curStepDt = lapStepWeightDt + sliceStepW;

      const lapMoveTotal = lapMovingSec + sliceMove;
      const lapElapsedTotal = lapElapsedSec + sliceElapsed;
      laps.push({
        km: laps.length + 1,
        paceSec: lapMoveTotal > 0 ? lapMoveTotal : lapElapsedTotal,
        avgHr: curHrDt > 0 ? Math.round(curHrSum / curHrDt) : null,
        distM: 1000,
        ...(curCadDt > 0 ? { avgCadence: Math.round(curCadSum / curCadDt) } : {}),
        ...(curStepDt > 0 ? { avgStepLengthM: Math.round((curStepSum / curStepDt) * 100) / 100 } : {}),
      });
      remD -= need;
      remMove -= sliceMove;
      remElapsed -= sliceElapsed;
      lapDistM = 0;
      lapMovingSec = 0;
      lapElapsedSec = 0;
      lapHrWeightSum = 0;
      lapHrWeightDt = 0;
      lapCadWeightSum = 0;
      lapCadWeightDt = 0;
      lapStepWeightSum = 0;
      lapStepWeightDt = 0;
    }
    lapDistM += remD;
    lapMovingSec += remMove;
    lapElapsedSec += remElapsed;
    if (remElapsed > 0) {
      if (ptHr != null) {
        lapHrWeightSum += ptHr * remElapsed;
        lapHrWeightDt += remElapsed;
      }
      if (isMoving && ptCad != null) {
        lapCadWeightSum += ptCad * remElapsed;
        lapCadWeightDt += remElapsed;
      }
      if (validPtStepM != null) {
        lapStepWeightSum += validPtStepM * remElapsed;
        lapStepWeightDt += remElapsed;
      }
    }
  }

  // Flush sisa km terakhir parsial (>= 100 m, atau split pertama bila total < 1 km) selaras FIT
  if (lapDistM >= 100 || (laps.length === 0 && lapDistM > 0)) {
    const lapTimeSec = lapMovingSec > 0 ? lapMovingSec : lapElapsedSec;
    if (lapTimeSec > 0) {
      const isPartial = lapDistM < FULL_LAP_MIN_DIST_M;
      laps.push({
        km: laps.length + 1,
        paceSec: (lapTimeSec * 1000) / lapDistM,
        avgHr: lapHrWeightDt > 0 ? Math.round(lapHrWeightSum / lapHrWeightDt) : null,
        distM: Math.round(lapDistM * 10) / 10,
        ...(isPartial ? { isPartial: true } : {}),
        ...(lapCadWeightDt > 0 ? { avgCadence: Math.round(lapCadWeightSum / lapCadWeightDt) } : {}),
        ...(lapStepWeightDt > 0 ? { avgStepLengthM: Math.round((lapStepWeightSum / lapStepWeightDt) * 100) / 100 } : {}),
      });
    }
  }

  const elapsedSec = Math.max(0, (pts[pts.length - 1].t - pts[0].t) / 1000);
  const finalMovingSec = movingSec > 0 ? movingSec : elapsedSec;
  if (distM <= 0 || finalMovingSec <= 0) {
    throw new Error('Jejak GPS tidak berisi jarak yang valid.');
  }

  const sanitizedMaxHr = resolveSanitizedMaxHr(null, activityPoints);
  const sanitizedMaxCad = resolveSanitizedMaxCadence(null, activityPoints);

  return {
    source: 'gpx',
    sport: detectedType,
    sportKind,
    explicitSportMeta,
    deviceName: null,
    startedAtMs: pts[0].t,
    distanceM: distM,
    movingSec: finalMovingSec,
    elapsedSec,
    avgHr: hrWeightDt > 0 ? Math.round(hrWeightSum / hrWeightDt) : null,
    maxHr: sanitizedMaxHr,
    avgCadenceSpm: cadWeightDt > 0 ? Math.round(cadWeightSum / cadWeightDt) : null,
    ...(sanitizedMaxCad != null ? { maxCadenceSpm: sanitizedMaxCad } : {}),
    ...(stepWeightDt > 0 ? { avgStepLengthM: Math.round((stepWeightSum / stepWeightDt) * 100) / 100 } : {}),
    cadenceUnit,
    elevationGainM: pts.some((p) => p.ele != null) ? Math.round(elevGainM) : null,
    eleThresholdM,
    laps,
    points: activityPoints,
  };
}

export function gpxToActivity(xml: string, opts: GpxParseOptions = {}): Activity {
  if (!xml.includes('<trkpt') && !xml.includes('<gpx')) {
    throw new Error('Berkas GPX tidak valid (XML rusak).');
  }
  const { trkType, points, cadenceUnitMeta } = parseGpxXmlPoints(xml);
  if (/cycl|bik|ride|swim|row|ski/.test(trkType)) {
    throw new Error(`Berkas GPX ini tampaknya bukan lari (jenis: ${trkType}).`);
  }
  return gpxPointsToActivity(points, { ...opts, trkType, cadenceUnitMeta });
}
