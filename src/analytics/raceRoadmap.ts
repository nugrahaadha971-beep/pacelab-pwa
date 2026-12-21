import {
  formatSplitClock,
  type TargetReadinessStatus,
} from '../plans/raceDayPacing.ts';
import { buildHrZoneTable, zoneRestingHr } from '../plans/hrZones.ts';
import { fmtPace } from '../plans/pace.ts';
import type { UserProfile } from './types.ts';
import type { WorkloadMetricsV2 } from './engineV2Types.ts';
import { safeDivide } from './workload.ts';

export interface RaceRoadmapInput {
  distanceKm: number;
  distanceLabel: string;
  targetSeconds: number;
  predictedSeconds: number | null;
  readinessStatus: TargetReadinessStatus;
  successProbabilityPct: number | null;
  acwr: number | null;
  acwrStatus?: WorkloadMetricsV2['status'];
  maxHr: number;
  restingHr: number;
  hrMethod?: UserProfile['hrMethod'];
}

export interface RaceChallengeItem {
  id: 'pace_gap' | 'workload_acwr' | 'hr_demand';
  title: string;
  severity: 'good' | 'warn' | 'alert';
  metricLabel: string;
  detail: string;
}

export interface RoadmapWeeklySession {
  day: string;
  title: string;
  detail: string;
}

export interface RaceRoadmapPhase {
  phaseNumber: 1 | 2 | 3;
  title: string;
  weeksLabel: string;
  focus: string;
  sessions: [RoadmapWeeklySession, RoadmapWeeklySession, RoadmapWeeklySession];
}

export interface RaceChallengeRoadmap {
  distanceKm: number;
  distanceLabel: string;
  targetSeconds: number;
  targetPaceSecPerKm: number;
  targetSpeedKmh: number;
  predictedSeconds: number | null;
  predictedPaceSecPerKm: number | null;
  diffTimeSec: number | null;
  diffPaceSecPerKm: number | null;
  improvementPct: number | null;
  feasibilityScore: number;
  feasibilityLabel: string;
  feasibilityTone: 'good' | 'info' | 'warn' | 'alert';
  idealWeeksLabel: string;
  idealWeeksMin: number;
  idealWeeksMax: number;
  taperWeeks: number;
  prepWithTaperLabel: string;
  steppingStoneSec: number | null;
  steppingStoneLabel: string | null;
  challenges: [RaceChallengeItem, RaceChallengeItem, RaceChallengeItem];
  phases: [RaceRoadmapPhase, RaceRoadmapPhase, RaceRoadmapPhase];
}

const dec = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');

export function formatSignedClockDelta(diffSec: number): string {
  const rounded = Math.round(diffSec);
  if (rounded === 0) return 'Setara prediksi';
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  return `${sign}${formatSplitClock(abs)}`;
}

export function formatSignedPaceDelta(diffPaceSec: number): string {
  const rounded = Math.round(diffPaceSec);
  if (rounded === 0) return '0:00 /km';
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${sign}${m}:${String(s).padStart(2, '0')} /km`;
}

function baseWeeksForDistance(distanceKm: number): number {
  if (distanceKm <= 6.5) return 4;
  if (distanceKm <= 14) return 6;
  if (distanceKm <= 25) return 10;
  return 14;
}

export function buildRaceChallengeRoadmap(
  input: RaceRoadmapInput,
): RaceChallengeRoadmap {
  const distanceKm =
    Number.isFinite(input.distanceKm) && input.distanceKm > 0 ? input.distanceKm : 5;
  const targetSeconds =
    Number.isFinite(input.targetSeconds) && input.targetSeconds > 0
      ? Math.round(input.targetSeconds)
      : Math.round(distanceKm * 360);
  const predictedSeconds =
    input.predictedSeconds != null &&
    Number.isFinite(input.predictedSeconds) &&
    input.predictedSeconds > 0
      ? Math.round(input.predictedSeconds)
      : null;

  const targetPaceSecPerKm = Math.round(safeDivide(targetSeconds, distanceKm, 360));
  const targetSpeedKmh = Math.round(safeDivide(distanceKm, targetSeconds / 3600, 10) * 100) / 100;

  const predictedPaceSecPerKm =
    predictedSeconds != null
      ? Math.round(safeDivide(predictedSeconds, distanceKm, 360))
      : null;
  const diffTimeSec = predictedSeconds != null ? targetSeconds - predictedSeconds : null;
  const diffPaceSecPerKm =
    predictedPaceSecPerKm != null ? targetPaceSecPerKm - predictedPaceSecPerKm : null;
  const improvementPct =
    predictedSeconds != null && predictedSeconds > 0
      ? ((predictedSeconds - targetSeconds) / predictedSeconds) * 100
      : null;

  // Skor kelayakan gabungan peluang target & kesiapan beban (ACWR)
  let rawScore = input.successProbabilityPct ?? (predictedSeconds == null ? 58 : 75);
  if (input.acwr != null) {
    if (input.acwr > 1.5) rawScore -= 12;
    else if (input.acwr > 1.3) rawScore -= 6;
  }
  const feasibilityScore = Math.max(5, Math.min(98, Math.round(rawScore)));

  let feasibilityLabel: string;
  let feasibilityTone: RaceChallengeRoadmap['feasibilityTone'];
  if (predictedSeconds == null) {
    feasibilityLabel = 'Perlu Kalibrasi Riwayat';
    feasibilityTone = 'info';
  } else if (feasibilityScore >= 75) {
    feasibilityLabel = 'Sangat Layak';
    feasibilityTone = 'good';
  } else if (feasibilityScore >= 50) {
    feasibilityLabel = 'Menantang';
    feasibilityTone = 'info';
  } else if (feasibilityScore >= 25) {
    feasibilityLabel = 'Ambisius · Bertahap';
    feasibilityTone = 'warn';
  } else {
    feasibilityLabel = 'Target Jangka Panjang';
    feasibilityTone = 'alert';
  }

  // Estimasi durasi persiapan ideal berdasarkan jarak & besar lompatan performa
  const baseW = baseWeeksForDistance(distanceKm);
  let idealWeeksMin = baseW;
  let idealWeeksMax = baseW;
  let steppingStoneSec: number | null = null;
  let steppingStoneLabel: string | null = null;

  if (improvementPct == null) {
    idealWeeksMin = baseW + 2;
    idealWeeksMax = baseW + 4;
  } else if (improvementPct <= 2) {
    idealWeeksMin = baseW;
    idealWeeksMax = baseW + 2;
  } else if (improvementPct <= 8) {
    idealWeeksMin = Math.max(6, baseW + 2);
    idealWeeksMax = Math.max(8, baseW + 4);
  } else if (improvementPct <= 16) {
    idealWeeksMin = Math.max(10, baseW + 6);
    idealWeeksMax = Math.max(14, baseW + 8);
    if (predictedSeconds != null) {
      steppingStoneSec = Math.round(predictedSeconds * 0.93);
      steppingStoneLabel = formatSplitClock(steppingStoneSec);
    }
  } else {
    idealWeeksMin = Math.max(16, baseW + 10);
    idealWeeksMax = Math.max(24, baseW + 14);
    if (predictedSeconds != null) {
      steppingStoneSec = Math.round(predictedSeconds * 0.92);
      steppingStoneLabel = formatSplitClock(steppingStoneSec);
    }
  }

  const taperWeeks =
    improvementPct != null && improvementPct <= 2
      ? 0
      : idealWeeksMin >= 10
        ? 2
        : 1;

  const idealWeeksLabel =
    idealWeeksMin === idealWeeksMax
      ? `${idealWeeksMin} minggu`
      : `${idealWeeksMin}–${idealWeeksMax} minggu`;
  const prepCoreShort =
    idealWeeksMin === idealWeeksMax
      ? `${idealWeeksMin} mgg`
      : `${idealWeeksMin}–${idealWeeksMax} mgg`;
  const prepWithTaperLabel =
    taperWeeks > 0
      ? `${prepCoreShort} persiapan + ${taperWeeks} mgg taper`
      : idealWeeksLabel;

  // Tantangan 1: Selisih Pace & Kecepatan
  let paceChallenge: RaceChallengeItem;
  if (diffPaceSecPerKm == null || predictedPaceSecPerKm == null) {
    paceChallenge = {
      id: 'pace_gap',
      title: 'Tuntutan Pace Target',
      severity: 'warn',
      metricLabel: `${fmtPace(targetPaceSecPerKm)} /km · ${dec(targetSpeedKmh, 1)} km/jam`,
      detail:
        'Belum ada segmen lari aktif ≥ 1,5 km dalam 42 hari terakhir. Catat 1–2 sesi uji dasar untuk mengkalibrasi selisih pace.',
    };
  } else if (diffPaceSecPerKm >= -3) {
    paceChallenge = {
      id: 'pace_gap',
      title: 'Selisih Pace Terjangkau',
      severity: 'good',
      metricLabel:
        diffPaceSecPerKm <= 0
          ? `${formatSignedPaceDelta(diffPaceSecPerKm)} (${dec(targetSpeedKmh, 1)} km/jam)`
          : `+${Math.round(diffPaceSecPerKm)} dtk/km lebih santai`,
      detail: `Target pace ${fmtPace(targetPaceSecPerKm)} /km sudah sangat dekat dengan proyeksi saat ini (${fmtPace(predictedPaceSecPerKm)} /km). Fokus pada konsistensi dan eksekusi split negatif.`,
    };
  } else if (Math.abs(diffPaceSecPerKm) <= 25) {
    paceChallenge = {
      id: 'pace_gap',
      title: 'Peningkatan Kecepatan Terukur',
      severity: 'warn',
      metricLabel: `${formatSignedPaceDelta(diffPaceSecPerKm)} menuju ${fmtPace(targetPaceSecPerKm)} /km`,
      detail: `Perlu memangkas sekitar ${Math.abs(Math.round(diffPaceSecPerKm))} dtk/km dari proyeksi ${fmtPace(predictedPaceSecPerKm)} /km. Butuh kombinasi tempo threshold dan interval terstruktur.`,
    };
  } else {
    paceChallenge = {
      id: 'pace_gap',
      title: 'Lompatan Pace Signifikan',
      severity: 'alert',
      metricLabel: `${formatSignedPaceDelta(diffPaceSecPerKm)} (${dec(targetSpeedKmh, 1)} km/jam)`,
      detail: `Memangkas ${Math.abs(Math.round(diffPaceSecPerKm))} dtk/km sekaligus berisiko memicu kelelahan berlebih. Gunakan target antara${steppingStoneLabel ? ` (${steppingStoneLabel})` : ''} sebelum mengejar penuh ${formatSplitClock(targetSeconds)}.`,
    };
  }

  // Tantangan 2: ACWR & Beban Latihan
  let acwrChallenge: RaceChallengeItem;
  if (input.acwr == null) {
    acwrChallenge = {
      id: 'workload_acwr',
      title: 'Patokan Beban Latihan (ACWR)',
      severity: 'warn',
      metricLabel: 'Riwayat < 14 hari',
      detail:
        'Pertahankan frekuensi 3× lari/minggu dengan kenaikan jarak mingguan maks +10% selama 2 minggu agar rasio beban EWMA ACWR terbaca stabil.',
    };
  } else if (input.acwr > 1.3) {
    acwrChallenge = {
      id: 'workload_acwr',
      title: 'Waspada Lonjakan Beban (ACWR)',
      severity: input.acwr > 1.5 ? 'alert' : 'warn',
      metricLabel: `EWMA ACWR ${dec(input.acwr, 2)} (> 1,30)`,
      detail:
        'Beban 7 hari terakhir lebih tinggi daripada patokan 28 hari. Sisipkan 1 minggu pemulihan (volume -25%, tanpa interval keras) sebelum memulai fase kecepatan.',
    };
  } else if (input.acwr < 0.8) {
    acwrChallenge = {
      id: 'workload_acwr',
      title: 'Bangun Kembali Volume Dasar',
      severity: 'warn',
      metricLabel: `EWMA ACWR ${dec(input.acwr, 2)} (< 0,80)`,
      detail:
        'Beban akut saat ini masih ringan. Mulai dengan 2–3 minggu lari santai Z2 untuk menaikkan fondasi kronis sebelum menambah porsi speed.',
    };
  } else {
    acwrChallenge = {
      id: 'workload_acwr',
      title: 'Keseimbangan Beban Optimal',
      severity: 'good',
      metricLabel: `EWMA ACWR ${dec(input.acwr, 2)} (Zona 0,80–1,30)`,
      detail:
        'Rasio beban latihan berada di rentang adaptasi aman sehingga tubuh siap menerima progresi bertahap menuju hari lomba.',
    };
  }

  // Tantangan 3: Tuntutan Zona HR
  const effRest = zoneRestingHr({
    restingHr: input.restingHr,
    hrMethod: input.hrMethod,
  });
  const hrZones = buildHrZoneTable(input.maxHr, effRest, input.hrMethod);
  const z2 = hrZones[1];
  const z4 = hrZones[3];
  const z2Label = z2 ? `${z2.min}–${z2.max} bpm` : 'Zona 2 Aerobik';
  const z4Label = z4 ? `${z4.min}–${z4.max} bpm` : 'Zona 4 Ambang';
  const methodText =
    input.hrMethod === 'hrmax' || effRest == null ? '%HRmaks' : 'Karvonen HRR';

  const hrChallenge: RaceChallengeItem = {
    id: 'hr_demand',
    title: 'Disiplin Zona Detak Jantung',
    severity:
      input.readinessStatus === 'unrealistic_danger' || input.readinessStatus === 'high_risk'
        ? 'warn'
        : 'good',
    metricLabel: `Z2 ${z2Label} · Z4 ${z4Label}`,
    detail: `Jaga 80% latihan mingguan di Zona 2 (${z2Label}, ${methodText}) untuk membangun efisiensi kapiler, dan batasi intensitas lomba/tempo di Zona 4 (${z4Label}) agar tidak kehabisan tenaga di akhir lomba.`,
  };

  // Pembagian durasi 3 fase yang rapi dan tidak pernah menyusut menjadi "Minggu X–X"
  const p1Weeks = Math.max(2, Math.round(idealWeeksMin * 0.35));
  const p2Weeks = Math.max(2, idealWeeksMin - p1Weeks - 1);
  const p3Start = p1Weeks + p2Weeks + 1;
  const p3End = Math.max(p3Start + 1, idealWeeksMax);

  const easyPaceHint =
    predictedPaceSecPerKm != null
      ? `${fmtPace(Math.round(Math.max(targetPaceSecPerKm + 45, predictedPaceSecPerKm + 30)))} /km`
      : `HR ${z2Label}`;
  const tempoPaceSec = Math.round(targetPaceSecPerKm + (distanceKm <= 6 ? 12 : 5));
  const intervalPaceSec = Math.round(Math.max(180, targetPaceSecPerKm - 10));
  const longMin1 = distanceKm >= 20 ? '60–75 mnt' : distanceKm >= 10 ? '50–60 mnt' : '40–50 mnt';
  const longMin2 = distanceKm >= 20 ? '75–100 mnt' : distanceKm >= 10 ? '60–75 mnt' : '50–60 mnt';

  const phases: [RaceRoadmapPhase, RaceRoadmapPhase, RaceRoadmapPhase] = [
    {
      phaseNumber: 1,
      title: 'Fase 1 · Fondasi Aerobik & Stabilitas ACWR',
      weeksLabel: `Minggu 1–${p1Weeks}`,
      focus:
        input.acwr != null && input.acwr > 1.3
          ? 'Turunkan ketegangan akut dan stabilkan EWMA ACWR ke zona 0,80–1,30 dengan lari murni Z2.'
          : 'Bangun efisiensi aerobik di Zona 2 tanpa memaksakan kecepatan agar sendi dan otot siap masuk fase kualitas.',
      sessions: [
        {
          day: 'Selasa',
          title: 'Easy Run Z2 Terkendali',
          detail: `30–35 mnt · HR ${z2Label} (${easyPaceHint})`,
        },
        {
          day: 'Kamis',
          title: 'Easy Run + Strides Ringan',
          detail: `30 mnt Z2 + 4×60 m akselerasi halus (jeda jalan 60 dtk)`,
        },
        {
          day: 'Minggu',
          title: 'Long Run Aerobik',
          detail: `${longMin1} stabil di HR ${z2Label} (tetap bisa berbicara lancar)`,
        },
      ],
    },
    {
      phaseNumber: 2,
      title: 'Fase 2 · Interval & Threshold Pace',
      weeksLabel: `Minggu ${p1Weeks + 1}–${p1Weeks + p2Weeks}`,
      focus: `Latih adaptasi kecepatan mendekati ${fmtPace(targetPaceSecPerKm)} /km dan toleransi laktat di Zona 4 dengan porsi 80/20 terjaga.`,
      sessions: [
        {
          day: 'Selasa',
          title: 'Interval VO₂max / Kecepatan',
          detail: `10 mnt pemanasan + 5×800 m @ ${fmtPace(intervalPaceSec)} /km (jeda jog 2 mnt Z1) + 5 mnt pendinginan`,
        },
        {
          day: 'Kamis',
          title: 'Tempo / Cruise Terukur',
          detail: `10 mnt Z2 + 18–22 mnt @ ${fmtPace(tempoPaceSec)} /km (HR ${z4Label}) + 5 mnt Z1`,
        },
        {
          day: 'Minggu',
          title: 'Long Run Progresif',
          detail: `${longMin2} di Z2, tutup 10 mnt terakhir sedikit lebih cepat`,
        },
      ],
    },
    {
      phaseNumber: 3,
      title: 'Fase 3 · Spesifik Lomba & Taper',
      weeksLabel: `Minggu ${p3Start}–${p3End}`,
      focus: `Kunci memori ritme split negatif untuk ${input.distanceLabel} dan pangkas volume mingguan 25–35% menjelang start agar kondisi puncak segar.`,
      sessions: [
        {
          day: 'Selasa',
          title: 'Simulasi Pace Lomba',
          detail: `3×1 km @ ${fmtPace(targetPaceSecPerKm)} /km (jeda santai 2 mnt) · fokus ritme napas`,
        },
        {
          day: 'Kamis',
          title: 'Shake-out Easy Run',
          detail: `20–25 mnt sangat santai di Z1–Z2 + 3× strides pendek`,
        },
        {
          day: 'Minggu',
          title: `Eksekusi Lomba ${input.distanceLabel}`,
          detail: `Target ${formatSplitClock(targetSeconds)} (${fmtPace(targetPaceSecPerKm)} /km) · mulai konservatif 1 km awal`,
        },
      ],
    },
  ];

  return {
    distanceKm,
    distanceLabel: input.distanceLabel,
    targetSeconds,
    targetPaceSecPerKm,
    targetSpeedKmh,
    predictedSeconds,
    predictedPaceSecPerKm,
    diffTimeSec,
    diffPaceSecPerKm,
    improvementPct,
    feasibilityScore,
    feasibilityLabel,
    feasibilityTone,
    idealWeeksLabel,
    idealWeeksMin,
    idealWeeksMax,
    taperWeeks,
    prepWithTaperLabel,
    steppingStoneSec,
    steppingStoneLabel,
    challenges: [paceChallenge, acwrChallenge, hrChallenge],
    phases,
  };
}
