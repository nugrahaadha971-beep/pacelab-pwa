import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcDailyReadinessV2,
  SLEEP_CONDITION_OPTIONS,
} from '../analytics/engineV2.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { DAY_MS } from '../analytics/workload.ts';
import {
  addCustomSession,
  DEFAULT_SCHEDULE_STATE,
  normalizeScheduleState,
  type PlanSession,
} from './schedule.ts';
import {
  adjustSessionForSleep,
  applySleepAdjustmentToScheduleState,
  isSleepAdjustmentSynced,
  SLEEP_MODERATE_NOTE,
  SLEEP_PENDEK_NOTE,
} from './sleepScheduleAdaptation.ts';

const NOW = Date.UTC(2026, 11, 14, 7, 0, 0);
const TODAY_ISO = '2026-12-14';

const PROFILE: UserProfile = {
  id: 'default',
  age: 34,
  restingHr: 58,
  maxHr: 186,
  targetDistance: '5K',
  targetRaceDate: NOW + 35 * DAY_MS,
  targetTimeSec: 1800,
};

const WORKOUTS: Workout[] = [
  {
    date: NOW - 3 * DAY_MS,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 4,
    durationSec: 2000,
    avgPaceSecPerKm: 500,
    avgHr: 140,
    maxHr: 152,
    avgCadence: 162,
    elevationGain: 12,
    rpe: 4,
    laps: [],
  },
];

describe('Opsi & Kesiapan Tidur tanpa kata shift', () => {
  it('SLEEP_CONDITION_OPTIONS dan calcDailyReadinessV2 tidak mengandung kata shift', () => {
    for (const opt of SLEEP_CONDITION_OPTIONS) {
      assert.equal(/shift/i.test(opt.label), false);
      assert.equal(/shift/i.test(opt.shortLabel), false);
      assert.equal(/shift/i.test(opt.detail), false);
    }
    const pendekOpt = SLEEP_CONDITION_OPTIONS.find((o) => o.id === 'pendek');
    assert.equal(pendekOpt?.label, 'Pendek (<5 jam)');

    const readiness = calcDailyReadinessV2({
      dateIso: TODAY_ISO,
      sleepCondition: 'pendek',
      workouts: WORKOUTS,
      todaySession: {
        date: TODAY_ISO,
        kind: 'speed',
        name: 'Interval 6×400m',
        zone: 'interval',
        status: 'upcoming',
      },
      profile: PROFILE,
      now: NOW,
    });
    assert.ok(readiness.downgradeReasons.every((r) => !/shift/i.test(r)));
  });
});

describe('adjustSessionForSleep & blok Garmin', () => {
  it('Kurang (5–6 jam) pada sesi Interval 6× mengurangi repetisi ke 4×, volume -20%, dan HR maks -5 bpm', () => {
    const intervalSession: PlanSession = {
      id: 'int-1',
      weekNo: 2,
      phase: 'build',
      kind: 'speed',
      name: 'Quality 20%: 6×(2m Lari / 2m Jalan)',
      date: TODAY_ISO,
      baseDate: TODAY_ISO,
      distanceKm: 5.0,
      durationMin: 40,
      zone: 'interval',
      hr: [155, 170],
      steps: ['10 menit warmup', '6× [2m cepat + 2m jalan]'],
      structuredSteps: [
        {
          id: 'w',
          type: 'step',
          kind: 'warmup',
          durationType: 'time',
          durationValue: 600,
          targetType: 'hr_zone',
          hrZone: 2,
        },
        {
          id: 'rep',
          type: 'repeat',
          count: 6,
          steps: [
            {
              id: 'r1',
              type: 'step',
              kind: 'run',
              durationType: 'time',
              durationValue: 120,
              targetType: 'custom_hr',
              hrRange: [155, 170],
            },
            {
              id: 'rec1',
              type: 'step',
              kind: 'recover',
              durationType: 'time',
              durationValue: 120,
              targetType: 'hr_zone',
              hrZone: 1,
            },
          ],
        },
      ],
    };

    const res = adjustSessionForSleep({
      session: intervalSession,
      sleepCondition: 'kurang',
      profile: PROFILE,
      workouts: WORKOUTS,
    });

    assert.equal(res.mode, 'moderate_cut');
    assert.equal(res.noteText, SLEEP_MODERATE_NOTE);
    assert.equal(res.session.distanceKm, 4.0);
    assert.equal(res.session.durationMin, 32);
    assert.deepEqual(res.session.hr, [155, 165]);
    assert.ok(res.session.name.includes('4×'));
    const repBlock = res.session.structuredSteps?.find((b) => b.type === 'repeat');
    assert.ok(repBlock && repBlock.type === 'repeat');
    assert.equal(repBlock.count, 4);
    assert.deepEqual(repBlock.steps[0].hrRange, [155, 165]);
  });

  it('Pendek (<5 jam) mengalihkan sesi menjadi Recovery Walk / Jog Ringan Z1 (maks 20 mnt, 1.8–2.0 km, 125–138 bpm, tanpa interval)', () => {
    const tempoSession: PlanSession = {
      id: 'tmp-1',
      weekNo: 3,
      phase: 'build',
      kind: 'speed',
      name: 'Tempo 35 Menit',
      date: TODAY_ISO,
      baseDate: TODAY_ISO,
      distanceKm: 5.5,
      durationMin: 35,
      zone: 'interval',
      hr: [158, 172],
      steps: ['Tempo'],
      structuredSteps: [
        {
          id: 'rep',
          type: 'repeat',
          count: 5,
          steps: [
            {
              id: 'r1',
              type: 'step',
              kind: 'run',
              durationType: 'time',
              durationValue: 180,
              targetType: 'custom_hr',
              hrRange: [158, 172],
            },
          ],
        },
      ],
    };

    const res = adjustSessionForSleep({
      session: tempoSession,
      sleepCondition: 'pendek',
      profile: PROFILE,
      workouts: WORKOUTS,
    });

    assert.equal(res.mode, 'recovery_z1');
    assert.equal(res.noteText, SLEEP_PENDEK_NOTE);
    assert.equal(res.session.kind, 'recovery');
    assert.equal(res.session.zone, 'easy');
    assert.ok((res.session.durationMin ?? 99) <= 20);
    assert.ok((res.session.distanceKm ?? 0) >= 1.8 && (res.session.distanceKm ?? 0) <= 2.0);
    assert.deepEqual(res.session.hr, [125, 138]);
    assert.ok(res.session.structuredSteps && res.session.structuredSteps.every((b) => b.type !== 'repeat'));
  });
});

describe('applySleepAdjustmentToScheduleState non-compounding & pemulihan 100%', () => {
  it('tidak menumpuk pengurangan saat pindah Kurang → Pendek → Kurang dan memulihkan 100% saat Cukup', () => {
    const initialState = addCustomSession(DEFAULT_SCHEDULE_STATE, {
      id: 'custom-today',
      date: TODAY_ISO,
      kind: 'long',
      name: 'Long Run Santai',
      distanceKm: 10.0,
      durationMin: 70,
      hr: [130, 148],
    });
    const orig = initialState.customSessions![0];

    const stepKurang1 = applySleepAdjustmentToScheduleState({
      state: initialState,
      todayIso: TODAY_ISO,
      sleepCondition: 'kurang',
      todaySession: orig,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepKurang1.changed, true);
    assert.equal(stepKurang1.adjustedSession?.distanceKm, 8.0);
    assert.equal(stepKurang1.adjustedSession?.durationMin, 56);
    assert.deepEqual(stepKurang1.adjustedSession?.hr, [130, 143]);
    assert.equal(
      isSleepAdjustmentSynced(stepKurang1.state, TODAY_ISO, 'kurang', stepKurang1.adjustedSession),
      true,
    );

    // Pindah ke Pendek
    const stepPendek = applySleepAdjustmentToScheduleState({
      state: stepKurang1.state,
      todayIso: TODAY_ISO,
      sleepCondition: 'pendek',
      todaySession: stepKurang1.adjustedSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepPendek.adjustedSession?.kind, 'recovery');
    assert.equal(stepPendek.adjustedSession?.durationMin, 20);
    assert.deepEqual(stepPendek.adjustedSession?.hr, [125, 138]);

    // Kembali ke Kurang lagi: harus dihitung dari baseline 10 km / 70 mnt, BUKAN bertumpuk
    const stepKurang2 = applySleepAdjustmentToScheduleState({
      state: stepPendek.state,
      todayIso: TODAY_ISO,
      sleepCondition: 'kurang',
      todaySession: stepPendek.adjustedSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepKurang2.adjustedSession?.distanceKm, 8.0);
    assert.equal(stepKurang2.adjustedSession?.durationMin, 56);
    assert.deepEqual(stepKurang2.adjustedSession?.hr, [130, 143]);

    // Round-trip JSON + normalizeScheduleState mempertahankan sleepBaselines
    const normalized = normalizeScheduleState(JSON.parse(JSON.stringify(stepKurang2.state)));
    assert.ok(normalized?.sleepBaselines?.[TODAY_ISO]);

    // Kembali ke Cukup (≥6.5 jam): memulihkan 100% rencana asli
    const stepCukup = applySleepAdjustmentToScheduleState({
      state: normalized!,
      todayIso: TODAY_ISO,
      sleepCondition: 'cukup',
      todaySession: stepKurang2.adjustedSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepCukup.changed, true);
    assert.equal(stepCukup.state.sleepBaselines, undefined);
    const restored = stepCukup.state.customSessions?.find((s) => s.id === orig.id);
    assert.equal(restored?.kind, 'long');
    assert.equal(restored?.name, 'Long Run Santai');
    assert.equal(restored?.distanceKm, 10.0);
    assert.equal(restored?.durationMin, 70);
    assert.deepEqual(restored?.hr, [130, 148]);
  });

  it('mendukung sesi kalender dasar (base session) lalu memulihkannya penuh saat kembali ke Cukup', () => {
    const baseSession: PlanSession = {
      id: 'b1-0',
      weekNo: 1,
      phase: 'base',
      kind: 'recovery',
      name: 'Easy Run',
      steps: [],
      date: TODAY_ISO,
      baseDate: TODAY_ISO,
      distanceKm: 5.0,
      durationMin: 35,
      zone: 'easy',
      hr: [128, 146],
    };

    const stepKurang = applySleepAdjustmentToScheduleState({
      state: DEFAULT_SCHEDULE_STATE,
      todayIso: TODAY_ISO,
      sleepCondition: 'kurang',
      todaySession: baseSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.ok(stepKurang.state.deletedIds?.includes('b1-0'));
    assert.equal(stepKurang.state.customSessions?.length, 1);
    assert.equal(stepKurang.state.customSessions?.[0].distanceKm, 4.0);
    assert.equal(stepKurang.state.customSessions?.[0].durationMin, 28);
    assert.deepEqual(stepKurang.state.customSessions?.[0].hr, [128, 141]);

    const stepCukup = applySleepAdjustmentToScheduleState({
      state: stepKurang.state,
      todayIso: TODAY_ISO,
      sleepCondition: 'cukup',
      todaySession: stepKurang.adjustedSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepCukup.state.deletedIds, undefined);
    assert.equal(stepCukup.state.customSessions, undefined);
    assert.equal(stepCukup.state.sleepBaselines, undefined);
  });
});
