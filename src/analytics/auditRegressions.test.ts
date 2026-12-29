import test from 'node:test';
import assert from 'node:assert/strict';
import { computeHeadToHeadComparison } from '../engine/analytics/progressionStats.ts';
import { matchWorkoutsToSchedule } from '../engine/planner/programProgressionEngine.ts';
import { parseBackup } from '../db/validate.ts';
import type { Workout } from '../engine/types.ts';

const NOW = Date.UTC(2026, 11, 28, 12);
const DAY = 86_400_000;
const run = (id: number, ago: number, sec: number): Workout => ({
  id, date: NOW - ago * DAY, source: 'manual', workoutType: 'easy', distanceKm: 3, durationSec: sec,
  avgPaceSecPerKm: sec / 3, avgHr: 145, maxHr: 160, avgCadence: 150, elevationGain: null, rpe: 4, laps: [],
});
const runs = [run(1, 1, 1500), run(2, 10, 1650), run(3, 20, 1800)];

test('H2H: pembanding yang lebih baru dari sesi terbaru ditolak', () => {
  const r = computeHeadToHeadComparison(runs, NOW, [], { latestId: '3', baselineId: '1' });
  assert.equal(r.available, false);
  assert.equal(r.baselineTitle, 'Pembanding harus lebih lama');
});

test('H2H: pembanding yang lebih lama tetap diterima', () => {
  const r = computeHeadToHeadComparison(runs, NOW, [], { latestId: '1', baselineId: '3' });
  assert.equal(r.available, true);
});

test('backup dengan versi teks yang lebih baru tetap ditolak', () => {
  assert.throws(() => parseBackup({ app: 'laju', schemaVersion: '4', workouts: [] }), /Perbarui aplikasi/);
});

test('Lari Bebas tidak menyelesaikan sesi program', () => {
  const day = '2026-12-27';
  const sessions = [{ id: 's1', date: day, kind: 'recovery' }] as never;
  const free = { ...run(9, 1, 1500), isUnscheduled: true };
  const r = matchWorkoutsToSchedule(sessions, [free], {}, '2026-12-28');
  assert.equal(r.matchedByWorkoutCount, 0);
});
