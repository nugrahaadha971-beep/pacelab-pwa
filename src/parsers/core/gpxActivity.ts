import type { LapSplit } from '../../analytics/types.ts';
import type { Activity, ActivityPoint, CadenceUnit, SportKind } from './activityModel.ts';

/**
 * ASUMSI (Item 3): Nilai bawaan ambang histeresis elevasi adalah 3 m (berasal dari data datar Pontianak).
 * Nilai 3 m BELUM tervalidasi untuk rute berbukit (diperlukan uji minimal 5 berkas GPX berbukit
 * terhadap `total_ascent` perangkat dengan ambang 1 m, 2 m, 3 m, dan 5 m).
 * Disediakan sebagai parameter (`eleThresholdM`) agar mudah disetel atau dikalibrasi.
 */
export const DEFAULT_ELE_THRESHOLD_M = 3;

/**
 * ASUMSI (Item 6): Batas kecepatan tidak wajar (lonjakan GPS) & noise GPS saat berhenti.
 */
export const DEFAULT_GPX_SEGMENT_GAP_SEC = 300;
export const DEFAULT_GPX_MAX_SPEED_MS = 9;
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

/** Pemindai GPX murni tanpa DOMParser (tahan variasi urutan atribut, komentar, CDATA, entitas, & berkas besar). */
export function parseGpxXmlPoints(xmlRaw: string): { trkType: string; points: GpxPointInput[]; cadenceUnitMeta: 'spm' | null } {
  const xml = stripCommentsAndUnwrapCdata(xmlRaw);
  const trkStart = xml.search(/<trk(?:\s|>)/i);
  const trkEnd = trkStart >= 0 ? xml.indexOf('</trk>', trkStart) : -1;
  const trkHeader = trkStart >= 0 ? xml.slice(trkStart, Math.min(xml.length, trkStart + 2000)) : '';
  const trkType = (readTagText(trkHeader, ['type']) ?? '').toLowerCase();

  // Cek apakah metadata/extensions eksplisit menyebut satuan spm
  const headSlice = xml.slice(0, Math.min(xml.length, 4000)).toLowerCase();
  const cadenceUnitMeta = headSlice.includes('cadenceunit="spm"') || headSlice.includes("cadenceunit='spm'") ? 'spm' : null;

  const scope = trkStart >= 0 && trkEnd > trkStart ? xml.slice(trkStart, trkEnd) : xml;
  const points: GpxPointInput[] = [];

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

  // Pisahkan tiap <trkseg> agar lompatan antar-segmen tidak terhitung
  let segCursor = 0;
  let segIdx = 0;
  let foundSeg = false;
  while (segCursor < scope.length) {
    const segOpen = scope.indexOf('<trkseg', segCursor);
    if (segOpen === -1) break;
    const segOpenEnd = scope.indexOf('>', segOpen + 7);
    if (segOpenEnd === -1) break;
    const segClose = scope.indexOf('</trkseg>', segOpenEnd + 1);
    if (segClose === -1) break;
    foundSeg = true;
    pushTrkptBlock(scope.slice(segOpenEnd + 1, segClose), segIdx++);
    segCursor = segClose + 9;
  }

  if (!foundSeg) {
    pushTrkptBlock(scope);
  }

  return { trkType, points, cadenceUnitMeta };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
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

  // Tentukan normalisasi kadens dari median kadens saat bergerak >= 1.5 m/s (Item 4),
  // dengan fallback ke sampel bergerak >= minMoveSpeedMs bila tidak ada titik >= 1.5 m/s.
  const movingCadSamples: number[] = [];
  const fallbackCadSamples: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a.seg !== undefined && b.seg !== undefined && a.seg !== b.seg) continue;
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > segmentGapSec) continue;
    const d = haversineM(a, b);
    const speed = d / dt;
    if (speed <= maxSpeedMs && b.cad != null && b.cad > 0) {
      if (speed >= 1.5) movingCadSamples.push(b.cad);
      else if (speed >= minMoveSpeedMs) fallbackCadSamples.push(b.cad);
    }
  }
  const medCad = median(movingCadSamples.length > 0 ? movingCadSamples : fallbackCadSamples);
  let cadenceUnit: CadenceUnit = 'unknown';
  let cadFactor = 1;
  if (opts.cadenceUnit === 'spm' || opts.cadenceUnitMeta === 'spm') {
    cadenceUnit = 'spm';
    cadFactor = 1;
  } else if (opts.cadenceUnit === 'per_foot') {
    cadenceUnit = 'rpm_per_foot';
    cadFactor = 2;
  } else if (medCad != null) {
    if (medCad < 120) {
      cadenceUnit = 'rpm_per_foot';
      cadFactor = 2;
    } else {
      cadenceUnit = 'spm';
      cadFactor = 1;
    }
  }

  let distM = 0;
  let movingSec = 0;
  let elevGainM = 0;
  let hrSum = 0;
  let hrN = 0;
  let hrMax: number | null = null;
  let cadSum = 0;
  let cadN = 0;
  let cadMax: number | null = null;
  let stepSum = 0;
  let stepN = 0;
  let eleAnchor: number | null = pts[0].ele;

  // Lap per km dengan interpolasi waktu linear di setiap batas 1.000 m (Item 9)
  const laps: LapSplit[] = [];
  let lapDistM = 0;
  let lapMovingSec = 0;
  let lapElapsedSec = 0;
  let lapHrSum = 0;
  let lapHrN = 0;
  let lapCadSum = 0;
  let lapCadN = 0;
  let lapStepSum = 0;
  let lapStepN = 0;

  const activityPoints: ActivityPoint[] = [
    {
      lat: pts[0].lat,
      lon: pts[0].lon,
      ele: pts[0].ele,
      tMs: pts[0].t,
      distM: 0,
      hr: pts[0].hr,
      cadSpm: pts[0].cad != null ? pts[0].cad * cadFactor : null,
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

    const isExplicitSegChange = a.seg !== undefined && b.seg !== undefined && a.seg !== b.seg;
    const isGapOrSpike = dt <= 0 || dt > segmentGapSec || rawSpeed > maxSpeedMs;

    if (isExplicitSegChange || isGapOrSpike) {
      currentSeg += 1;
      if (b.ele != null) eleAnchor = b.ele;
      if (b.hr != null) {
        hrSum += b.hr;
        hrN++;
        lapHrSum += b.hr;
        lapHrN++;
        hrMax = Math.max(hrMax ?? 0, b.hr);
      }
      if (b.cad != null && b.cad > 0) {
        const c = b.cad * cadFactor;
        cadSum += c;
        cadN++;
        cadMax = Math.max(cadMax ?? 0, c);
      }
      activityPoints.push({
        lat: b.lat,
        lon: b.lon,
        ele: b.ele,
        tMs: b.t,
        distM,
        hr: b.hr,
        cadSpm: b.cad != null ? b.cad * cadFactor : null,
        speedMs: 0,
        seg: currentSeg,
      });
      continue;
    }

    // Item 6: Abaikan noise pergeseran GPS saat berhenti (speed < 0.5 m/s dan jarak langkah < 2 m)
    const isStopNoise = rawSpeed < minMoveSpeedMs && rawD < minNoiseStepM;
    const stepD = isStopNoise ? 0 : rawD;
    const stepSpeed = dt > 0 ? stepD / dt : 0;
    const isMoving = dt > 0 && stepSpeed >= minMoveSpeedMs;

    distM += stepD;
    if (isMoving) movingSec += dt;

    if (b.ele != null) {
      if (eleAnchor == null) {
        eleAnchor = b.ele;
      } else if (b.ele - eleAnchor >= eleThresholdM) {
        elevGainM += b.ele - eleAnchor;
        eleAnchor = b.ele;
      } else if (eleAnchor - b.ele >= eleThresholdM) {
        eleAnchor = b.ele;
      }
    }

    if (b.hr != null) {
      hrSum += b.hr;
      hrN++;
      lapHrSum += b.hr;
      lapHrN++;
      hrMax = Math.max(hrMax ?? 0, b.hr);
    }
    const cSpm = b.cad != null ? b.cad * cadFactor : null;
    if (cSpm != null && cSpm > 0) {
      cadSum += cSpm;
      cadN++;
      cadMax = Math.max(cadMax ?? 0, cSpm);
      if (isMoving) {
        lapCadSum += cSpm;
        lapCadN++;
      }
    }
    const ptStepM =
      isMoving && cSpm != null && cSpm > 30 && stepSpeed > 0.3
        ? stepSpeed / (cSpm / 60)
        : null;
    const validPtStepM =
      ptStepM != null && ptStepM >= 0.3 && ptStepM <= 2.8 ? ptStepM : null;
    if (validPtStepM != null) {
      stepSum += validPtStepM;
      stepN++;
      lapStepSum += validPtStepM;
      lapStepN++;
    }

    activityPoints.push({
      lat: b.lat,
      lon: b.lon,
      ele: b.ele,
      tMs: b.t,
      distM,
      hr: b.hr,
      cadSpm: cSpm,
      speedMs: stepSpeed,
      seg: currentSeg,
      ...(validPtStepM != null ? { stepLengthM: Math.round(validPtStepM * 1000) / 1000 } : {}),
    });

    // Akumulasi lap dengan interpolasi linear pada batas tepat 1.000 m
    let remD = stepD;
    let remMove = isMoving ? dt : 0;
    let remElapsed = dt;
    while (remD > 0 && lapDistM + remD >= 1000) {
      const need = 1000 - lapDistM;
      const frac = need / remD;
      const sliceMove = remMove * frac;
      const sliceElapsed = remElapsed * frac;
      const lapMoveTotal = lapMovingSec + sliceMove;
      const lapElapsedTotal = lapElapsedSec + sliceElapsed;
      laps.push({
        km: laps.length + 1,
        paceSec: lapMoveTotal > 0 ? lapMoveTotal : lapElapsedTotal,
        avgHr: lapHrN ? Math.round(lapHrSum / lapHrN) : null,
        ...(lapCadN > 0 ? { avgCadence: Math.round(lapCadSum / lapCadN) } : {}),
        ...(lapStepN > 0 ? { avgStepLengthM: Math.round((lapStepSum / lapStepN) * 100) / 100 } : {}),
      });
      remD -= need;
      remMove -= sliceMove;
      remElapsed -= sliceElapsed;
      lapDistM = 0;
      lapMovingSec = 0;
      lapElapsedSec = 0;
      lapHrSum = 0;
      lapHrN = 0;
      lapCadSum = 0;
      lapCadN = 0;
      lapStepSum = 0;
      lapStepN = 0;
    }
    lapDistM += remD;
    lapMovingSec += remMove;
    lapElapsedSec += remElapsed;
  }

  const elapsedSec = Math.max(0, (pts[pts.length - 1].t - pts[0].t) / 1000);
  const finalMovingSec = movingSec > 0 ? movingSec : elapsedSec;
  if (distM <= 0 || finalMovingSec <= 0) {
    throw new Error('Jejak GPS tidak berisi jarak yang valid.');
  }

  const rawType = (opts.trkType ?? '').trim();
  const isWalkMeta = /walk|hik(?:e|ing)|trek|jalan/i.test(rawType);
  const isRunMeta = /run|jog|trail|marathon|treadmill|lari/i.test(rawType);
  const explicitSportMeta = isWalkMeta || isRunMeta;
  const detectedType = rawType || 'running';
  const sportKind: SportKind = isWalkMeta ? 'walking' : 'running';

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
    avgHr: hrN ? Math.round(hrSum / hrN) : null,
    maxHr: hrMax,
    avgCadenceSpm: cadN ? Math.round(cadSum / cadN) : null,
    ...(cadMax != null ? { maxCadenceSpm: Math.round(cadMax) } : {}),
    ...(stepN > 0 ? { avgStepLengthM: Math.round((stepSum / stepN) * 100) / 100 } : {}),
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
