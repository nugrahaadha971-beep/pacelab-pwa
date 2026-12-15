// Kalkulasi ringkasan & insight analitik ramah pemula.
// Murni (tanpa UI/DOM) agar dapat diuji langsung dengan node:test.
import type { UserProfile, Workout } from '../analytics/types.ts';
import { calcWorkloadMetricsV2 } from '../analytics/engineV2Workload.ts';
import { DAY_MS, safeDivide } from '../analytics/workload.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr } from '../plans/hrZones.ts';
import { fmtPace } from '../plans/pace.ts';
import { isoFromLocal } from '../plans/scheduleDates.ts';

export type InsightTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';
export type ZoneHrStatus = 'in_zone' | 'too_high' | 'too_low' | 'no_data';
export type ConsistencyStatus = 'great' | 'building' | 'low' | 'no_data';
export type HeroPriorityKey =
  | 'no_data'
  | 'overload'
  | 'hr_too_high'
  | 'low_consistency'
  | 'pace_improving'
  | 'steady_progress';

export interface BeginnerMetricCard {
  id: 'consistency' | 'hr_zone' | 'easy_pace' | 'weekly_volume' | 'weekly_change' | 'avg_duration';
  title: string;
  value: string;
  unit?: string;
  statusLabel: string;
  explanation: string;
  tone: InsightTone;
  glossaryId: string;
  progressPct?: number;
}

export interface HeroInsight {
  key: HeroPriorityKey;
  eyebrow: string;
  title: string;
  body: string;
  actionTip: string;
  tone: InsightTone;
  glossaryId: string;
}

export interface BeginnerInsightsResult {
  hasData: boolean;
  totalRuns: number;
  hero: HeroInsight;
  consistency: {
    activeDays14: number;
    sessions14: number;
    targetSessions14: number;
    sessionsPerWeek: number;
    status: ConsistencyStatus;
  };
  heartRate: {
    avgEasyHr: number | null;
    z2Range: [number, number] | null;
    status: ZoneHrStatus;
    hrMethodLabel: string;
    easyHrCount: number;
    pctInOrBelowZ2: number | null;
  };
  easyPace: {
    currentSecPerKm: number | null;
    previousSecPerKm: number | null;
    deltaSecPerKm: number | null; // negatif = lebih cepat
    improving: boolean;
  };
  weekly: {
    thisWeekKm: number;
    prevWeekKm: number;
    changePct: number | null;
    thisWeekRuns: number;
    isSpike: boolean;
    isDrop: boolean;
  };
  avgDuration: {
    avgMin: number | null;
    longestKm: number | null;
  };
  acwrRatio: number | null;
  cards: BeginnerMetricCard[];
}

const TARGET_SESSIONS_14D = 6; // ~3 sesi/minggu untuk pemula
const dec1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1).replace('.', ',') : '0,0');
const mean = (nums: number[]): number | null =>
  nums.length > 0 ? safeDivide(nums.reduce((s, n) => s + n, 0), nums.length, 0) : null;

function isValidRun(w: Workout, now: number): boolean {
  return (
    w.workoutType !== 'walk' &&
    Number.isFinite(w.date) &&
    w.date <= now &&
    Number.isFinite(w.distanceKm) &&
    w.distanceKm > 0 &&
    Number.isFinite(w.durationSec) &&
    w.durationSec > 0
  );
}

/** Hitung ringkasan analitik yang mudah dipahami pemula dari daftar aktivitas `Workout` dan `UserProfile`. */
export function computeBeginnerInsights(
  workouts: ReadonlyArray<Workout>,
  profile: UserProfile,
  now = Date.now(),
): BeginnerInsightsResult {
  const runs = workouts.filter((w) => isValidRun(w, now)).sort((a, b) => a.date - b.date);
  const hasData = runs.length > 0;

  const cutoff7 = now - 7 * DAY_MS;
  const cutoff14 = now - 14 * DAY_MS;
  const cutoff28 = now - 28 * DAY_MS;
  const cutoff56 = now - 56 * DAY_MS;

  const thisWeekRuns = runs.filter((w) => w.date > cutoff7);
  const prevWeekRuns = runs.filter((w) => w.date > cutoff14 && w.date <= cutoff7);
  const last14Runs = runs.filter((w) => w.date > cutoff14);
  const last28Runs = runs.filter((w) => w.date > cutoff28);
  const prev28Runs = runs.filter((w) => w.date > cutoff56 && w.date <= cutoff28);

  // 1. Konsistensi 14 hari
  const sessions14 = last14Runs.length;
  const activeDays14 = new Set(last14Runs.map((w) => isoFromLocal(w.date))).size;
  const sessionsPerWeek = Math.round((sessions14 / 2) * 10) / 10;
  const consistencyStatus: ConsistencyStatus =
    sessions14 === 0
      ? 'no_data'
      : sessions14 >= TARGET_SESSIONS_14D
        ? 'great'
        : sessions14 >= 3
          ? 'building'
          : 'low';

  // 2. Status zona detak jantung lari santai (28 hari terakhir, sinkron dengan profil %HRR / %HRmaks)
  const maxHr = resolveMaxHr(profile, runs);
  const restHr = zoneRestingHr(profile);
  const z2Preset = calcHrZonePresetRange(2, maxHr, restHr);
  const z2Range: [number, number] | null = z2Preset ? [z2Preset.min, z2Preset.max] : null;
  const hrMethodLabel = z2Preset?.method === 'hrr' ? '% HRR' : '% HRmaks';

  const easyLast28WithHr = last28Runs.filter(
    (w) => (w.workoutType === 'easy' || w.workoutType === 'long_run') && w.avgHr != null && w.avgHr > 0,
  );
  const hrPool =
    easyLast28WithHr.length > 0
      ? easyLast28WithHr
      : last28Runs.filter((w) => w.avgHr != null && w.avgHr > 0);
  const avgEasyHrRaw = mean(hrPool.map((w) => w.avgHr as number));
  const avgEasyHr = avgEasyHrRaw != null ? Math.round(avgEasyHrRaw) : null;
  const pctInOrBelowZ2 =
    z2Range && hrPool.length > 0
      ? Math.round((hrPool.filter((w) => (w.avgHr as number) <= z2Range[1]).length / hrPool.length) * 100)
      : null;

  let hrStatus: ZoneHrStatus = 'no_data';
  if (avgEasyHr != null && z2Range) {
    if (avgEasyHr > z2Range[1]) hrStatus = 'too_high';
    else if (avgEasyHr < z2Range[0] - 3) hrStatus = 'too_low';
    else hrStatus = 'in_zone';
  }

  // 3. Pace santai (28 hari vs 28 hari sebelumnya)
  const easyPacePoolNow = last28Runs.filter(
    (w) => (w.workoutType === 'easy' || w.workoutType === 'long_run') && w.avgPaceSecPerKm > 0,
  );
  const paceNowList = easyPacePoolNow.length > 0 ? easyPacePoolNow : last28Runs.filter((w) => w.avgPaceSecPerKm > 0);
  const easyPacePoolPrev = prev28Runs.filter(
    (w) => (w.workoutType === 'easy' || w.workoutType === 'long_run') && w.avgPaceSecPerKm > 0,
  );
  const pacePrevList = easyPacePoolPrev.length > 0 ? easyPacePoolPrev : prev28Runs.filter((w) => w.avgPaceSecPerKm > 0);

  const curPaceRaw = mean(paceNowList.map((w) => w.avgPaceSecPerKm));
  const prevPaceRaw = mean(pacePrevList.map((w) => w.avgPaceSecPerKm));
  const currentSecPerKm = curPaceRaw != null ? Math.round(curPaceRaw) : null;
  const previousSecPerKm = prevPaceRaw != null ? Math.round(prevPaceRaw) : null;
  const deltaSecPerKm =
    currentSecPerKm != null && previousSecPerKm != null ? currentSecPerKm - previousSecPerKm : null;
  const improving = deltaSecPerKm != null && deltaSecPerKm <= -5;

  // 4. Volume & peningkatan mingguan (+ ACWR)
  const thisWeekKm = Math.round(thisWeekRuns.reduce((s, w) => s + w.distanceKm, 0) * 10) / 10;
  const prevWeekKm = Math.round(prevWeekRuns.reduce((s, w) => s + w.distanceKm, 0) * 10) / 10;
  const changePct =
    prevWeekKm >= 3 ? Math.round(((thisWeekKm - prevWeekKm) / prevWeekKm) * 100) : null;
  const workloadV2 = calcWorkloadMetricsV2(runs, profile, now);
  const acwrRatio =
    workloadV2.ewmaAcwr != null && Number.isFinite(workloadV2.ewmaAcwr)
      ? Math.round(workloadV2.ewmaAcwr * 100) / 100
      : null;

  const isSpike =
    (changePct != null && changePct > 25 && thisWeekKm - prevWeekKm >= 2) ||
    (acwrRatio != null && acwrRatio > 1.3);
  const isDrop = changePct != null && changePct <= -30;

  // 5. Rata-rata durasi & lari terjauh (28 hari, fallback seluruh lari)
  const durationPool = last28Runs.length > 0 ? last28Runs : runs;
  const avgDurSec = mean(durationPool.map((w) => w.durationSec));
  const avgMin = avgDurSec != null ? Math.round(avgDurSec / 60) : null;
  const longestKm =
    durationPool.length > 0
      ? Math.round(Math.max(...durationPool.map((w) => w.distanceKm)) * 10) / 10
      : null;

  // 6. Prioritas Hero Insight Card
  let hero: HeroInsight;
  if (!hasData) {
    hero = {
      key: 'no_data',
      eyebrow: 'Mulai dari langkah pertama',
      title: 'Catat lari pertamamu untuk membuka ringkasan',
      body: 'Setelah ada minimal satu sesi lari (manual, FIT, atau GPX), LAJU akan merangkum ritme jantung, konsistensi 14 hari, dan keamanan jarak mingguanmu dengan bahasa sederhana.',
      actionTip: 'Mulai dengan 15–20 menit lari santai atau lari-jalan dengan napas yang masih nyaman diajak ngobrol.',
      tone: 'info',
      glossaryId: 'easy_run',
    };
  } else if (isSpike) {
    const spikeDetail =
      changePct != null && changePct > 25
        ? `Jarak 7 hari terakhir (${dec1(thisWeekKm)} km) naik +${changePct}% dibanding minggu sebelumnya (${dec1(prevWeekKm)} km).`
        : `Rasio beban latihanmu (ACWR ${dec1(acwrRatio ?? 0)}) sedang melewati batas nyaman 1,3.`;
    hero = {
      key: 'overload',
      eyebrow: 'Perlu rem sejenak',
      title: 'Beban larimu naik cukup cepat minggu ini',
      body: `${spikeDetail} Kenaikan mendadak membuat otot dan tendon butuh waktu ekstra untuk beradaptasi agar terhindar dari cedera.`,
      actionTip: 'Tahan atau kurangi jarak 15–20% di sesi berikutnya, dan prioritaskan tidur serta hari istirahat.',
      tone: 'bad',
      glossaryId: 'acwr',
    };
  } else if (hrStatus === 'too_high' && avgEasyHr != null && z2Range) {
    const overBy = avgEasyHr - z2Range[1];
    hero = {
      key: 'hr_too_high',
      eyebrow: 'Atur ulang ritme',
      title: 'Lari santaimu masih terasa terlalu keras',
      body: `Rata-rata detak jantung ${avgEasyHr} bpm berada +${overBy} bpm di atas zona nyamanmu (${z2Range[0]}–${z2Range[1]} bpm). Memperlambat sedikit justru membantu daya tahan tumbuh lebih cepat.`,
      actionTip: 'Turunkan pace 20–30 detik/km atau selingi jalan kaki 30–60 detik tiap kali napas mulai terengah.',
      tone: 'warn',
      glossaryId: 'zone_2',
    };
  } else if (sessions14 < 3) {
    hero = {
      key: 'low_consistency',
      eyebrow: 'Bangun kebiasaan',
      title: 'Fokus tambah rutinitas dalam 2 minggu ini',
      body:
        sessions14 === 0
          ? 'Belum ada sesi lari dalam 14 hari terakhir. Tubuh pemula paling cepat berkembang dari kebiasaan singkat yang dilakukan berulang.'
          : `Baru tercatat ${sessions14} sesi lari dalam 14 hari terakhir. Menjaga ritme sekitar 3 kali seminggu lebih efektif daripada satu kali lari panjang yang melelahkan.`,
      actionTip: 'Jadwalkan sesi ringan 20 menit minggu ini dan jadikan selesai dengan nyaman sebagai target utama.',
      tone: 'info',
      glossaryId: 'easy_run',
    };
  } else if (improving && currentSecPerKm != null && deltaSecPerKm != null) {
    hero = {
      key: 'pace_improving',
      eyebrow: 'Progres positif',
      title: `Pace santaimu lebih cepat ${Math.abs(deltaSecPerKm)} detik/km`,
      body: `Rata-rata pace 4 minggu terakhir mencapai ${fmtPace(currentSecPerKm)}/km dibanding ${fmtPace(previousSecPerKm ?? currentSecPerKm)}/km sebelumnya, dengan beban latihan yang tetap terjaga aman.`,
      actionTip: 'Pertahankan pola santai ini—biarkan kecepatan terus naik alami tanpa memaksa usaha lebih keras.',
      tone: 'good',
      glossaryId: 'efficiency_factor',
    };
  } else {
    hero = {
      key: 'steady_progress',
      eyebrow: 'Jalur yang tepat',
      title: 'Ritme latihanmu stabil dan aman',
      body: `Kamu sudah berlari ${sessions14} kali dalam 14 hari terakhir (${dec1(thisWeekKm)} km minggu ini) tanpa lonjakan beban berlebih. Fondasi daya tahanmu sedang terbentuk dengan rapi.`,
      actionTip: 'Lanjutkan konsistensi 3 sesi per minggu; tambah durasi pelan-pelan bila tubuh terasa segar.',
      tone: 'good',
      glossaryId: 'zone_2',
    };
  }

  // 7. 6 Kartu Metrik Berbahasa Awam
  const consistencyCard: BeginnerMetricCard = {
    id: 'consistency',
    title: 'Konsistensi 14 Hari',
    value: `${sessions14}`,
    unit: 'sesi',
    statusLabel:
      consistencyStatus === 'great'
        ? 'Rutin terjaga'
        : consistencyStatus === 'building'
          ? 'Sedang terbentuk'
          : consistencyStatus === 'low'
            ? 'Perlu lebih rutin'
            : 'Belum ada sesi',
    explanation:
      sessions14 > 0
        ? `Aktif di ${activeDays14} hari berbeda (${dec1(sessionsPerWeek)}×/minggu). Target santai: ${TARGET_SESSIONS_14D} sesi.`
        : 'Usahakan 2–3 lari singkat per minggu untuk membentuk kebiasaan.',
    tone:
      consistencyStatus === 'great'
        ? 'good'
        : consistencyStatus === 'building'
          ? 'info'
          : 'neutral',
    glossaryId: 'easy_run',
    progressPct: Math.min(100, Math.round((sessions14 / TARGET_SESSIONS_14D) * 100)),
  };

  const hrCard: BeginnerMetricCard = {
    id: 'hr_zone',
    title: 'Detak Jantung Santai',
    value: avgEasyHr != null ? `${avgEasyHr}` : '–',
    unit: avgEasyHr != null ? 'bpm' : undefined,
    statusLabel:
      hrStatus === 'in_zone'
        ? 'Pas di zona nyaman'
        : hrStatus === 'too_high'
          ? 'Sedikit terlalu tinggi'
          : hrStatus === 'too_low'
            ? 'Sangat ringan'
            : 'Belum ada data HR',
    explanation:
      z2Range && avgEasyHr != null
        ? `Target Zona 2: ${z2Range[0]}–${z2Range[1]} bpm (${hrMethodLabel}).${pctInOrBelowZ2 != null ? ` ${pctInOrBelowZ2}% sesi aman.` : ''}`
        : 'Hubungkan sensor HR atau lengkapi HR maks di Profil untuk cek zona nyaman.',
    tone:
      hrStatus === 'in_zone' || hrStatus === 'too_low'
        ? 'good'
        : hrStatus === 'too_high'
          ? 'warn'
          : 'neutral',
    glossaryId: 'zone_2',
    ...(pctInOrBelowZ2 != null ? { progressPct: pctInOrBelowZ2 } : {}),
  };

  const paceCard: BeginnerMetricCard = {
    id: 'easy_pace',
    title: 'Pace Lari Santai',
    value: currentSecPerKm != null ? fmtPace(currentSecPerKm) : '–',
    unit: currentSecPerKm != null ? '/km' : undefined,
    statusLabel:
      deltaSecPerKm == null
        ? currentSecPerKm != null
          ? 'Jadi patokan awal'
          : 'Belum ada data'
        : deltaSecPerKm <= -5
          ? `Lebih cepat ${Math.abs(deltaSecPerKm)} dtk`
          : deltaSecPerKm >= 8
            ? `Melambat ${deltaSecPerKm} dtk`
            : 'Stabil',
    explanation:
      deltaSecPerKm != null && previousSecPerKm != null
        ? `Dibanding 4 minggu sebelumnya (${fmtPace(previousSecPerKm)} /km).`
        : 'Rata-rata waktu untuk menempuh 1 km pada 28 hari terakhir.',
    tone:
      deltaSecPerKm != null && deltaSecPerKm <= -5
        ? 'good'
        : currentSecPerKm != null
          ? 'info'
          : 'neutral',
    glossaryId: 'pace',
  };

  const weeklyTarget = profile.weeklyTargetKm != null && profile.weeklyTargetKm > 0 ? profile.weeklyTargetKm : null;
  const weeklyVolCard: BeginnerMetricCard = {
    id: 'weekly_volume',
    title: 'Jarak 7 Hari Terakhir',
    value: dec1(thisWeekKm),
    unit: 'km',
    statusLabel:
      thisWeekRuns.length === 0
        ? 'Belum lari minggu ini'
        : weeklyTarget
          ? `${Math.min(999, Math.round((thisWeekKm / weeklyTarget) * 100))}% dari target`
          : `${thisWeekRuns.length} sesi tercatat`,
    explanation: weeklyTarget
      ? `Target mingguanmu ${dec1(weeklyTarget)} km · minggu lalu ${dec1(prevWeekKm)} km.`
      : `Minggu sebelumnya tercatat ${dec1(prevWeekKm)} km.`,
    tone: thisWeekKm > 0 ? 'info' : 'neutral',
    glossaryId: 'long_run',
    ...(weeklyTarget ? { progressPct: Math.min(100, Math.round((thisWeekKm / weeklyTarget) * 100)) } : {}),
  };

  const weeklyChangeCard: BeginnerMetricCard = {
    id: 'weekly_change',
    title: 'Keamanan Beban',
    value:
      changePct != null
        ? `${changePct > 0 ? '+' : ''}${changePct}%`
        : acwrRatio != null
          ? dec1(acwrRatio)
          : '–',
    unit: changePct != null ? 'vs mgg lalu' : acwrRatio != null ? 'ACWR' : undefined,
    statusLabel: isSpike
      ? 'Naik terlalu cepat'
      : isDrop
        ? 'Minggu lebih ringan'
        : changePct != null || acwrRatio != null
          ? 'Kenaikan aman'
          : 'Masih mengumpulkan data',
    explanation: isSpike
      ? 'Usahakan kenaikan jarak mingguan bertahap maksimal sekitar 10–20%.'
      : changePct != null
        ? `${dec1(prevWeekKm)} km → ${dec1(thisWeekKm)} km dibanding 7 hari sebelumnya.`
        : 'Perbandingan muncul otomatis setelah minggu lalu minimal 3 km.',
    tone: isSpike ? 'bad' : isDrop ? 'info' : changePct != null || acwrRatio != null ? 'good' : 'neutral',
    glossaryId: 'acwr',
  };

  const avgDurationCard: BeginnerMetricCard = {
    id: 'avg_duration',
    title: 'Rata-rata Durasi',
    value: avgMin != null ? `${avgMin}` : '–',
    unit: avgMin != null ? 'menit' : undefined,
    statusLabel: longestKm != null ? `Terjauh ${dec1(longestKm)} km` : 'Belum ada sesi',
    explanation:
      avgMin != null
        ? avgMin >= 30
          ? 'Durasi sudah cukup baik untuk melatih daya tahan jantung.'
          : 'Sesi singkat sudah bermanfaat; tambah 3–5 menit pelan-pelan bila nyaman.'
        : 'Durasi rata-rata tiap kali berlari dalam 4 minggu terakhir.',
    tone: avgMin != null && avgMin >= 30 ? 'good' : 'neutral',
    glossaryId: 'rpe',
  };

  return {
    hasData,
    totalRuns: runs.length,
    hero,
    consistency: {
      activeDays14,
      sessions14,
      targetSessions14: TARGET_SESSIONS_14D,
      sessionsPerWeek,
      status: consistencyStatus,
    },
    heartRate: {
      avgEasyHr,
      z2Range,
      status: hrStatus,
      hrMethodLabel,
      easyHrCount: hrPool.length,
      pctInOrBelowZ2,
    },
    easyPace: {
      currentSecPerKm,
      previousSecPerKm,
      deltaSecPerKm,
      improving,
    },
    weekly: {
      thisWeekKm,
      prevWeekKm,
      changePct,
      thisWeekRuns: thisWeekRuns.length,
      isSpike,
      isDrop,
    },
    avgDuration: {
      avgMin,
      longestKm,
    },
    acwrRatio,
    cards: [
      consistencyCard,
      hrCard,
      paceCard,
      weeklyVolCard,
      weeklyChangeCard,
      avgDurationCard,
    ],
  };
}
