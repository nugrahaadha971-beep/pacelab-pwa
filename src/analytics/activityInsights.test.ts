import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Activity, ActivityPoint } from '../parsers/core/activityModel.ts';
import { toDraft } from '../parsers/core/toDraft.ts';
import { analyzeFitImport, analyzeGpxImport } from '../parsers/analyzeImport.ts';
import {
  buildActivityInsights,
  gradeAdjustedPace,
  minettiCost,
} from './activityInsights.ts';

function mkPoints(
  steps: Array<{
    dtSec: number;
    speedMs: number;
    hr?: number | null;
    cadSpm?: number | null;
    ele?: number | null;
    seg?: number;
    gapBeforeSec?: number;
  }>,
  startMs = Date.UTC(2026, 10, 20, 6, 0),
): Activity {
  const points: ActivityPoint[] = [];
  let tMs = startMs;
  let distM = 0;
  let seg = 0;
  const first = steps[0];
  points.push({
    lat: -0.02,
    lon: 109.33,
    ele: first?.ele ?? 10,
    tMs,
    distM: 0,
    hr: first?.hr ?? 145,
    cadSpm: first?.cadSpm ?? 170,
    speedMs: first?.speedMs ?? 3,
    seg: first?.seg ?? 0,
  });

  for (const s of steps) {
    if (s.gapBeforeSec && s.gapBeforeSec > 0) {
      tMs += s.gapBeforeSec * 1000;
      seg = s.seg ?? seg + 1;
      points.push({
        lat: -0.02 + distM / 111_000,
        lon: 109.33,
        ele: s.ele ?? 10,
        tMs,
        distM,
        hr: s.hr ?? 145,
        cadSpm: s.cadSpm ?? 170,
        speedMs: 0,
        seg,
      });
    } else if (s.seg != null) {
      seg = s.seg;
    }
    const d = s.speedMs * s.dtSec;
    tMs += s.dtSec * 1000;
    distM += d;
    points.push({
      lat: -0.02 + distM / 111_000,
      lon: 109.33,
      ele: s.ele ?? 10,
      tMs,
      distM,
      hr: s.hr ?? 145,
      cadSpm: s.cadSpm ?? 170,
      speedMs: s.speedMs,
      seg,
    });
  }

  const movingSec = steps.reduce((sum, s) => sum + (s.speedMs >= 0.5 ? s.dtSec : 0), 0);
  const elapsedSec = Math.round((tMs - startMs) / 1000);
  const hrs = points.map((p) => p.hr).filter((h): h is number => h != null);
  const cads = points.map((p) => p.cadSpm).filter((c): c is number => c != null);

  return {
    source: 'gpx',
    sport: 'running',
    sportKind: 'running',
    deviceName: null,
    startedAtMs: startMs,
    distanceM: distM,
    movingSec,
    elapsedSec,
    avgHr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null,
    maxHr: hrs.length ? Math.max(...hrs) : null,
    avgCadenceSpm: cads.length ? Math.round(cads.reduce((a, b) => a + b, 0) / cads.length) : null,
    cadenceUnit: 'spm',
    elevationGainM: 0,
    eleThresholdM: 3,
    laps: [],
    points,
  };
}

function buildLinearRun(
  specs: Array<{ count: number; dtSec: number; speedMs: number; hr?: number | null; cadSpm?: number | null; grade?: number; gapBeforeSec?: number }>,
): Activity {
  const steps: Parameters<typeof mkPoints>[0] = [];
  let ele = 10;
  for (const sp of specs) {
    for (let i = 0; i < sp.count; i++) {
      const d = sp.speedMs * sp.dtSec;
      if (sp.grade) ele += d * sp.grade;
      steps.push({
        dtSec: sp.dtSec,
        speedMs: sp.speedMs,
        hr: sp.hr,
        cadSpm: sp.cadSpm,
        ele,
        gapBeforeSec: i === 0 ? sp.gapBeforeSec : undefined,
      });
    }
  }
  return mkPoints(steps);
}

function buildMinimalFit(
  pointsCount: number,
  workReps: number,
  workSpeedMs = 3.6,
  restSpeedMs = 1.3,
  workSteps = 12,
  restSteps = 5,
): ArrayBuffer {
  const b: number[] = [];
  const u8 = (...xs: number[]) => b.push(...xs);
  const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
  const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

  const T0 = 1_100_000_000;
  // file_id
  u8(0x40, 0, 0);
  u16le(0);
  u8(2, 1, 2, 0x84, 2, 2, 0x84);
  u8(0x00);
  u16le(1);
  u16le(4432);

  // record definition: ts(253), dist(5), hr(3), cad(4)
  u8(0x41, 0, 0);
  u16le(20);
  u8(4, 253, 4, 0x86, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02);

  let ts = T0;
  let distM = 0;
  for (let rep = 0; rep < workReps; rep++) {
    for (let s = 0; s < workSteps; s++) {
      ts += 5;
      distM += workSpeedMs * 5;
      u8(0x01);
      u32le(ts);
      u32le(Math.round(distM * 100));
      u8(162);
      u8(88);
    }
    if (rep < workReps - 1 || pointsCount > 0) {
      for (let s = 0; s < restSteps; s++) {
        ts += 5;
        distM += restSpeedMs * 5;
        u8(0x01);
        u32le(ts);
        u32le(Math.round(distM * 100));
        u8(130);
        u8(60);
      }
    }
  }

  // session
  u8(0x42, 0, 0);
  u16le(18);
  u8(5, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00);
  u8(0x02);
  u32le(T0);
  u32le((ts - T0) * 1000);
  u32le((ts - T0) * 1000);
  u32le(Math.round(distM * 100));
  u8(1);

  const n = b.length;
  const hdr = [14, 16, 0, 0, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0];
  return new Uint8Array([...hdr, ...b, 0, 0]).buffer;
}

describe('activityInsights & Tahap 2', () => {
  it('1. Minetti cost pada bidang datar sama dengan 3,6 J/kg/m', () => {
    assert.equal(minettiCost(0), 3.6);
  });

  it('2. Minetti cost tanjakan lebih besar dari datar dan GAP lebih cepat dari pace aktual', () => {
    assert.ok(minettiCost(0.1) > 3.6);
    const gapUp = gradeAdjustedPace(360, 0.1);
    assert.ok(gapUp < 360);
  });

  it('3. Minetti cost turunan landai lebih kecil dari datar sehingga GAP lebih lambat dari pace aktual', () => {
    assert.ok(minettiCost(-0.08) < 3.6);
    const gapDown = gradeAdjustedPace(300, -0.08);
    assert.ok(gapDown > 300);
  });

  it('4. Kemiringan ekstrem dibatasi pada ±45% dan input non-finit aman', () => {
    assert.equal(minettiCost(0.95), minettiCost(0.45));
    assert.equal(minettiCost(-0.95), minettiCost(-0.45));
    assert.equal(minettiCost(NaN), 3.6);
    assert.equal(gradeAdjustedPace(0, 0.1), 0);
    assert.equal(gradeAdjustedPace(300, NaN), 300);
  });

  it('5. toDraft menolak aktivitas tanpa jarak atau waktu bergerak agar tidak menghasilkan Infinity', () => {
    const zeroDist = buildLinearRun([{ count: 5, dtSec: 5, speedMs: 0 }]);
    zeroDist.distanceM = 0;
    zeroDist.movingSec = 0;
    assert.throws(() => toDraft(zeroDist), /jarak yang valid/i);

    const zeroTime = buildLinearRun([{ count: 5, dtSec: 5, speedMs: 3 }]);
    zeroTime.movingSec = 0;
    assert.throws(() => toDraft(zeroTime), /waktu bergerak/i);

    const badCad = buildLinearRun([{ count: 5, dtSec: 5, speedMs: 3 }]);
    badCad.avgCadenceSpm = 240;
    assert.equal(toDraft(badCad).avgCadence, null);
    badCad.avgCadenceSpm = 172.4;
    assert.equal(toDraft(badCad).avgCadence, 172);
  });

  it('6. Split per km menghitung jumlah split penuh + split parsial akhir', () => {
    // 250 detik @ 3.0 m/s = 750 m; gunakan 900 detik @ 3.0 m/s = 2.700 m → 3 split (1km, 1km, 700m)
    const act = buildLinearRun([{ count: 180, dtSec: 5, speedMs: 3.0, hr: 150 }]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.splits.length, 3);
    assert.equal(ins.splits[0].distanceM, 1000);
    assert.equal(ins.splits[1].distanceM, 1000);
    assert.equal(ins.splits[2].distanceM, 700);
  });

  it('7. Pacing label: negative bila paruh kedua GAP ≥ 2% lebih cepat', () => {
    const act = buildLinearRun([
      { count: 60, dtSec: 5, speedMs: 2.8, hr: 145 },
      { count: 60, dtSec: 5, speedMs: 3.2, hr: 155 },
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.pacing.label, 'negative');
    assert.ok(ins.pacing.diffPct != null && ins.pacing.diffPct <= -2);
  });

  it('8. Pacing label: even bila paruh pertama dan kedua seimbang', () => {
    const act = buildLinearRun([{ count: 120, dtSec: 5, speedMs: 3.0, hr: 150 }]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.pacing.label, 'even');
    assert.ok(ins.pacing.diffPct != null && Math.abs(ins.pacing.diffPct) < 2);
  });

  it('9. Pacing label: positive (melambat) bila paruh kedua GAP ≥ 3% lebih lambat', () => {
    const act = buildLinearRun([
      { count: 60, dtSec: 5, speedMs: 3.3, hr: 155 },
      { count: 60, dtSec: 5, speedMs: 2.7, hr: 162 },
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.pacing.label, 'positive');
    assert.ok(ins.pacing.diffPct != null && ins.pacing.diffPct >= 3);
  });

  it('10. Drift HR: insufficient bila data HR kerja kurang dari 20 menit', () => {
    const act = buildLinearRun([{ count: 180, dtSec: 5, speedMs: 3.0, hr: 150 }]); // 900 dtk (15 menit)
    const ins = buildActivityInsights(act);
    assert.equal(ins.hrDrift.status, 'insufficient');
    assert.equal(ins.hrDrift.reason, 'short_duration');
    assert.equal(ins.hrDrift.driftPct, null);
  });

  it('11. Drift HR: good bila decoupling < 5% (termasuk EF membaik) pada ≥ 20 menit kerja', () => {
    const act = buildLinearRun([
      { count: 130, dtSec: 5, speedMs: 3.0, hr: 152 }, // 650s
      { count: 130, dtSec: 5, speedMs: 3.05, hr: 149 }, // 650s (total 1300s)
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.hrDrift.status, 'good');
    assert.ok(ins.hrDrift.driftPct != null && ins.hrDrift.driftPct < 5);
  });

  it('12. Drift HR: moderate bila decoupling antara 5%–10% pada ≥ 20 menit kerja', () => {
    const act = buildLinearRun([
      { count: 130, dtSec: 5, speedMs: 3.0, hr: 145 },
      { count: 130, dtSec: 5, speedMs: 3.0, hr: 157 }, // EF turun ~7.6%
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.hrDrift.status, 'moderate');
    assert.ok(ins.hrDrift.driftPct != null && ins.hrDrift.driftPct >= 5 && ins.hrDrift.driftPct <= 10);
  });

  it('13. Drift HR: high bila decoupling > 10% dengan kalimat penyebab netral', () => {
    const act = buildLinearRun([
      { count: 130, dtSec: 5, speedMs: 3.0, hr: 140 },
      { count: 130, dtSec: 5, speedMs: 3.0, hr: 165 }, // EF turun ~15%
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.hrDrift.status, 'high');
    assert.ok(ins.hrDrift.driftPct != null && ins.hrDrift.driftPct > 10);
    assert.match(ins.summary, /bisa dipengaruhi kelelahan, suhu, atau hidrasi/i);
    const driftBadge = ins.badges.find((b) => b.key === 'drift');
    assert.ok(driftBadge && /data kerja \d+ mnt/i.test(driftBadge.label));
  });

  it('14. Deteksi interval mengenali ≥ 3 pengulangan (kerja ≥ 20 dtk, istirahat ≥ 15 dtk)', () => {
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 6; i++) {
      specs.push({ count: 12, dtSec: 5, speedMs: 3.8, hr: 165, cadSpm: 180 }); // 60 dtk kerja
      if (i < 5) specs.push({ count: 6, dtSec: 5, speedMs: 1.2, hr: 130, cadSpm: 115 }); // 30 dtk istirahat
    }
    const act = buildLinearRun(specs);
    const ins = buildActivityInsights(act);
    assert.equal(ins.intervals.detected, true);
    assert.equal(ins.intervals.repCount, 6);
    assert.ok((ins.intervals.medianWorkSec ?? 0) >= 50);
    assert.equal(ins.analysisBasis, 'work_only');
  });

  it('15. Saat pola kerja-istirahat terdeteksi, kadens dan drift memakai basis kerja saja sementara split tetap seluruh jarak', () => {
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 4; i++) {
      specs.push({ count: 12, dtSec: 5, speedMs: 3.6, hr: 160, cadSpm: 182 });
      if (i < 3) specs.push({ count: 6, dtSec: 5, speedMs: 1.2, hr: 125, cadSpm: 110 });
    }
    const act = buildLinearRun(specs);
    const ins = buildActivityInsights(act);
    assert.equal(ins.intervals.detected, true);
    assert.equal(ins.cadence.basis, 'work_only');
    assert.ok((ins.cadence.avgSpm ?? 0) >= 170);
    assert.ok(ins.splits.reduce((s, x) => s + x.distanceM, 0) > 900);
  });

  it('16. Jeda lebih dari 30 detik tidak dihitung ke dalam waktu bergerak', () => {
    const act = buildLinearRun([
      { count: 30, dtSec: 5, speedMs: 3.0, hr: 150 },
      { count: 30, dtSec: 5, speedMs: 3.0, hr: 150, gapBeforeSec: 120 },
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.movingSec, 300);
    assert.equal(ins.elapsedSec, 420);
  });

  it('17. Lari stabil tanpa pola interval memiliki analysisBasis all_moving', () => {
    const act = buildLinearRun([{ count: 150, dtSec: 5, speedMs: 3.1, hr: 152, cadSpm: 174 }]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.intervals.detected, false);
    assert.equal(ins.analysisBasis, 'all_moving');
  });

  it('18. Bout singkat (< 20 dtk) atau < 3 pengulangan tidak memicu deteksi interval palsu', () => {
    const act = buildLinearRun([
      { count: 60, dtSec: 5, speedMs: 3.0, hr: 150 },
      { count: 2, dtSec: 5, speedMs: 4.5, hr: 165 }, // 10 detik saja
      { count: 60, dtSec: 5, speedMs: 3.0, hr: 152 },
    ]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.intervals.detected, false);
  });

  it('19. Deret grafik (chartSeries) berisi nilai finit untuk pace, GAP, dan HR', () => {
    const act = buildLinearRun([{ count: 100, dtSec: 5, speedMs: 3.2, hr: 158, grade: 0.03 }]);
    const ins = buildActivityInsights(act);
    assert.ok(ins.chartSeries.length >= 10);
    for (const pt of ins.chartSeries) {
      assert.ok(Number.isFinite(pt.km));
      assert.ok(pt.paceSecPerKm != null && Number.isFinite(pt.paceSecPerKm));
      assert.ok(pt.gapSecPerKm != null && Number.isFinite(pt.gapSecPerKm));
    }
  });

  it('20. Kalimat ringkasan menyebut pola berulang secara hati-hati tanpa klaim pasti', () => {
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 5; i++) {
      specs.push({ count: 12, dtSec: 5, speedMs: 3.7, hr: 162 });
      if (i < 4) specs.push({ count: 5, dtSec: 5, speedMs: 1.3, hr: 132 });
    }
    const ins = buildActivityInsights(buildLinearRun(specs));
    assert.match(ins.summary, /pola berulang/i);
    assert.match(ins.summary, /lari-jalan atau interval/i);
  });

  it('21. analyzeFitImport menghasilkan draft dan insights (termasuk pola 8× kerja-istirahat ~2,19 km)', () => {
    const fitBuf = buildMinimalFit(1, 8);
    const { draft, insights } = analyzeFitImport(fitBuf, 190);
    assert.equal(draft.source, 'fit');
    assert.ok(draft.distanceKm > 1.8 && draft.distanceKm < 2.5);
    assert.equal(insights.intervals.detected, true);
    assert.equal(insights.intervals.repCount, 8);
    assert.equal(insights.hrDrift.status, 'insufficient');
  });

  it('22. analyzeGpxImport menganalisis file GPX berpola negatif & berulang tanpa mengubah format draft', () => {
    const t0 = Date.UTC(2026, 10, 22, 6, 0, 0);
    let t = t0;
    let lat = -0.02;
    const ptsXml: string[] = [];
    // Bangun GPX ~3.7 km: paruh awal sedikit lebih pelan, paruh kedua lebih cepat dengan variasi bout
    for (let rep = 0; rep < 16; rep++) {
      const workSpeed = rep < 8 ? 3.25 : 3.7;
      for (let s = 0; s < 12; s++) {
        t += 5000;
        lat += (workSpeed * 5) / 111_000;
        const hr = rep < 8 ? 148 : 151;
        ptsXml.push(`<trkpt lat="${lat.toFixed(6)}" lon="109.330000"><ele>10</ele><time>${new Date(t).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:cad>88</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>`);
      }
      if (rep < 15) {
        for (let s = 0; s < 4; s++) {
          t += 5000;
          lat += (1.1 * 5) / 111_000;
          ptsXml.push(`<trkpt lat="${lat.toFixed(6)}" lon="109.330000"><ele>10</ele><time>${new Date(t).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>128</gpxtpx:hr><gpxtpx:cad>58</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>`);
        }
      }
    }
    const xml = `<gpx version="1.1"><trk><type>running</type><trkseg>${ptsXml.join('')}</trkseg></trk></gpx>`;
    const { draft, insights } = analyzeGpxImport(xml, 190);
    assert.equal(draft.source, 'gpx');
    assert.ok(draft.distanceKm > 3.5);
    assert.equal(insights.intervals.detected, true);
    assert.equal(insights.pacing.label, 'negative');
    assert.equal(insights.hrDrift.status, 'insufficient');
    assert.equal(insights.hrDrift.reason, 'high_intensity_interval');
  });

  it('23. Aktivitas minimal (2 titik) tetap menghasilkan insights bebas NaN/Infinity', () => {
    const act = buildLinearRun([{ count: 2, dtSec: 10, speedMs: 3.0, hr: null, cadSpm: null }]);
    const ins = buildActivityInsights(act);
    assert.ok(Number.isFinite(ins.distanceKm));
    assert.ok(Number.isFinite(ins.avgPaceSecPerKm));
    assert.equal(ins.hrDrift.status, 'insufficient');
    assert.ok(ins.summary.length > 0);
  });

  it('24. Interval lambat 1.9 m/s kerja vs 1.2 m/s istirahat tetap terdeteksi tanpa lantai absolut', () => {
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 10; i++) {
      specs.push({ count: 12, dtSec: 5, speedMs: 1.9, hr: 152, cadSpm: 162 }); // 60 dtk @ 1.9 m/s
      if (i < 9) specs.push({ count: 12, dtSec: 5, speedMs: 1.2, hr: 124, cadSpm: 112 }); // 60 dtk @ 1.2 m/s
    }
    const ins = buildActivityInsights(buildLinearRun(specs));
    assert.equal(ins.intervals.detected, true);
    assert.ok(ins.intervals.repCount >= 8);
    assert.equal(ins.analysisBasis, 'work_only');
    assert.ok(ins.workPaceSecPerKm != null && ins.workPaceSecPerKm < ins.avgPaceSecPerKm);
  });

  it('25. Lari stabil lambat 1.6 m/s selama 30 menit tidak memicu deteksi interval', () => {
    const act = buildLinearRun([{ count: 360, dtSec: 5, speedMs: 1.6, hr: 146, cadSpm: 158 }]);
    const ins = buildActivityInsights(act);
    assert.equal(ins.intervals.detected, false);
    assert.equal(ins.analysisBasis, 'all_moving');
    assert.equal(ins.workPaceSecPerKm, null);
  });

  it('26. Berkas FIT berkecepatan rendah (~2,19 km, <1,85 m/s) mendeteksi minimal 5 pengulangan', () => {
    // 10× (100 dtk kerja @ 1.83 m/s + 30 dtk istirahat @ 1.23 m/s) ≈ 2,16 km, seluruh sampel < 1.85 m/s
    const fitBuf = buildMinimalFit(0, 10, 1.83, 1.23, 20, 6);
    const { draft, insights } = analyzeFitImport(fitBuf, 190);
    assert.equal(draft.source, 'fit');
    assert.ok(draft.distanceKm > 2.0 && draft.distanceKm < 2.4);
    assert.equal(insights.intervals.detected, true);
    assert.ok(insights.intervals.repCount >= 5);
    assert.equal(insights.analysisBasis, 'work_only');
  });

  it('27. Lari diselingi jalan 60 detik menghasilkan basis work_only atau status uncertain (bukan high)', () => {
    // 7 mnt lari @ 3.1 m/s (HR 142) + 60 dtk jalan @ 1.1 m/s (HR 132) + 7 mnt lari @ 3.1 m/s (HR 168)
    const act = buildLinearRun([
      { count: 84, dtSec: 5, speedMs: 3.1, hr: 142, cadSpm: 174 },
      { count: 12, dtSec: 5, speedMs: 1.1, hr: 132, cadSpm: 112 },
      { count: 84, dtSec: 5, speedMs: 3.1, hr: 168, cadSpm: 172 },
    ]);
    const ins = buildActivityInsights(act);
    assert.ok(ins.analysisBasis === 'work_only' || ins.hrDrift.status === 'uncertain');
    assert.notEqual(ins.hrDrift.status, 'high');
    assert.equal(ins.pacing.label, 'uncertain');
    assert.match(ins.summary, /Data mencampur lari dan jalan; drift tidak dapat dinilai andal\./i);
  });

  it('28. Run-walk terkontrol ≥ 20 menit kerja tetap menghitung Cardiac Drift', () => {
    // 16× (80 dtk lari santai @ 2.1 m/s + 20 dtk jalan @ 1.2 m/s) = 1280 dtk kerja (> 20 mnt)
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 16; i++) {
      specs.push({ count: 16, dtSec: 5, speedMs: 2.1, hr: i < 8 ? 138 : 140, cadSpm: 166 });
      if (i < 15) specs.push({ count: 4, dtSec: 5, speedMs: 1.2, hr: 124, cadSpm: 112 });
    }
    const ins = buildActivityInsights(buildLinearRun(specs));
    assert.equal(ins.intervals.detected, true);
    assert.equal(ins.analysisBasis, 'work_only');
    assert.equal(ins.hrDrift.status, 'good');
    assert.ok(ins.hrDrift.workHrSec >= 1200);
  });

  it('29. Interval intensitas tinggi ≥ 20 menit kerja tetap melewati penilaian Cardiac Drift', () => {
    // 22× (60 dtk kerja @ 3.8 m/s + 30 dtk istirahat @ 1.2 m/s) = 1320 dtk kerja (> 20 mnt)
    const specs: Parameters<typeof buildLinearRun>[0] = [];
    for (let i = 0; i < 22; i++) {
      specs.push({ count: 12, dtSec: 5, speedMs: 3.8, hr: 170, cadSpm: 184 });
      if (i < 21) specs.push({ count: 6, dtSec: 5, speedMs: 1.2, hr: 132, cadSpm: 114 });
    }
    const ins = buildActivityInsights(buildLinearRun(specs));
    assert.equal(ins.intervals.detected, true);
    assert.equal(ins.hrDrift.status, 'insufficient');
    assert.equal(ins.hrDrift.reason, 'high_intensity_interval');
  });

  it('30. GPX kontinu ≥ 20 menit menghasilkan status drift good bila decoupling < 5%', () => {
    const t0 = Date.UTC(2026, 10, 22, 6, 0, 0);
    let t = t0;
    let lat = -0.02;
    const ptsXml: string[] = [];
    for (let s = 0; s < 260; s++) {
      t += 5000;
      const speed = s < 130 ? 3.0 : 3.05;
      lat += (speed * 5) / 111_000;
      const hr = s < 130 ? 148 : 149;
      ptsXml.push(`<trkpt lat="${lat.toFixed(6)}" lon="109.330000"><ele>10</ele><time>${new Date(t).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:cad>86</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>`);
    }
    const xml = `<gpx version="1.1"><trk><type>running</type><trkseg>${ptsXml.join('')}</trkseg></trk></gpx>`;
    const { insights } = analyzeGpxImport(xml, 190);
    assert.equal(insights.analysisBasis, 'all_moving');
    assert.equal(insights.hrDrift.status, 'good');
  });

  it('31. Batch 2: fallback buildSplits menghormati distM parsial & sanitasi HR=0/spike=250 bebas NaN/Infinity', () => {
    const partialLapOnly: Activity = {
      source: 'fit',
      sport: 'running',
      sportKind: 'running',
      deviceName: null,
      startedAtMs: Date.UTC(2026, 11, 22, 6, 0, 0),
      distanceM: 1500,
      movingSec: 600,
      elapsedSec: 600,
      avgHr: 148,
      maxHr: 162,
      avgCadenceSpm: 166,
      cadenceUnit: 'spm',
      elevationGainM: null,
      eleThresholdM: 0,
      laps: [
        { km: 1, paceSec: 400, avgHr: 145, distM: 1000, avgCadence: 165 },
        { km: 2, paceSec: 400, avgHr: 152, distM: 500, isPartial: true, avgCadence: 168 },
      ],
      points: [],
    };
    const insPartial = buildActivityInsights(partialLapOnly);
    assert.equal(insPartial.splits.length, 2);
    assert.equal(insPartial.splits[1].distanceM, 500);
    assert.equal(insPartial.splits[1].durationSec, 200);
    assert.equal(insPartial.splits[1].cadenceSpm, 168);

    const noisy = buildLinearRun([
      { count: 10, dtSec: 5, speedMs: 2.5, hr: 0, cadSpm: 260 },
      { count: 10, dtSec: 5, speedMs: 2.5, hr: 250, cadSpm: 168 },
      { count: 10, dtSec: 5, speedMs: 2.5, hr: 148, cadSpm: 168 },
    ]);
    const insNoisy = buildActivityInsights(noisy);
    assert.ok(Number.isFinite(insNoisy.avgPaceSecPerKm));
    assert.equal(insNoisy.cadence.avgSpm, 168);
    assert.ok(insNoisy.chartSeries.every((p) => Number.isFinite(p.paceSecPerKm) && (p.hr == null || (p.hr >= 35 && p.hr <= 220))));
  });
});
