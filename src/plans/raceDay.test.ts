import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from '../analytics/types.ts';
import {
  buildNegativeSplitPlan,
  buildRacePacingStrategy,
  evaluateRaceSplits,
  evaluateTargetReadiness,
  formatClockHms,
  formatSplitClock,
  formatTargetDiff,
  getRaceDayChecklistKey,
  getRaceDayState,
  getRaceDayWelcomedKey,
  getRaceHrTarget,
  hasWelcomedRaceDay,
  markRaceDayWelcomed,
} from './raceDay.ts';

const RACE_ISO = '2026-12-12';
const RACE_TS_UTC = Date.parse(RACE_ISO);
const RACE_MORNING_LOCAL = new Date(2026, 11, 12, 6, 30, 0).getTime();
const PRIOR_WEEK_LOCAL = new Date(2026, 11, 1, 6, 30, 0).getTime();

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'default',
    age: 30,
    restingHr: 56,
    maxHr: 196,
    hrMethod: 'hrr',
    targetDistance: '5K',
    targetRaceDate: RACE_TS_UTC,
    targetTimeSec: 27 * 60 + 30, // 00:27:30 → 5:30 /km
    weeklyTargetKm: 25,
    ...overrides,
  };
}

function makeWorkout(overrides: Partial<Workout> = {}): Workout {
  const distanceKm = overrides.distanceKm ?? 5.02;
  const durationSec = overrides.durationSec ?? 27 * 60 + 12;
  return {
    date: RACE_MORNING_LOCAL,
    source: 'fit',
    workoutType: 'race',
    distanceKm,
    durationSec,
    avgPaceSecPerKm: durationSec / distanceKm,
    avgHr: 172,
    maxHr: 185,
    avgCadence: 176,
    elevationGain: 20,
    rpe: 9,
    laps: [],
    ...overrides,
  };
}

describe('getRaceDayState', () => {
  it('mengembalikan null ketika bukan hari H atau tanggal target belum diatur', () => {
    const profile = makeProfile();
    assert.equal(getRaceDayState(profile, [], { todayIso: '2026-12-11' }), null);
    assert.equal(getRaceDayState(profile, [], { todayIso: '2026-12-13' }), null);
    assert.equal(getRaceDayState(makeProfile({ targetRaceDate: 0 }), [], { todayIso: RACE_ISO }), null);
    assert.equal(getRaceDayState(null, [], { todayIso: RACE_ISO }), null);
  });

  it('mengembalikan fase pre pada hari H bila belum ada sesi lari >= 85% jarak target', () => {
    const profile = makeProfile({ targetDistance: '5K' }); // 85% = 4.25 km
    const emptyState = getRaceDayState(profile, [], { todayIso: RACE_ISO });
    assert.ok(emptyState);
    assert.equal(emptyState.phase, 'pre');
    assert.equal(emptyState.isPreview, false);
    assert.equal(emptyState.raceWorkout, null);

    // Pemanasan pendek 2 km dan jalan kaki 5 km tidak memicu fase post
    const warmupOnly = getRaceDayState(
      profile,
      [
        makeWorkout({ distanceKm: 2, workoutType: 'easy', durationSec: 780 }),
        makeWorkout({ distanceKm: 5.5, workoutType: 'walk', durationSec: 3600 }),
      ],
      { todayIso: RACE_ISO },
    );
    assert.equal(warmupOnly?.phase, 'pre');
  });

  it('mengembalikan fase post pada hari H ketika sesi lomba tercatat (.fit maupun manual)', () => {
    const profile = makeProfile({ targetDistance: '10K', targetTimeSec: 57 * 60 }); // 85% = 8.5 km
    const fitState = getRaceDayState(
      profile,
      [makeWorkout({ source: 'fit', workoutType: 'easy', distanceKm: 8.6, durationSec: 56 * 60 + 28 })],
      { todayIso: RACE_ISO },
    );
    assert.equal(fitState?.phase, 'post');
    assert.equal(fitState?.diffFromTargetSec, -32);

    const manualState = getRaceDayState(
      profile,
      [makeWorkout({ source: 'manual', workoutType: 'race', distanceKm: 10, durationSec: 57 * 60 + 12 })],
      { todayIso: RACE_ISO },
    );
    assert.equal(manualState?.phase, 'post');
    assert.equal(manualState?.diffFromTargetSec, 12);
    assert.equal(manualState?.isPreview, false);
  });

  it('mendeteksi Personal Best hanya bila lebih cepat dari catatan sebelumnya di jarak setara', () => {
    const profile = makeProfile({ targetDistance: '5K', targetTimeSec: 1650 });
    const firstRace = makeWorkout({ distanceKm: 5.0, durationSec: 1632 });
    const noPrior = getRaceDayState(profile, [firstRace], { todayIso: RACE_ISO });
    assert.equal(noPrior?.isPersonalBest, false);

    const slowerPrior = makeWorkout({ date: PRIOR_WEEK_LOCAL, distanceKm: 5.05, durationSec: 1700 });
    const pbState = getRaceDayState(profile, [slowerPrior, firstRace], { todayIso: RACE_ISO });
    assert.equal(pbState?.isPersonalBest, true);

    const fasterPrior = makeWorkout({ date: PRIOR_WEEK_LOCAL, distanceKm: 5.0, durationSec: 1590 });
    const notPbState = getRaceDayState(profile, [fasterPrior, firstRace], { todayIso: RACE_ISO });
    assert.equal(notPbState?.isPersonalBest, false);
  });

  it('mendukung simulasi pratinjau manual di luar hari H dengan isPreview = true', () => {
    const preview = getRaceDayState(makeProfile(), [], {
      todayIso: '2026-12-11',
      previewPhase: 'pre',
    });
    assert.ok(preview);
    assert.equal(preview.phase, 'pre');
    assert.equal(preview.isPreview, true);
    assert.equal(preview.raceDateIso, RACE_ISO);
  });
});

describe('buildNegativeSplitPlan', () => {
  it('menghitung 3 fase Negative Split untuk 5K sesuai rentang pace', () => {
    const plan = buildNegativeSplitPlan('5K', 27 * 60 + 30); // 5:30 /km (330 dtk)
    assert.equal(plan.targetDistanceKm, 5);
    assert.equal(plan.targetPaceLabel, '5:30 /km');
    assert.equal(plan.phases.length, 3);
    assert.equal(plan.phases[0].paceLabel, '5:35 /km');
    assert.equal(plan.phases[1].paceLabel, '5:30 /km');
    assert.equal(plan.phases[2].paceLabel, '5:20 /km');
    assert.ok(plan.goldenRule.includes('Aturan Emas'));
  });

  it('menghitung 3 fase Negative Split untuk 10K dan 21.1K', () => {
    const p10 = buildNegativeSplitPlan('10K', 57 * 60); // 5:42 /km (342 dtk)
    assert.equal(p10.targetPaceLabel, '5:42 /km');
    assert.equal(p10.phases[0].paceSecPerKm - p10.phases[1].paceSecPerKm, 6);
    assert.equal(p10.phases[1].paceSecPerKm - p10.phases[2].paceSecPerKm, 10);
    assert.equal(p10.phases[0].paceLabel, '5:48 /km');
    assert.equal(p10.phases[1].paceLabel, '5:42 /km');
    assert.equal(p10.phases[2].paceLabel, '5:32 /km');

    const pHm = buildNegativeSplitPlan('21.1K', 2 * 3600);
    assert.equal(pHm.phases.length, 3);
    assert.ok(pHm.phases[0].paceSecPerKm > pHm.phases[1].paceSecPerKm);
    assert.ok(pHm.phases[1].paceSecPerKm > pHm.phases[2].paceSecPerKm);
    assert.equal(pHm.phases[1].paceSecPerKm - pHm.phases[2].paceSecPerKm, 8);
    assert.match(pHm.phases[2].rangeLabel, /21,1/);
  });

  it('menghitung 3 fase yang valid untuk jarak kustom pendek maupun menengah', () => {
    for (const [label, km, timeSec] of [
      ['2K', 2, 10 * 60],
      ['7.7K', 7.7, 46 * 60],
      ['15K', 15, 90 * 60],
    ] as const) {
      const plan = buildNegativeSplitPlan(label, timeSec, km);
      assert.equal(plan.targetDistanceKm, km);
      assert.equal(plan.phases.length, 3);
      assert.ok(plan.phases[0].endKm < plan.phases[1].endKm);
      assert.ok(plan.phases[1].endKm < plan.phases[2].endKm);
      assert.ok(plan.phases[0].paceSecPerKm - plan.phases[1].paceSecPerKm >= 5);
      assert.ok(plan.phases[0].paceSecPerKm - plan.phases[1].paceSecPerKm <= 6);
      assert.ok(plan.phases[1].paceSecPerKm - plan.phases[2].paceSecPerKm >= 8);
      assert.ok(plan.phases[1].paceSecPerKm - plan.phases[2].paceSecPerKm <= 10);
      for (const phase of plan.phases) {
        assert.match(phase.paceLabel, /^\d+:\d{2} \/km$/);
      }
    }
  });
});

describe('evaluateRaceSplits & helpers', () => {
  it('mengenali Negative Split bila paruh kedua lebih cepat daripada paruh pertama', () => {
    const plan = buildNegativeSplitPlan('5K', 27 * 60 + 30);
    const workout = makeWorkout({
      laps: [
        { km: 1, paceSec: 334, avgHr: 164 },
        { km: 2, paceSec: 331, avgHr: 169 },
        { km: 3, paceSec: 326, avgHr: 173 },
        { km: 4, paceSec: 322, avgHr: 176 },
        { km: 5, paceSec: 312, avgHr: 181 },
      ],
    });
    const evalRes = evaluateRaceSplits(workout, plan);
    assert.equal(evalRes.splits.length, 5);
    assert.equal(evalRes.isNegativeSplit, true);
    assert.equal(evalRes.splitSummaryLabel, 'Negative Split ✓');
    assert.equal(evalRes.splits[4].statusLabel, 'Strong Kick');
  });

  it('menghormati metode HR profil (% HRR vs % HRmaks) serta format waktu & kunci checklist', () => {
    const hrr = getRaceHrTarget(makeProfile({ hrMethod: 'hrr' }), []);
    const hrmax = getRaceHrTarget(makeProfile({ hrMethod: 'hrmax' }), []);
    assert.equal(hrr?.methodLabel, '% HRR');
    assert.equal(hrmax?.methodLabel, '% HRmaks');
    assert.ok(hrr && hrmax && hrr.minBpm !== hrmax.minBpm);

    assert.equal(formatClockHms(27 * 60 + 30), '00:27:30');
    assert.equal(formatTargetDiff(-18), '-18 dtk dari target');
    assert.equal(formatTargetDiff(12), '+12 dtk dari target');
    assert.equal(formatTargetDiff(0), 'Tepat sesuai target');
    assert.equal(getRaceDayChecklistKey(RACE_ISO), 'laju.raceday.checklist.2026-12-12');
    assert.equal(getRaceDayWelcomedKey(RACE_ISO), 'laju.raceday.welcomed.2026-12-12');
  });

  it('menyimpan dan membaca status pop-up sambutan Hari H per tanggal secara aman', () => {
    assert.equal(hasWelcomedRaceDay(RACE_ISO), false);
    assert.doesNotThrow(() => markRaceDayWelcomed(RACE_ISO));

    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
    };
    try {
      assert.equal(hasWelcomedRaceDay(RACE_ISO), false);
      markRaceDayWelcomed(RACE_ISO);
      assert.equal(store.get('laju.raceday.welcomed.2026-12-12'), '1');
      assert.equal(hasWelcomedRaceDay(RACE_ISO), true);
      assert.equal(hasWelcomedRaceDay('2026-12-13'), false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});

describe('buildRacePacingStrategy', () => {
  it('menyusun 4 fase taktis dan split kumulatif 5K (39:50 / 2390 dtk) secara akurat', () => {
    const strategy = buildRacePacingStrategy({
      distanceKm: 5,
      targetSeconds: 2390,
      maxHr: 195,
      restingHr: 58,
      weatherCondition: 'cool',
    });

    assert.equal(strategy.distanceKm, 5);
    assert.equal(strategy.targetSeconds, 2390);
    assert.equal(strategy.avgPaceLabel, '7:58 /km');
    assert.equal(strategy.hrDriftOffsetBpm, 0);
    assert.equal(strategy.weatherNote, null);
    assert.equal(strategy.phases.length, 4);

    // 4 fase taktis: Conservative Start + Negative Split
    const [p1, p2, p3, p4] = strategy.phases;
    assert.equal(p1.rangeLabel, 'KM 1');
    assert.equal(p1.hrRangeLabel, '154–165 bpm');
    assert.equal(p1.breathingPattern, '2:2');
    assert.equal(p1.cadenceTarget, '158–162 spm');

    assert.equal(p2.rangeLabel, 'KM 2–3');
    assert.equal(p2.hrRangeLabel, '165–174 bpm');
    assert.equal(p2.cadenceTarget, '160–164 spm');

    assert.equal(p3.rangeLabel, 'KM 4');
    assert.equal(p3.hrRangeLabel, '174–181 bpm');

    assert.equal(p4.rangeLabel, 'KM 5');
    assert.equal(p4.hrRangeLabel, '181–192 bpm');
    assert.equal(p4.cadenceTarget, '165–170 spm');

    assert.ok(p1.paceSecPerKm > p2.paceSecPerKm);
    assert.ok(p2.paceSecPerKm > p3.paceSecPerKm);
    assert.ok(p3.paceSecPerKm > p4.paceSecPerKm);

    // Tabel split kumulatif KM 1–5 harus tepat sama dengan targetSeconds (2390)
    assert.equal(strategy.splits.length, 5);
    const totalFromSegments = strategy.splits.reduce((sum, s) => sum + s.segmentSeconds, 0);
    assert.equal(totalFromSegments, 2390);
    assert.equal(strategy.splits[4].cumulativeSeconds, 2390);
    assert.equal(strategy.splits[4].cumulativeLabel, '39:50');
    assert.equal(strategy.splits[4].isFinish, true);
    assert.ok(strategy.splits[0].targetPaceSecPerKm > strategy.splits[1].targetPaceSecPerKm);
    assert.ok(strategy.splits[3].targetPaceSecPerKm < strategy.splits[2].targetPaceSecPerKm);
    assert.ok(strategy.splits[4].targetPaceSecPerKm < strategy.splits[3].targetPaceSecPerKm);

    // Checklist Garmin
    assert.equal(strategy.garminSetupChecklist.length, 4);
    assert.ok(strategy.garminSetupChecklist.some((item) => item.title.includes('Auto Lap 1.00 km')));
    assert.ok(strategy.garminSetupChecklist.some((item) => item.title.includes('Pace Alert')));
    assert.ok(strategy.garminSetupChecklist.some((item) => item.title.includes('Cadence Alert')));
  });

  it('menggeser batas atas HR +5 bpm dan menampilkan catatan cardiac drift saat cuaca panas/lembap', () => {
    const cool = buildRacePacingStrategy({
      distanceKm: 5,
      targetSeconds: 2390,
      maxHr: 195,
      restingHr: 58,
      weatherCondition: 'cool',
    });
    const hot = buildRacePacingStrategy({
      distanceKm: 5,
      targetSeconds: 2390,
      maxHr: 195,
      restingHr: 58,
      weatherCondition: 'humid_hot',
    });

    assert.equal(hot.hrDriftOffsetBpm, 5);
    assert.ok(hot.weatherNote && hot.weatherNote.toLowerCase().includes('cardiac drift'));
    assert.equal(hot.phases[0].hrMaxBpm, cool.phases[0].hrMaxBpm + 5);
    assert.equal(hot.phases[1].hrMaxBpm, cool.phases[1].hrMaxBpm + 5);
    assert.equal(hot.phases[2].hrMaxBpm, cool.phases[2].hrMaxBpm + 5);
    assert.equal(hot.phases[3].hrMaxBpm, 195); // terbatasi HR maks 195 bpm
    // Target waktu kumulatif tetap tepat sama
    assert.equal(hot.splits[4].cumulativeSeconds, 2390);
  });

  it('menghitung total kumulatif tepat sama dengan targetSeconds untuk berbagai jarak lomba', () => {
    for (const [km, targetSec] of [
      [5, 1650],
      [10, 3595],
      [21.1, 7190],
    ] as const) {
      const res = buildRacePacingStrategy({ distanceKm: km, targetSeconds: targetSec });
      const last = res.splits[res.splits.length - 1];
      assert.equal(last.cumulativeSeconds, targetSec);
      assert.equal(last.cumulativeLabel, formatSplitClock(targetSec));
    }
  });

  it('menyertakan perbandingan riwayat pada tiap fase dan peringatan ACWR tinggi bila > 1,3', () => {
    const now = new Date(2026, 11, 10, 8, 0, 0).getTime();
    const dayMs = 86_400_000;
    const workouts = [
      makeWorkout({ date: now - 3 * dayMs, workoutType: 'easy', distanceKm: 5, durationSec: 2500 }),
      makeWorkout({ date: now - 7 * dayMs, workoutType: 'easy', distanceKm: 4, durationSec: 2040 }),
      makeWorkout({ date: now - 12 * dayMs, workoutType: 'tempo', distanceKm: 5, durationSec: 2400 }),
    ];

    const res = buildRacePacingStrategy({
      distanceKm: 5,
      targetSeconds: 2390,
      workouts,
      acwr: 1.42,
      now,
    });

    assert.ok(res.readiness);
    assert.equal(res.readiness.status, 'realistic');
    assert.ok(res.acwrWarning && res.acwrWarning.includes('ACWR'));
    for (const phase of res.phases) {
      assert.ok(phase.historyComparison && phase.historyComparison.length > 0);
    }
  });
});

describe('evaluateTargetReadiness', () => {
  const NOW = new Date(2026, 11, 10, 8, 0, 0).getTime();
  const DAY = 86_400_000;

  // 4 sesi lari pelan ~10:00/km (600 dtk/km) dan terbaik 9:30/km (570 dtk/km) -> prediksi 5K ~47:30-49:00
  const beginnerRuns: Workout[] = [
    makeWorkout({ date: NOW - 2 * DAY, workoutType: 'easy', distanceKm: 3, durationSec: 1800 }),
    makeWorkout({ date: NOW - 6 * DAY, workoutType: 'easy', distanceKm: 4, durationSec: 2360 }),
    makeWorkout({ date: NOW - 10 * DAY, workoutType: 'long_run', distanceKm: 5, durationSec: 3000 }),
    makeWorkout({ date: NOW - 15 * DAY, workoutType: 'tempo', distanceKm: 3, durationSec: 1710 }),
  ];

  it('memperingatkan unrealistic_danger jika user meminta sub-30 5K dengan riwayat ~10:00/km', () => {
    const res = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 29 * 60 + 50, // 1790s (~5:58/km)
      workouts: beginnerRuns,
      now: NOW,
    });

    assert.equal(res.hasEnoughHistory, true);
    assert.equal(res.validSessionCount, 4);
    assert.equal(res.status, 'unrealistic_danger');
    assert.equal(res.headline, 'Belum Mampu Berdasarkan Riwayat Harian');
    assert.ok(res.fasterPct != null && res.fasterPct > 15);
    assert.ok(res.predictedRaceSeconds != null && res.predictedRaceSeconds > 2700);
    assert.equal(res.bestRecentPaceLabel, '9:30 /km');
  });

  it('membedakan status realistic, stretch, dan high_risk berdasarkan selisih persentase terhadap Riegel', () => {
    // Best valid run: 3 km dalam 1710 dtk -> Riegel 5K ~ 1710 * (5/3)^1.06 ≈ 2939 dtk
    const baseline = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 2939,
      workouts: beginnerRuns,
      now: NOW,
    });
    assert.equal(baseline.status, 'realistic');
    const pred = baseline.predictedRaceSeconds!;

    // Stretch: ~5.5% lebih cepat dari prediksi
    const stretch = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: Math.round(pred * 0.945),
      workouts: beginnerRuns,
      now: NOW,
    });
    assert.equal(stretch.status, 'stretch');

    // High risk: ~11% lebih cepat dari prediksi
    const highRisk = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: Math.round(pred * 0.89),
      workouts: beginnerRuns,
      now: NOW,
    });
    assert.equal(highRisk.status, 'high_risk');
    assert.equal(highRisk.headline, 'Target Terlalu Agresif & Berisiko');
  });

  it('menghiraukan sesi jalan kaki, sesi < 1,5 km, dan sesi > 60 hari lalu, serta menandai data minim (< 3 sesi)', () => {
    const mixed: Workout[] = [
      makeWorkout({ date: NOW - 2 * DAY, workoutType: 'walk', distanceKm: 5, durationSec: 2000 }),
      makeWorkout({ date: NOW - 3 * DAY, workoutType: 'easy', distanceKm: 1.2, durationSec: 400 }),
      makeWorkout({ date: NOW - 75 * DAY, workoutType: 'race', distanceKm: 5, durationSec: 1200 }),
      makeWorkout({ date: NOW - 4 * DAY, workoutType: 'easy', distanceKm: 4, durationSec: 1920 }),
      makeWorkout({ date: NOW - 9 * DAY, workoutType: 'easy', distanceKm: 5, durationSec: 2450 }),
    ];

    const res = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 2400,
      workouts: mixed,
      now: NOW,
    });

    assert.equal(res.validSessionCount, 2);
    assert.equal(res.hasEnoughHistory, false);
    assert.ok(res.historyWarning && res.historyWarning.includes('2 dari minimal 3'));
  });

  it('menambahkan penalti prediksi +2% pada cuaca panas/lembap dan mendeteksi ACWR > 1,3', () => {
    const cool = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 2900,
      workouts: beginnerRuns,
      weatherCondition: 'cool',
      now: NOW,
    });
    const hot = evaluateTargetReadiness({
      distanceKm: 5,
      targetSeconds: 2900,
      workouts: beginnerRuns,
      weatherCondition: 'humid_hot',
      acwr: 1.38,
      now: NOW,
    });

    assert.ok(hot.predictedRaceSeconds! > cool.predictedRaceSeconds!);
    assert.ok(hot.acwrWarning && hot.acwrWarning.includes('1,38'));
  });
});


