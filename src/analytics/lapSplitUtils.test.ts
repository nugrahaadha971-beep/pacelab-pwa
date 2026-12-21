import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtLapDuration,
  fmtLapHr,
  fmtLapPace,
  formatIntervalLapRows,
  shouldDefaultOpenIntervalLaps,
} from './lapSplitUtils.ts';
import type { IntervalLap } from './types.ts';

test('formatIntervalLapRows memformat label tipe, durasi/jarak, pace, HR avg/max, dan kadens', () => {
  const laps: IntervalLap[] = [
    { lap: 1, stepType: 'warmup', durationSec: 180, distanceKm: 0.35, paceSec: 514, avgHr: 128, maxHr: 138, avgCadence: 160 },
    { lap: 2, stepType: 'run', durationSec: 75, distanceKm: 0.19, paceSec: 393, avgHr: 166, maxHr: 184, avgCadence: 168 },
    { lap: 3, stepType: 'recover', durationSec: 45, distanceKm: 0.06, paceSec: 750, avgHr: 136, maxHr: null, avgCadence: 116 },
    { lap: 4, stepType: 'recover', durationSec: 60, distanceKm: 0.12, paceSec: 500, avgHr: 145, avgCadence: 152 },
    { lap: 5, stepType: 'cooldown', durationSec: 120, distanceKm: 0.22, paceSec: 545, avgHr: null, maxHr: null, avgCadence: null },
  ];

  const rows = formatIntervalLapRows(laps);
  assert.equal(rows[0].lapLabel, 'Lap 1 • WU');
  assert.equal(rows[0].tone, 'warmup_cooldown');
  assert.equal(rows[1].lapLabel, 'Lap 2 • Kerja');
  assert.equal(rows[1].tone, 'work');
  assert.equal(rows[1].durationDistanceText, '01:15 • 0.19 km');
  assert.equal(rows[1].paceText, '06:33 /km');
  assert.equal(rows[1].hrText, '166 / 184 bpm');
  assert.equal(rows[1].cadenceText, '168 spm');

  assert.equal(rows[2].lapLabel, 'Lap 3 • Jalan');
  assert.equal(rows[2].hrText, '136 bpm');
  assert.equal(rows[3].lapLabel, 'Lap 4 • Istirahat');
  assert.equal(rows[4].lapLabel, 'Lap 5 • CD');
  assert.equal(rows[4].hrText, '–');
  assert.equal(rows[4].cadenceText, '–');
});

test('formatIntervalLapRows mengenali kontras lap lama tanpa stepType tersimpan', () => {
  const legacy: IntervalLap[] = [
    { lap: 1, durationSec: 90, distanceKm: 0.24, paceSec: 375, avgHr: 165 },
    { lap: 2, durationSec: 60, distanceKm: 0.08, paceSec: 750, avgHr: 138 },
    { lap: 3, durationSec: 90, distanceKm: 0.24, paceSec: 375, avgHr: 169 },
  ];
  const rows = formatIntervalLapRows(legacy);
  assert.deepEqual(
    rows.map((r) => r.lapLabel),
    ['Lap 1 • Kerja', 'Lap 2 • Jalan', 'Lap 3 • Kerja'],
  );
});

test('shouldDefaultOpenIntervalLaps hanya membuka otomatis untuk interval, tempo, atau run-walk', () => {
  const laps: IntervalLap[] = [{ lap: 1, stepType: 'lap', durationSec: 360, distanceKm: 1.0, paceSec: 360, avgHr: 145 }];
  assert.equal(shouldDefaultOpenIntervalLaps({ workoutType: 'easy', intervalLaps: [] }), false);
  assert.equal(shouldDefaultOpenIntervalLaps({ workoutType: 'easy', intervalLaps: laps }), false);
  assert.equal(shouldDefaultOpenIntervalLaps({ workoutType: 'interval', intervalLaps: laps }), true);
  assert.equal(shouldDefaultOpenIntervalLaps({ workoutType: 'tempo', intervalLaps: laps }), true);
  assert.equal(shouldDefaultOpenIntervalLaps({ workoutType: 'easy', runSec: 720, walkSec: 120, intervalLaps: laps }), true);
});

test('formatter helper lap menjaga fallback nilai kosong/jam', () => {
  assert.equal(fmtLapDuration(0), '–');
  assert.equal(fmtLapDuration(3665), '1:01:05');
  assert.equal(fmtLapPace(null), '–');
  assert.equal(fmtLapHr(null, 172), '– / 172 bpm');
});

test('formatIntervalLapRows memakai ambang bersama RUN_MAX_PACE_SEC (556) dan RUN_MIN_CADENCE_SPM (135) dengan logika OR', async () => {
  const { RUN_MAX_PACE_SEC, RUN_MIN_CADENCE_SPM } = await import('./thresholds.ts');
  assert.equal(RUN_MAX_PACE_SEC, 556);
  assert.equal(RUN_MIN_CADENCE_SPM, 135);
  const laps: IntervalLap[] = [
    { lap: 1, stepType: 'recover', durationSec: 60, distanceKm: 0.11, paceSec: RUN_MAX_PACE_SEC, avgHr: null, avgCadence: 150 },
    { lap: 2, stepType: 'recover', durationSec: 60, distanceKm: 0.11, paceSec: RUN_MAX_PACE_SEC - 1, avgHr: null, avgCadence: RUN_MIN_CADENCE_SPM },
    { lap: 3, stepType: 'recover', durationSec: 60, distanceKm: 0.11, paceSec: RUN_MAX_PACE_SEC - 1, avgHr: null, avgCadence: RUN_MIN_CADENCE_SPM - 1 },
  ];
  const rows = formatIntervalLapRows(laps);
  assert.equal(rows[0].lapLabel, 'Lap 1 • Jalan');
  assert.equal(rows[1].lapLabel, 'Lap 2 • Istirahat');
  assert.equal(rows[2].lapLabel, 'Lap 3 • Jalan');
});
