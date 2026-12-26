import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Activity } from './core/activityModel.ts';
import type { Draft } from './core/toDraft.ts';
import { detectActivityCategory } from './detectActivityCategory.ts';
import { analyzeFitImport, analyzeGpxImport } from './analyzeImport.ts';

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    source: 'fit',
    sport: 'running',
    sportKind: 'running',
    explicitSportMeta: true,
    deviceName: 'Garmin Forerunner 165',
    startedAtMs: Date.UTC(2026, 10, 20, 6, 0, 0),
    distanceM: 5000,
    movingSec: 1800,
    elapsedSec: 1820,
    avgHr: 148,
    maxHr: 165,
    avgCadenceSpm: 168,
    cadenceUnit: 'spm',
    elevationGainM: 25,
    eleThresholdM: 3,
    laps: [],
    points: [],
    ...overrides,
  };
}

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    date: Date.UTC(2026, 10, 20, 6, 0, 0),
    source: 'fit',
    distanceKm: 5.0,
    durationSec: 1800,
    elapsedSec: 1820,
    avgPaceSecPerKm: 360,
    avgHr: 148,
    maxHr: 165,
    avgCadence: 168,
    elevationGain: 25,
    laps: [],
    ...overrides,
  };
}

function wrapFit(payload: number[]): ArrayBuffer {
  const n = payload.length;
  const hdr = [14, 16, 0, 0, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255, 0x2e, 0x46, 0x49, 0x54, 0, 0];
  return new Uint8Array([...hdr, ...payload, 0, 0]).buffer;
}

function makeFitSession(sport: number, subSport: number, distM: number, timerSec: number, avgHr: number, cad: number): ArrayBuffer {
  const b: number[] = [];
  const u8 = (...xs: number[]) => b.push(...xs);
  const u16le = (v: number) => b.push(v & 255, (v >>> 8) & 255);
  const u32le = (v: number) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
  u8(0x40, 0, 0);
  u16le(18);
  u8(7, 2, 4, 0x86, 7, 4, 0x86, 9, 4, 0x86, 5, 1, 0x00, 6, 1, 0x00, 16, 1, 0x02, 18, 1, 0x02);
  u8(0x00);
  u32le(1_100_000_000);
  u32le(timerSec * 1000);
  u32le(distM * 100);
  u8(sport, subSport, avgHr, cad);
  return wrapFit(b);
}

describe('detectActivityCategory', () => {
  it('mendeteksi aktivitas walking/hiking eksplisit dari FIT dan GPX sebagai Jalan Kaki', () => {
    const walkFit = makeFitSession(11, 0, 3000, 2400, 108, 112);
    const resFit = analyzeFitImport(walkFit, 190);
    assert.equal(resFit.detection.category, 'walk');
    assert.equal(resFit.detection.badgeLabel, 'Jalan Kaki');
    assert.equal(resFit.detection.reasonSource, 'metadata');
    assert.equal(resFit.recommendedWorkoutType, 'walk');
    assert.ok(resFit.detection.warningBanner?.includes('Jalan Kaki'));

    const hikeFit = makeFitSession(0, 15, 2500, 2100, 110, 105);
    assert.equal(analyzeFitImport(hikeFit, 190).detection.category, 'walk');

    const gpxWalk = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1"><trk><type>Walking</type><trkseg>
  <trkpt lat="-6.2000" lon="106.8"><time>2026-11-20T06:00:00Z</time></trkpt>
  <trkpt lat="-6.1985" lon="106.8"><time>2026-11-20T06:02:00Z</time></trkpt>
  <trkpt lat="-6.1970" lon="106.8"><time>2026-11-20T06:04:00Z</time></trkpt>
  <trkpt lat="-6.1955" lon="106.8"><time>2026-11-20T06:06:00Z</time></trkpt>
  <trkpt lat="-6.1940" lon="106.8"><time>2026-11-20T06:08:00Z</time></trkpt>
</trkseg></trk></gpx>`;
    const resGpx = analyzeGpxImport(gpxWalk, 190);
    assert.equal(resGpx.detection.category, 'walk');
    assert.equal(resGpx.recommendedWorkoutType, 'walk');
  });

  it('menggunakan heuristik (>= 2 indikator jalan kaki) saat metadata FIT/GPX generik atau kosong', () => {
    // FIT generic (sport=0, subSport=0): pace 12:30/km (750s), kadens 110 spm, HR 105 bpm (durasi > 10 mnt)
    const genericWalkFit = makeFitSession(0, 0, 2000, 1500, 105, 55); // 55*2 = 110 spm
    const res = analyzeFitImport(genericWalkFit, 190);
    assert.equal(res.activity.explicitSportMeta, false);
    assert.equal(res.detection.category, 'walk');
    assert.equal(res.detection.reasonSource, 'heuristic');
    assert.equal(res.recommendedWorkoutType, 'walk');
    assert.ok(res.detection.walkIndicators.length >= 2);

    // Hanya 1 indikator jalan (pace lambat 12:00/km karena medan berat, tapi kadens 154 spm & HR 145 bpm) -> tetap Lari
    const oneIndicatorOnly = detectActivityCategory(
      makeActivity({ sport: 'generic', explicitSportMeta: false }),
      makeDraft({ avgPaceSecPerKm: 720, avgCadence: 154, avgHr: 145, durationSec: 1800 }),
    );
    assert.equal(oneIndicatorOnly.category, 'run');
    assert.equal(oneIndicatorOnly.recommendedWorkoutType, 'easy');
  });

  it('mendeteksi sesi campuran Run-Walk (pace 09:30–12:00/km dan proporsi jalan >= 25% atau kadens 125–138)', () => {
    const res = detectActivityCategory(
      makeActivity({ sport: 'running', explicitSportMeta: true }),
      makeDraft({
        distanceKm: 4.0,
        durationSec: 2560,
        avgPaceSecPerKm: 640, // 10:40 /km
        avgCadence: 132,
        avgHr: 138,
        walkSec: 800,
        runSec: 1760,
      }),
    );
    assert.equal(res.category, 'run_walk');
    assert.equal(res.badgeLabel, 'Run-Walk');
    assert.equal(res.isRunWalk, true);
    assert.equal(res.recommendedWorkoutType, 'easy');
  });

  it('memunculkan status Perlu Cek dan peringatan anomali untuk jarak sangat pendek, durasi < 3 menit, lonjakan elevasi, atau mismatch metadata', () => {
    const shortAndSpiky = detectActivityCategory(
      makeActivity({ source: 'gpx', sport: 'running', explicitSportMeta: false }),
      makeDraft({
        source: 'gpx',
        distanceKm: 0.2,
        durationSec: 120,
        avgPaceSecPerKm: 600,
        elevationGain: 150,
      }),
    );
    assert.equal(shortAndSpiky.needsCheck, true);
    assert.equal(shortAndSpiky.badgeLabel, 'Perlu Cek');
    assert.ok(shortAndSpiky.anomalies.some((a) => /Jarak sangat pendek/i.test(a)));
    assert.ok(shortAndSpiky.anomalies.some((a) => /Durasi sangat singkat/i.test(a)));
    assert.ok(shortAndSpiky.anomalies.some((a) => /Lonjakan elevasi/i.test(a)));

    // Metadata eksplisit running tapi metrik jalan kaki (>= 2 indikator) -> Perlu Cek
    const mismatch = detectActivityCategory(
      makeActivity({ sport: 'running', explicitSportMeta: true }),
      makeDraft({
        distanceKm: 3.0,
        durationSec: 2340,
        avgPaceSecPerKm: 780,
        avgCadence: 112,
        avgHr: 108,
      }),
    );
    assert.equal(mismatch.needsCheck, true);
    assert.equal(mismatch.badgeLabel, 'Perlu Cek');
    assert.ok(mismatch.anomalies.some((a) => /Metadata file tercatat sebagai lari/i.test(a)));
  });

  it('Batch 2: mendeteksi 5K ~9:00/km dengan proporsi jalan >= 25% sebagai run_walk dan interval terstruktur sebagai interval', () => {
    const rw5k = detectActivityCategory(
      makeActivity({ sport: 'running', explicitSportMeta: true }),
      makeDraft({
        distanceKm: 5.0,
        durationSec: 2700, // 45:00 -> 9:00 /km (540 s/km)
        avgPaceSecPerKm: 540,
        avgCadence: 146,
        avgHr: 152,
        walkSec: 750, // 27.8%
        runSec: 1950,
      }),
    );
    assert.equal(rw5k.category, 'run_walk');
    assert.equal(rw5k.badgeLabel, 'Run-Walk');
    assert.equal(rw5k.isRunWalk, true);

    // Sesi easy murni 9:00/km tanpa jalan kaki tetap berstatus 'run' / 'easy'
    const pureEasy9 = detectActivityCategory(
      makeActivity({ sport: 'running', explicitSportMeta: true }),
      makeDraft({
        distanceKm: 5.0,
        durationSec: 2700,
        avgPaceSecPerKm: 540,
        avgCadence: 154,
        avgHr: 146,
        walkSec: 0,
        runSec: 2700,
      }),
    );
    assert.equal(pureEasy9.category, 'run');
    assert.equal(pureEasy9.recommendedWorkoutType, 'easy');

    // Sesi interval terstruktur (id 23/24/27) -> recommendedWorkoutType = 'interval'
    const intervalAct = makeActivity({
      sport: 'running',
      explicitSportMeta: true,
      intervalLaps: [
        { lap: 1, stepType: 'warmup', durationSec: 300, distanceKm: 0.5, paceSec: 600, avgHr: 132 },
        { lap: 2, stepType: 'run', durationSec: 120, distanceKm: 0.35, paceSec: 343, avgHr: 168 },
        { lap: 3, stepType: 'recover', durationSec: 90, distanceKm: 0.14, paceSec: 643, avgHr: 140 },
        { lap: 4, stepType: 'run', durationSec: 120, distanceKm: 0.35, paceSec: 343, avgHr: 174 },
        { lap: 5, stepType: 'recover', durationSec: 90, distanceKm: 0.14, paceSec: 643, avgHr: 144 },
        { lap: 6, stepType: 'cooldown', durationSec: 300, distanceKm: 0.45, paceSec: 667, avgHr: 136 },
      ],
    });
    const resInterval = detectActivityCategory(
      intervalAct,
      makeDraft({ distanceKm: 1.93, durationSec: 1020, avgPaceSecPerKm: 528 }),
    );
    assert.equal(resInterval.recommendedWorkoutType, 'interval');
    assert.notEqual(resInterval.recommendedWorkoutType, 'easy');
  });

  it('Batch 1: membedakan Easy + Strides (tetap easy) dari Billat 30-30 (tetap interval)', () => {
    // Easy 25 menit + 4x20 dtk strides / 45 dtk jog recovery -> harus tetap 'easy'
    const easyStrides20 = makeActivity({
      sport: 'running',
      explicitSportMeta: true,
      intervalLaps: [
        { lap: 1, stepType: 'run', durationSec: 1500, distanceKm: 3.1, paceSec: 484, avgHr: 145 },
        { lap: 2, stepType: 'run', durationSec: 20, distanceKm: 0.08, paceSec: 250, avgHr: 162 },
        { lap: 3, stepType: 'recover', durationSec: 45, distanceKm: 0.08, paceSec: 562, avgHr: 148 },
        { lap: 4, stepType: 'run', durationSec: 20, distanceKm: 0.08, paceSec: 250, avgHr: 166 },
        { lap: 5, stepType: 'recover', durationSec: 45, distanceKm: 0.08, paceSec: 562, avgHr: 150 },
        { lap: 6, stepType: 'run', durationSec: 20, distanceKm: 0.08, paceSec: 250, avgHr: 168 },
        { lap: 7, stepType: 'recover', durationSec: 45, distanceKm: 0.08, paceSec: 562, avgHr: 152 },
        { lap: 8, stepType: 'run', durationSec: 20, distanceKm: 0.08, paceSec: 250, avgHr: 170 },
      ],
    });
    const resStrides20 = detectActivityCategory(
      easyStrides20,
      makeDraft({ distanceKm: 3.66, durationSec: 1715, avgPaceSecPerKm: 469 }),
    );
    assert.equal(resStrides20.recommendedWorkoutType, 'easy');

    // Easy 20 menit + 4x15 dtk strides (< MIN_WORK_BOUT_SEC = 20 dtk) -> harus tetap 'easy'
    const easyStrides15 = makeActivity({
      sport: 'running',
      explicitSportMeta: true,
      intervalLaps: [
        { lap: 1, stepType: 'run', durationSec: 1200, distanceKm: 2.5, paceSec: 480, avgHr: 144 },
        { lap: 2, stepType: 'run', durationSec: 15, distanceKm: 0.06, paceSec: 250, avgHr: 160 },
        { lap: 3, stepType: 'recover', durationSec: 45, distanceKm: 0.08, paceSec: 562, avgHr: 147 },
        { lap: 4, stepType: 'run', durationSec: 15, distanceKm: 0.06, paceSec: 250, avgHr: 163 },
      ],
    });
    const resStrides15 = detectActivityCategory(
      easyStrides15,
      makeDraft({ distanceKm: 2.7, durationSec: 1275, avgPaceSecPerKm: 472 }),
    );
    assert.equal(resStrides15.recommendedWorkoutType, 'easy');

    // Billat 30-30: WU 8 menit + 10x(30 dtk kerja / 30 dtk pulih) + CD 5 menit -> harus 'interval'
    const billatLaps: NonNullable<Activity['intervalLaps']> = [
      { lap: 1, stepType: 'warmup', durationSec: 480, distanceKm: 0.9, paceSec: 533, avgHr: 138 },
    ];
    for (let i = 0; i < 10; i++) {
      billatLaps.push({
        lap: billatLaps.length + 1,
        stepType: 'run',
        durationSec: 30,
        distanceKm: 0.11,
        paceSec: 273,
        avgHr: 174,
      });
      billatLaps.push({
        lap: billatLaps.length + 1,
        stepType: 'recover',
        durationSec: 30,
        distanceKm: 0.06,
        paceSec: 500,
        avgHr: 156,
      });
    }
    billatLaps.push({
      lap: billatLaps.length + 1,
      stepType: 'cooldown',
      durationSec: 300,
      distanceKm: 0.55,
      paceSec: 545,
      avgHr: 142,
    });
    const resBillat = detectActivityCategory(
      makeActivity({ sport: 'running', explicitSportMeta: true, intervalLaps: billatLaps }),
      makeDraft({ distanceKm: 3.15, durationSec: 1380, avgPaceSecPerKm: 438 }),
    );
    assert.equal(resBillat.recommendedWorkoutType, 'interval');
  });
});
