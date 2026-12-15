// Evaluasi analisis per sesi latihan (MAF, Progresif 5K, Nike 5K, maupun sesi mandiri).
// Murni (tanpa UI/DOM) agar dapat diuji langsung dengan node:test.
import type { UserProfile, Workout } from './types.ts';
import { cardiacDrift, DAY_MS, efficiencyFactor, safeDivide, sessionTrimp } from './workload.ts';
import { calcHrZonePresetRange, detectHrZoneLabel, hrRange, resolveMaxHr, zoneRestingHr } from '../plans/hrZones.ts';
import type { Zone } from '../plans/hrZones.ts';
import { mafHr } from '../plans/maf.ts';
import type { MafAdjustment } from '../plans/maf.ts';
import { isoFromLocal } from '../plans/schedule.ts';
import type { CurriculumId, PlanSession } from '../plans/schedule.ts';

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
  if (matchedPlan?.zone) {
    const z = matchedPlan.zone;
    if (z === 'maf') {
      return { zone: 'maf', range: matchedPlan.hr ?? hrRange('maf', maxHr, mafTarget), isHrPrimary: true };
    }
    const useMatchedHr =
      matchedPlan.hr &&
      (matchedPlan.id.startsWith('cp-') || matchedPlan.id.startsWith('custom-') || !isLegacyAutoRange(matchedPlan.hr, z, maxHr, mafTarget));
    const range = useMatchedHr ? (matchedPlan.hr ?? null) : presetForEvaluated(z);
    return { zone: z, range, isHrPrimary: isHrCurriculum || ctx.curriculum === 'custom' };
  }

  if (ctx.curriculum === 'maf') {
    if (workout.workoutType === 'race') {
      return { zone: 'race', range: presetForEvaluated('race'), isHrPrimary: false };
    }
    return { zone: 'maf', range: hrRange('maf', maxHr, mafTarget), isHrPrimary: true };
  }

  if (workout.workoutType === 'easy' || workout.workoutType === 'long_run') {
    return { zone: 'easy', range: presetForEvaluated('easy'), isHrPrimary: isHrCurriculum || ctx.curriculum === 'custom' };
  }
  if (workout.workoutType === 'tempo') {
    return { zone: 'tempo', range: presetForEvaluated('tempo'), isHrPrimary: false };
  }
  if (workout.workoutType === 'interval') {
    return { zone: 'interval', range: presetForEvaluated('interval'), isHrPrimary: false };
  }
  return { zone: 'race', range: presetForEvaluated('race'), isHrPrimary: false };
}

function matchPlanForWorkout(workout: Workout, plannedSessions?: readonly PlanSession[]): PlanSession | null {
  if (workout.workoutType === 'walk') return null;
  if (!plannedSessions || plannedSessions.length === 0) return null;
  const wIso = isoFromLocal(workout.date);
  const sameDay = plannedSessions.filter((s) => s.date === wIso);
  if (sameDay.length === 0) return null;
  if (sameDay.length === 1) return sameDay[0];
  // Jika ada >1 sesi di hari sama, cocokkan jenis sesi terdekat
  const wantKind =
    workout.workoutType === 'race' ? 'race'
    : workout.workoutType === 'long_run' ? 'long'
    : workout.workoutType === 'tempo' || workout.workoutType === 'interval' ? 'speed'
    : 'recovery';
  return sameDay.find((s) => s.kind === wantKind) ?? sameDay[0];
}

function buildBiomechanicalNote(cad: number | null, stepM: number | null): string | null {
  if (cad != null && cad > 0 && stepM != null && stepM > 0) {
    const cadR = Math.round(cad);
    const stepStr = dec2(stepM);
    if (cadR < 160 && stepM >= 1.05) {
      return `Kadens ${cadR} spm · langkah ${stepStr} m — langkah agak panjang; naikkan frekuensi agar tumbukan lebih ringan.`;
    }
    if (cadR < 165) {
      return `Kadens ${cadR} spm · langkah ${stepStr} m — ritme santai; pertahankan tumpuan di bawah pusat massa.`;
    }
    if (cadR <= 185) {
      return `Keseimbangan langkah optimal (${cadR} spm · panjang langkah ${stepStr} m) — ekonomi lari efisien.`;
    }
    return `Kadens cepat ${cadR} spm · langkah ${stepStr} m — waktu kontak tanah singkat dan responsif.`;
  }
  if (cad != null && cad > 0) {
    const cadR = Math.round(cad);
    if (cadR < 165) {
      return `Kadens ${cadR} spm — jaga ayunan kaki ringan dan hindari overstriding.`;
    }
    return `Kadens aktif ${cadR} spm mendukung efisiensi tumpuan dan ritme lari.`;
  }
  return null;
}

/** Analisis mendalam untuk satu sesi latihan terhadap kurikulum & zona targetnya. */
export function analyzeWorkoutSession(workout: Workout, ctx: SessionAnalysisContext): SessionAnalysis {
  const maxHr = resolveMaxHr(ctx.profile, [workout]);
  const mafTarget = mafHr(ctx.profile.age, ctx.mafAdjustment ?? 0);
  const matchedPlan = matchPlanForWorkout(workout, ctx.plannedSessions);
  const { zone, range, isHrPrimary } = resolveZoneAndHr(workout, ctx, matchedPlan, maxHr, mafTarget);
  const targetZoneLabel = buildTargetZoneLabel(zone, ctx.profile, maxHr, range, matchedPlan);

  const checks: SessionCheck[] = [];
  const hrLaps = workout.laps.filter((l): l is { km: number; paceSec: number; avgHr: number } => l.avgHr != null && l.avgHr > 0);
  const peakLapHr = hrLaps.length > 0 ? Math.max(...hrLaps.map((l) => l.avgHr)) : null;
  const peakHr = Math.max(workout.maxHr ?? 0, peakLapHr ?? 0) || null;

  let hrCompliance: HrCompliance = 'missing';
  let hrInZonePct: number | null = null;

  // 1. Evaluasi Detak Jantung
  if (workout.avgHr == null || workout.avgHr <= 0) {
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
      title: `HR rata-rata ${Math.round(workout.avgHr)} bpm`,
      detail: zone === 'maf'
        ? 'Isi usia di tab Profil untuk menghitung batas zona MAF (180 − usia; 165 untuk usia ≤ 16).'
        : 'Isi detak jantung maksimal di tab Profil untuk menampilkan rentang zona target.',
    });
  } else {
    const [lo, hi] = range;
    const avg = Math.round(workout.avgHr);
    if (hrLaps.length > 0) {
      const inBand = hrLaps.filter((l) => l.avgHr >= lo - 2 && l.avgHr <= hi).length;
      hrInZonePct = Math.round(safeDivide(inBand * 100, hrLaps.length, 0));
    }

    const isCeilingZone = zone === 'maf' || zone === 'easy' || zone === 'walk';
    if (isCeilingZone) {
      const lapsOver = hrLaps.filter((l) => l.avgHr > hi).length;
      if (zone === 'walk') {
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
      } else if ((peakHr != null && peakHr > hi + 4) || lapsOver >= 2) {
        hrCompliance = 'spike';
        checks.push({
          key: 'hr',
          tone: 'warn',
          title: 'HR rata-rata masuk zona, namun sempat melonjak',
          detail: `HR rata-rata ${avg} bpm berada di rentang ${lo}–${hi} bpm, tetapi sempat menyentuh ${peakHr ?? hi} bpm${lapsOver > 0 ? ` (${lapsOver}/${hrLaps.length} km melewati ${hi} bpm)` : ''}. Jeda jalan lebih awal di tanjakan atau cuaca panas.`,
        });
      } else {
        hrCompliance = 'in_zone';
        checks.push({
          key: 'hr',
          tone: 'good',
          title: zone === 'maf' ? 'Disiplin zona MAF terjaga' : 'Detak jantung tepat di zona mudah',
          detail: `HR rata-rata ${avg} bpm berada tepat di rentang ${lo}–${hi} bpm${hrLaps.length > 0 ? ` (${hrInZonePct}% lap masuk zona)` : ''}.`,
        });
      }
    } else {
      // Zona intensitas tinggi: interval mengecek HR puncak (karena jeda pemulihan menurunkan rata-rata); tempo/race/test mengecek HR rata-rata
      const refHr = zone === 'interval' ? (peakHr ?? avg) : avg;
      const metricName = zone === 'interval' ? 'puncak' : 'rata-rata';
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

  // 2. Evaluasi Stabilitas Aerobik (Cardiac Drift)
  const driftPct = cardiacDrift(workout.laps);
  const isAerobic = zone === 'maf' || zone === 'easy' || zone === 'walk';
  const totalMoveSec = (workout.runSec ?? 0) + (workout.walkSec ?? 0);
  const walkShare = totalMoveSec > 0 ? (workout.walkSec ?? 0) / totalMoveSec : 0;
  let driftReason: string | null = null;
  if (driftPct == null) {
    if (workout.workoutType === 'interval' || zone === 'interval') {
      driftReason = 'Sesi interval tidak memakai drift aerobik';
    } else if (workout.durationSec < 1800) {
      driftReason = 'Butuh durasi kontinu ≥ 30 mnt';
    } else if (walkShare >= 0.15) {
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
      tone: isAerobic ? 'warn' : 'info',
      title: isAerobic ? 'Cardiac drift tinggi (> 5%)' : `Cardiac drift ${dec1(driftPct)}%`,
      detail: isAerobic
        ? `Cardiac drift ${dec1(driftPct)}%: HR terus merangkak naik di paruh kedua pada pace yang sama. Perhatikan hidrasi, panas cuaca, atau kurangi durasi/pace.`
        : `Pergeseran HR ${dec1(driftPct)}% wajar pada sesi intensitas tinggi, namun tetap jaga hidrasi dan kontrol pace awal.`,
    });
  }

  // 3. Evaluasi Konsistensi Pace & Split antar Lap
  const validLaps = workout.laps.filter((l) => l.paceSec > 0 && Number.isFinite(l.paceSec));
  let firstHalfPaceSec: number | null = null;
  let secondHalfPaceSec: number | null = null;
  let splitDeltaSec: number | null = null;
  let paceTooFastWithoutHr = false;

  if (validLaps.length >= 2) {
    const mid = Math.floor(validLaps.length / 2);
    const first = validLaps.slice(0, mid);
    const second = validLaps.slice(mid);
    firstHalfPaceSec = safeDivide(first.reduce((s, l) => s + l.paceSec, 0), first.length, 0);
    secondHalfPaceSec = safeDivide(second.reduce((s, l) => s + l.paceSec, 0), second.length, 0);
    splitDeltaSec = secondHalfPaceSec - firstHalfPaceSec;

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
        const overshot = hrCompliance === 'over' || hrCompliance === 'spike';
        checks.push({
          key: 'pacing',
          tone: overshot ? 'warn' : 'good',
          title: overshot ? 'Pace terlalu cepat di paruh kedua' : 'Negative split dengan HR terkendali',
          detail: overshot
            ? `Paruh kedua lebih cepat ${Math.abs(Math.round(splitDeltaSec))} dtk/km hingga HR melewati batas zona. Tahan ritme tetap santai sampai akhir.`
            : `Paruh kedua lebih cepat ${Math.abs(Math.round(splitDeltaSec))} dtk/km (${fmtMmSs(firstHalfPaceSec)} → ${fmtMmSs(secondHalfPaceSec)} /km) tanpa melanggar batas HR.`,
        });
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

  // 4. Kesesuaian Jadwal Program & Efisiensi Aerobik (EF)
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

  const rawEf = workout.efficiencyFactor ?? efficiencyFactor(workout);
  const ef = rawEf != null && Number.isFinite(rawEf) && rawEf > 0 ? rawEf : null;
  const efDiffPct =
    ef != null && ctx.baselineEf != null && Number.isFinite(ctx.baselineEf) && ctx.baselineEf > 0
      ? safeDivide((ef - ctx.baselineEf) * 100, ctx.baselineEf, 0)
      : null;
  if (ef != null && efDiffPct != null) {
    checks.push({
      key: 'schedule_ef',
      tone: efDiffPct >= 2 ? 'good' : efDiffPct <= -4 ? 'warn' : 'neutral',
      title: `Efisiensi aerobik (EF) ${dec2(ef)}`,
      detail: `${efDiffPct >= 0 ? '+' : ''}${dec1(efDiffPct)}% dibanding rata-rata 28 hari Anda (${dec2(ctx.baselineEf as number)}).`,
    });
  }

  // 5. Keputusan Akhir (Verdict)
  let status: SessionVerdictStatus;
  let verdictLabel: string;
  let summary: string;
  let nextAction: string;

  const avgHrRounded = workout.avgHr != null ? Math.round(workout.avgHr) : null;
  const hiBpm = range ? range[1] : null;
  const loBpm = range ? range[0] : null;

  if (zone === 'walk') {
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
    } else if (zone === 'easy' && avgHrRounded != null && hiBpm != null) {
      summary = `Belum sesuai target Easy Run: detak jantung rata-rata ${avgHrRounded} bpm melewati batas zona mudah (${hiBpm} bpm), sehingga membebani pemulihan.`;
      nextAction = `Turunkan pace 15–30 dtk/km pada sesi santai berikutnya hingga napas terasa ringan dan HR tetap ≤ ${hiBpm} bpm.`;
    } else {
      summary = `Intensitas detak jantung (${avgHrRounded ?? '–'} bpm) belum berada pada zona target ${loBpm}–${hiBpm} bpm untuk sesi ${targetZoneLabel}.`;
      nextAction = `Sesuaikan usaha pada bagian inti agar HR berada di rentang ${loBpm}–${hiBpm} bpm tanpa memaksakan di luar porsi.`;
    }
  } else if (
    hrCompliance === 'spike' ||
    (zone === 'maf' && hrCompliance === 'under') ||
    (isAerobic && driftPct != null && driftPct > 5) ||
    scheduleOverDuration ||
    paceTooFastWithoutHr
  ) {
    status = 'caution';
    verdictLabel = 'Sudah baik, perlu penyesuaian';
    if (hrCompliance === 'spike' && avgHrRounded != null && hiBpm != null) {
      summary = `Sebagian besar sudah benar (HR rata-rata ${avgHrRounded} bpm masuk zona ${loBpm}–${hiBpm} bpm), tetapi HR sempat melonjak ke ${peakHr ?? hiBpm} bpm di atas batas.`;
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
    } else if (zone === 'easy') {
      summary = `Sesi lari santai Anda sudah benar: detak jantung rata-rata ${avgHrRounded} bpm menjaga beban tetap aerobik dan mendukung pemulihan.`;
      nextAction = `Pertahankan ritme nyaman ini pada sesi Easy/Long Run berikutnya sebelum menghadapi sesi kecepatan.`;
    } else {
      summary = `Sesi kualitas Anda sudah sesuai target: stimulus detak jantung tercapai di rentang ${loBpm}–${hiBpm} bpm dengan kontrol usaha yang baik.`;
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
    workout.maxCadence != null && Number.isFinite(workout.maxCadence) && workout.maxCadence > 0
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
  const biomechanicalNote = workout.workoutType === 'walk' ? null : buildBiomechanicalNote(runAvgCadence, runAvgStepLengthM);

  return {
    workout,
    matchedPlan,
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
  // Hitung baseline EF 28 hari bila belum disediakan pemanggil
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

  const items = inRange.map((w) => analyzeWorkoutSession(w, { ...ctx, baselineEf }));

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
