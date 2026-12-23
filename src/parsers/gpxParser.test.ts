import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_PARSER_VERSION } from '../engine/thresholds.ts';
import { DEFAULT_ELE_THRESHOLD_M, gpxPointsToActivity } from './core/gpxActivity.ts';
import { analyzeGpxPoints, GPX_SEGMENT_GAP_SEC, type GpxPoint } from './gpxParser.ts';

/** Buat deret titik GPS ke utara sepanjang jarak/kecepatan tertentu (1° lat ≈ 111.195 km). */
function buildLinearTrack(): GpxPoint[] {
  const pts: GpxPoint[] = [];
  let t = Date.parse('2026-11-20T06:00:00Z');
  let lat = -6.2;
  const lon = 106.8;
  const mPerDeg = 111_195;

  const pushStep = (dtSec: number, speedMs: number, hr: number, cad: number | null = null) => {
    const dM = speedMs * dtSec;
    lat += dM / mPerDeg;
    t += dtSec * 1000;
    pts.push({ lat, lon, ele: 10, t, hr, cad });
  };

  pts.push({ lat, lon, ele: 10, t, hr: 130, cad: 80 });

  // Segmen 1: Lari 200 detik @ 2.5 m/s (500 m, HR 145 = Z3 untuk maxHr 190)
  for (let i = 0; i < 20; i++) pushStep(10, 2.5, 145, 82);

  // Segmen 2: Noise GPS jalan singkat 5 detik (< 10 detik -> tidak dihitung walkCount)
  pushStep(5, 1.0, 130, 55);

  // Segmen 3: Jeda berhenti 30 detik (0 m/s -> masuk elapsedSec, bukan moving/durationSec)
  pushStep(30, 0, 115, 0);

  // Segmen 4: Jalan kaki 20 detik (>= 10 detik setelah pernah lari -> walkCount += 1)
  pushStep(10, 1.2, 125, 58);
  pushStep(10, 1.2, 125, 58);

  // Segmen 5: Lari lebih cepat di paruh akhir 200 detik @ 3.2 m/s (640 m -> Negative split)
  for (let i = 0; i < 20; i++) pushStep(10, 3.2, 160, 86);

  return pts;
}

describe('gpxParser (analyzeGpxPoints)', () => {
  it('menghitung elapsedSec, run/walk proporsi, runPaceSecPerKm, walkCount (>=10 dtk), splitRatio, dan hrZonePct', () => {
    const pts = buildLinearTrack();
    const res = analyzeGpxPoints(pts, 190);

    // Total waktu: 200 + 5 + 30 + 20 + 200 = 455 dtk; moving = 425 dtk
    assert.equal(res.elapsedSec, 455);
    assert.equal(res.durationSec, 425);
    assert.equal(res.runSec, 400);
    assert.equal(res.walkSec, 25);
    assert.equal(res.walkCount, 1);

    assert.ok(res.runPaceSecPerKm != null);
    // Run distance = 500 + 640 = 1140 m dalam 400 dtk -> ~350.9 dtk/km
    assert.ok(Math.abs((res.runPaceSecPerKm as number) - (400 / 1.14)) < 5);

    // Paruh kedua jauh lebih cepat (3.2 m/s vs 2.5 m/s) -> Negative split (< 0.99)
    assert.ok(res.splitRatio != null);
    assert.ok((res.splitRatio as number) < 0.99);

    // Total hrZonePct = 100
    assert.ok(res.hrZonePct != null);
    const sumPct = (res.hrZonePct as number[]).reduce((a, b) => a + b, 0);
    assert.equal(sumPct, 100);
    // Zona 3 (145/190=0.76) dan Zona 4 (160/190=0.84) mendominasi
    assert.ok((res.hrZonePct as number[])[2] > 30);
    assert.ok((res.hrZonePct as number[])[3] > 30);
  });

  it('mengklasifikasikan segmen cadence >= 145 spm sebagai Lari walau speed < 1.8 m/s', () => {
    const t0 = Date.parse('2026-11-20T06:00:00Z');
    const pts: GpxPoint[] = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 140, cad: 75 },
      { lat: -6.2 + 30 / 111_195, lon: 106.8, ele: 10, t: t0 + 20_000, hr: 142, cad: 75 },
      { lat: -6.2 + 60 / 111_195, lon: 106.8, ele: 10, t: t0 + 40_000, hr: 142, cad: 75 },
      { lat: -6.2 + 90 / 111_195, lon: 106.8, ele: 10, t: t0 + 60_000, hr: 142, cad: 75 },
      { lat: -6.2 + 120 / 111_195, lon: 106.8, ele: 10, t: t0 + 80_000, hr: 142, cad: 75 },
      { lat: -6.2 + 150 / 111_195, lon: 106.8, ele: 10, t: t0 + 100_000, hr: 142, cad: 75 }, // 1.5 m/s tapi cad*2=150
    ];
    const res = analyzeGpxPoints(pts, 190);
    assert.equal(res.runSec, 100);
    assert.equal(res.walkSec, 0);
    assert.equal(res.walkCount, 0);
  });

  it('pace lap memakai waktu bergerak: berhenti 120 dtk tidak menggelembungkan lap', () => {
    const pts: GpxPoint[] = [];
    let t = Date.UTC(2026, 10, 1);
    let lat = -6.2;
    const push = () => pts.push({ lat, lon: 106.8, ele: 10, t, hr: 150, cad: 85 });
    push();
    for (let s = 0; s < 900; s++) {
      if (s === 150) {
        for (let k = 0; k < 120; k++) {
          t += 1000;
          push();
        }
      }
      lat += 1000 / 300 / 111_320;
      t += 1000;
      push();
    }
    const r = analyzeGpxPoints(pts);
    assert.ok(r.laps.length >= 2);
    for (const l of r.laps) {
      assert.ok(Math.abs(l.paceSec - 300) < 3, `pace lap ${l.paceSec}`);
    }
  });

  it('cadence yang sudah spm (≥ 120) tidak dikali 2 lagi', () => {
    const pts: GpxPoint[] = Array.from({ length: 400 }, (_, i) => ({
      lat: -6.2 + (i * 3.3) / 111_320,
      lon: 106.8,
      ele: 10,
      t: Date.UTC(2026, 10, 1) + i * 1000,
      hr: 150,
      cad: 172,
    }));
    assert.equal(analyzeGpxPoints(pts).avgCadence, 172);
  });

  it('meredam noise elevasi GPS pada rute datar namun tetap mengakumulasi tanjakan landai', () => {
    const t0 = Date.UTC(2026, 10, 1);
    const noisePattern = [0, 1.4, -1.2, 1.3, -1.4, 0.9, -0.8, 1.1];
    const flatNoisy: GpxPoint[] = Array.from({ length: 80 }, (_, i) => ({
      lat: -6.2 + (i * 3) / 111_320,
      lon: 106.8,
      ele: 10 + noisePattern[i % noisePattern.length],
      t: t0 + i * 1000,
      hr: 140,
      cad: 85,
    }));
    assert.equal(analyzeGpxPoints(flatNoisy).elevationGain, 0);

    // Tanjakan landai +0.2 m per titik sepanjang 150 titik = +30 m
    const gradualClimb: GpxPoint[] = Array.from({ length: 151 }, (_, i) => ({
      lat: -6.2 + (i * 3) / 111_320,
      lon: 106.8,
      ele: 10 + i * 0.2,
      t: t0 + i * 1000,
      hr: 150,
      cad: 85,
    }));
    assert.equal(analyzeGpxPoints(gradualClimb).elevationGain, 30);
  });

  it('tidak menjumlahkan jarak maupun elevasi lompatan antar-segmen (<trkseg>) atau jeda panjang', () => {
    const t0 = Date.UTC(2026, 10, 1);
    const mPerDeg = 111_195;
    const pts: GpxPoint[] = [
      // Segmen 0: 500 m
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 140, cad: 85, seg: 0 },
      { lat: -6.2 + 500 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 200_000, hr: 145, cad: 85, seg: 0 },
      // Segmen 1: lompat 2 km setelah jeda tanpa dihitung ke jarak maupun elevasi
      { lat: -6.2 + 2500 / mPerDeg, lon: 106.8, ele: 50, t: t0 + 260_000, hr: 142, cad: 85, seg: 1 },
      { lat: -6.2 + 3000 / mPerDeg, lon: 106.8, ele: 50, t: t0 + 460_000, hr: 148, cad: 85, seg: 1 },
    ];
    const rSeg = analyzeGpxPoints(pts);
    assert.ok(Math.abs(rSeg.distanceKm - 1.0) < 0.02, `distanceKm=${rSeg.distanceKm}`);
    assert.equal(rSeg.elevationGain, 0);

    // Tanpa atribut seg, jeda waktu > GPX_SEGMENT_GAP_SEC tetap dianggap pemutus segmen
    const gapPts: GpxPoint[] = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 140, cad: 85 },
      { lat: -6.2 + 500 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 200_000, hr: 145, cad: 85 },
      { lat: -6.2 + 2500 / mPerDeg, lon: 106.8, ele: 50, t: t0 + (200 + GPX_SEGMENT_GAP_SEC + 60) * 1000, hr: 142, cad: 85 },
      { lat: -6.2 + 3000 / mPerDeg, lon: 106.8, ele: 50, t: t0 + (200 + GPX_SEGMENT_GAP_SEC + 260) * 1000, hr: 148, cad: 85 },
    ];
    const rGap = analyzeGpxPoints(gapPts);
    assert.ok(Math.abs(rGap.distanceKm - 1.0) < 0.02, `gap distanceKm=${rGap.distanceKm}`);
    assert.equal(rGap.elevationGain, 0);
  });

  it('paritas FIT: sanitasi HR 0/245, maxCadence > 220, flush km parsial >= 100 m, bobot Δt, dan forward hrOpts', () => {
    const t0 = Date.UTC(2026, 11, 15, 6, 0, 0);
    const mPerDeg = 111_195;
    const pts: GpxPoint[] = [
      { lat: -6.2, lon: 106.8, ele: 10, t: t0, hr: 0, cad: 85 },
      // 1000 m pertama dengan durasi kecil (10 dtk) di HR 140 lalu durasi besar (290 dtk) di HR 160 -> bobot Δt mendekati 160
      { lat: -6.2 + 50 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 10_000, hr: 140, cad: 118 }, // 118*2=236 -> ditolak
      { lat: -6.2 + 1000 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 300_000, hr: 160, cad: 85 },
      // outlier HR 245 harus diabaikan
      { lat: -6.2 + 1400 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 450_000, hr: 245, cad: 86 },
      { lat: -6.2 + 1500 / mPerDeg, lon: 106.8, ele: 10, t: t0 + 500_000, hr: 155, cad: 86 },
    ];
    const rHrr = analyzeGpxPoints(pts, 190, undefined, { restingHr: 60, hrMethod: 'hrr' });
    const rMax = analyzeGpxPoints(pts, 190, undefined, { restingHr: 60, hrMethod: 'hrmax' });

    assert.equal(rHrr.parserVersion, CURRENT_PARSER_VERSION);
    assert.equal(rHrr.parserVersion, 3);
    assert.ok((rHrr.maxHr ?? 0) <= 220 && (rHrr.maxHr ?? 0) >= 155);
    assert.ok((rHrr.maxCadence ?? 0) <= 220);
    assert.equal(rHrr.laps.length, 2);
    assert.equal(rHrr.laps[0].distM, 1000);
    assert.ok((rHrr.laps[0].avgHr ?? 0) >= 158, `bobot Δt seharusnya dekat 160, dapat ${rHrr.laps[0].avgHr}`);
    assert.equal(rHrr.laps[1].isPartial, true);
    assert.ok((rHrr.laps[1].distM ?? 0) >= 490 && (rHrr.laps[1].distM ?? 0) <= 510);
    // forwarding hrOpts menghasilkan distribusi zona berbeda antara hrr dan hrmax
    assert.notDeepEqual(rHrr.hrZonePct, rMax.hrZonePct);
  });

  it('Batch 3: kalibrasi eleThresholdM (3 m) pada 4 profil kontur sintetis & filter spike 1-tick +30 m', () => {
    assert.equal(DEFAULT_ELE_THRESHOLD_M, 3);
    const mPerDeg = 111_195;
    const t0 = Date.UTC(2026, 11, 22, 6, 0, 0);
    const mk = (eles: number[]): GpxPoint[] =>
      eles.map((ele, i) => ({
        lat: -6.2 + (i * 10) / mPerDeg,
        lon: 106.8,
        ele,
        t: t0 + i * 4000,
        hr: 145,
        cad: 84,
      }));

    // 1. Rute datar + jitter GPS/barometrik ±0.6–1.5 m -> 0 m
    const jitter = [0, 1.4, -1.2, 1.5, -1.3, 0.8, -0.7, 1.1, -1.5, 0.6, -0.9, 1.2];
    const flat = mk(Array.from({ length: 120 }, (_, i) => 10 + jitter[i % jitter.length]));
    assert.equal(gpxPointsToActivity(flat).elevationGainM, 0);

    // 2. Rute bergelombang ringan / overpass (3x +4 m bertahap, true = 12 m) -> 10 m
    const overpassEles: number[] = [];
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < 10; i++) overpassEles.push(10 + i * 0.4);
      for (let i = 0; i < 10; i++) overpassEles.push(14 - i * 0.4);
    }
    overpassEles.push(10);
    assert.equal(gpxPointsToActivity(mk(overpassEles)).elevationGainM, 10);

    // 3. Rute berbukit kontinu +50 m dengan riak kecil ±0.8 m -> 49 m
    const hillEles: number[] = [];
    const rip = [0, 0.8, -0.8, 0.5, -0.6, 0.7, -0.5];
    for (let i = 0; i <= 100; i++) hillEles.push(10 + i * 0.5 + rip[i % rip.length]);
    for (let i = 1; i <= 100; i++) hillEles.push(60 - i * 0.5 + rip[i % rip.length]);
    assert.equal(gpxPointsToActivity(mk(hillEles)).elevationGainM, 49);

    // 4. Spike elevasi tunggal 1-tick +30 m lalu kembali normal -> 0 m (dibuang juga dari points[])
    const spikeEles = Array.from({ length: 60 }, (_, i) => (i === 30 ? 40 : 10));
    const spikeAct = gpxPointsToActivity(mk(spikeEles));
    assert.equal(spikeAct.elevationGainM, 0);
    assert.equal(spikeAct.points[30].ele, null);
  });
});
