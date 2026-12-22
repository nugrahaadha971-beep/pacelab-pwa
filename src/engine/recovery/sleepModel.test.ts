import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSleepEntryFromCondition,
  buildSleepEntryFromHistory,
  buildSleepEntryFromScore,
  canonicalToSleepCondition,
  canonicalToSleepStatus,
  resolveCanonicalSleepEntry,
  sleepConditionToCanonical,
  sleepScoreToCanonical,
  sleepStatusToCanonical,
} from './sleepModel.ts';
import { computeSleepDebtStatus } from './sleepDebt.ts';
import { calcDailyReadinessV2 } from './readiness.ts';
import { calcZoneWeightedTrimpV2 } from '../analytics/workloadV2.ts';
import { ZONE_LABEL } from '../core/hrZones.ts';
import { evaluateAdaptation, evaluateReadiness } from '../../plans/adaptiveEngine.ts';
import type { WorkloadMetricsV2 } from '../analytics/workloadTypes.ts';

function mkWorkload(overrides: Partial<WorkloadMetricsV2> = {}): WorkloadMetricsV2 {
  return {
    ewmaAcute: 45,
    ewmaChronic: 40,
    ewmaAcwr: 1.12,
    status: 'sweet_spot',
    zone: 'sweet_spot',
    zoneLabel: 'Optimal (0,8–1,3)',
    historyDays: 28,
    totalTrimp7d: 250,
    totalTrimp28d: 1000,
    ewmaSeries: [],
    efRecent: null,
    efPrior: null,
    efChangePct: null,
    efImproving: false,
    efSeries: [],
    latestDecouplingPct: null,
    avgDecouplingPct: null,
    decouplingSampleCount: 0,
    hasEnduranceLongRunLowDecoupling: false,
    ...overrides,
  };
}

describe('Fase 3–4: Unifikasi model tidur kanonis & 6 penyelarasan angka', () => {
  it('mengonversi 3 representasi tidur secara konsisten dengan null === unknown', () => {
    assert.equal(sleepConditionToCanonical('cukup'), 'adequate');
    assert.equal(sleepConditionToCanonical('kurang'), 'low');
    assert.equal(sleepConditionToCanonical('pendek'), 'short');
    assert.equal(sleepConditionToCanonical(null), 'unknown');

    assert.equal(sleepStatusToCanonical('adequate'), 'adequate');
    assert.equal(sleepStatusToCanonical('kurang'), 'low');
    assert.equal(sleepStatusToCanonical('short'), 'short');
    assert.equal(sleepStatusToCanonical(undefined), 'unknown');

    assert.equal(sleepScoreToCanonical(59), 'short');
    assert.equal(sleepScoreToCanonical(60), 'low');
    assert.equal(sleepScoreToCanonical(74), 'low');
    assert.equal(sleepScoreToCanonical(75), 'adequate');
    assert.equal(sleepScoreToCanonical(88), 'adequate');
    assert.equal(sleepScoreToCanonical(null), 'unknown');
    assert.equal(sleepScoreToCanonical(Number.NaN), 'unknown');

    assert.equal(canonicalToSleepCondition('unknown'), null);
    assert.equal(canonicalToSleepStatus('unknown'), null);
  });

  it('menyelesaikan konflik lintas 3 sumber: timestamp terbaru menang, lalu sleepScores > daily_sleep_v2 > sleepHistory', () => {
    const d = '2026-12-22';
    const hist = buildSleepEntryFromHistory(d, 'short');
    const daily = buildSleepEntryFromCondition(d, 'kurang');
    const score = buildSleepEntryFromScore(d, 85);

    assert.equal(resolveCanonicalSleepEntry(d, [hist, daily, score]).source, 'sleepScores');
    assert.equal(resolveCanonicalSleepEntry(d, [hist, daily]).source, 'daily_sleep_v2');
    assert.equal(resolveCanonicalSleepEntry(d, [hist]).source, 'sleepHistory');
    assert.deepEqual(resolveCanonicalSleepEntry(d, [null, undefined]), {
      date: d,
      status: 'unknown',
      score: null,
      source: 'none',
    });

    const olderScore = buildSleepEntryFromScore(d, 85, 1000);
    const newerHist = buildSleepEntryFromHistory(d, 'short', 2000);
    const picked = resolveCanonicalSleepEntry(d, [olderScore, newerHist]);
    assert.equal(picked.source, 'sleepHistory');
    assert.equal(picked.status, 'short');
  });

  it('computeSleepDebtStatus tidak menghitung status unknown sebagai utang tidur', () => {
    const debt = computeSleepDebtStatus(
      {
        '2026-12-20': 'unknown',
        '2026-12-21': 'low',
        '2026-12-22': 'unknown',
      },
      '2026-12-22',
    );
    assert.equal(debt.lowOrShortLast3Days, 1);
    assert.equal(debt.sleepDebtActive, false);
  });

  it('calcDailyReadinessV2: tidur null -> unknown & ACWR > 1.30 dengan guard kronis >= 30', () => {
    const noSleep = calcDailyReadinessV2({
      dateIso: '2026-12-22',
      sleepCondition: null,
      workloadV2: mkWorkload({ ewmaAcwr: 1.0, ewmaChronic: 40 }),
      workouts: [],
      now: Date.UTC(2026, 11, 22, 8, 0, 0),
    });
    assert.equal(noSleep.effectiveSleepCondition, 'unknown');
    assert.equal(noSleep.sleepStatus, 'unknown');
    assert.equal(noSleep.sleepScore, null);
    assert.equal(noSleep.readinessLabel, 'Cukup Siap');

    // ACWR 1.32 dengan kronis matang (>= 30) memicu downgrade pada sesi kualitas
    const overload = calcDailyReadinessV2({
      dateIso: '2026-12-22',
      sleepCondition: 'cukup',
      workloadV2: mkWorkload({ ewmaAcwr: 1.32, ewmaChronic: 40 }),
      workouts: [],
      todaySession: {
        kind: 'speed',
        zone: 'interval',
        name: 'Interval 5x1K',
        status: 'upcoming',
        date: '2026-12-22',
      },
      now: Date.UTC(2026, 11, 22, 8, 0, 0),
    });
    assert.equal(overload.shouldDowngrade, true);
    assert.ok(overload.downgradeReasons.some((r) => r.includes('1,30')));

    // ACWR 1.45 dengan kronis rendah (< 30) terlindung guard fondasi
    const lowChronic = calcDailyReadinessV2({
      dateIso: '2026-12-22',
      sleepCondition: 'cukup',
      workloadV2: mkWorkload({ ewmaAcwr: 1.45, ewmaChronic: 20 }),
      workouts: [],
      todaySession: {
        kind: 'speed',
        zone: 'interval',
        name: 'Interval 5x1K',
        status: 'upcoming',
        date: '2026-12-22',
      },
      now: Date.UTC(2026, 11, 22, 8, 0, 0),
    });
    assert.equal(lowChronic.shouldDowngrade, false);
  });

  it('adaptiveEngine menghormati guard kronis opsional < 30 TRIMP', () => {
    const lowBase = evaluateAdaptation({
      acwrRatio: 1.5,
      ewmaChronic: 20,
      lastEf: null,
      avgEf14: null,
      lastDriftPct: null,
    });
    assert.equal(lowBase.highLoad, false);

    const matureBase = evaluateAdaptation({
      acwrRatio: 1.35,
      ewmaChronic: 40,
      lastEf: null,
      avgEf14: null,
      lastDriftPct: null,
    });
    assert.equal(matureBase.highLoad, true);

    const readyLow = evaluateReadiness({
      acwrRatio: 1.5,
      ewmaChronic: 15,
      sleepScore: 85,
      lastDriftPct: null,
    });
    assert.equal(readyLow.level, 'prima');
  });

  it('calcZoneWeightedTrimpV2 mendukung sex selaras Banister dengan male default 1.0', () => {
    const w = {
      durationSec: 2400,
      workoutType: 'easy' as const,
      avgHr: 145,
      rpe: 5,
      hrZonePct: [10, 70, 20, 0, 0] as [number, number, number, number, number],
      laps: [],
      intervalLaps: undefined,
    };
    const tDefault = calcZoneWeightedTrimpV2(w, { restingHr: 55, maxHr: 190 });
    const tMale = calcZoneWeightedTrimpV2(w, { restingHr: 55, maxHr: 190, sex: 'male' });
    const tFemale = calcZoneWeightedTrimpV2(w, { restingHr: 55, maxHr: 190, sex: 'female' });
    assert.equal(tDefault, tMale);
    assert.ok(tFemale > tMale);
  });

  it('ZONE_LABEL memakai label sesi tanpa mencampur Z1-Z5', () => {
    assert.equal(ZONE_LABEL.easy, 'Easy Aerobik');
    assert.equal(ZONE_LABEL.interval, 'Interval');
    assert.equal(ZONE_LABEL.test, 'Threshold');
  });
});
