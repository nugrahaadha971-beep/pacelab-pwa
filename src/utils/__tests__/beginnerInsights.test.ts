import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserProfile, Workout } from '../../analytics/types.ts';
import { DAY_MS } from '../../analytics/workload.ts';
import {
  GLOSSARY_BY_GROUP,
  GLOSSARY_BY_ID,
  GLOSSARY_GROUPS,
  GLOSSARY_TERMS,
  searchGlossary,
} from '../../data/glossary.ts';
import { computeBeginnerInsights } from '../beginnerInsights.ts';

const NOW = new Date(2026, 6, 15, 18, 0, 0).getTime();

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'default',
    age: 30,
    restingHr: 56,
    maxHr: 196, // HRR = 140 → Z2 (60–70% HRR) = 140–154 bpm
    hrMethod: 'hrr',
    targetDistance: '5K',
    targetRaceDate: NOW + 60 * DAY_MS,
    targetTimeSec: 30 * 60,
    weeklyTargetKm: 15,
    ...overrides,
  };
}

function makeRun(daysAgo: number, overrides: Partial<Workout> = {}): Workout {
  const distanceKm = overrides.distanceKm ?? 4;
  const avgPaceSecPerKm = overrides.avgPaceSecPerKm ?? 450; // 7:30 /km
  const durationSec = overrides.durationSec ?? Math.round(distanceKm * avgPaceSecPerKm);
  return {
    date: NOW - daysAgo * DAY_MS,
    source: 'manual',
    workoutType: 'easy',
    distanceKm,
    durationSec,
    avgPaceSecPerKm,
    avgHr: 146,
    maxHr: 158,
    avgCadence: 166,
    elevationGain: 15,
    rpe: 4,
    laps: [],
    ...overrides,
  };
}

describe('computeBeginnerInsights', () => {
  it('mengembalikan status no_data dan 6 kartu saat belum ada lari', () => {
    const res = computeBeginnerInsights([], makeProfile(), NOW);
    assert.equal(res.hasData, false);
    assert.equal(res.totalRuns, 0);
    assert.equal(res.hero.key, 'no_data');
    assert.equal(res.cards.length, 6);
    assert.equal(res.consistency.status, 'no_data');
    assert.equal(res.heartRate.status, 'no_data');
    assert.equal(res.easyPace.currentSecPerKm, null);
    assert.equal(res.weekly.thisWeekKm, 0);
    assert.ok(GLOSSARY_BY_ID[res.hero.glossaryId]);
    for (const card of res.cards) {
      assert.ok(GLOSSARY_BY_ID[card.glossaryId], `glossaryId tidak ditemukan: ${card.glossaryId}`);
    }
  });

  it('mengabaikan aktivitas jalan kaki (walk), jarak 0, dan tanggal masa depan', () => {
    const workouts: Workout[] = [
      makeRun(1, { workoutType: 'walk', distanceKm: 5, avgHr: 112 }),
      makeRun(2, { distanceKm: 0 }),
      makeRun(-2, { distanceKm: 5 }), // masa depan
    ];
    const res = computeBeginnerInsights(workouts, makeProfile(), NOW);
    assert.equal(res.hasData, false);
    assert.equal(res.totalRuns, 0);
    assert.equal(res.hero.key, 'no_data');
  });

  it('menghitung zona detak jantung secara dinamis mengikuti metode %HRR vs %HRmaks', () => {
    const runs = [makeRun(2, { avgHr: 146 }), makeRun(5, { avgHr: 148 })];

    // Karvonen (% HRR): resting 56, max 196 → Z2 = 140–154 → avg 147 = in_zone
    const hrrRes = computeBeginnerInsights(runs, makeProfile({ hrMethod: 'hrr' }), NOW);
    assert.equal(hrrRes.heartRate.hrMethodLabel, '% HRR');
    assert.deepEqual(hrrRes.heartRate.z2Range, [140, 154]);
    assert.equal(hrrRes.heartRate.status, 'in_zone');

    // % HRmaks: max 196 → Z2 lebih rendah daripada 147 → too_high
    const hrMaxRes = computeBeginnerInsights(runs, makeProfile({ hrMethod: 'hrmax' }), NOW);
    assert.equal(hrMaxRes.heartRate.hrMethodLabel, '% HRmaks');
    assert.ok(hrMaxRes.heartRate.z2Range != null);
    assert.notDeepEqual(hrMaxRes.heartRate.z2Range, hrrRes.heartRate.z2Range);
    assert.equal(hrMaxRes.heartRate.status, 'too_high');
  });

  it('memprioritaskan overload di atas hr_too_high dan low_consistency', () => {
    const runs = [
      // Minggu lalu: 4 km (1 sesi)
      makeRun(10, { distanceKm: 4, avgHr: 168 }),
      // Minggu ini: 9 km (1 sesi) → naik +125% (+5 km), sekaligus HR tinggi & sesi14 < 3
      makeRun(2, { distanceKm: 9, avgHr: 170 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.isSpike, true);
    assert.equal(res.weekly.changePct, 125);
    assert.equal(res.heartRate.status, 'too_high');
    assert.equal(res.hero.key, 'overload');
  });

  it('memprioritaskan hr_too_high di atas low_consistency', () => {
    const runs = [
      makeRun(10, { distanceKm: 4, avgHr: 165 }),
      makeRun(3, { distanceKm: 4, avgHr: 167 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.isSpike, false);
    assert.equal(res.consistency.sessions14, 2);
    assert.equal(res.heartRate.status, 'too_high');
    assert.equal(res.hero.key, 'hr_too_high');
  });

  it('memprioritaskan low_consistency ketika sesi 14 hari kurang dari 3 dan HR aman', () => {
    const runs = [
      makeRun(10, { distanceKm: 4, avgHr: 145 }),
      makeRun(3, { distanceKm: 4, avgHr: 147 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.isSpike, false);
    assert.equal(res.heartRate.status, 'in_zone');
    assert.equal(res.consistency.status, 'low');
    assert.equal(res.hero.key, 'low_consistency');
  });

  it('memilih pace_improving bila beban aman, HR nyaman, konsisten, dan pace membaik >= 5 dtk/km', () => {
    const runs = [
      // 28 hari sebelumnya: pace 480 dtk/km (8:00)
      makeRun(35, { distanceKm: 4, avgPaceSecPerKm: 480, avgHr: 146 }),
      makeRun(42, { distanceKm: 4, avgPaceSecPerKm: 480, avgHr: 146 }),
      makeRun(49, { distanceKm: 4, avgPaceSecPerKm: 480, avgHr: 146 }),
      // 14–28 hari lalu (jaga kronis merata 8 km/minggu agar ACWR stabil)
      makeRun(27, { distanceKm: 4, avgPaceSecPerKm: 465, avgHr: 146 }),
      makeRun(24, { distanceKm: 4, avgPaceSecPerKm: 465, avgHr: 146 }),
      makeRun(20, { distanceKm: 4, avgPaceSecPerKm: 465, avgHr: 146 }),
      makeRun(16, { distanceKm: 4, avgPaceSecPerKm: 465, avgHr: 146 }),
      // 7–14 hari lalu: 8 km
      makeRun(12, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 146 }),
      makeRun(9, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 146 }),
      // 7 hari terakhir: 8 km
      makeRun(5, { distanceKm: 4, avgPaceSecPerKm: 455, avgHr: 146 }),
      makeRun(2, { distanceKm: 4, avgPaceSecPerKm: 455, avgHr: 146 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.isSpike, false);
    assert.equal(res.heartRate.status, 'in_zone');
    assert.equal(res.easyPace.improving, true);
    assert.ok((res.easyPace.deltaSecPerKm ?? 0) <= -5);
    assert.equal(res.hero.key, 'pace_improving');
  });

  it('memilih steady_progress saat ritme konsisten, aman, dan pace stabil', () => {
    const runs = [
      makeRun(24, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 145 }),
      makeRun(20, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 145 }),
      makeRun(16, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 145 }),
      makeRun(12, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 145 }),
      makeRun(9, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 145 }),
      makeRun(5, { distanceKm: 4, avgPaceSecPerKm: 459, avgHr: 146 }),
      makeRun(2, { distanceKm: 4, avgPaceSecPerKm: 460, avgHr: 146 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.isSpike, false);
    assert.equal(res.heartRate.status, 'in_zone');
    assert.equal(res.consistency.sessions14, 4);
    assert.equal(res.hero.key, 'steady_progress');
  });

  it('membedakan jumlah sesi dan jumlah hari aktif unik dalam 14 hari terakhir', () => {
    const sameDayMorning = new Date(2026, 6, 13, 6, 30, 0).getTime();
    const sameDayEvening = new Date(2026, 6, 13, 17, 15, 0).getTime();
    const otherDay = new Date(2026, 6, 10, 6, 30, 0).getTime();
    const runs = [
      makeRun(0, { date: sameDayMorning, distanceKm: 2 }),
      makeRun(0, { date: sameDayEvening, distanceKm: 2 }),
      makeRun(0, { date: otherDay, distanceKm: 3 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.consistency.sessions14, 3);
    assert.equal(res.consistency.activeDays14, 2);
  });

  it('menghindari lonjakan palsu (changePct null) bila jarak minggu lalu di bawah 3 km', () => {
    const runs = [
      makeRun(10, { distanceKm: 2, avgHr: 145 }),
      makeRun(2, { distanceKm: 5, avgHr: 145 }),
    ];
    const res = computeBeginnerInsights(runs, makeProfile(), NOW);
    assert.equal(res.weekly.prevWeekKm, 2);
    assert.equal(res.weekly.thisWeekKm, 5);
    assert.equal(res.weekly.changePct, null);
    assert.equal(res.weekly.isSpike, false);
  });
});

describe('glossary data & helpers', () => {
  it('menyediakan tepat 22 istilah unik dalam 4 kategori dengan relasi valid', () => {
    assert.equal(GLOSSARY_GROUPS.length, 4);
    assert.equal(GLOSSARY_TERMS.length, 22);

    const ids = new Set(GLOSSARY_TERMS.map((t) => t.id));
    assert.equal(ids.size, 22);

    const groupedTotal = GLOSSARY_GROUPS.reduce(
      (sum, g) => sum + GLOSSARY_BY_GROUP[g.id].length,
      0,
    );
    assert.equal(groupedTotal, 22);

    for (const item of GLOSSARY_TERMS) {
      assert.equal(GLOSSARY_BY_ID[item.id]?.id, item.id);
      for (const relId of item.relatedIds ?? []) {
        assert.ok(GLOSSARY_BY_ID[relId], `relatedId tidak valid pada ${item.id}: ${relId}`);
      }
    }
  });

  it('mendukung pencarian kata kunci, sinonim, dan filter kategori', () => {
    assert.equal(searchGlossary('').length, 22);
    assert.equal(searchGlossary('', 'jantung').length, GLOSSARY_BY_GROUP.jantung.length);

    const bySynonym = searchGlossary('karvonen');
    assert.ok(bySynonym.some((t) => t.id === 'hrr'));

    const filteredOut = searchGlossary('karvonen', 'dasar');
    assert.equal(filteredOut.length, 0);

    const multiToken = searchGlossary('ngobrol aerobik', 'jantung');
    assert.ok(multiToken.some((t) => t.id === 'zone_2'));
  });
});
