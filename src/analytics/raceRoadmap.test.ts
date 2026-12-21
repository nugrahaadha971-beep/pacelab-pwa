import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRaceChallengeRoadmap,
  formatSignedClockDelta,
  formatSignedPaceDelta,
} from './raceRoadmap.ts';

describe('buildRaceChallengeRoadmap', () => {
  it('menghitung pace, kecepatan km/jam, selisih waktu, dan target antara untuk lompatan ekstrem (5K 41:00 -> 30:00)', () => {
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 5,
      distanceLabel: '5K',
      targetSeconds: 30 * 60, // 1800s -> 6:00/km -> 10.00 km/jam
      predictedSeconds: 41 * 60, // 2460s -> 8:12/km
      readinessStatus: 'unrealistic_danger',
      successProbabilityPct: 8,
      acwr: 1.42,
      maxHr: 190,
      restingHr: 55,
      hrMethod: 'hrr',
    });

    assert.equal(roadmap.targetPaceSecPerKm, 360);
    assert.equal(roadmap.targetSpeedKmh, 10);
    assert.equal(roadmap.diffTimeSec, -660);
    assert.equal(roadmap.diffPaceSecPerKm, -132);
    assert.equal(formatSignedClockDelta(roadmap.diffTimeSec!), '-11:00');
    assert.equal(formatSignedPaceDelta(roadmap.diffPaceSecPerKm!), '-2:12 /km');

    assert.equal(roadmap.feasibilityTone, 'alert');
    assert.ok(roadmap.idealWeeksMin >= 16);
    assert.ok(roadmap.steppingStoneSec != null && roadmap.steppingStoneSec < 41 * 60);
    assert.equal(roadmap.challenges.length, 3);
    assert.equal(roadmap.challenges[1].id, 'workload_acwr');
    assert.equal(roadmap.challenges[1].severity, 'warn');
    assert.match(roadmap.challenges[1].metricLabel, /1,42/);
    assert.equal(roadmap.phases.length, 3);
    assert.equal(roadmap.phases[0].sessions.length, 3);
  });

  it('menghasilkan status Sangat Layak dan durasi pendek ketika target selaras dengan prediksi serta ACWR optimal', () => {
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 10,
      distanceLabel: '10K',
      targetSeconds: 60 * 60, // 1:00:00 -> 6:00/km
      predictedSeconds: 60 * 60 + 20, // 1:00:20
      readinessStatus: 'realistic',
      successProbabilityPct: 84,
      acwr: 1.05,
      maxHr: 185,
      restingHr: 55,
      hrMethod: 'hrmax',
    });

    assert.equal(roadmap.feasibilityTone, 'good');
    assert.equal(roadmap.feasibilityLabel, 'Sangat Layak');
    assert.equal(roadmap.steppingStoneSec, null);
    assert.equal(roadmap.idealWeeksMin, 6);
    assert.equal(roadmap.challenges[0].severity, 'good');
    assert.equal(roadmap.challenges[1].severity, 'good');
    assert.match(roadmap.challenges[2].detail, /%HRmaks/);
    for (const p of roadmap.phases) {
      const m = /Minggu (\d+)–(\d+)/.exec(p.weeksLabel);
      assert.ok(m, `Format minggu tidak valid: ${p.weeksLabel}`);
      assert.ok(Number(m[2]) > Number(m[1]), `Rentang minggu kolaps: ${p.weeksLabel}`);
    }
  });

  it('aman saat belum ada prediksi riwayat (predictedSeconds null)', () => {
    const roadmap = buildRaceChallengeRoadmap({
      distanceKm: 21.1,
      distanceLabel: '21.1K',
      targetSeconds: 150 * 60,
      predictedSeconds: null,
      readinessStatus: 'realistic',
      successProbabilityPct: null,
      acwr: null,
      maxHr: 190,
      restingHr: 58,
      hrMethod: 'hrr',
    });

    assert.equal(roadmap.predictedSeconds, null);
    assert.equal(roadmap.diffTimeSec, null);
    assert.equal(roadmap.feasibilityTone, 'info');
    assert.equal(roadmap.challenges[0].severity, 'warn');
    assert.equal(roadmap.challenges[1].severity, 'warn');
    assert.equal(roadmap.phases[2].sessions.length, 3);
  });
});
