import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcDailyReadinessV2,
  calcWorkloadMetricsV2,
  estimatePlannedSessionTrimpV2,
  projectEwmaAcwr7Days,
  SLEEP_CONDITION_OPTIONS,
} from '../analytics/engineV2.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { DAY_MS } from '../analytics/workload.ts';
import {
  addCustomSession,
  addDays,
  DEFAULT_SCHEDULE_STATE,
  isSessionContentLocked,
  normalizeScheduleState,
  setSleepHistoryEntry,
  unlockSessionContent,
  updateCustomSession,
  type PlanSession,
  type ScheduleState,
} from './schedule.ts';
import {
  calcScheduleAdherence,
  resolveScheduleItems,
  syncMissedSchedules,
} from './scheduleAdherence.ts';
import { summarizeWorkout } from './workoutTypes.ts';
import {
  adjustSessionForSleep,
  applyAdaptiveSleepSchedule,
  applySleepAdjustmentToScheduleState,
  buildSessionVariant,
  computeSleepDebtStatus,
  decideSleepAdaptationMode,
  evaluateDualGuardAcwr,
  evaluateKeySessionCompliance14d,
  evaluateTargetRecalibration,
  findKeySessionSwapSlot,
  findRevertibleAdaptations,
  inspectAdaptiveSleepContext,
  isSessionProtectedFromSleepAdaptation,
  isSleepAdjustmentSynced,
  projectAcwrForAdaptiveMode,
  resolveAdaptationHrZones,
  resolveAdaptationTargetDate,
  revertSingleSessionSleepAdaptation,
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
  it('Kurang (5–6 jam) pada sesi Interval 6× diturunkan menjadi Easy Run Z2 dinamis tanpa blok repeat dan menjaga pemanasan aman', () => {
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

    const hz = resolveAdaptationHrZones(PROFILE, WORKOUTS);
    const res = adjustSessionForSleep({
      session: intervalSession,
      sleepCondition: 'kurang',
      profile: PROFILE,
      workouts: WORKOUTS,
    });

    assert.equal(res.mode, 'moderate_cut');
    assert.equal(res.noteText, SLEEP_MODERATE_NOTE);
    assert.equal(res.session.kind, 'recovery');
    assert.equal(res.session.zone, 'easy');
    // 40 mnt × 0.75 (ADAPTATION_DURATION_RATIOS.hard.moderate) = 30 mnt, tanpa repeat block
    assert.equal(res.session.durationMin, 30);
    assert.deepEqual(res.session.hr, hz.z2Range);
    assert.match(res.session.name, /Easy Run Z2/i);
    assert.ok(res.session.structuredSteps && res.session.structuredSteps.every((b) => b.type !== 'repeat'));
    const warmup = res.session.structuredSteps?.find((b) => b.type === 'step' && b.kind === 'warmup');
    assert.ok(warmup && warmup.type === 'step');
    assert.ok(warmup.durationValue !== undefined, 'warmup.durationValue harus terdefinisi');
    assert.ok(warmup.durationValue >= 300);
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

    const hz = resolveAdaptationHrZones(PROFILE, WORKOUTS);
    assert.equal(res.mode, 'recovery_z1');
    assert.equal(res.noteText, SLEEP_PENDEK_NOTE);
    assert.equal(res.session.kind, 'recovery');
    assert.equal(res.session.zone, 'easy');
    assert.ok((res.session.durationMin ?? 99) <= 20);
    // BH-04: 20 mnt di pace midpoint 705 s/km = 1.7 km (sinkron dengan blok)
    assert.equal(res.session.distanceKm, 1.7);
    assert.deepEqual(res.session.hr, hz.z1Range);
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
    const hz = resolveAdaptationHrZones(PROFILE, WORKOUTS);
    assert.equal(stepKurang1.changed, true);
    assert.equal(stepKurang1.adjustedSession?.durationMin, 55);
    assert.equal(stepKurang1.adjustedSession?.distanceKm, 7.9);
    assert.deepEqual(stepKurang1.adjustedSession?.hr, hz.z1z2Range);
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
    assert.deepEqual(stepPendek.adjustedSession?.hr, hz.z1Range);

    // Kembali ke Kurang lagi: harus dihitung dari baseline 10 km / 70 mnt, BUKAN bertumpuk
    const stepKurang2 = applySleepAdjustmentToScheduleState({
      state: stepPendek.state,
      todayIso: TODAY_ISO,
      sleepCondition: 'kurang',
      todaySession: stepPendek.adjustedSession,
      profile: PROFILE,
      workouts: WORKOUTS,
    });
    assert.equal(stepKurang2.adjustedSession?.durationMin, 55);
    assert.equal(stepKurang2.adjustedSession?.distanceKm, 7.9);
    assert.deepEqual(stepKurang2.adjustedSession?.hr, hz.z1z2Range);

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
    const hz = resolveAdaptationHrZones(PROFILE, WORKOUTS);
    assert.ok(stepKurang.state.deletedIds?.includes('b1-0'));
    assert.equal(stepKurang.state.customSessions?.length, 1);
    assert.equal(stepKurang.state.customSessions?.[0].durationMin, 31);
    assert.equal(stepKurang.state.customSessions?.[0].distanceKm, 4.4);
    assert.deepEqual(stepKurang.state.customSessions?.[0].hr, hz.z1z2Range);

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

// ───────────────────────── Skema B+C+D Tests ─────────────────────────

function makeSession(overrides: Partial<PlanSession> & { id: string; date: string }): PlanSession {
  return {
    weekNo: 1,
    phase: 'build',
    kind: 'recovery',
    name: 'Easy Run',
    steps: ['30 menit lari santai'],
    baseDate: overrides.date,
    distanceKm: 4.0,
    durationMin: 30,
    zone: 'easy',
    hr: [128, 144],
    ...overrides,
  };
}

describe('Skema B+C+D: Target Date, Guard Anti-Konflik, & Keep-Up', () => {
  it('resolveAdaptationTargetDate memilih todayIso jika ada sesi aktif, atau melompat ke sesi berikutnya jika completed/rest/kosong', () => {
    const activeToday = makeSession({ id: 's1', date: TODAY_ISO, kind: 'speed', name: 'Tempo 30m' });
    const tomorrow = makeSession({ id: 's2', date: addDays(TODAY_ISO, 1), kind: 'recovery' });
    assert.equal(resolveAdaptationTargetDate(TODAY_ISO, [activeToday, tomorrow]), TODAY_ISO);

    const completedToday = { ...activeToday, status: 'completed' as const };
    assert.equal(
      resolveAdaptationTargetDate(TODAY_ISO, [completedToday, tomorrow]),
      addDays(TODAY_ISO, 1),
    );

    const restToday = makeSession({ id: 'r0', date: TODAY_ISO, kind: 'rest', name: 'Istirahat', durationMin: 0, distanceKm: 0 });
    assert.equal(
      resolveAdaptationTargetDate(TODAY_ISO, [restToday, tomorrow]),
      addDays(TODAY_ISO, 1),
    );

    assert.equal(resolveAdaptationTargetDate(TODAY_ISO, [tomorrow]), addDays(TODAY_ISO, 1));
    assert.equal(resolveAdaptationTargetDate(TODAY_ISO, [completedToday]), null);
  });

  it('guard absolut melompati sesi completed, workout-linked, manualLocked, dan race (race warning only)', () => {
    const completed = makeSession({ id: 'c1', date: TODAY_ISO, status: 'completed' });
    assert.equal(isSessionProtectedFromSleepAdaptation(completed, []), true);

    const linkedSession = makeSession({ id: 'l1', date: addDays(TODAY_ISO, 1) });
    const linkedWorkout: Workout = {
      ...WORKOUTS[0],
      id: 999,
      date: NOW + DAY_MS,
      linkedScheduleId: 'l1',
    };
    assert.equal(isSessionProtectedFromSleepAdaptation(linkedSession, [linkedWorkout]), true);

    const locked = makeSession({ id: 'm1', date: TODAY_ISO, manualLocked: true });
    assert.equal(isSessionProtectedFromSleepAdaptation(locked, []), true);

    const lockedRes = applyAdaptiveSleepSchedule({
      state: { ...DEFAULT_SCHEDULE_STATE, customSessions: [locked] },
      resolvedItems: [locked],
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(lockedRes.blockedByGuard, 'manual_locked');
    assert.equal(lockedRes.state.customSessions?.[0].kind, 'recovery');

    const raceSession = makeSession({
      id: 'race',
      date: TODAY_ISO,
      kind: 'race',
      phase: 'race',
      name: '5K Hari Lomba',
    });
    const raceRes = applyAdaptiveSleepSchedule({
      state: DEFAULT_SCHEDULE_STATE,
      resolvedItems: [raceSession],
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(raceRes.blockedByGuard, 'race');
    assert.equal(raceRes.mode, 'normal');
    assert.ok(raceRes.reason?.includes('Hari Lomba'));
  });

  it('reversibility adequate -> short -> adequate mengembalikan originalSnapshot tanpa double-cut', () => {
    const easyWithStrides = makeSession({
      id: 'custom-easy-strides',
      date: TODAY_ISO,
      kind: 'recovery',
      name: 'Easy Run + Strides',
      distanceKm: 5.0,
      durationMin: 35,
      hr: [128, 145],
      steps: ['25 menit lari santai', '4 × 20 dtk strides rileks'],
    });
    let st = addCustomSession(DEFAULT_SCHEDULE_STATE, {
      id: easyWithStrides.id,
      date: easyWithStrides.date,
      kind: easyWithStrides.kind,
      name: easyWithStrides.name,
      distanceKm: easyWithStrides.distanceKm,
      durationMin: easyWithStrides.durationMin,
      hr: easyWithStrides.hr,
      steps: easyWithStrides.steps,
    });

    const stepShort = applyAdaptiveSleepSchedule({
      state: st,
      resolvedItems: st.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(stepShort.changed, true);
    assert.equal(stepShort.mode, 'light');
    assert.ok((stepShort.adaptedSession?.durationMin ?? 0) >= 15);
    assert.ok(!/stride/i.test(stepShort.adaptedSession?.name ?? ''));
    assert.ok(stepShort.adaptedSession?.steps.every((line) => !/stride/i.test(line)));

    // Kembali ke adequate memulihkan 100% rencana asli
    const stepAdequate = applyAdaptiveSleepSchedule({
      state: stepShort.state,
      resolvedItems: stepShort.state.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(stepAdequate.changed, true);
    assert.equal(stepAdequate.mode, 'normal');
    const restored = stepAdequate.state.customSessions?.[0];
    assert.equal(restored?.name, 'Easy Run + Strides');
    assert.equal(restored?.durationMin, 35);
    assert.equal(restored?.distanceKm, 5.0);
    assert.equal(restored?.sleepAdaptation, undefined);
  });
});

describe('Skema B+C+D: Dual-Guard ACWR, Sleep Debt & Proyeksi Real-Time', () => {
  it('Dual-Guard ACWR: peakAcwr > 1.5 dengan ewmaChronic < 30 & ramp <= 15% memicu cautionLowBaseline dan tidak memaksa rest', () => {
    const dgCaution = evaluateDualGuardAcwr({
      peakAcwr: 1.68,
      ewmaChronic: 18,
      weeklyRampPct: 10,
    });
    assert.equal(dgCaution.cautionLowBaseline, true);
    assert.equal(dgCaution.isRealOverload, false);

    const speedSession = makeSession({
      id: 'spd-caution',
      date: TODAY_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Interval 5×600m',
      durationMin: 40,
      distanceKm: 6.5,
    });
    const decision = decideSleepAdaptationMode({
      sleepStatus: 'short',
      targetSession: speedSession,
      sleepDebt: { lowOrShortLast3Days: 1, shortLast7Days: 1, sleepDebtActive: false, chronicShortSleep: false },
      dualGuard: dgCaution,
    });
    assert.equal(decision.mode, 'light');

    // Jika ewmaChronic >= 30, isRealOverload = true; namun eskalasi bertahap tetap menyarankan light terlebih dulu bila ACWR <= 1.60, tidur adequate, atau sesi recovery
    const dgChronic = evaluateDualGuardAcwr({ peakAcwr: 1.62, ewmaChronic: 35, weeklyRampPct: 5 });
    assert.equal(dgChronic.isRealOverload, true);
    assert.equal(dgChronic.cautionLowBaseline, false);

    // Saat tidur adequate pada sesi speed dengan isRealOverload, tidak memaksa rest secara agresif -> pilih light
    const decAdequate = decideSleepAdaptationMode({
      sleepStatus: 'adequate',
      targetSession: speedSession,
      sleepDebt: { lowOrShortLast3Days: 0, shortLast7Days: 0, sleepDebtActive: false, chronicShortSleep: false },
      dualGuard: dgChronic,
    });
    assert.equal(decAdequate.mode, 'light');

    // Saat sesi berupa recovery dengan isRealOverload (selama tidak short+debt), tidak memaksa rest -> pilih light
    const recoverySession = makeSession({
      id: 'rec-caution',
      date: TODAY_ISO,
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy Run 30m',
      durationMin: 30,
      distanceKm: 4.5,
    });
    const decRecovery = decideSleepAdaptationMode({
      sleepStatus: 'low',
      targetSession: recoverySession,
      sleepDebt: { lowOrShortLast3Days: 1, shortLast7Days: 0, sleepDebtActive: false, chronicShortSleep: false },
      dualGuard: dgChronic,
    });
    assert.equal(decRecovery.mode, 'light');

    // Saat ACWR 1.30–1.60 dengan ewmaChronic >= 30 dan tidur low, eskalasi bertahap ke light dulu
    const dgMidOverload = evaluateDualGuardAcwr({ peakAcwr: 1.56, ewmaChronic: 35, weeklyRampPct: 12 });
    assert.equal(dgMidOverload.isRealOverload, true);
    assert.equal(
      decideSleepAdaptationMode({
        sleepStatus: 'low',
        targetSession: speedSession,
        sleepDebt: { lowOrShortLast3Days: 1, shortLast7Days: 0, sleepDebtActive: false, chronicShortSleep: false },
        dualGuard: dgMidOverload,
      }).mode,
      'light',
    );

    // Saat ewmaChronic < 30 dan weeklyRampPct > 15%, isRealOverload harus false (cautionLowBaseline = true)
    const dgRampLowChronic = evaluateDualGuardAcwr({ peakAcwr: 1.58, ewmaChronic: 20, weeklyRampPct: 22 });
    assert.equal(dgRampLowChronic.isRealOverload, false);
    assert.equal(dgRampLowChronic.cautionLowBaseline, true);
    assert.equal(
      decideSleepAdaptationMode({
        sleepStatus: 'low',
        targetSession: speedSession,
        sleepDebt: { lowOrShortLast3Days: 1, shortLast7Days: 0, sleepDebtActive: false, chronicShortSleep: false },
        dualGuard: dgRampLowChronic,
      }).mode,
      'light',
    );
  });

  it('sleepDebtActive (>=2 hari low/short dalam 3 hari) dan chronicShortSleep (>=3 hari short dalam 7 hari)', () => {
    let st = DEFAULT_SCHEDULE_STATE;
    st = setSleepHistoryEntry(st, addDays(TODAY_ISO, -2), 'low');
    st = setSleepHistoryEntry(st, addDays(TODAY_ISO, -1), 'short');
    const debt2 = computeSleepDebtStatus(st.sleepHistory, TODAY_ISO, 'adequate');
    assert.equal(debt2.lowOrShortLast3Days, 2);
    assert.equal(debt2.sleepDebtActive, true);
    assert.equal(debt2.chronicShortSleep, false);

    st = setSleepHistoryEntry(st, addDays(TODAY_ISO, -5), 'short');
    st = setSleepHistoryEntry(st, addDays(TODAY_ISO, -3), 'short');
    const debtChronic = computeSleepDebtStatus(st.sleepHistory, TODAY_ISO, 'short');
    assert.equal(debtChronic.shortLast7Days, 4);
    assert.equal(debtChronic.chronicShortSleep, true);
  });

  it('mode rest menyetel TRIMP=0, memotong proyeksi ACWR 7 hari real-time, dan tidak dihitung missed', () => {
    const historyWorkouts: Workout[] = Array.from({ length: 14 }, (_, idx) => ({
      date: NOW - (14 - idx) * DAY_MS,
      source: 'fit',
      workoutType: idx % 3 === 0 ? 'tempo' : 'easy',
      distanceKm: 6,
      durationSec: 2200,
      avgPaceSecPerKm: 365,
      avgHr: 150,
      maxHr: 168,
      avgCadence: 168,
      elevationGain: 15,
      rpe: 6,
      laps: [],
    }));

    const hrZones = resolveAdaptationHrZones(PROFILE, historyWorkouts);
    const todaySpeed = makeSession({
      id: 'spd-today',
      date: TODAY_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Tempo 45 Menit',
      durationMin: 45,
      distanceKm: 7.5,
      hr: [158, 172],
    });
    const restVariant = buildSessionVariant({
      original: todaySpeed,
      mode: 'rest',
      hrZones,
    });
    assert.equal(restVariant.kind, 'rest');
    assert.equal(restVariant.name, 'Rest (Istirahat)');
    assert.equal(restVariant.durationMin, 0);
    assert.equal(restVariant.distanceKm, 0);
    assert.deepEqual(restVariant.structuredSteps, []);
    assert.equal(
      estimatePlannedSessionTrimpV2(restVariant, { restingHr: 58, maxHr: 186 }),
      0,
    );

    const projBefore = projectEwmaAcwr7Days({
      sessions: [todaySpeed],
      workouts: historyWorkouts,
      profile: PROFILE,
      todayIso: TODAY_ISO,
      now: NOW,
    });
    const projAfter = projectEwmaAcwr7Days({
      sessions: [restVariant],
      workouts: historyWorkouts,
      profile: PROFILE,
      todayIso: TODAY_ISO,
      now: NOW,
    });
    assert.ok(projBefore && projAfter);
    assert.ok(projAfter.projectedEndAcwr < projBefore.projectedEndAcwr);

    // Pastikan sesi rest tidak pernah ditandai missed dan tidak masuk pembilang kepatuhan
    const pastRest = { ...restVariant, date: addDays(TODAY_ISO, -1) };
    const synced = syncMissedSchedules([pastRest], TODAY_ISO, [], {});
    assert.equal(synced[0].status, 'upcoming');
    const adherence = calcScheduleAdherence(synced, { todayIso: TODAY_ISO });
    assert.equal(adherence.missedCount, 0);
    assert.equal(adherence.totalProgramSessions, 0);
  });
});

describe('Skema B+C+D: Swap Sesi Kunci (+1..+3, >=48j, <=H-4, Anti-Overload) & Rekalibrasi', () => {
  const LIGHT_HISTORY: Workout[] = Array.from({ length: 12 }, (_, idx) => ({
    date: NOW - (12 - idx) * DAY_MS,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: 140,
    maxHr: 155,
    avgCadence: 165,
    elevationGain: 10,
    rpe: 4,
    laps: [],
  }));

  it('memindahkan sesi Speed ke slot recovery aman (+1..+3 hari, >=48j dari sesi keras lain) dan mengembalikan partner saat Urungkan', () => {
    const sSpeedToday = makeSession({
      id: 'spd-tue',
      date: TODAY_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Interval 5×600m',
      durationMin: 36,
      distanceKm: 5.5,
      hr: [158, 172],
    });
    const sEasyWed = makeSession({
      id: 'rec-wed',
      date: addDays(TODAY_ISO, 1),
      kind: 'recovery',
      name: 'Easy Run 4km',
      durationMin: 28,
      distanceKm: 4.0,
    });
    const sLongSun = makeSession({
      id: 'lng-sun',
      date: addDays(TODAY_ISO, 5),
      kind: 'long',
      name: 'Long Run',
      durationMin: 60,
      distanceKm: 9.0,
    });

    const initialState: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customSessions: [sSpeedToday, sEasyWed, sLongSun],
    };

    const res = applyAdaptiveSleepSchedule({
      state: initialState,
      resolvedItems: initialState.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY,
      raceIso: addDays(TODAY_ISO, 30),
      now: NOW,
    });

    assert.equal(res.changed, true);
    assert.equal(res.mode, 'rest');
    assert.equal(res.swappedWithDate, addDays(TODAY_ISO, 1));
    const todayUpdated = res.state.customSessions?.find((s) => s.date === TODAY_ISO);
    const wedUpdated = res.state.customSessions?.find((s) => s.date === addDays(TODAY_ISO, 1));
    assert.equal(todayUpdated?.kind, 'rest');
    assert.equal(wedUpdated?.kind, 'speed');
    assert.equal(wedUpdated?.name, 'Interval 5×600m');
    assert.equal(res.state.customSessions?.length, 3); // tidak menumpuk 2 sesi di 1 hari

    // Urungkan (undo) memulihkan sesi hari ini & partner swap
    const undoRes = applyAdaptiveSleepSchedule({
      state: res.state,
      resolvedItems: res.state.customSessions!,
      todayIso: TODAY_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY,
      raceIso: addDays(TODAY_ISO, 30),
      now: NOW,
    });
    assert.equal(undoRes.changed, true);
    const restoredToday = undoRes.state.customSessions?.find((s) => s.date === TODAY_ISO);
    const restoredWed = undoRes.state.customSessions?.find((s) => s.date === addDays(TODAY_ISO, 1));
    assert.equal(restoredToday?.kind, 'speed');
    assert.equal(restoredWed?.kind, 'recovery');
    assert.equal(restoredToday?.sleepAdaptation, undefined);
    assert.equal(restoredWed?.sleepAdaptation, undefined);
  });

  it('menghormati aturan >=48j dan hard stop <= H-4 sebelum lomba serta anti-overload pasca-swap', () => {
    const hrZones = resolveAdaptationHrZones(PROFILE, LIGHT_HISTORY);
    const sSpeedToday = makeSession({
      id: 'spd-0',
      date: TODAY_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Tempo 35m',
      durationMin: 35,
      distanceKm: 5.5,
    });
    const sRec1 = makeSession({ id: 'rec-1', date: addDays(TODAY_ISO, 1), kind: 'recovery' });
    const sLong2 = makeSession({ id: 'lng-2', date: addDays(TODAY_ISO, 2), kind: 'long', durationMin: 60 });
    const sRec3 = makeSession({ id: 'rec-3', date: addDays(TODAY_ISO, 3), kind: 'recovery' });

    // Slot +1 (bersebelahan Long +2) dan +3 (bersebelahan Long +2) berjarak < 48j dari Long +2 -> semua ditolak!
    const blocked48h = findKeySessionSwapSlot({
      targetSession: sSpeedToday,
      allSessions: [sSpeedToday, sRec1, sLong2, sRec3],
      workouts: LIGHT_HISTORY,
      profile: PROFILE,
      todayIso: TODAY_ISO,
      raceIso: addDays(TODAY_ISO, 25),
      hrZones,
      now: NOW,
    });
    assert.equal(blocked48h, null);

    // Hard stop <= H-4 sebelum lomba (lomba pada +5 hari -> +1 berjarak H-4 -> ditolak)
    const blockedRaceH4 = findKeySessionSwapSlot({
      targetSession: sSpeedToday,
      allSessions: [sSpeedToday, sRec1],
      workouts: LIGHT_HISTORY,
      profile: PROFILE,
      todayIso: TODAY_ISO,
      raceIso: addDays(TODAY_ISO, 5),
      hrZones,
      now: NOW,
    });
    assert.equal(blockedRaceH4, null);

    // Easy/recovery tidak memindahkan hutang km ke hari berikutnya
    const sEasyToday = makeSession({ id: 'rec-today', date: TODAY_ISO, kind: 'recovery', durationMin: 30, distanceKm: 4.5 });
    let debtState = setSleepHistoryEntry(DEFAULT_SCHEDULE_STATE, addDays(TODAY_ISO, -1), 'short');
    debtState = { ...debtState, customSessions: [sEasyToday, sRec1] };
    const easyShortRes = applyAdaptiveSleepSchedule({
      state: debtState,
      resolvedItems: debtState.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY,
      now: NOW,
    });
    assert.equal(easyShortRes.mode, 'rest');
    const nextDayAfterEasy = easyShortRes.state.customSessions?.find((s) => s.date === addDays(TODAY_ISO, 1));
    assert.equal(nextDayAfterEasy?.distanceKm, 4.0); // tidak ditambah hutang km
    assert.equal(nextDayAfterEasy?.durationMin, 30);
  });

  it('trigger rekalibrasi aktif jika chronicShortSleep atau kepatuhan sesi kunci 14h < 70%, kecuali <=14 hari jelang lomba', () => {
    const key1Done = makeSession({ id: 'k1', date: addDays(TODAY_ISO, -10), kind: 'speed', status: 'completed' });
    const key2Missed = makeSession({ id: 'k2', date: addDays(TODAY_ISO, -7), kind: 'long', status: 'missed' });
    const key3Cancelled = makeSession({
      id: 'k3',
      date: addDays(TODAY_ISO, -3),
      kind: 'rest',
      durationMin: 0,
      distanceKm: 0,
      sleepAdaptation: {
        mode: 'rest',
        reason: 'Tidur pendek',
        source: 'auto',
        appliedForDate: addDays(TODAY_ISO, -3),
        originalSnapshot: makeSession({ id: 'k3', date: addDays(TODAY_ISO, -3), kind: 'speed', durationMin: 35 }),
      },
    });

    const compliance = evaluateKeySessionCompliance14d([key1Done, key2Missed, key3Cancelled], TODAY_ISO);
    assert.equal(compliance.totalKeySessions, 3);
    assert.equal(compliance.completedKeySessions, 1);
    assert.equal(compliance.compliancePct, 33);
    assert.equal(compliance.belowThreshold, true);

    const recalFar = evaluateTargetRecalibration({
      sessions: [key1Done, key2Missed, key3Cancelled],
      todayIso: TODAY_ISO,
      chronicShortSleep: false,
      raceIso: addDays(TODAY_ISO, 35),
    });
    assert.equal(recalFar.suggested, true);
    assert.ok(recalFar.options.some((o) => o.id === 'maintenance_week'));
    assert.ok(recalFar.options.some((o) => o.id === 'repeat_block_week'));

    const recalMid = evaluateTargetRecalibration({
      sessions: [key1Done],
      todayIso: TODAY_ISO,
      chronicShortSleep: true,
      raceIso: addDays(TODAY_ISO, 21),
    });
    assert.equal(recalMid.suggested, true);
    assert.ok(recalMid.options.some((o) => o.id === 'adjust_target_pace'));

    // Dikecualikan jika <= 14 hari sebelum hari lomba
    const recalTaper = evaluateTargetRecalibration({
      sessions: [key1Done, key2Missed, key3Cancelled],
      todayIso: TODAY_ISO,
      chronicShortSleep: true,
      raceIso: addDays(TODAY_ISO, 10),
    });
    assert.equal(recalTaper.suggested, false);
    assert.equal(recalTaper.suppressedByTaper, true);
  });

  it('guard rekalibrasi tidak muncul pada program baru 0/18 atau 1 sesi kunci upcoming, dan muncul dengan copy ramah saat >= 1 sesi kunci missed', () => {
    // 1. Program baru 0/18 (seluruh sesi masih mendatang / belum selesai)
    const freshProgram18 = Array.from({ length: 18 }, (_, i) =>
      makeSession({
        id: `fresh-${i + 1}`,
        date: addDays(TODAY_ISO, i),
        kind: i % 3 === 2 ? 'long' : i % 3 === 1 ? 'speed' : 'recovery',
        status: 'upcoming',
      }),
    );
    const freshComp = evaluateKeySessionCompliance14d(freshProgram18, TODAY_ISO);
    assert.equal(freshComp.completedKeySessions, 0);
    assert.equal(freshComp.missedKeySessions, 0);
    assert.equal(freshComp.totalKeySessions, 0);
    assert.ok(freshComp.upcomingKeySessions > 0);
    assert.equal(freshComp.belowThreshold, false);

    const freshRecal = evaluateTargetRecalibration({
      sessions: freshProgram18,
      todayIso: TODAY_ISO,
      chronicShortSleep: false,
      programStartDate: TODAY_ISO,
    });
    assert.equal(freshRecal.suggested, false);
    assert.equal(freshRecal.reason, null);

    // 2. Program baru < 7 hari dengan 0 sesi selesai & tanpa missed — bahkan jika chronicShortSleep true
    const freshSleepRecal = evaluateTargetRecalibration({
      sessions: freshProgram18,
      todayIso: TODAY_ISO,
      chronicShortSleep: true,
      programStartDate: addDays(TODAY_ISO, -2),
    });
    assert.equal(freshSleepRecal.suggested, false);

    // 3. 1 sesi kunci terjadwal dalam jendela 14 hari namun belum lewat/belum missed (masih upcoming)
    const oneUpcomingKey = makeSession({
      id: 'upcoming-key-1',
      date: addDays(TODAY_ISO, -1),
      kind: 'speed',
      status: 'upcoming',
    });
    const upcomingComp = evaluateKeySessionCompliance14d([oneUpcomingKey], TODAY_ISO);
    assert.equal(upcomingComp.missedKeySessions, 0);
    assert.equal(upcomingComp.upcomingKeySessions, 1);
    assert.equal(upcomingComp.totalKeySessions, 0);
    assert.equal(upcomingComp.belowThreshold, false);

    const upcomingRecal = evaluateTargetRecalibration({
      sessions: [oneUpcomingKey],
      todayIso: TODAY_ISO,
      chronicShortSleep: false,
    });
    assert.equal(upcomingRecal.suggested, false);

    // 4. >= 1 sesi kunci berstatus missed terkonfirmasi setelah hari jatuh tempo
    const missedKey = makeSession({
      id: 'missed-key-1',
      date: addDays(TODAY_ISO, -2),
      kind: 'speed',
      status: 'missed',
    });
    const missedComp = evaluateKeySessionCompliance14d([missedKey, oneUpcomingKey], TODAY_ISO);
    assert.equal(missedComp.missedKeySessions, 1);
    assert.equal(missedComp.upcomingKeySessions, 1);
    assert.equal(missedComp.totalKeySessions, 1);
    assert.equal(missedComp.compliancePct, 0);
    assert.equal(missedComp.belowThreshold, true);

    const missedRecal = evaluateTargetRecalibration({
      sessions: [missedKey, oneUpcomingKey],
      todayIso: TODAY_ISO,
      chronicShortSleep: false,
      raceIso: addDays(TODAY_ISO, 40),
    });
    assert.equal(missedRecal.suggested, true);
    assert.ok(missedRecal.reason);
    assert.match(missedRecal.reason, /1 sesi latihan utama sudah terlewat/i);
    assert.doesNotMatch(missedRecal.reason, /Rekalibrasi|0%\s*\(0\/1\)/i);
    assert.ok(missedRecal.detailMetric);
    assert.match(missedRecal.detailMetric, /0\/1/);
    assert.ok(missedRecal.options.some((o) => o.title === 'Minggu Santai (Z1–Z2)'));
    assert.ok(missedRecal.options.some((o) => o.title === 'Ulangi Minggu Ini'));
  });

  it('catatan langkah Jalan Santai < 15 mnt tidak memakai tanda kurung bersarang ganda', () => {
    const shortEasy = makeSession({
      id: 'walk-step-paren',
      date: TODAY_ISO,
      kind: 'recovery',
      name: 'Shakeout',
      durationMin: 14,
      distanceKm: 2.0,
    });
    const res = adjustSessionForSleep({
      session: shortEasy,
      sleepCondition: 'kurang',
      profile: PROFILE,
      workouts: LIGHT_HISTORY,
    });
    const stepText = res.session.steps.join(' | ');
    assert.match(stepText, /Jalan santai pemulihan · durasi < 15 mnt, atau pilih Rest/);
    assert.doesNotMatch(stepText, /\([^()]*\([^()]*\)/);
  });
});

describe('Regresi: Target Rest Hari Ini, Swap Partner, Legacy Cleanup & Manual Lock', () => {
  const THU_ISO = '2026-12-17';
  const FRI_ISO = '2026-12-18';
  const SAT_ISO = '2026-12-19';
  const THU_NOW = Date.UTC(2026, 11, 17, 7, 0, 0);

  const LIGHT_HISTORY_THU: Workout[] = Array.from({ length: 12 }, (_, idx) => ({
    date: THU_NOW - (12 - idx) * DAY_MS,
    source: 'fit',
    workoutType: 'easy',
    distanceKm: 5,
    durationSec: 1800,
    avgPaceSecPerKm: 360,
    avgHr: 140,
    maxHr: 155,
    avgCadence: 165,
    elevationGain: 10,
    rpe: 4,
    laps: [],
  }));

  it('1) Kamis rest/kosong + Jumat Long + Sabtu Long: klik short 2x hanya mengubah Jumat, tidak pernah double Rest, dan Undo/Cukup memulihkan penuh', () => {
    const friLong = makeSession({
      id: 'fri-long',
      date: FRI_ISO,
      kind: 'long',
      name: 'Long Run',
      durationMin: 60,
      distanceKm: 9.0,
    });
    const satLong = makeSession({
      id: 'sat-long',
      date: SAT_ISO,
      kind: 'long',
      name: 'Long Run Sabtu',
      durationMin: 70,
      distanceKm: 10.5,
    });
    const thuRest = makeSession({
      id: 'thu-rest',
      date: THU_ISO,
      kind: 'rest',
      name: 'Rest',
      durationMin: 0,
      distanceKm: 0,
    });

    // Buat sleep debt aktif agar mode Rest terpicu untuk Jumat
    const st0: ScheduleState = {
      ...setSleepHistoryEntry(DEFAULT_SCHEDULE_STATE, addDays(THU_ISO, -1), 'short'),
      customSessions: [thuRest, friLong, satLong],
    };

    const first = applyAdaptiveSleepSchedule({
      state: st0,
      resolvedItems: st0.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(first.targetDate, FRI_ISO);
    assert.equal(first.mode, 'rest');

    // Klik short kedua kali pada hari Kamis tetap mengunci target ke Jumat, bukan merembet ke Sabtu
    const second = applyAdaptiveSleepSchedule({
      state: first.state,
      resolvedItems: first.state.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(second.targetDate, FRI_ISO);
    const friAfter2 = second.state.customSessions?.find((s) => s.date === FRI_ISO);
    const satAfter2 = second.state.customSessions?.find((s) => s.date === SAT_ISO);
    assert.equal(friAfter2?.kind, 'rest');
    assert.equal(friAfter2?.sleepAdaptation?.appliedOnDate, THU_ISO);
    assert.equal(satAfter2?.kind, 'long');
    assert.equal(satAfter2?.sleepAdaptation, undefined);

    // Undo menghapus sleepHistory Kamis dan memulihkan Jumat ke originalSnapshot
    const undone = applyAdaptiveSleepSchedule({
      state: second.state,
      resolvedItems: second.state.customSessions!,
      todayIso: THU_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(undone.changed, true);
    assert.equal(undone.state.sleepHistory?.[THU_ISO], undefined);
    const friRestored = undone.state.customSessions?.find((s) => s.date === FRI_ISO);
    assert.equal(friRestored?.kind, 'long');
    assert.equal(friRestored?.name, 'Long Run');
    assert.equal(friRestored?.sleepAdaptation, undefined);

    // Terapkan lagi lalu klik adequate ("Cukup") juga memulihkan Jumat
    const third = applyAdaptiveSleepSchedule({
      state: st0,
      resolvedItems: st0.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    const backAdequate = applyAdaptiveSleepSchedule({
      state: third.state,
      resolvedItems: third.state.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(backAdequate.changed, true);
    const friAdequate = backAdequate.state.customSessions?.find((s) => s.date === FRI_ISO);
    assert.equal(friAdequate?.kind, 'long');
    assert.equal(friAdequate?.sleepAdaptation, undefined);
  });

  it('2) Kamis rest + Jumat Speed + Sabtu Recovery: klik short 2x tidak menghilangkan sesi Speed hasil swap, dan Undo memulihkan Jumat Speed + Sabtu Recovery', () => {
    const thuRest = makeSession({
      id: 'thu-rest',
      date: THU_ISO,
      kind: 'rest',
      name: 'Rest',
      durationMin: 0,
      distanceKm: 0,
    });
    const friSpeed = makeSession({
      id: 'fri-speed',
      date: FRI_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Interval 6×400m',
      durationMin: 40,
      distanceKm: 6.0,
      hr: [158, 172],
    });
    const satRecovery = makeSession({
      id: 'sat-rec',
      date: SAT_ISO,
      kind: 'recovery',
      name: 'Easy Recovery',
      durationMin: 30,
      distanceKm: 4.5,
    });

    const st0: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customSessions: [thuRest, friSpeed, satRecovery],
    };

    const first = applyAdaptiveSleepSchedule({
      state: st0,
      resolvedItems: st0.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(THU_ISO, 30),
      now: THU_NOW,
    });
    assert.equal(first.targetDate, FRI_ISO);
    assert.equal(first.swappedWithDate, SAT_ISO);

    const second = applyAdaptiveSleepSchedule({
      state: first.state,
      resolvedItems: first.state.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(THU_ISO, 30),
      now: THU_NOW,
    });
    assert.equal(second.targetDate, FRI_ISO);
    const friAfter2 = second.state.customSessions?.find((s) => s.date === FRI_ISO);
    const satAfter2 = second.state.customSessions?.find((s) => s.date === SAT_ISO);
    assert.equal(friAfter2?.kind, 'rest');
    assert.equal(satAfter2?.kind, 'speed');
    assert.equal(satAfter2?.name, 'Interval 6×400m');

    const undone = applyAdaptiveSleepSchedule({
      state: second.state,
      resolvedItems: second.state.customSessions!,
      todayIso: THU_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(THU_ISO, 30),
      now: THU_NOW,
    });
    const friRestored = undone.state.customSessions?.find((s) => s.date === FRI_ISO);
    const satRestored = undone.state.customSessions?.find((s) => s.date === SAT_ISO);
    assert.equal(friRestored?.kind, 'speed');
    assert.equal(friRestored?.sleepAdaptation, undefined);
    assert.equal(satRestored?.kind, 'recovery');
    assert.equal(satRestored?.sleepAdaptation, undefined);
  });

  it('3) Data korup lama tanpa appliedOnDate (double Rest Jumat & Sabtu): Undo memulihkan keduanya & revertSingleSessionSleepAdaptation memulihkan per sesi', () => {
    const origFri = makeSession({
      id: 'fri-orig',
      date: FRI_ISO,
      kind: 'long',
      name: 'Long Run Jumat',
      durationMin: 60,
      distanceKm: 9.0,
    });
    const origSat = makeSession({
      id: 'sat-orig',
      date: SAT_ISO,
      kind: 'speed',
      name: 'Tempo Sabtu',
      durationMin: 40,
      distanceKm: 6.5,
    });
    const legacyDoubleRest: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customSessions: [
        makeSession({
          id: 'fri-orig',
          date: FRI_ISO,
          kind: 'rest',
          name: 'Rest (Istirahat)',
          durationMin: 0,
          distanceKm: 0,
          sleepAdaptation: {
            mode: 'rest',
            reason: 'Legacy Rest 1',
            source: 'auto',
            appliedForDate: FRI_ISO,
            originalSnapshot: origFri,
          },
        }),
        makeSession({
          id: 'sat-orig',
          date: SAT_ISO,
          kind: 'rest',
          name: 'Rest (Istirahat)',
          durationMin: 0,
          distanceKm: 0,
          sleepAdaptation: {
            mode: 'rest',
            reason: 'Legacy Rest 2',
            source: 'auto',
            appliedForDate: SAT_ISO,
            originalSnapshot: origSat,
          },
        }),
      ],
    };

    const singleRevert = revertSingleSessionSleepAdaptation(
      legacyDoubleRest,
      SAT_ISO,
      LIGHT_HISTORY_THU,
    );
    assert.equal(singleRevert.changed, true);
    assert.equal(
      singleRevert.state.customSessions?.find((s) => s.date === SAT_ISO)?.kind,
      'speed',
    );
    assert.equal(
      singleRevert.state.customSessions?.find((s) => s.date === FRI_ISO)?.kind,
      'rest',
    );

    assert.equal(
      findRevertibleAdaptations(legacyDoubleRest, THU_ISO, LIGHT_HISTORY_THU, {
        includeLegacyFutureFallback: true,
      }).length,
      2,
    );

    const fullUndo = applyAdaptiveSleepSchedule({
      state: legacyDoubleRest,
      resolvedItems: legacyDoubleRest.customSessions!,
      todayIso: THU_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(fullUndo.changed, true);
    assert.equal(
      fullUndo.state.customSessions?.find((s) => s.date === FRI_ISO)?.kind,
      'long',
    );
    assert.equal(
      fullUndo.state.customSessions?.find((s) => s.date === SAT_ISO)?.kind,
      'speed',
    );
  });

  it('4) updateCustomSession dengan manualLocked: true pada salah satu sisi swap membersihkan tautan swap partner', () => {
    const friSpeed = makeSession({
      id: 'fri-spd',
      date: FRI_ISO,
      kind: 'speed',
      name: 'Interval 4×800m',
      durationMin: 40,
      distanceKm: 6.0,
    });
    const satRec = makeSession({
      id: 'sat-rec',
      date: SAT_ISO,
      kind: 'recovery',
      name: 'Easy Run',
      durationMin: 30,
      distanceKm: 4.5,
    });
    const swapped = applyAdaptiveSleepSchedule({
      state: { ...DEFAULT_SCHEDULE_STATE, customSessions: [friSpeed, satRec] },
      resolvedItems: [friSpeed, satRec],
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(THU_ISO, 30),
      now: THU_NOW,
    });
    const friSwapped = swapped.state.customSessions!.find((s) => s.date === FRI_ISO)!;
    const satSwapped = swapped.state.customSessions!.find((s) => s.date === SAT_ISO)!;
    assert.ok(friSwapped.sleepAdaptation?.swappedWithDate);
    assert.ok(satSwapped.sleepAdaptation?.swappedWithDate);

    // Edit manual pada partner Sabtu memutuskan tautan swap di Jumat juga
    const lockedSatState = updateCustomSession(swapped.state, satSwapped.id, {
      name: 'Speed Edit Manual',
      manualLocked: true,
    });
    const friAfterLock = lockedSatState.customSessions!.find((s) => s.id === friSwapped.id)!;
    const satAfterLock = lockedSatState.customSessions!.find((s) => s.id === satSwapped.id)!;
    assert.equal(satAfterLock.sleepAdaptation, undefined);
    assert.equal(friAfterLock.sleepAdaptation?.swappedWithDate, undefined);
    assert.equal(friAfterLock.sleepAdaptation?.swappedSessionId, undefined);
    assert.equal(friAfterLock.sleepAdaptation?.mode, 'rest');

    // Undo pada Jumat hanya memulihkan Jumat dan tidak menimpa Sabtu yang sudah manualLocked
    const undoFri = applyAdaptiveSleepSchedule({
      state: lockedSatState,
      resolvedItems: lockedSatState.customSessions!,
      todayIso: THU_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(undoFri.state.customSessions!.find((s) => s.date === FRI_ISO)?.kind, 'speed');
    assert.equal(
      undoFri.state.customSessions!.find((s) => s.date === SAT_ISO)?.name,
      'Speed Edit Manual',
    );
  });

  it('5) Kamis short (Speed Jumat swap ke Sabtu), lalu di hari Sabtu input short kemudian adequate: Speed kembali utuh di Sabtu (bukan Recovery)', () => {
    const friSpeed = makeSession({
      id: 'fri-spd',
      date: FRI_ISO,
      kind: 'speed',
      zone: 'interval',
      name: 'Interval 5×600m',
      durationMin: 38,
      distanceKm: 5.5,
      hr: [158, 172],
    });
    const satRec = makeSession({
      id: 'sat-rec',
      date: SAT_ISO,
      kind: 'recovery',
      name: 'Easy Run',
      durationMin: 30,
      distanceKm: 4.5,
    });

    const thuRes = applyAdaptiveSleepSchedule({
      state: { ...DEFAULT_SCHEDULE_STATE, customSessions: [friSpeed, satRec] },
      resolvedItems: [friSpeed, satRec],
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(THU_ISO, 30),
      now: THU_NOW,
    });
    assert.equal(thuRes.swappedWithDate, SAT_ISO);

    // Di hari Sabtu (hari ke-2), sesi Speed berada di Sabtu dan masih membawa previousAdaptation swap
    const satNow = THU_NOW + 2 * DAY_MS;
    const satShort = applyAdaptiveSleepSchedule({
      state: thuRes.state,
      resolvedItems: thuRes.state.customSessions!,
      todayIso: SAT_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(SAT_ISO, 28),
      now: satNow,
    });
    assert.equal(satShort.targetDate, SAT_ISO);
    const satAfterShort = satShort.state.customSessions!.find((s) => s.date === SAT_ISO);
    assert.ok(satAfterShort?.sleepAdaptation?.previousAdaptation);

    // Klik adequate pada hari Sabtu memulihkan Speed hasil swap di Sabtu, bukan Recovery asli sebelum swap
    const satAdequate = applyAdaptiveSleepSchedule({
      state: satShort.state,
      resolvedItems: satShort.state.customSessions!,
      todayIso: SAT_ISO,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      raceIso: addDays(SAT_ISO, 28),
      now: satNow,
    });
    const satRestored = satAdequate.state.customSessions!.find((s) => s.date === SAT_ISO);
    assert.equal(satRestored?.kind, 'speed');
    assert.equal(satRestored?.name, 'Interval 5×600m');
    assert.equal(satRestored?.sleepAdaptation?.swappedWithDate, FRI_ISO);
  });

  it('6) Kamis input short untuk sesi Jumat, lalu di hari Jumat input adequate / Urungkan: sesi Jumat kembali ke rencana asli', () => {
    const friLong = makeSession({
      id: 'fri-long-next',
      date: FRI_ISO,
      kind: 'long',
      name: 'Long Run 9km',
      durationMin: 60,
      distanceKm: 9.0,
    });
    const thuRest = makeSession({
      id: 'thu-rest-only',
      date: THU_ISO,
      kind: 'rest',
      name: 'Rest',
      durationMin: 0,
      distanceKm: 0,
    });

    const thuRes = applyAdaptiveSleepSchedule({
      state: { ...DEFAULT_SCHEDULE_STATE, customSessions: [thuRest, friLong] },
      resolvedItems: [thuRest, friLong],
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(thuRes.targetDate, FRI_ISO);

    const friCtx = inspectAdaptiveSleepContext({
      state: thuRes.state,
      resolvedItems: thuRes.state.customSessions!,
      sleepStatus: null,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      todayIso: FRI_ISO,
      now: THU_NOW + DAY_MS,
    });
    assert.equal(friCtx.targetDate, FRI_ISO);
    assert.ok(friCtx.activeAdaptation);

    const friAdequate = applyAdaptiveSleepSchedule({
      state: thuRes.state,
      resolvedItems: thuRes.state.customSessions!,
      todayIso: FRI_ISO,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW + DAY_MS,
    });
    assert.equal(friAdequate.changed, true);
    const friRestored = friAdequate.state.customSessions!.find((s) => s.date === FRI_ISO);
    assert.equal(friRestored?.kind, 'long');
    assert.equal(friRestored?.name, 'Long Run 9km');
    assert.equal(friRestored?.sleepAdaptation, undefined);
  });

  it('7) Sesi rest yang dicentang selesai di done[id] tetap tidak memblokir Undo atau ganti mode tidur', () => {
    const friLong = makeSession({
      id: 'fri-long-rest-checked',
      date: FRI_ISO,
      kind: 'long',
      name: 'Long Run',
      durationMin: 60,
      distanceKm: 9.0,
    });
    const thuRest = makeSession({
      id: 'thu-rest-checked',
      date: THU_ISO,
      kind: 'rest',
      name: 'Rest',
      durationMin: 0,
      distanceKm: 0,
    });

    // Buat sleep debt aktif agar mode Rest terpicu pada hari Jumat
    const st0: ScheduleState = {
      ...setSleepHistoryEntry(DEFAULT_SCHEDULE_STATE, addDays(THU_ISO, -1), 'short'),
      customSessions: [thuRest, friLong],
    };
    const adapted = applyAdaptiveSleepSchedule({
      state: st0,
      resolvedItems: st0.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(adapted.mode, 'rest');

    const friAdaptedRest = adapted.state.customSessions!.find((s) => s.id === 'fri-long-rest-checked')!;
    assert.equal(friAdaptedRest.kind, 'rest');

    // Simulasikan pengguna mencentang kartu Istirahat di tab Jadwal (done[id] = true)
    const stateWithCheckedRest: ScheduleState = {
      ...adapted.state,
      done: {
        ...adapted.state.done,
        [friAdaptedRest.id]: true,
      },
    };

    // Guard proteksi tidak boleh menganggap sesi rest tercentang sebagai sesi selesai/terproteksi
    assert.equal(
      isSessionProtectedFromSleepAdaptation(friAdaptedRest, LIGHT_HISTORY_THU, stateWithCheckedRest.done),
      false,
    );

    // Undo harus tetap berjalan dan memulihkan sesi Long Run asli serta membersihkan done[id] rest
    const undone = applyAdaptiveSleepSchedule({
      state: stateWithCheckedRest,
      resolvedItems: stateWithCheckedRest.customSessions!,
      todayIso: THU_ISO,
      undo: true,
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(undone.changed, true);
    const restoredAfterUndo = undone.state.customSessions!.find((s) => s.id === 'fri-long-rest-checked');
    assert.equal(restoredAfterUndo?.kind, 'long');
    assert.equal(restoredAfterUndo?.name, 'Long Run');
    assert.equal(undone.state.done['fri-long-rest-checked'], undefined);

    // Ganti mode dari 'rest' ke 'adequate' saat kartu rest tercentang juga harus memulihkan penuh
    const switchedAdequate = applyAdaptiveSleepSchedule({
      state: stateWithCheckedRest,
      resolvedItems: stateWithCheckedRest.customSessions!,
      todayIso: THU_ISO,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: LIGHT_HISTORY_THU,
      now: THU_NOW,
    });
    assert.equal(switchedAdequate.changed, true);
    const restoredAfterAdequate = switchedAdequate.state.customSessions!.find(
      (s) => s.id === 'fri-long-rest-checked',
    );
    assert.equal(restoredAfterAdequate?.kind, 'long');
    assert.equal(restoredAfterAdequate?.sleepAdaptation, undefined);
    assert.equal(switchedAdequate.state.done['fri-long-rest-checked'], undefined);
  });
});

describe('Proyeksi ACWR 7 Hari Dinamis per Mode (Normal / Ringan / Rest)', () => {
  const PROJ_TODAY = '2026-12-17';
  const PROJ_NOW = Date.UTC(2026, 11, 17, 7, 0, 0);

  // Buat riwayat 28 hari dengan 3 hari terakhir berintensitas tinggi agar ACWR awal >= 1.50
  const HIGH_LOAD_WORKOUTS: Workout[] = [
    ...Array.from({ length: 24 }, (_, idx) => ({
      date: PROJ_NOW - (27 - idx) * DAY_MS,
      source: 'fit' as const,
      workoutType: 'easy' as const,
      distanceKm: idx % 2 === 0 ? 4 : 0.1,
      durationSec: idx % 2 === 0 ? 1500 : 1200,
      avgPaceSecPerKm: 375,
      avgHr: 138,
      maxHr: 152,
      avgCadence: 165,
      elevationGain: 10,
      rpe: 4,
      laps: [],
    })),
    ...[3, 2, 1].map((dAgo) => ({
      date: PROJ_NOW - dAgo * DAY_MS,
      source: 'fit' as const,
      workoutType: 'interval' as const,
      distanceKm: 10,
      durationSec: 3600,
      avgPaceSecPerKm: 300,
      avgHr: 174,
      maxHr: 185,
      avgCadence: 180,
      elevationGain: 25,
      rpe: 8,
      laps: [],
    })),
  ];

  it('menghasilkan projectedAcwr berbeda & menurun monoton: Normal > Ringan > Rest (TRIMP = 0)', () => {
    const targetSession = makeSession({
      id: 'today-speed',
      date: PROJ_TODAY,
      kind: 'speed',
      name: 'Tempo 40m',
      durationMin: 40,
      distanceKm: 7.0,
    });
    const nextEasy = makeSession({
      id: 'tom-easy',
      date: addDays(PROJ_TODAY, 1),
      kind: 'recovery',
      name: 'Easy 30m',
      durationMin: 30,
      distanceKm: 4.5,
    });

    const workloadV2 = calcWorkloadMetricsV2(HIGH_LOAD_WORKOUTS, PROFILE, PROJ_NOW);
    assert.ok(workloadV2.ewmaAcwr != null && workloadV2.ewmaAcwr >= 1.3);

    const normalProj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [targetSession, nextEasy],
      targetDate: PROJ_TODAY,
      targetSession,
      mode: 'normal',
      workouts: HIGH_LOAD_WORKOUTS,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    const lightProj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [targetSession, nextEasy],
      targetDate: PROJ_TODAY,
      targetSession,
      mode: 'light',
      workouts: HIGH_LOAD_WORKOUTS,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    const restProj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [targetSession, nextEasy],
      targetDate: PROJ_TODAY,
      targetSession,
      mode: 'rest',
      workouts: HIGH_LOAD_WORKOUTS,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;

    assert.equal(restProj.targetDayTrimp, 0);
    assert.ok(normalProj.targetDayTrimp > lightProj.targetDayTrimp);
    assert.ok(lightProj.targetDayTrimp > restProj.targetDayTrimp);
    assert.ok(
      normalProj.projectedAcwr > lightProj.projectedAcwr,
      `Expected normal (${normalProj.projectedAcwr}) > light (${lightProj.projectedAcwr})`,
    );
    assert.ok(
      lightProj.projectedAcwr > restProj.projectedAcwr,
      `Expected light (${lightProj.projectedAcwr}) > rest (${restProj.projectedAcwr})`,
    );
  });

  it('tetap membedakan Normal > Ringan > Rest meski sesi asli 15 menit atau ada jalan kaki tercatat hari ini', () => {
    const walkToday: Workout = {
      date: PROJ_NOW - 60 * 60 * 1000,
      source: 'manual',
      workoutType: 'walk',
      distanceKm: 2,
      durationSec: 1200,
      avgPaceSecPerKm: 600,
      avgHr: 105,
      maxHr: 118,
      avgCadence: 112,
      elevationGain: 0,
      rpe: 2,
      laps: [],
    };
    const workoutsWithWalk = [...HIGH_LOAD_WORKOUTS, walkToday];
    const shortEasy = makeSession({
      id: 'today-15m',
      date: PROJ_TODAY,
      kind: 'recovery',
      name: 'Easy 15m',
      durationMin: 15,
      distanceKm: 2.2,
    });
    const workloadV2 = calcWorkloadMetricsV2(workoutsWithWalk, PROFILE, PROJ_NOW);

    const pNormal = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortEasy],
      targetDate: PROJ_TODAY,
      targetSession: shortEasy,
      mode: 'normal',
      workouts: workoutsWithWalk,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    const pLight = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortEasy],
      targetDate: PROJ_TODAY,
      targetSession: shortEasy,
      mode: 'light',
      severeRecovery: true,
      workouts: workoutsWithWalk,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    const pRest = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortEasy],
      targetDate: PROJ_TODAY,
      targetSession: shortEasy,
      mode: 'rest',
      workouts: workoutsWithWalk,
      profile: PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;

    assert.equal(pRest.targetDayTrimp, 0);
    assert.ok(pNormal.projectedAcwr > pLight.projectedAcwr);
    assert.ok(pLight.projectedAcwr > pRest.projectedAcwr);
    assert.ok(pRest.projectedAcwr <= pLight.projectedAcwr && pLight.projectedAcwr <= pNormal.projectedAcwr);
  });

  it('puncak proyeksi Long Run hari ke-+4/+5 tidak memaksa sesi hari ini menjadi Rest saat ACWR hari ini masih aman', () => {
    // Riwayat stabil dengan chronic >= 30 dan ACWR saat ini ~1.05
    const steadyMature: Workout[] = Array.from({ length: 28 }, (_, idx) => ({
      date: PROJ_NOW - (28 - idx) * DAY_MS,
      source: 'fit' as const,
      workoutType: 'easy' as const,
      distanceKm: idx % 2 === 0 ? 6 : 0.1,
      durationSec: idx % 2 === 0 ? 2400 : 1800,
      avgPaceSecPerKm: 400,
      avgHr: 146,
      maxHr: 160,
      avgCadence: 168,
      elevationGain: 15,
      rpe: 5,
      laps: [],
    }));

    const todayEasy = makeSession({
      id: 'today-easy-safe',
      date: PROJ_TODAY,
      kind: 'recovery',
      name: 'Easy Run 25m',
      durationMin: 25,
      distanceKm: 3.5,
    });
    const futureHugeLong = makeSession({
      id: 'day4-long-huge',
      date: addDays(PROJ_TODAY, 4),
      kind: 'long',
      name: 'Long Run Ekstra 180m',
      durationMin: 180,
      distanceKm: 24,
    });

    const res = applyAdaptiveSleepSchedule({
      state: { ...DEFAULT_SCHEDULE_STATE, customSessions: [todayEasy, futureHugeLong] },
      resolvedItems: [todayEasy, futureHugeLong],
      todayIso: PROJ_TODAY,
      sleepStatus: 'adequate',
      profile: PROFILE,
      workouts: steadyMature,
      now: PROJ_NOW,
    });

    assert.equal(res.mode, 'normal');
    assert.equal(res.adaptedSession?.kind, 'recovery');
  });
});

describe('Preservasi Detail Panduan Sesi pada Mode Adaptasi (Normal / Ringan / Rest)', () => {
  const GUIDE_TODAY = '2026-12-17';
  const GUIDE_NOW = Date.UTC(2026, 11, 17, 7, 0, 0);
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    restingHr: 59,
    maxHr: 195,
    hrMethod: 'hrr',
  };

  it("mode = 'light' mempertahankan Pemanasan -> Inti -> Pendinginan, menyesuaikan repetisi/HR dinamis, catatan teknik, & ringkasan perubahan", () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const intervalSession: PlanSession = {
      id: 'int-guide-1',
      weekNo: 4,
      phase: 'build',
      kind: 'speed',
      zone: 'interval',
      name: 'Interval 6×400m',
      date: GUIDE_TODAY,
      baseDate: GUIDE_TODAY,
      distanceKm: 6.0,
      durationMin: 40,
      hr: [168, 181],
      steps: [
        'Pemanasan: 10:00 · Zona 1',
        '6× [Lari 2:00 (168–181 bpm) + Jalan 2:00 (Z1)]',
        'Pendinginan: 6:00 · Zona 1',
      ],
      note: 'Kadens & Postur: Jaga kadens 174 spm dan mendarat halus untuk melindungi shin-splints.',
      structuredSteps: [
        {
          id: 'w1',
          type: 'step',
          kind: 'warmup',
          durationType: 'time',
          durationValue: 600,
          targetType: 'hr_zone',
          hrZone: 1,
          note: 'Jog ringan bertahap + aktivasi engkel berdiri',
        },
        {
          id: 'rep1',
          type: 'repeat',
          count: 6,
          steps: [
            {
              id: 'run1',
              type: 'step',
              kind: 'run',
              durationType: 'time',
              durationValue: 120,
              targetType: 'custom_hr',
              hrRange: [168, 181],
              note: 'Langkah lincah tanpa memanjang di depan pinggul',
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
        {
          id: 'c1',
          type: 'step',
          kind: 'cooldown',
          durationType: 'time',
          durationValue: 360,
          targetType: 'hr_zone',
          hrZone: 1,
          note: 'Jalan santai + calf stretch berdiri',
        },
      ],
    };

    const light = buildSessionVariant({
      original: intervalSession,
      mode: 'light',
      hrZones,
      severeRecovery: false,
    });

    assert.ok(light.steps.length >= 3);
    assert.ok(light.steps.some((s) => /Pemanasan/i.test(s)));
    assert.ok(light.steps.some((s) => /Pendinginan/i.test(s)));
    assert.ok(light.structuredSteps && light.structuredSteps.some((b) => b.type === 'step' && b.kind === 'warmup'));
    assert.ok(light.structuredSteps && light.structuredSteps.some((b) => b.type === 'step' && b.kind === 'cooldown'));

    assert.equal(light.structuredSteps?.some((b) => b.type === 'repeat'), false);
    assert.equal(light.sessionPattern, 'easy');
    assert.deepEqual(light.hr, hrZones.z2Range);
    assert.ok((light.targetRpe?.[1] ?? 99) <= 4);
    assert.ok(!/6×400|interval/i.test(light.name));

    assert.ok(light.note?.includes('Penyesuaian Ringan'));
    assert.ok(light.note?.includes('Dialihkan penuh ke Easy Run Z2'));
    assert.ok(light.note?.includes('HR dijaga di Z2'));
    assert.ok(!light.note?.includes('shin-splints'));
    assert.ok((light.durationMin ?? 99) < 40);

    // Easy + Strides mempertahankan tahapan Easy + catatan teknik tanpa menyisakan strides
    const easyStrides: PlanSession = {
      id: 'easy-strides-guide',
      weekNo: 4,
      phase: 'build',
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy Run + Strides',
      date: GUIDE_TODAY,
      baseDate: GUIDE_TODAY,
      distanceKm: 5.0,
      durationMin: 35,
      hr: hrZones.z1z2Range,
      steps: ['25 menit easy run', '4 × 20 dtk strides rileks'],
      note: 'Teknik Napas: Pola 3:4 nyaman & jaga kadens 166 spm.',
      structuredSteps: [
        {
          id: 'ew',
          type: 'step',
          kind: 'warmup',
          durationType: 'time',
          durationValue: 300,
          targetType: 'hr_zone',
          hrZone: 1,
        },
        {
          id: 'em',
          type: 'step',
          kind: 'run',
          durationType: 'time',
          durationValue: 1500,
          targetType: 'hr_zone',
          hrZone: 2,
        },
        {
          id: 'es',
          type: 'repeat',
          count: 4,
          steps: [
            {
              id: 'esr',
              type: 'step',
              kind: 'run',
              durationType: 'time',
              durationValue: 20,
              targetType: 'none',
              note: 'Strides akselerasi halus',
            },
            {
              id: 'esc',
              type: 'step',
              kind: 'recover',
              durationType: 'time',
              durationValue: 40,
              targetType: 'none',
            },
          ],
        },
        {
          id: 'ec',
          type: 'step',
          kind: 'cooldown',
          durationType: 'time',
          durationValue: 300,
          targetType: 'hr_zone',
          hrZone: 1,
        },
      ],
    };

    const lightEasy = buildSessionVariant({
      original: easyStrides,
      mode: 'light',
      hrZones,
    });
    assert.ok(!/stride/i.test(lightEasy.name));
    assert.ok(lightEasy.steps.every((line) => !/stride/i.test(line)));
    assert.ok(lightEasy.steps.some((s) => /Pemanasan/i.test(s)));
    assert.ok(lightEasy.steps.some((s) => /Pendinginan/i.test(s)));
    assert.ok(lightEasy.note?.includes('Strides dihilangkan'));
    assert.ok(lightEasy.note?.includes('kadens 166 spm'));
  });

  it("mode = 'rest' menyediakan panduan pemulihan aktif terstruktur sambil menjaga TRIMP=0 dan structuredSteps=[]", () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const orig = makeSession({
      id: 'spd-rest-guide',
      date: GUIDE_TODAY,
      kind: 'speed',
      name: 'Tempo 40m',
      durationMin: 40,
      distanceKm: 6.5,
      hr: [155, 170],
    });

    const rest = buildSessionVariant({
      original: orig,
      mode: 'rest',
      hrZones,
    });

    assert.equal(rest.kind, 'rest');
    assert.equal(rest.durationMin, 0);
    assert.equal(rest.distanceKm, 0);
    assert.deepEqual(rest.structuredSteps, []);
    assert.equal(estimatePlannedSessionTrimpV2(rest, { restingHr: 59, maxHr: 195 }), 0);
    assert.ok(rest.steps.length >= 3);
    assert.ok(rest.steps.some((s) => /tidur|hidrasi/i.test(s)));
    assert.ok(rest.steps.some((s) => /shin-splints|mobilitas|peregangan/i.test(s)));
    assert.ok(rest.steps.some((s) => /jalan santai/i.test(s)));
    assert.ok(rest.note?.includes('Pemulihan:') && rest.note?.includes('Hidrasi:') && rest.note?.includes('Latihan Berdiri:'));
  });

  it("mode = 'normal' dan Undo memulihkan panduan, blok Garmin, catatan teknik, HR, & pace 100% identik dengan sesi asli", () => {
    const originalSession: PlanSession = {
      id: 'tempo-normal-restore',
      weekNo: 3,
      phase: 'build',
      kind: 'speed',
      zone: 'interval',
      name: 'Tempo Terkontrol 38m',
      date: GUIDE_TODAY,
      baseDate: GUIDE_TODAY,
      distanceKm: 6.2,
      durationMin: 38,
      hr: [158, 172],
      pace: [315, 330],
      steps: ['10 menit pemanasan', '18 menit tempo Z3–Z4', '10 menit pendinginan'],
      note: 'Eksekusi: Jaga postur tegak & kadens 172 spm.',
      structuredSteps: [
        { id: 'tw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 1 },
        { id: 'tm', type: 'step', kind: 'run', durationType: 'time', durationValue: 1080, targetType: 'custom_hr', hrRange: [158, 172], note: 'Stabil Z3–Z4' },
        { id: 'tc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 1 },
      ],
    };

    const st0: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customSessions: [originalSession],
    };

    const toLight = applyAdaptiveSleepSchedule({
      state: st0,
      resolvedItems: st0.customSessions!,
      todayIso: GUIDE_TODAY,
      modeOverride: 'light',
      profile: HRR_PROFILE,
      workouts: WORKOUTS,
      now: GUIDE_NOW,
    });
    assert.equal(toLight.mode, 'light');
    assert.equal(toLight.adaptedSession?.sessionPattern, 'easy');
    assert.ok(toLight.adaptedSession?.note?.includes('Dialihkan penuh ke Easy Run Z2'));
    assert.ok(!toLight.adaptedSession?.note?.includes('Jaga postur tegak'));

    const toRest = applyAdaptiveSleepSchedule({
      state: toLight.state,
      resolvedItems: toLight.state.customSessions!,
      todayIso: GUIDE_TODAY,
      modeOverride: 'rest',
      profile: HRR_PROFILE,
      workouts: WORKOUTS,
      now: GUIDE_NOW,
    });
    assert.equal(toRest.mode, 'rest');
    assert.ok((toRest.adaptedSession?.steps.length ?? 0) >= 3);

    const backNormal = applyAdaptiveSleepSchedule({
      state: toRest.state,
      resolvedItems: toRest.state.customSessions!,
      todayIso: GUIDE_TODAY,
      modeOverride: 'normal',
      profile: HRR_PROFILE,
      workouts: WORKOUTS,
      now: GUIDE_NOW,
    });
    assert.equal(backNormal.mode, 'normal');
    const restored = backNormal.state.customSessions?.find((s) => s.id === originalSession.id);
    assert.deepEqual(restored, originalSession);
  });
});

describe('Sinkronisasi Sesi Hari Ini & Anti Double-Count ACWR', () => {
  const SYNC_TODAY = '2026-12-19';
  const SYNC_NEXT = '2026-12-21';
  const SYNC_LOCAL_NOW = new Date(2026, 11, 19, 9, 0, 0).getTime();
  const SYNC_LOCAL_RUN_TS = new Date(2026, 11, 19, 6, 15, 0).getTime();
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    restingHr: 59,
    maxHr: 195,
    hrMethod: 'hrr',
    targetRaceDate: 0,
  };

  it('sesi lari tercatat pada tanggal lokal hari ini saat mode Ringan aktif → status completed, terlindungi, dan Beranda tidak menganggap belum selesai', () => {
    const todayLong: PlanSession = {
      id: 'sat-long-19',
      weekNo: 4,
      phase: 'build',
      kind: 'long',
      zone: 'easy',
      name: 'Long Run-Walk Aerobik Z2',
      date: SYNC_TODAY,
      baseDate: SYNC_TODAY,
      distanceKm: 10,
      durationMin: 75,
      hr: [141, 154],
      steps: ['Pemanasan 10 mnt', 'Inti 55 mnt Z2', 'Pendinginan 10 mnt'],
    };
    const monEasy: PlanSession = {
      id: 'mon-easy-21',
      weekNo: 5,
      phase: 'build',
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy Run Pemulihan',
      date: SYNC_NEXT,
      baseDate: SYNC_NEXT,
      distanceKm: 5,
      durationMin: 35,
      hr: [127, 148],
      steps: ['Easy Run santai 35 mnt'],
    };

    const initialState: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customOnly: true,
      customSessions: [todayLong, monEasy],
    };

    const lightApplied = applyAdaptiveSleepSchedule({
      state: initialState,
      resolvedItems: initialState.customSessions!,
      todayIso: SYNC_TODAY,
      modeOverride: 'light',
      profile: HRR_PROFILE,
      workouts: [],
      now: SYNC_LOCAL_NOW,
    });
    assert.equal(lightApplied.mode, 'light');
    assert.equal(lightApplied.targetDate, SYNC_TODAY);

    const todayRun: Workout = {
      id: 901,
      date: SYNC_LOCAL_RUN_TS,
      source: 'fit',
      workoutType: 'long_run',
      distanceKm: 7.2,
      durationSec: 3200,
      avgPaceSecPerKm: 444,
      avgHr: 147,
      maxHr: 162,
      avgCadence: 158,
      elevationGain: 20,
      rpe: 5,
      laps: [],
      linkedScheduleId: null,
    };

    const resolved = syncMissedSchedules(
      resolveScheduleItems(HRR_PROFILE, [todayRun], lightApplied.state, SYNC_TODAY, SYNC_LOCAL_NOW),
      SYNC_TODAY,
      [todayRun],
      lightApplied.state.done,
    );
    const resolvedToday = resolved.find((s) => s.id === todayLong.id)!;
    assert.equal(resolvedToday.status, 'completed');
    assert.equal(resolvedToday.completedWorkoutId, '901');
    assert.equal(
      isSessionProtectedFromSleepAdaptation(resolvedToday, [todayRun], lightApplied.state.done),
      true,
    );

    // inspectAdaptiveSleepContext tidak boleh mempertahankan sesi hari ini yang sudah selesai sebagai target aktif
    const ctx = inspectAdaptiveSleepContext({
      state: lightApplied.state,
      resolvedItems: resolved,
      sleepStatus: null,
      profile: HRR_PROFILE,
      workouts: [todayRun],
      todayIso: SYNC_TODAY,
      nextActiveSession: monEasy,
      now: SYNC_LOCAL_NOW,
    });
    assert.equal(ctx.targetDate, SYNC_NEXT);
    assert.equal(ctx.targetSession?.id, monEasy.id);
    assert.equal(resolveAdaptationTargetDate(SYNC_TODAY, lightApplied.state.customSessions!, null, [todayRun]), SYNC_NEXT);
  });

  it('projectAcwrForAdaptiveMode tidak menghitung ganda beban rencana hari ini saat workout lari hari ini sudah tercatat', () => {
    const history: Workout[] = Array.from({ length: 14 }, (_, idx) => ({
      date: SYNC_LOCAL_NOW - (14 - idx) * DAY_MS,
      source: 'fit' as const,
      workoutType: 'easy' as const,
      distanceKm: idx % 2 === 0 ? 5.5 : 4.0,
      durationSec: idx % 2 === 0 ? 2200 : 1700,
      avgPaceSecPerKm: 410,
      avgHr: 146,
      maxHr: 159,
      avgCadence: 166,
      elevationGain: 10,
      rpe: 5,
      laps: [],
    }));
    const todayRun: Workout = {
      id: 902,
      date: SYNC_LOCAL_RUN_TS,
      source: 'fit',
      workoutType: 'long_run',
      distanceKm: 8.0,
      durationSec: 3400,
      avgPaceSecPerKm: 425,
      avgHr: 149,
      maxHr: 165,
      avgCadence: 160,
      elevationGain: 15,
      rpe: 6,
      laps: [],
      linkedScheduleId: null,
    };
    const workoutsWithToday = [...history, todayRun];

    const todayLong: PlanSession = {
      id: 'sat-long-acwr',
      weekNo: 4,
      phase: 'build',
      kind: 'long',
      zone: 'easy',
      name: 'Long Run-Walk Aerobik Z2',
      date: SYNC_TODAY,
      baseDate: SYNC_TODAY,
      distanceKm: 10,
      durationMin: 75,
      hr: [141, 154],
      steps: ['Long Run 75 mnt'],
    };

    const workloadV2 = calcWorkloadMetricsV2(workoutsWithToday, HRR_PROFILE, SYNC_LOCAL_NOW);
    const baseline = projectEwmaAcwr7Days({
      workloadV2,
      sessions: [todayLong],
      workouts: workoutsWithToday,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      targetDate: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;

    const pNormal = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [todayLong],
      targetDate: SYNC_TODAY,
      targetSession: todayLong,
      mode: 'normal',
      workouts: workoutsWithToday,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const pLight = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [todayLong],
      targetDate: SYNC_TODAY,
      targetSession: todayLong,
      mode: 'light',
      workouts: workoutsWithToday,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const pRest = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [todayLong],
      targetDate: SYNC_TODAY,
      targetSession: todayLong,
      mode: 'rest',
      workouts: workoutsWithToday,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;

    assert.equal(pNormal.targetDayTrimp, 0);
    assert.equal(pLight.targetDayTrimp, 0);
    assert.equal(pRest.targetDayTrimp, 0);
    assert.equal(pNormal.projectedAcwr, baseline.projectedTargetAcwr);
    assert.equal(pLight.projectedAcwr, baseline.projectedTargetAcwr);
    assert.equal(pRest.projectedAcwr, baseline.projectedTargetAcwr);
  });

  it('menjamin urutan Rest <= Ringan <= Normal termasuk sesi tanpa durasi/jarak (normalTrimp === 0)', () => {
    const emptySession = makeSession({
      id: 'empty-target',
      date: SYNC_TODAY,
      kind: 'recovery',
      name: 'Easy Fleksibel',
      durationMin: null,
      adjDurationMin: undefined,
      distanceKm: null,
    });
    const preTodayHistory: Workout[] = Array.from({ length: 24 }, (_, idx) => ({
      date: SYNC_LOCAL_NOW - (27 - idx) * DAY_MS,
      source: 'fit' as const,
      workoutType: 'easy' as const,
      distanceKm: idx % 2 === 0 ? 5 : 4,
      durationSec: idx % 2 === 0 ? 2100 : 1800,
      avgPaceSecPerKm: 420,
      avgHr: 145,
      maxHr: 158,
      avgCadence: 162,
      elevationGain: 10,
      rpe: 4,
      laps: [],
    }));
    const workloadV2 = calcWorkloadMetricsV2(preTodayHistory, HRR_PROFILE, SYNC_LOCAL_NOW);

    const pNormal = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [emptySession],
      targetDate: SYNC_TODAY,
      targetSession: emptySession,
      mode: 'normal',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const pLight = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [emptySession],
      targetDate: SYNC_TODAY,
      targetSession: emptySession,
      mode: 'light',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const pRest = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [emptySession],
      targetDate: SYNC_TODAY,
      targetSession: emptySession,
      mode: 'rest',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;

    assert.equal(pRest.targetDayTrimp, 0);
    assert.ok(pRest.targetDayTrimp <= pLight.targetDayTrimp);
    assert.ok(pLight.targetDayTrimp <= pNormal.targetDayTrimp);
    assert.ok(pRest.projectedAcwr <= pLight.projectedAcwr);
    assert.ok(pLight.projectedAcwr <= pNormal.projectedAcwr);

    // Kasus normalTrimp === 0 (sesi rest tanpa durasi/jarak) tidak pernah membuat mode Ringan > Normal
    const restSession = makeSession({
      id: 'zero-target',
      date: SYNC_TODAY,
      kind: 'rest',
      name: 'Istirahat',
      durationMin: null,
      adjDurationMin: undefined,
      distanceKm: null,
    });
    const zNormal = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [restSession],
      targetDate: SYNC_TODAY,
      targetSession: restSession,
      mode: 'normal',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const zLight = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [restSession],
      targetDate: SYNC_TODAY,
      targetSession: restSession,
      mode: 'light',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const zRest = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [restSession],
      targetDate: SYNC_TODAY,
      targetSession: restSession,
      mode: 'rest',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    assert.equal(zNormal.targetDayTrimp, 0);
    assert.equal(zLight.targetDayTrimp, 0);
    assert.equal(zRest.targetDayTrimp, 0);
    assert.ok(zRest.projectedAcwr <= zLight.projectedAcwr);
    assert.ok(zLight.projectedAcwr <= zNormal.projectedAcwr);

    // Sesi normal berdurasi pendek juga harus tetap memenuhi Rest <= Ringan <= Normal
    const shortSession = makeSession({
      id: 'short-target',
      date: SYNC_TODAY,
      kind: 'recovery',
      name: 'Easy 10m',
      durationMin: 10,
      distanceKm: 1.5,
    });
    const sNormal = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortSession],
      targetDate: SYNC_TODAY,
      targetSession: shortSession,
      mode: 'normal',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const sLight = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortSession],
      targetDate: SYNC_TODAY,
      targetSession: shortSession,
      mode: 'light',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    const sRest = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [shortSession],
      targetDate: SYNC_TODAY,
      targetSession: shortSession,
      mode: 'rest',
      workouts: preTodayHistory,
      profile: HRR_PROFILE,
      todayIso: SYNC_TODAY,
      now: SYNC_LOCAL_NOW,
    })!;
    assert.ok(sRest.targetDayTrimp <= sLight.targetDayTrimp);
    assert.ok(sLight.targetDayTrimp <= sNormal.targetDayTrimp);
    assert.ok(sRest.projectedAcwr <= sLight.projectedAcwr);
    assert.ok(sLight.projectedAcwr <= sNormal.projectedAcwr);
  });
});

describe('Regresi Mode Ringan: Konversi Fisiologis Penuh & Kebersihan Metadata', () => {
  const LIGHT_TODAY = '2026-12-21';
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    restingHr: 59,
    maxHr: 195,
    hrMethod: 'hrr',
    targetRaceDate: 0,
  };

  it('mode = light pada vo2max mengonversi penuh ke easy Z2 tanpa sisa 4×2m / RPE 8–9 / Rep 1 terkontrol dan menyinkronkan jarak', () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const vo2Session: PlanSession = {
      id: 'vo2-test-1',
      weekNo: 3,
      phase: 'build',
      kind: 'speed',
      zone: 'interval',
      name: 'VO2max 4×2m',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 4.0,
      durationMin: 32,
      hr: [173, 188],
      pace: [449, 469], // 7:29–7:49 /km
      sessionPattern: 'vo2max',
      targetRpe: [8, 9],
      targetCadenceSpm: [168, 174],
      primaryMetric: 'pace',
      ignoreHr: true,
      formCues: ['Napas cepat 2:2 selama kerja berat', 'Jaga dorongan pinggul kuat'],
      executionTips: [
        { title: 'Rep 1 terkontrol', body: 'Masuk RPE 8–9 secara bertahap pada rep 2–4.' },
      ],
      steps: ['WU 8m Z2', '4×2m cepat (7:29–7:49 /km) + 2m jalan', 'CD 8m Z1'],
      note: 'WU 8m Z2 · 4×2m cepat RPE 8–9 · napas cepat 2:2.',
      structuredSteps: [
        { id: 'vw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 480, targetType: 'hr_zone', hrZone: 2 },
        {
          id: 'vr',
          type: 'repeat',
          count: 4,
          steps: [
            {
              id: 'vwork',
              type: 'step',
              kind: 'run',
              durationType: 'time',
              durationValue: 120,
              targetType: 'pace',
              paceRange: [449, 469],
              rpeRange: [8, 9],
              cadenceRange: [168, 174],
              ignoreHr: true,
              note: 'Rep 1 terkontrol',
            },
            { id: 'vrec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 1 },
          ],
        },
        { id: 'vc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 480, targetType: 'hr_zone', hrZone: 1 },
      ],
    };

    const light = buildSessionVariant({ original: vo2Session, mode: 'light', hrZones });
    assert.equal(light.kind, 'recovery');
    assert.equal(light.sessionPattern, 'easy');
    assert.equal(light.primaryMetric, 'hr');
    assert.equal(light.ignoreHr, undefined);
    assert.ok((light.targetRpe?.[1] ?? 99) <= 4);
    assert.deepEqual(light.hr, hrZones.z2Range);
    assert.deepEqual(light.targetCadenceSpm, [162, 166]);
    assert.ok(light.pace && light.pace[0] > vo2Session.pace![1]);
    assert.equal(light.structuredSteps?.some((b) => b.type === 'repeat'), false);

    const allText = JSON.stringify({
      name: light.name,
      steps: light.steps,
      note: light.note,
      formCues: light.formCues,
      executionTips: light.executionTips,
      structuredSteps: light.structuredSteps,
    });
    assert.ok(!/vo2max/i.test(allText));
    assert.ok(!/4×2m|4x2m/i.test(allText));
    assert.ok(!/WU 8m Z2/i.test(allText));
    assert.ok(!/RPE 8–9|RPE 8-9/i.test(allText));
    assert.ok(!/Rep 1 terkontrol/i.test(allText));
    assert.ok(!/napas cepat 2:2/i.test(allText));

    assert.ok(light.distanceKm != null);
    const expectedKmText = `${light.distanceKm.toFixed(1).replace('.', ',')} km`;
    assert.ok(light.note?.includes(expectedKmText), `note "${light.note}" harus memuat ${expectedKmText}`);
  });

  it('mode = light pada tempo & race_pace menurunkan pace ke Easy Z2 dan menghapus RPE berat', () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const tempoSession: PlanSession = {
      id: 'tempo-reg-1',
      weekNo: 3,
      phase: 'build',
      kind: 'speed',
      zone: 'interval',
      name: 'Tempo 2×8 mnt',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 5.2,
      durationMin: 36,
      hr: [160, 173],
      pace: [525, 551],
      sessionPattern: 'tempo',
      targetRpe: [6, 8],
      targetCadenceSpm: [165, 170],
      primaryMetric: 'pace',
      steps: ['2×8 mnt tempo'],
      note: 'Blok tempo 2×8 mnt pada RPE 6–8.',
    };
    const racePaceSession: PlanSession = {
      ...tempoSession,
      id: 'rp-reg-1',
      name: 'Race Pace 3×6 mnt',
      pace: [495, 515],
      sessionPattern: 'race_pace',
      targetRpe: [7, 8],
      targetCadenceSpm: [164, 168],
      note: 'Blok race pace RPE 7–8.',
    };

    for (const orig of [tempoSession, racePaceSession]) {
      const light = buildSessionVariant({ original: orig, mode: 'light', hrZones });
      assert.equal(light.sessionPattern, 'easy');
      assert.ok((light.targetRpe?.[1] ?? 99) <= 4);
      assert.ok(light.pace && light.pace[0] > orig.pace![1]);
      assert.ok(!/tempo|race pace|RPE 6–8|RPE 7–8/i.test(`${light.name} ${light.note ?? ''}`));
      assert.equal(light.ignoreHr, undefined);
    }
  });

  it('mode = light pada easy_strides menghapus blok strides, ignoreHr, dan kadens strides (+12..+20)', () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const easyStrides: PlanSession = {
      id: 'es-reg-1',
      weekNo: 2,
      phase: 'base',
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy Run + Strides',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 4.5,
      durationMin: 35,
      hr: hrZones.z1z2Range,
      sessionPattern: 'easy_strides',
      targetCadenceSpm: [174, 182],
      targetRpe: [7, 8],
      primaryMetric: 'form',
      ignoreHr: true,
      steps: ['Easy 25 mnt', '4×20 dtk strides'],
      note: 'Akselerasi strides 4×20 dtk.\nJaga langkah ringan.',
      structuredSteps: [
        { id: 'ew', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
        { id: 'em', type: 'step', kind: 'run', durationType: 'time', durationValue: 1500, targetType: 'hr_zone', hrZone: 2, cadenceRange: [174, 182], ignoreHr: true },
        {
          id: 'es',
          type: 'repeat',
          count: 4,
          steps: [
            { id: 'esr', type: 'step', kind: 'run', durationType: 'time', durationValue: 20, targetType: 'none', ignoreHr: true, note: 'Strides' },
            { id: 'esc', type: 'step', kind: 'recover', durationType: 'time', durationValue: 60, targetType: 'none' },
          ],
        },
        { id: 'ec', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
      ],
    };

    const light = buildSessionVariant({ original: easyStrides, mode: 'light', hrZones });
    assert.equal(light.sessionPattern, 'easy');
    assert.equal(light.ignoreHr, undefined);
    assert.ok((light.targetRpe?.[1] ?? 99) <= 4);
    assert.deepEqual(light.targetCadenceSpm, [162, 166]);
    assert.equal(light.structuredSteps?.some((b) => b.type === 'repeat'), false);
    assert.ok(light.note?.includes('Strides dihilangkan'));
    assert.ok(light.note?.includes('Jaga langkah ringan.'));
    assert.ok(!/akselerasi strides/i.test(light.note ?? ''));
  });

  it('mode = light pada long menyinkronkan durasi/jarak dan mengganti teks hidrasi lama; mode = rest menghapus metadata lama', () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const longSess: PlanSession = {
      id: 'long-reg-1',
      weekNo: 4,
      phase: 'build',
      kind: 'long',
      zone: 'easy',
      name: 'Long Run Aerobik',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 10.0,
      durationMin: 80,
      hr: hrZones.z1z2Range,
      sessionPattern: 'long',
      steps: ['Long Run 80 mnt'],
      note: 'Hidrasi wajib 600 ml untuk 10 km.',
    };
    const lightLong = buildSessionVariant({ original: longSess, mode: 'light', hrZones });
    assert.ok((lightLong.durationMin ?? 999) < 80);
    assert.ok((lightLong.distanceKm ?? 99) < 10);
    assert.ok(!/600 ml/i.test(lightLong.note ?? ''));
    const kmTxt = `${lightLong.distanceKm!.toFixed(1).replace('.', ',')} km`;
    assert.ok(lightLong.note?.includes(kmTxt));

    const vo2ForRest: PlanSession = {
      ...longSess,
      id: 'vo2-rest-clean',
      kind: 'speed',
      sessionPattern: 'vo2max',
      pace: [449, 469],
      targetRpe: [8, 9],
      targetCadenceSpm: [168, 174],
      primaryMetric: 'pace',
      ignoreHr: true,
      formCues: ['Napas cepat 2:2'],
      executionTips: [{ title: 'Rep 1', body: 'RPE 8–9' }],
    };
    const rest = buildSessionVariant({ original: vo2ForRest, mode: 'rest', hrZones });
    assert.equal(rest.kind, 'rest');
    assert.equal(rest.sessionPattern, undefined);
    assert.equal(rest.targetRpe, undefined);
    assert.equal(rest.targetCadenceSpm, undefined);
    assert.equal(rest.primaryMetric, undefined);
    assert.equal(rest.ignoreHr, undefined);
    assert.equal(rest.formCues, undefined);
    assert.equal(rest.executionTips, undefined);
    assert.equal(rest.pace, undefined);
  });
});

describe('Bug Hunt Tahap 3 (BH-01, BH-04, BH-05)', () => {
  const LIGHT_TODAY = '2026-12-17';
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    age: 32,
    restingHr: 59,
    maxHr: 191,
    hrMethod: 'hrr',
  };

  it('BH-01: adjustSessionForSleep(kurang) pada vo2max/tempo/race_pace/easy_strides/cadence membersihkan panduan berat & menyinkronkan kartu dengan blok', () => {
    const patterns: Array<{
      pattern: PlanSession['sessionPattern'];
      kind: PlanSession['kind'];
      name: string;
      pace: [number, number];
      hr: [number, number];
      rpe: [number, number];
      cadence: [number, number];
      blocks: NonNullable<PlanSession['structuredSteps']>;
    }> = [
      {
        pattern: 'vo2max',
        kind: 'speed',
        name: 'VO2max 4×2m',
        pace: [290, 310],
        hr: [172, 185],
        rpe: [8, 9],
        cadence: [174, 180],
        blocks: [
          { id: 'vw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 480, targetType: 'hr_zone', hrZone: 2 },
          {
            id: 'vr',
            type: 'repeat',
            count: 4,
            steps: [
              { id: 'vw1', type: 'step', kind: 'run', durationType: 'time', durationValue: 120, targetType: 'custom_hr', hrRange: [172, 185], rpeRange: [8, 9], ignoreHr: true, note: 'Rep 1 terkontrol' },
              { id: 'vrec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
          { id: 'vc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 360, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
      {
        pattern: 'tempo',
        kind: 'speed',
        name: 'Tempo 2×8m',
        pace: [330, 350],
        hr: [158, 173],
        rpe: [7, 8],
        cadence: [168, 174],
        blocks: [
          { id: 'tw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 480, targetType: 'hr_zone', hrZone: 2 },
          {
            id: 'tr',
            type: 'repeat',
            count: 2,
            steps: [
              { id: 'tw1', type: 'step', kind: 'run', durationType: 'time', durationValue: 480, targetType: 'custom_hr', hrRange: [158, 173], rpeRange: [7, 8], note: 'Rep 1 terkontrol' },
              { id: 'trec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
          { id: 'tc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 360, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
      {
        pattern: 'race_pace',
        kind: 'speed',
        name: 'Race Pace 3×3m',
        pace: [315, 330],
        hr: [165, 176],
        rpe: [8, 9],
        cadence: [170, 176],
        blocks: [
          { id: 'rw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 480, targetType: 'hr_zone', hrZone: 2 },
          {
            id: 'rr',
            type: 'repeat',
            count: 3,
            steps: [
              { id: 'rw1', type: 'step', kind: 'run', durationType: 'time', durationValue: 180, targetType: 'custom_hr', hrRange: [165, 176], rpeRange: [8, 9], note: 'Rep 1 terkontrol' },
              { id: 'rrec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 90, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
          { id: 'rc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 360, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
      {
        pattern: 'easy_strides',
        kind: 'recovery',
        name: 'Easy + Strides',
        pace: [410, 440],
        hr: [130, 146],
        rpe: [7, 8],
        cadence: [174, 182],
        blocks: [
          { id: 'sw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
          { id: 'sm', type: 'step', kind: 'run', durationType: 'time', durationValue: 1500, targetType: 'hr_zone', hrZone: 2, ignoreHr: true },
          {
            id: 'sr',
            type: 'repeat',
            count: 4,
            steps: [
              { id: 'sr1', type: 'step', kind: 'run', durationType: 'time', durationValue: 20, targetType: 'none', ignoreHr: true, note: 'Strides' },
              { id: 'srec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 60, targetType: 'none' },
            ],
          },
          { id: 'sc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
      {
        pattern: 'cadence',
        kind: 'recovery',
        name: 'Easy + Cadence 3×2m',
        pace: [410, 440],
        hr: [130, 146],
        rpe: [6, 7],
        cadence: [176, 184],
        blocks: [
          { id: 'cw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
          {
            id: 'cr',
            type: 'repeat',
            count: 3,
            steps: [
              { id: 'cr1', type: 'step', kind: 'run', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 2, cadenceRange: [176, 184], note: 'Cadence tinggi' },
              { id: 'crec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 60, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
          { id: 'cc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
        ],
      },
    ];

    for (const tc of patterns) {
      const orig: PlanSession = {
        id: `bh01-${tc.pattern}`,
        weekNo: 2,
        phase: 'build',
        kind: tc.kind,
        zone: tc.kind === 'speed' ? 'interval' : 'easy',
        name: tc.name,
        date: LIGHT_TODAY,
        baseDate: LIGHT_TODAY,
        distanceKm: 6.0,
        durationMin: 40,
        hr: tc.hr,
        pace: tc.pace,
        sessionPattern: tc.pattern,
        targetRpe: tc.rpe,
        targetCadenceSpm: tc.cadence,
        ignoreHr: tc.pattern === 'vo2max' || tc.pattern === 'easy_strides' ? true : undefined,
        formCues: ['Fokus intensitas tinggi'],
        executionTips: [{ title: 'Rep 1 terkontrol', body: 'Dorong RPE 8–9 di blok inti.' }],
        steps: ['WU', tc.name, 'CD'],
        note: 'RPE 8–9 Rep 1 terkontrol',
        structuredSteps: tc.blocks,
      };
      const res = adjustSessionForSleep({
        session: orig,
        sleepCondition: 'kurang',
        profile: HRR_PROFILE,
        workouts: [],
      });
      const serialized = JSON.stringify({
        name: res.session.name,
        note: res.session.note,
        formCues: res.session.formCues,
        executionTips: res.session.executionTips,
        structuredSteps: res.session.structuredSteps,
      });
      assert.ok(!/RPE 8–9|RPE 8-9/i.test(serialized), `${tc.pattern}: masih ada RPE 8–9`);
      assert.ok(!/Rep 1 terkontrol/i.test(serialized), `${tc.pattern}: masih ada Rep 1 terkontrol`);
      assert.equal(res.session.ignoreHr, undefined, `${tc.pattern}: ignoreHr harus dibersihkan`);
      assert.equal(res.session.sessionPattern, 'easy', `${tc.pattern}: sessionPattern harus easy`);
      const paceMid =
        res.session.pace && res.session.pace[0] > 0 && res.session.pace[1] > 0
          ? Math.round((res.session.pace[0] + res.session.pace[1]) / 2)
          : 390;
      const summary = summarizeWorkout(res.session.structuredSteps!, HRR_PROFILE.maxHr!, HRR_PROFILE.restingHr!, paceMid);
      assert.ok(
        Math.abs((res.session.durationMin ?? 0) - summary.durationMin) <= 1,
        `${tc.pattern}: durationMin ${res.session.durationMin} vs blok ${summary.durationMin}`,
      );
      assert.ok(
        Math.abs((res.session.distanceKm ?? 0) - summary.distanceKm) <= 0.15,
        `${tc.pattern}: distanceKm ${res.session.distanceKm} vs blok ${summary.distanceKm}`,
      );
    }
  });

  it('BH-04: adjustSessionForSleep(pendek) menghitung distanceKm dari blok (pace midpoint 705 s/km)', () => {
    const orig: PlanSession = {
      id: 'bh04-long',
      weekNo: 2,
      phase: 'base',
      kind: 'long',
      zone: 'easy',
      name: 'Long Run',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 6.0,
      durationMin: 45,
      hr: [130, 145],
      steps: ['Long'],
    };
    const res = adjustSessionForSleep({
      session: orig,
      sleepCondition: 'pendek',
      profile: HRR_PROFILE,
      workouts: [],
    });
    const expected = summarizeWorkout(res.session.structuredSteps!, HRR_PROFILE.maxHr!, HRR_PROFILE.restingHr!, 705);
    assert.equal(res.session.durationMin, 20);
    assert.equal(res.session.distanceKm, expected.distanceKm);
    assert.equal(res.session.distanceKm, 1.7);
  });

  it('BH-05: buildSessionVariant(light) pada sesi cadence mengubah repeat block menjadi blok easy kontinu', () => {
    const hrZones = resolveAdaptationHrZones(HRR_PROFILE, []);
    const cadenceSession: PlanSession = {
      id: 'bh05-cad',
      weekNo: 2,
      phase: 'base',
      kind: 'recovery',
      zone: 'easy',
      name: 'Easy + Cadence 3×2m',
      date: LIGHT_TODAY,
      baseDate: LIGHT_TODAY,
      distanceKm: 3.5,
      durationMin: 25,
      hr: hrZones.z1z2Range,
      sessionPattern: 'cadence',
      targetCadenceSpm: [176, 184],
      steps: ['WU 5m', '3×(2m kadens / 1m jog)', 'CD 5m'],
      structuredSteps: [
        { id: 'cw', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
        {
          id: 'cr',
          type: 'repeat',
          count: 3,
          steps: [
            { id: 'cr1', type: 'step', kind: 'run', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 2, cadenceRange: [176, 184] },
            { id: 'crec', type: 'step', kind: 'recover', durationType: 'time', durationValue: 60, targetType: 'hr_zone', hrZone: 1 },
          ],
        },
        { id: 'cc', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 300, targetType: 'hr_zone', hrZone: 1 },
      ],
    };

    const light = buildSessionVariant({ original: cadenceSession, mode: 'light', hrZones });
    assert.equal(light.sessionPattern, 'easy');
    assert.equal(
      light.structuredSteps?.some((b) => b.type === 'repeat'),
      false,
      'Blok repeat cadence 3×2m harus diubah menjadi blok easy kontinu',
    );
  });
});

describe('projectAcwrForAdaptiveMode: evaluatedOn & label proyeksi Beranda', () => {
  const PROJ_TODAY = '2026-12-21';
  const PROJ_NOW = new Date('2026-12-21T08:00:00').getTime();
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    restingHr: 59,
    maxHr: 195,
    hrMethod: 'hrr',
    targetRaceDate: 0,
  };

  const history: Workout[] = Array.from({ length: 12 }, (_, idx) => {
    const daysAgo = 1 + idx * 2;
    return {
      date: PROJ_NOW - daysAgo * DAY_MS,
      source: 'fit' as const,
      workoutType: 'easy' as const,
      distanceKm: 5,
      durationSec: 2100,
      avgPaceSecPerKm: 420,
      avgHr: 148,
      maxHr: 158,
      avgCadence: 164,
      elevationGain: 15,
      rpe: 4,
      laps: [],
    };
  });

  it('target dalam jendela 7 hari -> evaluatedOn "target" dengan zona sesuai endZone', () => {
    const workloadV2 = calcWorkloadMetricsV2(history, HRR_PROFILE, PROJ_NOW);
    const targetDate = addDays(PROJ_TODAY, 2);
    const targetSession = makeSession({
      id: 'eval-target-in-window',
      date: targetDate,
      kind: 'speed',
      name: 'Tempo 30m',
      durationMin: 30,
      distanceKm: 4.5,
    });
    const proj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [targetSession],
      targetDate,
      targetSession,
      mode: 'normal',
      workouts: history,
      profile: HRR_PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    assert.ok(proj);
    assert.equal(proj.evaluatedOn, 'target');
    assert.ok(proj.endZone.length > 0);
    assert.ok(proj.endZoneLabel.length > 0);
  });

  it('tanpa target (atau target di luar jendela 7 hari) -> evaluatedOn "end"', () => {
    const workloadV2 = calcWorkloadMetricsV2(history, HRR_PROFILE, PROJ_NOW);
    const noTargetProj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [],
      targetDate: null,
      targetSession: null,
      mode: 'normal',
      workouts: history,
      profile: HRR_PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    assert.ok(noTargetProj);
    assert.equal(noTargetProj.evaluatedOn, 'end');

    const farDate = addDays(PROJ_TODAY, 10);
    const farSession = makeSession({
      id: 'eval-target-far',
      date: farDate,
      kind: 'long',
      name: 'Long Run',
      durationMin: 60,
      distanceKm: 8,
    });
    const farProj = projectAcwrForAdaptiveMode({
      workloadV2,
      resolvedItems: [farSession],
      targetDate: farDate,
      targetSession: farSession,
      mode: 'normal',
      workouts: history,
      profile: HRR_PROFILE,
      todayIso: PROJ_TODAY,
      now: PROJ_NOW,
    })!;
    assert.ok(farProj);
    assert.equal(farProj.evaluatedOn, 'end');
  });

  it('Beranda memakai endZone/endZoneLabel dari proyeksi dan label "ACWR di hari sesi" vs "ACWR 7 hari"', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../components/Beranda.tsx', import.meta.url), 'utf8');
    assert.equal(src.includes('classifyAcwrWithFloor('), false);
    assert.match(src, /acwrProjection7d\.endZone/);
    assert.match(src, /acwrProjection7d\.endZoneLabel/);
    assert.match(src, /ACWR di hari sesi/);
    assert.match(src, /ACWR 7 hari/);
  });
});

// ───────── Matriks Universal 3×3 (Normal/Ringan/Rest × Cukup/Kurang/Pendek) ─────────

describe('Matriks Adaptasi Universal 3×3 & Invariant Steps/Monotonisitas', () => {
  const HRR_PROFILE: UserProfile = {
    ...PROFILE,
    age: 34,
    restingHr: 58,
    maxHr: 186,
    hrMethod: 'hrr',
    targetRaceDate: 0,
  };
  const MATRIX_TODAY = '2026-06-15';
  const MATRIX_NOW = new Date('2026-06-15T06:00:00Z').getTime();

  function makeHistory(): Workout[] {
    return Array.from({ length: 14 }, (_, idx) => {
      const daysAgo = 1 + idx;
      return {
        date: MATRIX_NOW - daysAgo * DAY_MS,
        source: 'fit' as const,
        workoutType: 'easy' as const,
        distanceKm: 5,
        durationSec: 2100,
        avgPaceSecPerKm: 420,
        avgHr: 145,
        maxHr: 156,
        avgCadence: 166,
        elevationGain: 15,
        rpe: 4,
        laps: [],
      };
    });
  }

  function sumBlocksSec(blocks: PlanSession['structuredSteps']): number {
    if (!blocks || blocks.length === 0) return 0;
    return blocks.reduce((acc, b) => {
      if (b.type === 'step') {
        if (b.durationType !== 'time') return acc;
        assert.ok(b.durationValue !== undefined, 'b.durationValue harus terdefinisi untuk step time');
        return acc + b.durationValue;
      }
      const cycle = b.steps.reduce((s, st) => {
        if (st.durationType !== 'time') return s;
        assert.ok(st.durationValue !== undefined, 'st.durationValue harus terdefinisi untuk sub-step time');
        return s + st.durationValue;
      }, 0);
      return acc + b.count * cycle;
    }, 0);
  }

  function sumWarmCoolSec(blocks: PlanSession['structuredSteps']): number {
    if (!blocks || blocks.length === 0) return 0;
    return blocks.reduce((acc, b) => {
      if (b.type === 'step' && (b.kind === 'warmup' || b.kind === 'cooldown') && b.durationType === 'time') {
        assert.ok(b.durationValue !== undefined, 'b.durationValue harus terdefinisi untuk warmup/cooldown');
        return acc + b.durationValue;
      }
      return acc;
    }, 0);
  }

  const history = makeHistory();
  const workloadV2 = calcWorkloadMetricsV2(history, HRR_PROFILE, MATRIX_NOW);
  const hz = resolveAdaptationHrZones(HRR_PROFILE, history);

  const matrixCases: Array<{
    label: string;
    session: PlanSession;
    expectWalkRunKeepInLight?: boolean;
    expectQualityDowngrade?: boolean;
    expectStridesStripped?: boolean;
    expectVeryShortWalkOnKurang?: boolean;
  }> = [
    {
      label: 'Easy Run normal (35 mnt)',
      session: makeSession({
        id: 'mx-easy-35',
        date: MATRIX_TODAY,
        kind: 'recovery',
        name: 'Easy Run',
        durationMin: 35,
        distanceKm: 5.0,
        zone: 'easy',
        hr: hz.z1z2Range,
      }),
    },
    {
      label: 'Sesi pendek (< 20 mnt: 18 mnt)',
      session: makeSession({
        id: 'mx-short-18',
        date: MATRIX_TODAY,
        kind: 'recovery',
        name: 'Easy Run Pendek',
        durationMin: 18,
        distanceKm: 2.5,
        zone: 'easy',
        hr: hz.z1z2Range,
      }),
    },
    {
      label: 'Sesi sangat pendek (< 15 mnt setelah pangkas: 14 mnt)',
      session: makeSession({
        id: 'mx-ultrashort-14',
        date: MATRIX_TODAY,
        kind: 'recovery',
        name: 'Shakeout',
        durationMin: 14,
        distanceKm: 2.0,
        zone: 'easy',
        hr: hz.z1z2Range,
      }),
      expectVeryShortWalkOnKurang: true,
    },
    {
      label: 'Easy + Strides (35 mnt)',
      session: makeSession({
        id: 'mx-easy-strides',
        date: MATRIX_TODAY,
        kind: 'recovery',
        name: 'Easy Run + 4× Strides',
        sessionPattern: 'easy_strides',
        durationMin: 35,
        distanceKm: 5.0,
        zone: 'easy',
        hr: hz.z1z2Range,
        steps: ['Easy 30 mnt', '4×15 dtk strides'],
      }),
      expectStridesStripped: true,
    },
    {
      label: 'Walk-Run 6×(1m Jog / 2m Jalan) 24 mnt',
      session: makeSession({
        id: 'mx-walk-run',
        date: MATRIX_TODAY,
        kind: 'recovery',
        name: '6×(1m Jog / 2m Jalan)',
        durationMin: 24,
        distanceKm: 3.0,
        zone: 'easy',
        hr: hz.z1z2Range,
        steps: ['Pemanasan 3 mnt', '6×(1m Jog / 2m Jalan)', 'Pendinginan 3 mnt'],
        structuredSteps: [
          { id: 'w', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 180, targetType: 'hr_zone', hrZone: 1 },
          {
            id: 'rep',
            type: 'repeat',
            count: 6,
            steps: [
              { id: 'j', type: 'step', kind: 'run', durationType: 'time', durationValue: 60, targetType: 'hr_zone', hrZone: 2 },
              { id: 'wk', type: 'step', kind: 'recover', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
          { id: 'c', type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 180, targetType: 'hr_zone', hrZone: 1 },
        ],
      }),
      expectWalkRunKeepInLight: true,
    },
    {
      label: 'Quality Interval tanpa sessionPattern (40 mnt)',
      session: makeSession({
        id: 'mx-interval',
        date: MATRIX_TODAY,
        kind: 'speed',
        name: 'Quality 20%: 6×(2m Lari / 2m Jalan)',
        durationMin: 40,
        distanceKm: 5.0,
        zone: 'interval',
        hr: [155, 170],
        steps: ['10 menit warmup', '6× [2m cepat + 2m jalan]'],
        structuredSteps: [
          { id: 'w', type: 'step', kind: 'warmup', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 2 },
          {
            id: 'rep',
            type: 'repeat',
            count: 6,
            steps: [
              { id: 'r1', type: 'step', kind: 'run', durationType: 'time', durationValue: 120, targetType: 'custom_hr', hrRange: [155, 170] },
              { id: 'rec1', type: 'step', kind: 'recover', durationType: 'time', durationValue: 120, targetType: 'hr_zone', hrZone: 1 },
            ],
          },
        ],
      }),
      expectQualityDowngrade: true,
    },
    {
      label: 'Quality Tempo dengan sessionPattern (35 mnt)',
      session: makeSession({
        id: 'mx-tempo',
        date: MATRIX_TODAY,
        kind: 'speed',
        name: 'Tempo 35 Menit',
        sessionPattern: 'tempo',
        durationMin: 35,
        distanceKm: 5.5,
        zone: 'interval',
        hr: [158, 172],
        steps: ['Tempo 35 mnt'],
      }),
      expectQualityDowngrade: true,
    },
  ];

  for (const tc of matrixCases) {
    it(`memenuhi seluruh invariant pada ${tc.label}`, () => {
      // Sumbu tidur: Pendek <= Kurang <= Cukup
      const cukup = adjustSessionForSleep({ session: tc.session, sleepCondition: 'cukup', profile: HRR_PROFILE, workouts: history });
      const kurang = adjustSessionForSleep({ session: tc.session, sleepCondition: 'kurang', profile: HRR_PROFILE, workouts: history });
      const pendek = adjustSessionForSleep({ session: tc.session, sleepCondition: 'pendek', profile: HRR_PROFILE, workouts: history });

      assert.ok((pendek.session.durationMin ?? 0) <= (kurang.session.durationMin ?? 0), `${tc.label}: durasi pendek > kurang`);
      assert.ok((kurang.session.durationMin ?? 0) <= (cukup.session.durationMin ?? 0), `${tc.label}: durasi kurang > cukup`);
      assert.ok((pendek.session.distanceKm ?? 0) <= (kurang.session.distanceKm ?? 0), `${tc.label}: jarak pendek > kurang`);
      assert.ok((kurang.session.distanceKm ?? 0) <= (cukup.session.distanceKm ?? 0), `${tc.label}: jarak kurang > cukup`);

      // Invariant steps sum, durationMin sync, dan proporsi WU+CD <= 30%
      for (const [cond, variant] of [['kurang', kurang.session], ['pendek', pendek.session]] as const) {
        const totalSec = sumBlocksSec(variant.structuredSteps);
        assert.equal(
          variant.durationMin,
          Math.round(totalSec / 60),
          `${tc.label} (${cond}): durationMin tidak sinkron dengan sum(steps.duration)`,
        );
        const wcSec = sumWarmCoolSec(variant.structuredSteps);
        if (totalSec >= 360) {
          assert.ok(
            wcSec / totalSec <= 0.301,
            `${tc.label} (${cond}): proporsi WU+CD ${(wcSec / totalSec).toFixed(2)} melebihi 30%`,
          );
        }
        // Zona HR selalu dinamis dari profil
        if (variant.hr) {
          assert.ok(variant.hr[0] >= hz.z1Range[0] && variant.hr[1] <= hz.z2Range[1]);
        }
      }

      // Aturan khusus per tipe sesi
      if (tc.expectStridesStripped) {
        assert.doesNotMatch(kurang.session.name, /strides|\+\s*\d+[×x]/i);
        assert.doesNotMatch(pendek.session.name, /strides|\+\s*\d+[×x]/i);
      }
      if (tc.expectVeryShortWalkOnKurang) {
        assert.match(kurang.session.name, /Jalan Santai/i);
        assert.match(pendek.session.name, /Jalan Santai/i);
      }
      if (tc.expectWalkRunKeepInLight) {
        const rep = kurang.session.structuredSteps?.find((b) => b.type === 'repeat');
        assert.ok(rep && rep.type === 'repeat', 'Walk-Run harus tetap menjaga struktur repeat di mode kurang');
        assert.ok(Number.isInteger(rep.count) && rep.count >= 1 && rep.count < 6, `Repetisi harus bulat & terpotong (<6), aktual: ${rep.count}`);
        // Pada pendek (forceContinuousRecovery), nama tidak boleh menyisakan label repetisi lama
        assert.doesNotMatch(pendek.session.name, /6×\(1m/i);
      }
      if (tc.expectQualityDowngrade) {
        assert.equal(kurang.session.kind, 'recovery');
        assert.equal(pendek.session.kind, 'recovery');
        assert.ok(kurang.session.structuredSteps?.every((b) => b.type !== 'repeat'));
        assert.ok(pendek.session.structuredSteps?.every((b) => b.type !== 'repeat'));
        const wu = kurang.session.structuredSteps?.find((b) => b.type === 'step' && b.kind === 'warmup');
        assert.ok(wu && wu.type === 'step');
        assert.ok(wu.durationValue !== undefined, 'wu.durationValue harus terdefinisi');
        assert.ok(wu.durationValue >= 300, 'Warmup aman Quality minimal 300 detik');
      }

      // Sumbu mode: Rest <= Ringan <= Normal (durasi, jarak, dan proyeksi ACWR)
      const normalVar = buildSessionVariant({ original: tc.session, mode: 'normal', hrZones: hz });
      const lightVar = buildSessionVariant({ original: tc.session, mode: 'light', hrZones: hz });
      const restVar = buildSessionVariant({ original: tc.session, mode: 'rest', hrZones: hz });

      assert.ok((restVar.durationMin ?? 0) <= (lightVar.durationMin ?? 0));
      assert.ok((lightVar.durationMin ?? 0) <= (normalVar.durationMin ?? 0));
      assert.ok((restVar.distanceKm ?? 0) <= (lightVar.distanceKm ?? 0));
      assert.ok((lightVar.distanceKm ?? 0) <= (normalVar.distanceKm ?? 0));

      const projNormal = projectAcwrForAdaptiveMode({
        workloadV2,
        resolvedItems: [tc.session],
        targetDate: MATRIX_TODAY,
        targetSession: tc.session,
        mode: 'normal',
        workouts: history,
        profile: HRR_PROFILE,
        todayIso: MATRIX_TODAY,
        now: MATRIX_NOW,
      })!;
      const projLight = projectAcwrForAdaptiveMode({
        workloadV2,
        resolvedItems: [tc.session],
        targetDate: MATRIX_TODAY,
        targetSession: tc.session,
        mode: 'light',
        severeRecovery: false,
        workouts: history,
        profile: HRR_PROFILE,
        todayIso: MATRIX_TODAY,
        now: MATRIX_NOW,
      })!;
      const projSevere = projectAcwrForAdaptiveMode({
        workloadV2,
        resolvedItems: [tc.session],
        targetDate: MATRIX_TODAY,
        targetSession: tc.session,
        mode: 'light',
        severeRecovery: true,
        workouts: history,
        profile: HRR_PROFILE,
        todayIso: MATRIX_TODAY,
        now: MATRIX_NOW,
      })!;
      const projRest = projectAcwrForAdaptiveMode({
        workloadV2,
        resolvedItems: [tc.session],
        targetDate: MATRIX_TODAY,
        targetSession: tc.session,
        mode: 'rest',
        workouts: history,
        profile: HRR_PROFILE,
        todayIso: MATRIX_TODAY,
        now: MATRIX_NOW,
      })!;

      assert.ok(Number.isFinite(projNormal.projectedAcwr) && Number.isFinite(projRest.projectedAcwr));
      assert.ok(projRest.targetDayTrimp <= projSevere.targetDayTrimp, `${tc.label}: TRIMP rest > pendek`);
      assert.ok(projSevere.targetDayTrimp <= projLight.targetDayTrimp, `${tc.label}: TRIMP pendek > kurang`);
      assert.ok(projLight.targetDayTrimp <= projNormal.targetDayTrimp, `${tc.label}: TRIMP kurang > normal`);
      assert.ok(projRest.projectedAcwr <= projSevere.projectedAcwr + 1e-6, `${tc.label}: ACWR rest > pendek`);
      assert.ok(projSevere.projectedAcwr <= projLight.projectedAcwr + 1e-6, `${tc.label}: ACWR pendek > kurang`);
      assert.ok(projLight.projectedAcwr <= projNormal.projectedAcwr + 1e-6, `${tc.label}: ACWR kurang > normal`);
      assert.ok(projRest.projectedEndAcwr <= projLight.projectedEndAcwr + 1e-6, `${tc.label}: End ACWR rest > light`);
      assert.ok(projLight.projectedEndAcwr <= projNormal.projectedEndAcwr + 1e-6, `${tc.label}: End ACWR light > normal`);
    });
  }

  it('menjelaskan sumber perubahan secara eksplisit saat override manual aktif bersama tidur Kurang/Pendek', () => {
    const easy = makeSession({
      id: 'mx-override-easy',
      date: MATRIX_TODAY,
      kind: 'recovery',
      name: 'Easy Run',
      durationMin: 35,
      distanceKm: 5.0,
      zone: 'easy',
      hr: hz.z1z2Range,
    });
    const baseState = addCustomSession(DEFAULT_SCHEDULE_STATE, easy);

    const lightWithShortSleep = applyAdaptiveSleepSchedule({
      state: baseState,
      resolvedItems: [easy],
      todayIso: MATRIX_TODAY,
      sleepStatus: 'kurang',
      modeOverride: 'light',
      profile: HRR_PROFILE,
      workouts: history,
      now: MATRIX_NOW,
    });
    assert.ok(lightWithShortSleep.reason !== null, 'lightWithShortSleep.reason harus terisi');
    assert.match(lightWithShortSleep.reason, /tidur kurang|5[–-]6 jam/i);
    assert.match(lightWithShortSleep.reason, /manual|override/i);

    const normalOverrideWithShortSleep = applyAdaptiveSleepSchedule({
      state: baseState,
      resolvedItems: [easy],
      todayIso: MATRIX_TODAY,
      sleepStatus: 'pendek',
      modeOverride: 'normal',
      profile: HRR_PROFILE,
      workouts: history,
      now: MATRIX_NOW,
    });
    assert.ok(normalOverrideWithShortSleep.reason !== null, 'normalOverrideWithShortSleep.reason harus terisi');
    assert.match(normalOverrideWithShortSleep.reason, /tidur pendek|<5 jam/i);
    assert.match(normalOverrideWithShortSleep.reason, /manual|override|mempertahankan/i);

    const restWithShortSleep = applyAdaptiveSleepSchedule({
      state: baseState,
      resolvedItems: [easy],
      todayIso: MATRIX_TODAY,
      sleepStatus: 'pendek',
      modeOverride: 'rest',
      profile: HRR_PROFILE,
      workouts: history,
      now: MATRIX_NOW,
    });
    assert.ok(restWithShortSleep.reason !== null, 'restWithShortSleep.reason harus terisi');
    assert.match(restWithShortSleep.reason, /tidur pendek|<5 jam/i);
    assert.match(restWithShortSleep.reason, /manual|override/i);
  });
});

describe('Pemisahan status reschedule (originalDate) vs contentLocked', () => {
  it('1) sesi yang hanya di-reschedule (originalDate terisi, contentLocked: false) tetap beradaptasi saat tidur Pendek (<5 jam)', () => {
    const satIso = addDays(TODAY_ISO, -1);
    const baseSession = makeSession({
      id: 'resched-1',
      date: satIso,
      baseDate: satIso,
      kind: 'recovery',
      name: 'Easy Run Sabtu',
      durationMin: 40,
      distanceKm: 6.0,
    });
    const movedState = updateCustomSession(
      { ...DEFAULT_SCHEDULE_STATE, customSessions: [baseSession] },
      baseSession.id,
      { date: TODAY_ISO, contentLocked: false },
    );
    const movedSession = movedState.customSessions![0];
    assert.equal(movedSession.date, TODAY_ISO);
    assert.equal(movedSession.originalDate, satIso);
    assert.equal(movedSession.rescheduledFromDate, satIso);
    assert.equal(movedSession.status, 'rescheduled');
    assert.equal(movedSession.contentLocked, false);
    assert.equal(movedSession.manualLocked, undefined);
    assert.equal(isSessionContentLocked(movedSession), false);
    assert.equal(isSessionProtectedFromSleepAdaptation(movedSession, []), false);

    // Backup round-trip mempertahankan originalDate & contentLocked: false
    const normalized = normalizeScheduleState(JSON.parse(JSON.stringify(movedState)));
    assert.ok(normalized);
    const rehydrated = normalized.customSessions![0];
    assert.equal(rehydrated.originalDate, satIso);
    assert.equal(rehydrated.contentLocked, false);
    assert.equal(isSessionContentLocked(rehydrated), false);

    // Tidur Pendek (<5 jam) tetap menyesuaikan sesi hasil geser secara otomatis
    const adapted = applyAdaptiveSleepSchedule({
      state: normalized,
      resolvedItems: normalized.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(adapted.blockedByGuard, null);
    assert.equal(adapted.changed, true);
    const adaptedSession = adapted.state.customSessions!.find((s) => s.id === 'resched-1')!;
    assert.ok(adaptedSession.sleepAdaptation, 'sleepAdaptation harus aktif pada sesi hasil reschedule');
    assert.ok(
      adaptedSession.sleepAdaptation!.mode === 'light' ||
        adaptedSession.sleepAdaptation!.mode === 'rest',
    );
  });

  it('2) sesi dengan contentLocked: true (dan backup lama manualLocked: true) tertahan sampai unlockSessionContent dipanggil', () => {
    const lockedSession = makeSession({
      id: 'lock-1',
      date: TODAY_ISO,
      kind: 'recovery',
      name: 'Easy Run Custom',
      durationMin: 40,
      distanceKm: 6.0,
      contentLocked: true,
    });
    assert.equal(isSessionContentLocked(lockedSession), true);
    assert.equal(
      isSessionContentLocked({ manualLocked: true }),
      true,
      'backup lama dengan manualLocked: true tanpa contentLocked tetap dianggap terkunci',
    );
    assert.equal(
      isSessionContentLocked({ manualLocked: true, contentLocked: false }),
      false,
      'contentLocked: false eksplisit harus membuka kunci meski manualLocked lama masih true',
    );

    const lockedState: ScheduleState = {
      ...DEFAULT_SCHEDULE_STATE,
      customSessions: [lockedSession],
    };
    const blockedRes = applyAdaptiveSleepSchedule({
      state: lockedState,
      resolvedItems: [lockedSession],
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(blockedRes.blockedByGuard, 'manual_locked');
    assert.equal(blockedRes.state.customSessions![0].sleepAdaptation, undefined);

    // Setelah dibuka kuncinya, adaptasi tidur langsung berjalan
    const unlockedState = unlockSessionContent(lockedState, lockedSession.id);
    const unlockedSession = unlockedState.customSessions![0];
    assert.equal(unlockedSession.contentLocked, false);
    assert.equal(unlockedSession.manualLocked, undefined);
    assert.equal(isSessionContentLocked(unlockedSession), false);

    const afterUnlock = applyAdaptiveSleepSchedule({
      state: unlockedState,
      resolvedItems: unlockedState.customSessions!,
      todayIso: TODAY_ISO,
      sleepStatus: 'short',
      profile: PROFILE,
      workouts: WORKOUTS,
      now: NOW,
    });
    assert.equal(afterUnlock.blockedByGuard, null);
    assert.equal(afterUnlock.changed, true);
    assert.ok(afterUnlock.state.customSessions![0].sleepAdaptation);
  });
});

