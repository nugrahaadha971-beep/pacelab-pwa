// Evaluasi analisis per sesi latihan berbasis pola sesi (`sessionPattern`), kurikulum, & zona HR dinamis.
// Murni (tanpa UI/DOM) agar dapat diuji langsung dengan node:test.
import type { CurriculumId, PlanSession, SessionPattern, UserProfile, Workout, Zone } from '../types.ts';
import {
  compareWithPrevious,
  detectPatternFromPlanSession,
  extractEasyStridesBreakdown,
  extractIntervalBreakdown,
  extractLongRunBreakdown,
  extractRaceTestBreakdown,
  extractTempoBreakdown,
  findPreviousSamePatternWorkout,
  matchPlanForWorkout,
  PATTERN_PROFILES,
  resolveSessionPattern,
  type EasyStridesPhaseBreakdown,
  type IntervalPhaseBreakdown,
  type LongRunBreakdown,
  type PatternComparisonResult,
  type PatternEditInput,
  type RaceTestBreakdown,
  type SessionPatternProfile,
  type TempoPhaseBreakdown,
} from './sessionPatterns.ts';
import { DAY_MS, safeDivide } from '../core/math.ts';
import { getWorkoutWalkShare } from '../core/walkShare.ts';
import { cardiacDrift } from './drift.ts';
import { efficiencyFactor, sessionTrimp } from './workloadBase.ts';
import { calcHrZonePresetRange, detectHrZoneLabel, hrRange, resolveMaxHr, zoneRestingHr } from '../core/hrZones.ts';
import { mafHr, type MafAdjustment } from '../core/maf.ts';
import { DRIFT_MAX_WALK_SHARE, DRIFT_MIN_WORK_SEC, MAX_VALID_CADENCE_SPM } from '../thresholds.ts';

export { matchPlanForWorkout };
export type { SessionPattern };

export type SessionVerdictStatus = 'optimal' | 'caution' | 'off_target' | 'incomplete';
export type SessionCheckTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';
export type EvaluatedZone = Zone | 'tempo' | 'walk';

export interface SessionCheck {
  key: 'hr' | 'drift' | 'pacing' | 'schedule_ef';
  tone: SessionCheckTone;
  title: string;
  detail: string;
}

export interface SessionAnalysisContext {
  profile: UserProfile;
  curriculum: CurriculumId;
  mafAdjustment?: MafAdjustment;
  easyPaceSecPerKm?: number | null;
  mafPaceSecPerKm?: number | null;
  targetRacePaceSecPerKm?: number | null;
  baselineEf?: number | null;
  plannedSessions?: readonly PlanSession[];
  previousWorkouts?: readonly Workout[];
  workoutEditOverride?: PatternEditInput;
}

export interface SessionMetricsSnapshot {
  avgHr: number | null;
  maxHr: number | null;
  peakHr: number | null;
  avgHrrPct: number | null;
  avgHrPctLabel: string | null;
  hrInZonePct: number | null;
  driftPct: number | null;
  driftReason: string | null;
  ef: number | null;
  runEf: number | null;
  efDiffPct: number | null;
  trimp: number;
  calories: number | null;
  runPaceSecPerKm: number | null;
  runAvgCadence: number | null;
  maxCadence: number | null;
  runAvgStepLengthM: number | null;
  runAvgHr: number | null;
  walkPaceSecPerKm: number | null;
  walkAvgHr: number | null;
  biomechanicalNote: string | null;
  firstHalfPaceSec: number | null;
  secondHalfPaceSec: number | null;
  splitDeltaSec: number | null; // positif = paruh kedua melambat, negatif = negative split
  plannedMin: number | null;
  actualMin: number;
}

export interface SessionAnalysis {
  workout: Workout;
  matchedPlan: PlanSession | null;
  pattern: SessionPattern;
  patternLabel: string;
  patternChipLabel: string;
  patternProfile: SessionPatternProfile;
  comparison: PatternComparisonResult;
  intervalFitNote: string | null;
  easyStridesBreakdown?: EasyStridesPhaseBreakdown;
  intervalBreakdown?: IntervalPhaseBreakdown;
  tempoBreakdown?: TempoPhaseBreakdown;
  longRunBreakdown?: LongRunBreakdown;
  raceTestBreakdown?: RaceTestBreakdown;
  targetZone: EvaluatedZone;
  targetZoneLabel: string;
  targetHrRange: [number, number] | null;
  isHrPrimary: boolean;
  status: SessionVerdictStatus;
  verdictLabel: string;
  summary: string;
  nextAction: string;
  checks: SessionCheck[];
  metrics: SessionMetricsSnapshot;
}

export interface PeriodComplianceSummary {
  total: number;
  evaluated: number;
  optimal: number;
  caution: number;
  offTarget: number;
  incomplete: number;
  compliancePct: number | null;
  avgMafHr: number | null;
  avgDriftPct: number | null;
}

const dec1 = (x: number) => x.toFixed(1).replace('.', ',');
const dec2 = (x: number) => x.toFixed(2).replace('.', ',');
const fmtMmSs = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type HrCompliance = 'in_zone' | 'spike' | 'over' | 'under' | 'missing' | 'no_target';

function presetRange(
  zoneNum: 1 | 2 | 3 | 4 | 5,
  maxHr: number | null,
  restHr: number | null,
): [number, number] | null {
  const r = calcHrZonePresetRange(zoneNum, maxHr, restHr);
  return r ? [r.min, r.max] : null;
}

function isLegacyAutoRange(
  range: [number, number] | null | undefined,
  zone: Zone,
  maxHr: number | null,
  mafTarget: number | null,
): boolean {
  if (!range || zone === 'maf') return false;
  const legacy = hrRange(zone, maxHr, mafTarget);
  return legacy != null && legacy[0] === range[0] && legacy[1] === range[1];
}

function buildTargetZoneLabel(
  zone: EvaluatedZone,
  profile: UserProfile,
  maxHr: number | null,
  range: [number, number] | null,
  matchedPlan: PlanSession | null,
): string {
  if (zone === 'maf') return 'Zona MAF (180 − usia; 165 untuk usia ≤ 16)';
  const restHr = zoneRestingHr(profile);
  const usesHrr = restHr != null && Number.isFinite(restHr) && restHr > 0 && maxHr != null && maxHr > restHr;
  const methodTag = usesHrr ? 'HRR' : 'HRmaks';

  if (matchedPlan?.hr && range && (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-'))) {
    const detected = detectHrZoneLabel(range, undefined, maxHr, restHr);
    if (!detected) return `Target Sesi (% ${methodTag})`;
    return detected.includes('HRR') || detected.includes('HRmaks')
      ? `${detected} · Target Sesi`
      : `${detected} · Target Sesi (% ${methodTag})`;
  }

  switch (zone) {
    case 'walk':
      return `Zona 1 · Pemulihan Aktif (50–60% ${methodTag})`;
    case 'easy':
      return `Zona 2 · Aerobik (60–70% ${methodTag})`;
    case 'tempo':
      return `Zona 3 · Tempo (70–80% ${methodTag})`;
    case 'interval':
      return `Zona 4 · Ambang (80–90% ${methodTag})`;
    case 'test':
      return `Zona 4 · Tes (80–90% ${methodTag})`;
    case 'race':
      return `Zona 4–5 · Lomba (80–100% ${methodTag})`;
  }
}

function resolveZoneAndHr(
  workout: Workout,
  pattern: SessionPattern,
  ctx: SessionAnalysisContext,
  matchedPlan: PlanSession | null,
  maxHr: number | null,
  mafTarget: number | null,
): { zone: EvaluatedZone; range: [number, number] | null; isHrPrimary: boolean } {
  const restHr = zoneRestingHr(ctx.profile);
  const presetForEvaluated = (z: EvaluatedZone): [number, number] | null => {
    if (z === 'maf') return hrRange('maf', maxHr, mafTarget);
    if (z === 'walk') return presetRange(1, maxHr, restHr);
    if (z === 'easy') return presetRange(2, maxHr, restHr);
    if (z === 'tempo') return presetRange(3, maxHr, restHr);
    if (z === 'interval' || z === 'test') return presetRange(4, maxHr, restHr);
    const z4 = presetRange(4, maxHr, restHr);
    const z5 = presetRange(5, maxHr, restHr);
    return z4 && z5 ? [z4[0], z5[1]] : (z4 ?? z5);
  };

  if (workout.workoutType === 'walk') {
    return { zone: 'walk', range: presetForEvaluated('walk'), isHrPrimary: false };
  }

  const isHrCurriculum = ctx.curriculum === 'progressive5k' || ctx.curriculum === 'beginner8020';

  const planPattern = matchedPlan ? detectPatternFromPlanSession(matchedPlan, workout.workoutType) : null;
  const planMatchesPattern = planPattern === pattern;

  if (pattern === 'recovery') {
    const customZ1 =
      planMatchesPattern &&
      matchedPlan?.hr &&
      (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-')) &&
      detectHrZoneLabel(matchedPlan.hr, undefined, maxHr, restHr) === 'Zona 1';
    return {
      zone: 'walk',
      range: customZ1 ? (matchedPlan?.hr ?? null) : presetForEvaluated('walk'),
      isHrPrimary: true,
    };
  }

  if (pattern === 'tempo') {
    const useMatched =
      planMatchesPattern &&
      matchedPlan?.hr &&
      (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-') || !isLegacyAutoRange(matchedPlan.hr, 'interval', maxHr, mafTarget));
    return {
      zone: 'tempo',
      range: useMatched ? (matchedPlan?.hr ?? null) : presetForEvaluated('tempo'),
      isHrPrimary: false,
    };
  }

  if (pattern === 'interval') {
    const useMatched =
      planMatchesPattern &&
      matchedPlan?.hr &&
      (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-') || !isLegacyAutoRange(matchedPlan.hr, 'interval', maxHr, mafTarget));
    return {
      zone: 'interval',
      range: useMatched ? (matchedPlan?.hr ?? null) : presetForEvaluated('interval'),
      isHrPrimary: false,
    };
  }

  if (pattern === 'race_test') {
    const z: EvaluatedZone = matchedPlan?.test ? 'test' : 'race';
    const useMatched =
      planMatchesPattern &&
      matchedPlan?.hr &&
      (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-') || !isLegacyAutoRange(matchedPlan.hr, z, maxHr, mafTarget));
    return {
      zone: z,
      range: useMatched ? (matchedPlan?.hr ?? null) : presetForEvaluated(z),
      isHrPrimary: false,
    };
  }

  // easy, easy_strides, long_run
  if (ctx.curriculum === 'maf' && (!matchedPlan?.zone || matchedPlan.zone === 'maf')) {
    return { zone: 'maf', range: matchedPlan?.hr ?? hrRange('maf', maxHr, mafTarget), isHrPrimary: true };
  }

  if (matchedPlan?.zone === 'maf') {
    return { zone: 'maf', range: matchedPlan.hr ?? hrRange('maf', maxHr, mafTarget), isHrPrimary: true };
  }

  if (matchedPlan?.hr) {
    const useMatchedHr =
      matchedPlan.id.startsWith('cp-') ||
      matchedPlan.id.startsWith('custom-') ||
      !isLegacyAutoRange(matchedPlan.hr, matchedPlan.zone ?? 'easy', maxHr, mafTarget);
    return {
      zone: 'easy',
      range: useMatchedHr ? matchedPlan.hr : presetForEvaluated('easy'),
      isHrPrimary: isHrCurriculum || ctx.curriculum === 'custom',
    };
  }

  return {
    zone: 'easy',
    range: presetForEvaluated('easy'),
    isHrPrimary: isHrCurriculum || ctx.curriculum === 'custom',
  };
}

function buildBiomechanicalNote(
  cad: number | null,
  stepM: number | null,
  ctx?: {
    pattern?: SessionPattern;
    workoutType?: Workout['workoutType'];
    workAvgCadence?: number | null;
  },
): string | null {
  const isInterval = ctx?.pattern === 'interval' || ctx?.workoutType === 'interval';
  const isQuality =
    isInterval ||
    ctx?.pattern === 'tempo' ||
    ctx?.pattern === 'race_test' ||
    ctx?.workoutType === 'tempo' ||
    ctx?.workoutType === 'race';
  const workCad =
    ctx?.workAvgCadence != null && Number.isFinite(ctx.workAvgCadence) && ctx.workAvgCadence > 0
      ? Math.round(ctx.workAvgCadence)
      : null;
  const cadR = cad != null && cad > 0 ? Math.round(cad) : null;
  const stepStr = stepM != null && stepM > 0 ? dec2(stepM) : null;

  if (isInterval && (workCad != null || cadR != null)) {
    const stepPart = stepStr ? ` · langkah ${stepStr} m` : '';
    if (workCad != null) {
      if (cadR != null && cadR < 160 && stepM != null && stepM >= 1.05) {
        return `Kadens kerja ${workCad} spm (lari ${cadR} spm)${stepPart} — perpendek sedikit langkah agar putaran kaki tetap responsif.`;
      }
      const runPart = cadR != null && cadR !== workCad ? `, rata-rata lari ${cadR} spm` : '';
      return workCad >= 165
        ? `Ritme interval terkontrol (kadens kerja ${workCad} spm${runPart}${stepPart}) — tumpuan responsif.`
        : `Ritme interval terkontrol (kadens kerja ${workCad} spm${runPart}${stepPart}) — jaga ayunan kaki ringan pada tiap repetisi.`;
    }
    return cadR! < 165
      ? `Kadens lari ${cadR} spm${stepPart} — ritme interval terkendali; jaga putaran kaki cepat pada tiap repetisi.`
      : `Ritme interval optimal (kadens lari ${cadR} spm${stepPart}) — waktu kontak tanah responsif.`;
  }

  if (cadR != null && stepStr != null && stepM != null) {
    if (cadR < 160 && stepM >= 1.05) {
      return `Kadens lari ${cadR} spm · langkah ${stepStr} m — langkah agak panjang; naikkan frekuensi agar tumbukan lebih ringan.`;
    }
    if (cadR < 165) {
      return isQuality
        ? `Kadens lari ${cadR} spm · langkah ${stepStr} m — ritme kerja terkendali; pertahankan tumpuan di bawah pusat massa.`
        : `Kadens lari ${cadR} spm · langkah ${stepStr} m — ritme santai; pertahankan tumpuan di bawah pusat massa.`;
    }
    if (cadR <= 185) {
      return `Keseimbangan langkah optimal (kadens lari ${cadR} spm · panjang langkah ${stepStr} m) — ekonomi lari efisien.`;
    }
    return `Kadens lari cepat ${cadR} spm · langkah ${stepStr} m — waktu kontak tanah singkat dan responsif.`;
  }
  if (cadR != null) {
    if (cadR < 165) {
      return isQuality
        ? `Kadens lari ${cadR} spm — ritme kerja terkendali; jaga putaran kaki tetap responsif.`
        : `Kadens lari ${cadR} spm — jaga ayunan kaki ringan dan hindari overstriding.`;
    }
    return `Kadens lari aktif ${cadR} spm mendukung efisiensi tumpuan dan ritme lari.`;
  }
  return null;
}

/** Analisis mendalam untuk satu sesi latihan terhadap pola sesi, kurikulum, & zona targetnya. */
export function analyzeWorkoutSession(rawWorkout: Workout, ctx: SessionAnalysisContext): SessionAnalysis {
  const workout =
    ctx.workoutEditOverride?.workoutType && ctx.workoutEditOverride.workoutType !== rawWorkout.workoutType
      ? { ...rawWorkout, workoutType: ctx.workoutEditOverride.workoutType }
      : rawWorkout;
  const maxHr = resolveMaxHr(ctx.profile, [workout]);
  const mafTarget = mafHr(ctx.profile.age, ctx.mafAdjustment ?? 0);
  const matchedPlan = matchPlanForWorkout(rawWorkout, ctx.plannedSessions, ctx.workoutEditOverride);
  const pattern = resolveSessionPattern(rawWorkout, matchedPlan, ctx.workoutEditOverride);
  const patternProfile = PATTERN_PROFILES[pattern];
  const { zone, range, isHrPrimary } = resolveZoneAndHr(workout, pattern, ctx, matchedPlan, maxHr, mafTarget);
  const targetZoneLabel = buildTargetZoneLabel(zone, ctx.profile, maxHr, range, matchedPlan);

  const easyStridesBreakdown =
    pattern === 'easy_strides' ? extractEasyStridesBreakdown(workout, matchedPlan) : undefined;
  const intervalBreakdown =
    pattern === 'interval' ? extractIntervalBreakdown(workout, matchedPlan) : undefined;
  const tempoBreakdown = pattern === 'tempo' ? extractTempoBreakdown(workout) : undefined;
  const longRunBreakdown = pattern === 'long_run' ? extractLongRunBreakdown(workout) : undefined;
  const raceTestBreakdown =
    pattern === 'race_test' ? extractRaceTestBreakdown(workout, ctx.targetRacePaceSecPerKm) : undefined;

  let intervalFitNote: string | null = null;
  if (pattern === 'easy_strides' && !easyStridesBreakdown?.hasStructuredLaps) {
    intervalFitNote =
      'Data interval lap FIT belum tersedia — evaluasi memakai agregat sesi tanpa menandai lonjakan HR strides sebagai pelanggaran zona.';
  } else if (pattern === 'interval' && !intervalBreakdown?.hasStructuredLaps) {
    intervalFitNote =
      'Data interval lap FIT belum tersedia — menampilkan evaluasi ringkas dari data sesi & split km.';
  }

  const checks: SessionCheck[] = [];
  const hrLaps = workout.laps.filter((l): l is { km: number; paceSec: number; avgHr: number } => l.avgHr != null && l.avgHr > 0);
  const peakLapHr = hrLaps.length > 0 ? Math.max(...hrLaps.map((l) => l.avgHr)) : null;
  const peakHr = Math.max(workout.maxHr ?? 0, peakLapHr ?? 0) || null;

  const walkShare = getWorkoutWalkShare(workout) ?? 0;

  let hrCompliance: HrCompliance = 'missing';
  let hrInZonePct: number | null = null;

  // Untuk Easy + Strides, utamakan HR fase Easy jika intervalLaps memisahkan blok strides
  const evaluatedAvgHr =
    pattern === 'easy_strides' && easyStridesBreakdown?.easyPhase?.avgHr != null
      ? easyStridesBreakdown.easyPhase.avgHr
      : pattern === 'tempo' && tempoBreakdown?.coreAvgHr != null
        ? tempoBreakdown.coreAvgHr
        : workout.avgHr;

  // 1. Evaluasi Detak Jantung per Pola
  if (evaluatedAvgHr == null || evaluatedAvgHr <= 0) {
    hrCompliance = 'missing';
    checks.push({
      key: 'hr',
      tone: 'info',
      title: 'Detak jantung tidak tercatat',
      detail: 'Gunakan sensor HR / impor file FIT agar kepatuhan zona detak jantung bisa dievaluasi.',
    });
  } else if (!range) {
    hrCompliance = 'no_target';
    checks.push({
      key: 'hr',
      tone: 'info',
      title: `HR rata-rata ${Math.round(evaluatedAvgHr)} bpm`,
      detail: zone === 'maf'
        ? 'Isi usia di tab Profil untuk menghitung batas zona MAF (180 − usia; 165 untuk usia ≤ 16).'
        : 'Isi detak jantung maksimal di tab Profil untuk menampilkan rentang zona target.',
    });
  } else {
    const [lo, hi] = range;
    const avg = Math.round(evaluatedAvgHr);
    if (hrLaps.length > 0) {
      const inBand = hrLaps.filter((l) => l.avgHr >= lo - 2 && l.avgHr <= hi).length;
      hrInZonePct = Math.round(safeDivide(inBand * 100, hrLaps.length, 0));
    }

    const isCeilingZone = zone === 'maf' || zone === 'easy' || zone === 'walk';
    if (isCeilingZone) {
      const lapsOver = hrLaps.filter((l) => l.avgHr > hi).length;
      if (zone === 'walk' && workout.workoutType === 'walk') {
        if (avg > hi) {
          hrCompliance = 'spike';
          checks.push({
            key: 'hr',
            tone: 'info',
            title: `Jalan kaki intensitas sedang (${avg} bpm)`,
            detail: `HR rata-rata ${avg} bpm sedikit di atas zona pemulihan (${lo}–${hi} bpm), tetap bermanfaat untuk daya tahan dasar.`,
          });
        } else {
          hrCompliance = 'in_zone';
          checks.push({
            key: 'hr',
            tone: 'good',
            title: 'Jalan kaki di zona pemulihan aktif',
            detail: `HR rata-rata ${avg} bpm berada di rentang santai (≤ ${hi} bpm) sehingga membantu pemulihan otot.`,
          });
        }
      } else if (pattern === 'recovery') {
        if (avg <= hi) {
          hrCompliance = 'in_zone';
          checks.push({
            key: 'hr',
            tone: 'good',
            title: 'Disiplin pemulihan Z1 terjaga',
            detail: `HR rata-rata ${avg} bpm tetap dalam rentang pemulihan (${lo}–${hi} bpm) sehingga memperlancar pemulihan tanpa beban berlebih.`,
          });
        } else if (avg <= hi + 6) {
          hrCompliance = 'spike';
          checks.push({
            key: 'hr',
            tone: 'warn',
            title: 'HR sedikit di atas zona pemulihan Z1',
            detail: `HR rata-rata ${avg} bpm melewati batas Z1 (${hi} bpm). Perlambat langkah atau selingi jalan kaki pada sesi pemulihan.`,
          });
        } else {
          hrCompliance = 'over';
          checks.push({
            key: 'hr',
            tone: 'bad',
            title: 'Terlalu intens untuk sesi pemulihan',
            detail: `HR rata-rata ${avg} bpm (+${avg - hi} bpm di atas Z1 ${hi} bpm). Sesi pemulihan sebaiknya dijaga di ≤ ${hi} bpm.`,
          });
        }
      } else if (avg > hi) {
        hrCompliance = 'over';
        const overBy = avg - hi;
        checks.push({
          key: 'hr',
          tone: 'bad',
          title: zone === 'maf' ? 'HR rata-rata melewati batas MAF' : 'HR terlalu tinggi untuk lari santai',
          detail: zone === 'maf'
            ? `HR rata-rata ${avg} bpm (+${overBy} bpm di atas batas atas MAF ${hi} bpm). Sesi keluar dari zona aerobik murni — turunkan pace atau selingi jalan kaki saat HR menyentuh ${hi} bpm.`
            : `HR rata-rata ${avg} bpm (+${overBy} bpm di atas batas zona mudah ${hi} bpm). Lari santai terlalu cepat menghambat pemulihan.`,
        });
      } else if (avg < lo - 3) {
        hrCompliance = 'under';
        const underBy = lo - avg;
        checks.push({
          key: 'hr',
          tone: zone === 'maf' ? 'warn' : 'good',
          title: zone === 'maf' ? 'HR di bawah rentang optimal MAF' : 'HR sangat ringan (pemulihan aktif)',
          detail: zone === 'maf'
            ? `HR rata-rata ${avg} bpm (${underBy} bpm di bawah rentang ${lo}–${hi} bpm). Aman untuk pemulihan, namun naikkan sedikit ritme jika ini sesi latihan MAF utama.`
            : `HR rata-rata ${avg} bpm (di bawah ${lo}–${hi} bpm). Sangat baik untuk pemulihan otot tanpa menambah kelelahan.`,
        });
      } else if (
        pattern !== 'easy_strides' &&
        pattern !== 'long_run' &&
        walkShare < 0.1 &&
        ((peakHr != null && peakHr > hi + 4) || lapsOver >= 2)
      ) {
        hrCompliance = 'spike';
        checks.push({
          key: 'hr',
          tone: 'warn',
          title: 'HR rata-rata masuk zona, namun sempat melonjak',
          detail: `HR rata-rata ${avg} bpm berada di rentang ${lo}–${hi} bpm, tetapi sempat menyentuh ${peakHr ?? hi} bpm${lapsOver > 0 ? ` (${lapsOver}/${hrLaps.length} km melewati ${hi} bpm)` : ''}. Jeda jalan lebih awal di tanjakan atau cuaca panas.`,
        });
      } else {
        hrCompliance = 'in_zone';
        if (pattern === 'easy_strides') {
          const sp = easyStridesBreakdown?.stridesPhase;
          checks.push({
            key: 'hr',
            tone: 'good',
            title: 'Fase Easy disiplin di zona, Strides terkendali',
            detail:
              sp != null
                ? `HR fase Easy ${avg} bpm terjaga di ${lo}–${hi} bpm; ${sp.repsHit}${sp.repsPlanned ? `/${sp.repsPlanned}` : ''} strides terekam (peak kadens ${sp.peakCadence ?? '–'} spm).`
                : `HR rata-rata ${avg} bpm terjaga di ${lo}–${hi} bpm; lonjakan singkat pada akhir sesi diabaikan karena blok strides.`,
          });
        } else {
          checks.push({
            key: 'hr',
            tone: 'good',
            title: zone === 'maf' ? 'Disiplin zona MAF terjaga' : 'Detak jantung tepat di zona mudah',
            detail: `HR rata-rata ${avg} bpm berada tepat di rentang ${lo}–${hi} bpm${hrLaps.length > 0 ? ` (${hrInZonePct}% lap masuk zona)` : ''}.`,
          });
        }
      }
    } else {
      // Zona intensitas tinggi: interval mengecek HR puncak rep; tempo/race/test mengecek HR rata-rata inti
      const refHr = zone === 'interval' ? (intervalBreakdown?.peakRepHr ?? peakHr ?? avg) : avg;
      const metricName = zone === 'interval' ? 'puncak' : pattern === 'tempo' ? 'blok inti' : 'rata-rata';
      if (refHr >= lo - 3 && refHr <= hi + 3) {
        hrCompliance = 'in_zone';
        checks.push({
          key: 'hr',
          tone: 'good',
          title: 'Stimulus intensitas tercapai',
          detail: `HR ${metricName} ${Math.round(refHr)} bpm sesuai target ${lo}–${hi} bpm${peakHr && zone !== 'interval' ? ` (puncak ${peakHr} bpm)` : ''}.`,
        });
      } else if (refHr < lo - 3) {
        hrCompliance = 'under';
        checks.push({
          key: 'hr',
          tone: 'bad',
          title: 'Intensitas HR di bawah target sesi',
          detail: `HR ${metricName} ${Math.round(refHr)} bpm masih di bawah target ${lo}–${hi} bpm. Usaha pada bagian inti perlu ditingkatkan agar adaptasi kecepatan tercapai.`,
        });
      } else {
        hrCompliance = 'over';
        checks.push({
          key: 'hr',
          tone: 'warn',
          title: 'HR melebihi batas atas zona',
          detail: `HR ${metricName} ${Math.round(refHr)} bpm melewati batas ${hi} bpm. Jaga usaha tetap terkendali agar tidak cepat kehabisan tenaga.`,
        });
      }
    }
  }

  // 2. Evaluasi Stabilitas Aerobik (Cardiac Drift) — diredam untuk interval & recovery
  const rawDriftPct = cardiacDrift(workout.laps, {
    durationSec: workout.durationSec,
    walkShare,
  });
  const suppressDrift = pattern === 'interval' || pattern === 'recovery';
  const driftPct = suppressDrift ? null : rawDriftPct;
  const isAerobic = zone === 'maf' || zone === 'easy' || zone === 'walk';
  let driftReason: string | null = null;

  if (pattern === 'interval') {
    driftReason = 'Sesi interval tidak memakai drift aerobik';
  } else if (pattern === 'recovery') {
    driftReason = 'Sesi pemulihan Z1 berfokus pada HR rendah';
  } else if (driftPct == null) {
    if (workout.durationSec < DRIFT_MIN_WORK_SEC) {
      driftReason = `Butuh durasi kontinu ≥ ${Math.round(DRIFT_MIN_WORK_SEC / 60)} mnt`;
    } else if (walkShare >= DRIFT_MAX_WALK_SHARE) {
      driftReason = 'Sesi kombinasi lari-jalan';
    } else {
      driftReason = 'Butuh min. 4 km dengan data HR';
    }
    checks.push({
      key: 'drift',
      tone: 'neutral',
      title: 'Cardiac drift belum tersedia',
      detail: `${driftReason}. Memerlukan minimal 4 lap dengan data detak jantung (impor file FIT/GPX).`,
    });
  } else if (driftPct <= 3) {
    checks.push({
      key: 'drift',
      tone: 'good',
      title: 'Stabilitas aerobik sangat baik',
      detail: `Cardiac drift ${dec1(driftPct)}% (≤ 3%): detak jantung stabil dari awal hingga akhir tanpa tanda kelelahan aerobik.`,
    });
  } else if (driftPct <= 5) {
    checks.push({
      key: 'drift',
      tone: 'good',
      title: 'Cardiac drift dalam batas aman',
      detail: `Cardiac drift ${dec1(driftPct)}% (≤ 5%): ketahanan aerobik terjaga baik pada durasi ini.`,
    });
  } else {
    checks.push({
      key: 'drift',
      tone: isAerobic && pattern !== 'easy_strides' ? 'warn' : 'info',
      title: isAerobic ? 'Cardiac drift tinggi (> 5%)' : `Cardiac drift ${dec1(driftPct)}%`,
      detail: isAerobic
        ? `Cardiac drift ${dec1(driftPct)}%: HR terus merangkak naik di paruh kedua pada pace yang sama. Perhatikan hidrasi, panas cuaca, atau kurangi durasi/pace.`
        : `Pergeseran HR ${dec1(driftPct)}% wajar pada sesi intensitas tinggi, namun tetap jaga hidrasi dan kontrol pace awal.`,
    });
  }

  // 3. Evaluasi Konsistensi Pace / Blok Pola Khusus (berbobot jarak `distM`)
  const validLaps = workout.laps.filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec));
  const substantialLaps = validLaps.filter((l) => (l.distM ?? 1000) >= 500);
  const splitLaps = substantialLaps.length >= 2 ? substantialLaps : validLaps;
  let firstHalfPaceSec: number | null = null;
  let secondHalfPaceSec: number | null = null;
  let splitDeltaSec: number | null = null;
  let paceTooFastWithoutHr = false;

  if (splitLaps.length >= 2) {
    const lapDistM = (l: (typeof splitLaps)[number]) =>
      l.distM != null && Number.isFinite(l.distM) && l.distM > 0 ? l.distM : 1000;
    const totalDistM = splitLaps.reduce((s, l) => s + lapDistM(l), 0);
    const halfDistM = totalDistM / 2;
    let cumDist = 0;
    let firstDist = 0;
    let firstTime = 0;
    let secondDist = 0;
    let secondTime = 0;
    for (const l of splitLaps) {
      const d = lapDistM(l);
      const t = (l.paceSec * d) / 1000;
      const prevCum = cumDist;
      const nextCum = cumDist + d;
      if (nextCum <= halfDistM) {
        firstDist += d;
        firstTime += t;
      } else if (prevCum >= halfDistM) {
        secondDist += d;
        secondTime += t;
      } else {
        const ratioFirst = safeDivide(halfDistM - prevCum, d, 0);
        const ratioSecond = 1 - ratioFirst;
        firstDist += d * ratioFirst;
        firstTime += t * ratioFirst;
        secondDist += d * ratioSecond;
        secondTime += t * ratioSecond;
      }
      cumDist = nextCum;
    }
    if (firstDist > 0 && secondDist > 0) {
      firstHalfPaceSec = safeDivide(firstTime * 1000, firstDist, 0);
      secondHalfPaceSec = safeDivide(secondTime * 1000, secondDist, 0);
      splitDeltaSec = secondHalfPaceSec - firstHalfPaceSec;
    }
  }

  if (pattern === 'recovery') {
    // Recovery Z1 menekan split pace; evaluasi rasio lari-jalan / beban rendah
    const totalMoveSec = (workout.runSec ?? 0) + (workout.walkSec ?? 0);
    if (totalMoveSec > 0) {
      const runPct = Math.round(safeDivide((workout.runSec ?? 0) * 100, totalMoveSec, 0));
      checks.push({
        key: 'pacing',
        tone: 'good',
        title: `Rasio pemulihan: ${runPct}% lari · ${100 - runPct}% jalan`,
        detail: 'Pace antar-km tidak dinilai pada sesi pemulihan; prioritaskan rasa segar di kaki.',
      });
    }
  } else if (pattern === 'interval') {
    if (intervalBreakdown?.hasStructuredLaps) {
      const fade = intervalBreakdown.fadePct;
      const repLabel = intervalBreakdown.repsPlanned
        ? `${intervalBreakdown.repsHit}/${intervalBreakdown.repsPlanned} rep kerja`
        : `${intervalBreakdown.repsHit} rep kerja`;
      const fadeDesc =
        fade == null
          ? null
          : fade < 0
            ? `Negative fade ${dec1(Math.abs(fade))}%`
            : `Penurunan pace ${dec1(fade)}%`;
      checks.push({
        key: 'pacing',
        tone: fade == null ? 'info' : fade <= 4 ? 'good' : fade <= 8 ? 'info' : 'warn',
        title: `${repLabel} · pace kerja ${fmtMmSs(intervalBreakdown.workAvgPaceSec ?? workout.avgPaceSecPerKm)} /km`,
        detail:
          fadeDesc != null && intervalBreakdown.fastestWorkPaceSec != null && intervalBreakdown.slowestWorkPaceSec != null
            ? `${fadeDesc} (tercepat ${fmtMmSs(intervalBreakdown.fastestWorkPaceSec)} vs terlambat ${fmtMmSs(intervalBreakdown.slowestWorkPaceSec)} /km)${intervalBreakdown.workAvgCadence ? ` • kadens kerja ${intervalBreakdown.workAvgCadence} spm` : ''}.`
            : `Pace kerja terkontrol${intervalBreakdown.workAvgCadence ? ` dengan kadens rata-rata ${intervalBreakdown.workAvgCadence} spm` : ''}.`,
      });
    } else if (splitDeltaSec != null && firstHalfPaceSec != null && secondHalfPaceSec != null) {
      checks.push({
        key: 'pacing',
        tone: 'info',
        title: 'Ringkasan pace interval (tanpa FIT lap terstruktur)',
        detail: `Pace paruh awal ${fmtMmSs(firstHalfPaceSec)} /km vs paruh akhir ${fmtMmSs(secondHalfPaceSec)} /km. Impor lap kerja FIT untuk analisis penurunan pace per repetisi.`,
      });
    }
  } else if (pattern === 'easy_strides' && easyStridesBreakdown?.hasStructuredLaps && easyStridesBreakdown.stridesPhase) {
    const sp = easyStridesBreakdown.stridesPhase;
    const ep = easyStridesBreakdown.easyPhase;
    checks.push({
      key: 'pacing',
      tone: 'good',
      title: `Strides ${sp.repsHit}${sp.repsPlanned ? `/${sp.repsPlanned}` : ''} rep · peak kadens ${sp.peakCadence ?? '–'} spm`,
      detail: `Fase Easy ${ep?.avgPaceSec ? `${fmtMmSs(ep.avgPaceSec)} /km` : '–'}${ep?.ef ? ` (EF ${dec2(ep.ef)})` : ''} • Strides ${sp.avgDurationSec ?? '–'} dtk/rep${sp.avgStrideLengthM ? `, langkah ${dec2(sp.avgStrideLengthM)} m` : ''}.`,
    });
  } else if (pattern === 'tempo' && tempoBreakdown) {
    const coreTone: SessionCheckTone =
      tempoBreakdown.coreSplitDeltaSec == null
        ? 'info'
        : tempoBreakdown.coreSplitDeltaSec <= 5
          ? 'good'
          : 'warn';
    checks.push({
      key: 'pacing',
      tone: coreTone,
      title: `Blok inti Tempo ${tempoBreakdown.corePaceSec ? `${fmtMmSs(tempoBreakdown.corePaceSec)} /km` : '–'}${tempoBreakdown.coreStrategyLabel ? ` (${tempoBreakdown.coreStrategyLabel})` : ''}`,
      detail: `${tempoBreakdown.hasCoreSeparation ? 'Warmup/cooldown dipisahkan dari perhitungan inti. ' : ''}${tempoBreakdown.timeInZ3Z4Pct != null ? `Waktu di Z3–Z4: ${tempoBreakdown.timeInZ3Z4Pct}%. ` : ''}${tempoBreakdown.hrRiseBpm != null ? `Kenaikan HR blok inti: ${tempoBreakdown.hrRiseBpm >= 0 ? '+' : ''}${tempoBreakdown.hrRiseBpm} bpm.` : ''}`.trim() || 'Stabilitas pace blok inti dievaluasi.',
    });
  } else if (pattern === 'race_test' && raceTestBreakdown) {
    const delta = raceTestBreakdown.paceDeltaSecPerKm;
    checks.push({
      key: 'pacing',
      tone: delta == null ? 'info' : delta <= 3 ? 'good' : delta <= 15 ? 'info' : 'warn',
      title:
        delta != null && raceTestBreakdown.targetPaceSecPerKm != null
          ? `Pace ${fmtMmSs(workout.avgPaceSecPerKm)} /km (${delta <= 0 ? `${delta}` : `+${delta}`} dtk/km vs target ${fmtMmSs(raceTestBreakdown.targetPaceSecPerKm)})`
          : `Pace lomba ${fmtMmSs(workout.avgPaceSecPerKm)} /km`,
      detail: [
        raceTestBreakdown.lastKmKickSec != null
          ? `Km terakhir ${raceTestBreakdown.lastKmKickSec <= 0 ? `${Math.abs(raceTestBreakdown.lastKmKickSec)} dtk/km lebih cepat (finish kick)` : `+${raceTestBreakdown.lastKmKickSec} dtk/km`}`
          : null,
        raceTestBreakdown.cadenceKm45Avg != null
          ? `kadens akhir ${raceTestBreakdown.cadenceKm45Avg} spm${raceTestBreakdown.cadenceStableLate === false ? ' (sedikit turun)' : ' (stabil)'}`
          : null,
        raceTestBreakdown.estimatedVdot != null ? `estimasi VDOT ${dec1(raceTestBreakdown.estimatedVdot)}` : null,
      ]
        .filter(Boolean)
        .join(' • ') || 'Evaluasi pacing terhadap target lomba.',
    });
  } else if (pattern === 'easy' && walkShare >= 0.15 && workout.runPaceSecPerKm != null) {
    checks.push({
      key: 'pacing',
      tone: 'good',
      title: `Pace fase lari ${fmtMmSs(workout.runPaceSecPerKm)} /km (Run–Walk)`,
      detail: `Pace total tidak dijadikan patokan karena terdapat ${workout.walkCount ?? 0} jeda jalan kaki (${Math.round(walkShare * 100)}% durasi).`,
    });
  } else if (validLaps.length >= 2 && firstHalfPaceSec != null && secondHalfPaceSec != null && splitDeltaSec != null) {
    if (isAerobic) {
      if (splitDeltaSec > 15) {
        const controlled = hrCompliance === 'in_zone' || hrCompliance === 'under';
        checks.push({
          key: 'pacing',
          tone: controlled ? 'good' : 'warn',
          title: controlled ? 'Pace melambat demi menjaga HR' : 'Pace melambat di paruh akhir',
          detail: controlled
            ? `Paruh kedua melambat +${Math.round(splitDeltaSec)} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km) untuk menahan HR tetap di zona target — keputusan tepat.`
            : `Paruh kedua melambat +${Math.round(splitDeltaSec)} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km) disertai HR tinggi. Mulai sesi lebih pelan.`,
        });
      } else if (splitDeltaSec < -15) {
        if (pattern === 'easy_strides') {
          checks.push({
            key: 'pacing',
            tone: 'good',
            title: 'Fase akhir mencakup akselerasi Strides',
            detail: `Paruh kedua lebih cepat ${Math.abs(Math.round(splitDeltaSec))} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km) karena blok strides di akhir sesi.`,
          });
        } else {
          const overshot = hrCompliance === 'over' || hrCompliance === 'spike';
          checks.push({
            key: 'pacing',
            tone: overshot ? 'warn' : 'good',
            title: overshot ? 'Pace terlalu cepat di paruh kedua' : 'Negative split dengan HR terkendali',
            detail: overshot
              ? `Paruh kedua lebih cepat ${Math.abs(Math.round(splitDeltaSec))} dtk/km hingga HR melewati batas zona. Tahan ritme tetap santai sampai akhir.`
              : `Paruh kedua lebih cepat ${Math.abs(Math.round(splitDeltaSec))} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km) tanpa melanggar batas HR.`,
          });
        }
      } else {
        checks.push({
          key: 'pacing',
          tone: 'good',
          title: 'Pacing antar-kilometer stabil',
          detail: `Selisih pace paruh pertama dan kedua hanya ${Math.abs(Math.round(splitDeltaSec))} dtk/km (${fmtMmSs(firstHalfPaceSec)} vs ${fmtMmSs(secondHalfPaceSec)} /km).`,
        });
      }
    } else {
      if (splitDeltaSec <= 5) {
        checks.push({
          key: 'pacing',
          tone: 'good',
          title: splitDeltaSec < -5 ? 'Negative split terkendali' : 'Even split konsisten',
          detail: `Paruh kedua ${fmtMmSs(secondHalfPaceSec)} /km dibanding paruh awal ${fmtMmSs(firstHalfPaceSec)} /km.`,
        });
      } else if (splitDeltaSec <= 15) {
        checks.push({
          key: 'pacing',
          tone: 'info',
          title: 'Sedikit melambat di paruh akhir',
          detail: `Paruh kedua melambat +${Math.round(splitDeltaSec)} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km).`,
        });
      } else {
        checks.push({
          key: 'pacing',
          tone: 'warn',
          title: 'Positive split cukup besar',
          detail: `Paruh kedua melambat +${Math.round(splitDeltaSec)} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km). Mulai kilometer awal lebih terkontrol.`,
        });
      }
    }
  } else if (zone === 'easy' && ctx.easyPaceSecPerKm != null && workout.avgPaceSecPerKm > 0 && (workout.avgHr == null || workout.avgHr <= 0)) {
    const fasterBy = ctx.easyPaceSecPerKm - workout.avgPaceSecPerKm;
    if (fasterBy > 20) {
      paceTooFastWithoutHr = true;
      checks.push({
        key: 'pacing',
        tone: 'warn',
        title: 'Pace lebih cepat dari patokan santai',
        detail: `Pace ${fmtMmSs(workout.avgPaceSecPerKm)} /km lebih cepat ${Math.round(fasterBy)} dtk/km dari patokan santai (${fmtMmSs(ctx.easyPaceSecPerKm)} /km).`,
      });
    } else {
      checks.push({
        key: 'pacing',
        tone: 'good',
        title: 'Pace sesuai patokan santai',
        detail: `Pace ${fmtMmSs(workout.avgPaceSecPerKm)} /km berada pada kisaran santai (${fmtMmSs(ctx.easyPaceSecPerKm)} /km).`,
      });
    }
  }

  // 4. Kesesuaian Jadwal Program & Metrik Khusus Pola / Komparasi Sesama Pola
  const actualMin = Number.isFinite(workout.durationSec) && workout.durationSec > 0 ? workout.durationSec / 60 : 0;
  const plannedMin = matchedPlan ? (matchedPlan.adjDurationMin ?? matchedPlan.durationMin ?? null) : null;
  let scheduleOverDuration = false;

  if (matchedPlan && plannedMin != null && Number.isFinite(plannedMin) && plannedMin > 0) {
    const ratio = safeDivide(actualMin, plannedMin, 0);
    if (ratio >= 0.85 && ratio <= 1.2) {
      checks.push({
        key: 'schedule_ef',
        tone: 'good',
        title: 'Durasi sesuai jadwal program',
        detail: `Durasi aktual ${Math.round(actualMin)} menit sesuai rencana "${matchedPlan.name}" (${Math.round(plannedMin)} menit).`,
      });
    } else if (ratio < 0.85) {
      checks.push({
        key: 'schedule_ef',
        tone: 'info',
        title: 'Durasi lebih singkat dari jadwal',
        detail: `Tercatat ${Math.round(actualMin)} menit dari target ${Math.round(plannedMin)} menit ("${matchedPlan.name}"). Tidak masalah jika dihentikan demi menjaga pemulihan.`,
      });
    } else {
      scheduleOverDuration = true;
      checks.push({
        key: 'schedule_ef',
        tone: 'warn',
        title: 'Durasi melebihi jadwal program',
        detail: `Tercatat ${Math.round(actualMin)} menit vs jadwal ${Math.round(plannedMin)} menit ("${matchedPlan.name}"). Hindari lonjakan durasi mendadak agar risiko cedera tetap rendah.`,
      });
    }
  }

  if (pattern === 'interval' && intervalBreakdown?.avgHrRecoveryBpm != null) {
    checks.push({
      key: 'schedule_ef',
      tone: intervalBreakdown.avgHrRecoveryBpm >= 15 ? 'good' : 'info',
      title: `Pemulihan HR −${intervalBreakdown.avgHrRecoveryBpm} bpm per jeda`,
      detail: `Detak jantung turun rata-rata ${intervalBreakdown.avgHrRecoveryBpm} bpm saat jeda antar-repetisi.`,
    });
  } else if (pattern === 'long_run' && longRunBreakdown && (longRunBreakdown.finalQuarterAvgHr != null || longRunBreakdown.cadenceDropSpm != null)) {
    const parts: string[] = [];
    if (longRunBreakdown.finalQuarterAvgHr != null) {
      parts.push(`HR 25% km akhir ${longRunBreakdown.finalQuarterAvgHr} bpm`);
    }
    if (longRunBreakdown.cadenceDropSpm != null && longRunBreakdown.cadenceStartSpm != null && longRunBreakdown.cadenceEndSpm != null) {
      parts.push(
        `kadens awal ${longRunBreakdown.cadenceStartSpm} → akhir ${longRunBreakdown.cadenceEndSpm} spm (${longRunBreakdown.cadenceDropSpm > 0 ? `turun ${longRunBreakdown.cadenceDropSpm}` : `naik ${Math.abs(longRunBreakdown.cadenceDropSpm)}`} spm)`,
      );
    }
    if (parts.length > 0) {
      checks.push({
        key: 'schedule_ef',
        tone: longRunBreakdown.cadenceDropSpm != null && longRunBreakdown.cadenceDropSpm > 6 ? 'warn' : 'good',
        title: 'Ketahanan seperempat akhir Long Run',
        detail: parts.join(' • '),
      });
    }
  }

  // Komparasi vs sesi sebelumnya dengan POLA YANG SAMA
  const prevSamePattern = findPreviousSamePatternWorkout(
    workout,
    pattern,
    ctx.previousWorkouts,
    ctx.plannedSessions,
  );
  const prevScheduled = prevSamePattern
    ? matchPlanForWorkout(prevSamePattern, ctx.plannedSessions)
    : null;
  const comparison = compareWithPrevious(workout, prevSamePattern, pattern, {
    targetRacePaceSecPerKm: ctx.targetRacePaceSecPerKm,
    currentScheduled: matchedPlan,
    prevScheduled,
  });

  const rawEf = workout.efficiencyFactor ?? efficiencyFactor(workout);
  const ef = rawEf != null && Number.isFinite(rawEf) && rawEf > 0 ? rawEf : null;
  const prevEfRaw = prevSamePattern
    ? (prevSamePattern.efficiencyFactor ?? efficiencyFactor(prevSamePattern))
    : null;
  const efRef =
    pattern === 'race_test' || pattern === 'interval' || pattern === 'recovery'
      ? null
      : (prevEfRaw ?? ctx.baselineEf ?? null);
  const efDiffPct =
    ef != null && efRef != null && Number.isFinite(efRef) && efRef > 0
      ? safeDivide((ef - efRef) * 100, efRef, 0)
      : null;

  if (ef != null && efDiffPct != null) {
    checks.push({
      key: 'schedule_ef',
      tone: efDiffPct >= 2 ? 'good' : efDiffPct <= -4 ? 'warn' : 'neutral',
      title: `Efisiensi aerobik (EF) ${dec2(ef)}`,
      detail: prevSamePattern
        ? `${efDiffPct >= 0 ? '+' : ''}${dec1(efDiffPct)}% dibanding sesi ${patternProfile.chipLabel} sebelumnya (${dec2(efRef as number)}).`
        : `${efDiffPct >= 0 ? '+' : ''}${dec1(efDiffPct)}% dibanding rata-rata 28 hari Anda (${dec2(efRef as number)}).`,
    });
  }

  // 5. Keputusan Akhir (Verdict)
  let status: SessionVerdictStatus;
  let verdictLabel: string;
  let summary: string;
  let nextAction: string;

  const avgHrRounded = evaluatedAvgHr != null && evaluatedAvgHr > 0 ? Math.round(evaluatedAvgHr) : null;
  const hiBpm = range ? range[1] : null;
  const loBpm = range ? range[0] : null;

  if (zone === 'walk' && workout.workoutType === 'walk') {
    if (hrCompliance === 'spike' && avgHrRounded != null && hiBpm != null) {
      status = 'caution';
      verdictLabel = 'Jalan kaki intensitas sedang';
      summary = `Aktivitas jalan kaki ${workout.distanceKm.toFixed(2)} km tercatat dengan HR rata-rata ${avgHrRounded} bpm (sedikit di atas zona pemulihan ${loBpm}–${hiBpm} bpm).`;
      nextAction = 'Pertahankan langkah tetap nyaman bila ditujukan untuk pemulihan aktif di antara sesi lari.';
    } else {
      status = 'optimal';
      verdictLabel = 'Aktivitas jalan kaki tercatat';
      summary = avgHrRounded != null
        ? `Jalan kaki ${workout.distanceKm.toFixed(2)} km (${fmtMmSs(workout.durationSec)}) dengan HR rata-rata ${avgHrRounded} bpm mendukung pemulihan aktif tanpa membebani metrik lari.`
        : `Jalan kaki ${workout.distanceKm.toFixed(2)} km (${fmtMmSs(workout.durationSec)}) tercatat sebagai pemulihan aktif terpisah dari metrik performa lari.`;
      nextAction = 'Terus sisipkan jalan santai pada hari pemulihan untuk menjaga sirkulasi dan beban ACWR tetap seimbang.';
    }
  } else if (hrCompliance === 'over' || (!isAerobic && hrCompliance === 'under')) {
    status = 'off_target';
    verdictLabel = 'Belum sesuai zona target';
    if (zone === 'maf' && avgHrRounded != null && hiBpm != null) {
      summary = `Belum sesuai target MAF: detak jantung rata-rata ${avgHrRounded} bpm melewati batas atas ${hiBpm} bpm (+${avgHrRounded - hiBpm} bpm), sehingga sesi keluar dari zona aerobik murni.`;
      nextAction = `Pada sesi berikutnya, perlambat pace awal dan langsung jeda jalan kaki 30–60 detik setiap kali HR menyentuh ${hiBpm} bpm.`;
    } else if (pattern === 'recovery' && avgHrRounded != null && hiBpm != null) {
      summary = `Belum sesuai target Recovery Z1: HR rata-rata ${avgHrRounded} bpm melebihi batas pemulihan (${hiBpm} bpm).`;
      nextAction = `Turunkan kecepatan atau ubah sebagian sesi menjadi jalan santai agar HR pemulihan tetap ≤ ${hiBpm} bpm.`;
    } else if (zone === 'easy' && avgHrRounded != null && hiBpm != null) {
      summary = `Belum sesuai target ${patternProfile.label}: detak jantung ${pattern === 'easy_strides' ? 'fase Easy ' : 'rata-rata '}${avgHrRounded} bpm melewati batas zona mudah (${hiBpm} bpm), sehingga membebani pemulihan.`;
      nextAction = `Turunkan pace 15–30 dtk/km pada sesi santai berikutnya hingga napas terasa ringan dan HR tetap ≤ ${hiBpm} bpm.`;
    } else {
      summary = `Intensitas detak jantung (${avgHrRounded ?? '–'} bpm) belum berada pada zona target ${loBpm}–${hiBpm} bpm untuk sesi ${targetZoneLabel}.`;
      nextAction = `Sesuaikan usaha pada bagian inti agar HR berada di rentang ${loBpm}–${hiBpm} bpm tanpa memaksakan di luar porsi.`;
    }
  } else if (
    hrCompliance === 'spike' ||
    (zone === 'maf' && hrCompliance === 'under') ||
    (isAerobic && pattern !== 'easy_strides' && pattern !== 'recovery' && driftPct != null && driftPct > 5) ||
    scheduleOverDuration ||
    paceTooFastWithoutHr
  ) {
    status = 'caution';
    verdictLabel = 'Sudah baik, perlu penyesuaian';
    if (hrCompliance === 'spike' && avgHrRounded != null && hiBpm != null) {
      summary = pattern === 'recovery'
        ? `HR pemulihan rata-rata ${avgHrRounded} bpm sedikit melewati batas Z1 (${hiBpm} bpm).`
        : `Sebagian besar sudah benar (HR rata-rata ${avgHrRounded} bpm masuk zona ${loBpm}–${hiBpm} bpm), tetapi HR sempat melonjak ke ${peakHr ?? hiBpm} bpm di atas batas.`;
      nextAction = `Mulai pemanasan 10–15 menit lebih pelan dan kurangi kecepatan lebih awal saat menemui tanjakan atau cuaca panas.`;
    } else if (isAerobic && driftPct != null && driftPct > 5) {
      summary = `Zona detak jantung sudah terjaga (${avgHrRounded ?? '–'} bpm), namun cardiac drift ${dec1(driftPct)}% (> 5%) menandakan kelelahan atau dehidrasi di paruh akhir.`;
      nextAction = `Cukupi hidrasi sebelum lari dan jaga durasi/pace tetap stabil agar cardiac drift kembali ≤ 5%.`;
    } else if (zone === 'maf' && hrCompliance === 'under' && avgHrRounded != null && loBpm != null) {
      summary = `Detak jantung aman di bawah batas MAF (${avgHrRounded} bpm), tetapi sedikit di bawah rentang optimal ${loBpm}–${hiBpm} bpm.`;
      nextAction = `Naikkan ritme perlahan pada sesi MAF berikutnya agar HR berada di ${loBpm}–${hiBpm} bpm tanpa melewati ${hiBpm} bpm.`;
    } else if (paceTooFastWithoutHr) {
      summary = `Pace sesi ini lebih cepat dari rentang santai yang dianjurkan, sehingga berisiko mengubah sesi aerobik menjadi tempo ringan.`;
      nextAction = `Gunakan sensor HR atau tahan pace lebih santai agar tujuan pemulihan dan fondasi aerobik tetap tercapai.`;
    } else {
      summary = `Zona detak jantung sudah sesuai target, namun durasi aktual melebihi jadwal program yang direncanakan.`;
      nextAction = `Ikuti durasi pada jadwal program secara bertahap agar beban mingguan tetap terkendali.`;
    }
  } else if (hrCompliance === 'in_zone' || (zone === 'easy' && hrCompliance === 'under')) {
    status = 'optimal';
    verdictLabel = 'Sudah sesuai target';
    if (zone === 'maf' && avgHrRounded != null && loBpm != null && hiBpm != null) {
      summary = `Sesi latihan MAF Anda sudah benar: detak jantung rata-rata ${avgHrRounded} bpm terjaga disiplin di zona ${loBpm}–${hiBpm} bpm${driftPct != null ? ` dengan cardiac drift stabil (${dec1(driftPct)}%)` : ''}.`;
      nextAction = `Pertahankan disiplin detak jantung ini — peningkatan pace pada HR ${loBpm}–${hiBpm} bpm akan terlihat bertahap dalam 3–6 minggu.`;
    } else if (pattern === 'recovery') {
      summary = `Sesi pemulihan Z1 terjaga ringan (${avgHrRounded} bpm ≤ ${hiBpm} bpm) sehingga membantu regenerasi otot.`;
      nextAction = `Siap melanjutkan sesi utama berikutnya dalam kondisi tubuh yang lebih segar.`;
    } else if (pattern === 'easy_strides') {
      const sp = easyStridesBreakdown?.stridesPhase;
      summary = `Sesi Easy + Strides optimal: HR fase Easy terjaga (${avgHrRounded} bpm) dan ${sp ? `${sp.repsHit} rep strides selesai dengan peak kadens ${sp.peakCadence ?? '–'} spm` : 'akselerasi strides di akhir sesi tidak membebani zona aerobik'}.`;
      nextAction = `Pertahankan kontrol Z2 di fase utama dan jaga stride tetap rileks (bukan sprint maksimal).`;
    } else if (pattern === 'interval') {
      const fadeText =
        intervalBreakdown?.fadePct == null
          ? 'terjaga'
          : intervalBreakdown.fadePct < 0
            ? `lebih cepat ${dec1(Math.abs(intervalBreakdown.fadePct))}%`
            : `melambat ${dec1(intervalBreakdown.fadePct)}%`;
      summary = `Sesi ${patternProfile.label} optimal: stimulus HR tercapai${intervalBreakdown?.hasStructuredLaps ? ` (${intervalBreakdown.repsHit} rep kerja, ${fadeText})` : ''}.`;
      nextAction = `Pastikan sesi berikutnya diisi pemulihan ringan Z1/Z2 agar adaptasi VO2max terserap optimal.`;
    } else if (zone === 'easy') {
      summary = `Sesi ${patternProfile.label} Anda sudah benar: detak jantung rata-rata ${avgHrRounded} bpm menjaga beban tetap aerobik dan mendukung pemulihan.`;
      nextAction = `Pertahankan ritme nyaman ini pada sesi Easy/Long Run berikutnya sebelum menghadapi sesi kecepatan.`;
    } else {
      summary = `Sesi ${patternProfile.label} Anda sudah sesuai target: stimulus detak jantung tercapai di rentang ${loBpm}–${hiBpm} bpm dengan kontrol usaha yang baik.`;
      nextAction = `Pastikan sesi berikutnya diisi lari santai atau istirahat agar adaptasi kebugaran terserap optimal.`;
    }
  } else {
    status = 'incomplete';
    verdictLabel = 'Data HR belum lengkap';
    summary = `Sesi ${workout.distanceKm.toFixed(2)} km (${fmtMmSs(workout.durationSec)}) tercatat, namun kepatuhan zona detak jantung belum dapat dipastikan.`;
    nextAction = `Hubungkan monitor detak jantung atau impor file FIT/GPX serta lengkapi usia & HR maks di Profil untuk evaluasi otomatis.`;
  }

  const trimp = workout.trimp ?? sessionTrimp(workout, ctx.profile);
  const restHr = zoneRestingHr(ctx.profile);
  let avgHrrPct: number | null = null;
  let avgHrPctLabel: string | null = null;
  if (workout.avgHr != null && workout.avgHr > 0 && maxHr != null && maxHr > 0) {
    if (restHr != null && Number.isFinite(restHr) && restHr > 0 && maxHr > restHr) {
      avgHrrPct = Math.round(((workout.avgHr - restHr) / (maxHr - restHr)) * 100);
      avgHrPctLabel = `${avgHrrPct}% HRR`;
    } else {
      const maxPct = Math.round((workout.avgHr / maxHr) * 100);
      avgHrPctLabel = `${maxPct}% HRmaks`;
    }
  }

  const runPaceSecPerKm =
    workout.runPaceSecPerKm != null && Number.isFinite(workout.runPaceSecPerKm) && workout.runPaceSecPerKm > 0
      ? workout.runPaceSecPerKm
      : null;
  const runAvgCadence =
    workout.runAvgCadence != null && Number.isFinite(workout.runAvgCadence) && workout.runAvgCadence > 0
      ? Math.round(workout.runAvgCadence)
      : workout.avgCadence != null && Number.isFinite(workout.avgCadence) && workout.avgCadence > 0
        ? Math.round(workout.avgCadence)
        : null;
  const maxCadence =
    workout.maxCadence != null &&
    Number.isFinite(workout.maxCadence) &&
    workout.maxCadence > 0 &&
    workout.maxCadence <= MAX_VALID_CADENCE_SPM
      ? Math.round(workout.maxCadence)
      : null;

  const fallbackPace = runPaceSecPerKm ?? (workout.avgPaceSecPerKm > 0 ? workout.avgPaceSecPerKm : null);
  const derivedStepM =
    fallbackPace != null && runAvgCadence != null && runAvgCadence > 0
      ? Math.round(((1000 / fallbackPace) / (runAvgCadence / 60)) * 100) / 100
      : null;
  const rawStepM =
    workout.runAvgStepLengthM ??
    workout.avgStepLengthM ??
    (derivedStepM != null && derivedStepM >= 0.3 && derivedStepM <= 2.8 ? derivedStepM : null);
  const runAvgStepLengthM =
    rawStepM != null && Number.isFinite(rawStepM) && rawStepM > 0 ? rawStepM : null;

  const runAvgHr =
    workout.runAvgHr != null && Number.isFinite(workout.runAvgHr) && workout.runAvgHr > 0
      ? Math.round(workout.runAvgHr)
      : null;
  const walkPaceSecPerKm =
    workout.walkPaceSecPerKm != null && Number.isFinite(workout.walkPaceSecPerKm) && workout.walkPaceSecPerKm > 0
      ? workout.walkPaceSecPerKm
      : null;
  const walkAvgHr =
    workout.walkAvgHr != null && Number.isFinite(workout.walkAvgHr) && workout.walkAvgHr > 0
      ? Math.round(workout.walkAvgHr)
      : null;

  const computedRunEf =
    runPaceSecPerKm != null && runAvgHr != null && runAvgHr > 0
      ? Math.round((((1000 / runPaceSecPerKm) * 60) / runAvgHr) * 100) / 100
      : null;
  const runEf =
    workout.runEfficiencyFactor != null && Number.isFinite(workout.runEfficiencyFactor) && workout.runEfficiencyFactor > 0
      ? workout.runEfficiencyFactor
      : computedRunEf;

  const calories =
    workout.calories != null && Number.isFinite(workout.calories) && workout.calories > 0
      ? Math.round(workout.calories)
      : null;
  const biomechanicalNote =
    workout.workoutType === 'walk'
      ? null
      : buildBiomechanicalNote(runAvgCadence, runAvgStepLengthM, {
          pattern,
          workoutType: workout.workoutType,
          workAvgCadence: intervalBreakdown?.workAvgCadence,
        });

  return {
    workout,
    matchedPlan,
    pattern,
    patternLabel: patternProfile.label,
    patternChipLabel: patternProfile.chipLabel,
    patternProfile,
    comparison,
    intervalFitNote,
    ...(easyStridesBreakdown ? { easyStridesBreakdown } : {}),
    ...(intervalBreakdown ? { intervalBreakdown } : {}),
    ...(tempoBreakdown ? { tempoBreakdown } : {}),
    ...(longRunBreakdown ? { longRunBreakdown } : {}),
    ...(raceTestBreakdown ? { raceTestBreakdown } : {}),
    targetZone: zone,
    targetZoneLabel,
    targetHrRange: range,
    isHrPrimary,
    status,
    verdictLabel,
    summary,
    nextAction,
    checks,
    metrics: {
      avgHr: workout.avgHr,
      maxHr: workout.maxHr,
      peakHr,
      avgHrrPct,
      avgHrPctLabel,
      hrInZonePct,
      driftPct,
      driftReason,
      ef,
      runEf,
      efDiffPct,
      trimp,
      calories,
      runPaceSecPerKm,
      runAvgCadence,
      maxCadence,
      runAvgStepLengthM,
      runAvgHr,
      walkPaceSecPerKm,
      walkAvgHr,
      biomechanicalNote,
      firstHalfPaceSec,
      secondHalfPaceSec,
      splitDeltaSec,
      plannedMin,
      actualMin,
    },
  };
}

/** Analisis seluruh sesi pada rentang `days` hari terakhir beserta ringkasan kepatuhan periode. */
export function analyzeWorkoutPeriod(
  workouts: Workout[],
  now: number,
  days: number,
  ctx: SessionAnalysisContext,
): { items: SessionAnalysis[]; summary: PeriodComplianceSummary } {
  const cutoff = now - days * DAY_MS;
  const efPool = workouts
    .filter((w) => (w.workoutType === 'easy' || w.workoutType === 'long_run') && w.date <= now && now - w.date <= 28 * DAY_MS)
    .map((w) => w.efficiencyFactor ?? efficiencyFactor(w))
    .filter((v): v is number => v != null && Number.isFinite(v));
  const baselineEf =
    ctx.baselineEf ??
    (efPool.length > 0 ? safeDivide(efPool.reduce((a, b) => a + b, 0), efPool.length, 0) : null);

  const inRange = workouts
    .filter((w) => w.date > cutoff && w.date <= now)
    .sort((a, b) => b.date - a.date);

  const previousWorkouts = ctx.previousWorkouts ?? workouts;
  const items = inRange.map((w) =>
    analyzeWorkoutSession(w, { ...ctx, baselineEf, previousWorkouts }),
  );

  let optimal = 0;
  let caution = 0;
  let offTarget = 0;
  let incomplete = 0;
  const mafHrs: number[] = [];
  const drifts: number[] = [];

  for (const it of items) {
    if (it.status === 'optimal') optimal++;
    else if (it.status === 'caution') caution++;
    else if (it.status === 'off_target') offTarget++;
    else incomplete++;

    if (it.targetZone === 'maf' && it.metrics.avgHr != null && Number.isFinite(it.metrics.avgHr)) {
      mafHrs.push(it.metrics.avgHr);
    }
    if (it.metrics.driftPct != null && Number.isFinite(it.metrics.driftPct)) drifts.push(it.metrics.driftPct);
  }

  const evaluated = items.length - incomplete;
  const compliancePct = evaluated > 0 ? Math.round(safeDivide(optimal * 100, evaluated, 0)) : null;
  const avgMafHr = mafHrs.length > 0 ? safeDivide(mafHrs.reduce((a, b) => a + b, 0), mafHrs.length, 0) : null;
  const avgDriftPct = drifts.length > 0 ? safeDivide(drifts.reduce((a, b) => a + b, 0), drifts.length, 0) : null;

  return {
    items,
    summary: {
      total: items.length,
      evaluated,
      optimal,
      caution,
      offTarget,
      incomplete,
      compliancePct,
      avgMafHr,
      avgDriftPct,
    },
  };
}
