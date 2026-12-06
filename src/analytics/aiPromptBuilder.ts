import type { RaceDistance, UserProfile, Workout, WorkoutType } from './types.ts';
import type { Acwr, EfTrend } from './workload.ts';
import {
  ACWR_SWEET_SPOT_MAX,
  ACWR_SWEET_SPOT_MIN,
  COMPLIANCE_PASS_PCT,
  DELOAD_VOLUME_CUT_PCT,
  EASY_RATIO_RANGE,
  EF_DECLINE_PCT,
} from './thresholds.ts';
import { computeProgramCompliancePct, type CycleProgressionEvaluation } from './progressSummary.ts';
import { addDays, dayNum, fromDayNum, isoFromLocal, isoFromRaceTs, weekdayOf, WEEKDAY_SHORT } from '../plans/schedule.ts';
import type { CurriculumId, IsoDate, PlanSession } from '../plans/schedule.ts';
import type { SessionKind } from '../plans/nike5k.ts';
import { calcHrZonePresetRange, resolveMaxHr, zoneRestingHr, type HrZoneNumber } from '../plans/hrZones.ts';
import { WORKOUT_PRESETS } from '../plans/workoutTypes.ts';
import { fmtPace } from '../plans/pace.ts';
import {
  parseDailyAiWorkoutPayload,
  type AiTrainingPlanResult,
  type DailyAiWorkoutResult,
} from './aiResponseParser.ts';

const CURRICULUM_LABEL: Record<CurriculumId, string> = {
  progressive5k: 'Progresif 5K (Lari-Jalan + HR-First)',
  nike5k: 'Nike 5K (Kontinu Berbasis Pace)',
  maf: 'MAF (Maffetone): Fondasi Aerobik',
  beginner8020: 'Pemula 80:20 Terkalibrasi (Senin & Kamis Libur)',
  custom: 'Program Latihan Kustom',
};

const WORKOUT_TYPE_ID: Record<WorkoutType, string> = {
  easy: 'Easy Run',
  tempo: 'Tempo Run',
  interval: 'Interval',
  long_run: 'Long Run',
  race: 'Lomba',
};

const ACWR_LOW_STR = String(ACWR_SWEET_SPOT_MIN).replace('.', ',');
const ACWR_HIGH_STR = String(ACWR_SWEET_SPOT_MAX).replace('.', ',');

const ACWR_STATUS_ID: Record<Acwr['status'], string> = {
  unknown: 'Data belum cukup',
  undertraining: `Beban rendah (<${ACWR_LOW_STR})`,
  sweet_spot: `Optimal (${ACWR_LOW_STR}–${ACWR_HIGH_STR})`,
  high_fatigue: `Kelelahan tinggi (>${ACWR_HIGH_STR})`,
};

function fmtShortDateId(ts: number): string {
  return new Date(ts).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function fmtDurationMinSec(sec: number): string {
  const total = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface AiCoachContext {
  profile: Pick<UserProfile, 'age' | 'targetDistance' | 'targetRaceDate'>;
  curriculum?: CurriculumId;
  programTitle?: string;
  acwr: Acwr;
  efTrend: EfTrend;
  latestMafPaceSec: number | null;
  workouts: Workout[];
  now?: number;
}

export interface AiCoachSummaryData {
  age: number;
  curriculumLabel: string;
  targetDistance: RaceDistance;
  targetRaceDateText: string;
  acwrText: string;
  efTrendText: string;
  latestMafPaceText: string;
  recentSessionsText: string[];
}

export function buildAiCoachSummary(ctx: AiCoachContext): AiCoachSummaryData {
  const curriculumLabel =
    ctx.programTitle?.trim() || (ctx.curriculum ? CURRICULUM_LABEL[ctx.curriculum] : undefined) || 'Program Latihan Saya';
  const targetRaceDateText =
    ctx.profile.targetRaceDate > 0 ? fmtShortDateId(ctx.profile.targetRaceDate) : 'Belum diatur';

  const acwrText =
    ctx.acwr.ratio != null && Number.isFinite(ctx.acwr.ratio)
      ? `${ctx.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[ctx.acwr.status]})`
      : ACWR_STATUS_ID[ctx.acwr.status];

  let efTrendText = 'Belum cukup data (butuh sesi aerobik di 2 periode 14 hari)';
  if (ctx.efTrend.recent != null && ctx.efTrend.changePct != null) {
    const sign = ctx.efTrend.changePct > 0 ? '+' : '';
    const direction = ctx.efTrend.improving
      ? 'meningkat'
      : ctx.efTrend.changePct < EF_DECLINE_PCT
        ? 'menurun'
        : 'stabil';
    efTrendText = `EF 14 hari terakhir ${ctx.efTrend.recent.toFixed(2)} (${sign}${ctx.efTrend.changePct.toFixed(1)}% vs 14 hari sebelumnya, ${direction})`;
  } else if (ctx.efTrend.recent != null) {
    efTrendText = `EF 14 hari terakhir ${ctx.efTrend.recent.toFixed(2)} (belum ada pembanding sebelumnya)`;
  }

  const latestMafPaceText =
    ctx.latestMafPaceSec != null && Number.isFinite(ctx.latestMafPaceSec) && ctx.latestMafPaceSec > 0
      ? `${fmtPace(ctx.latestMafPaceSec)} /km`
      : 'Belum ada catatan di zona MAF';

  const cutoff = ctx.now;
  const recent = [...ctx.workouts]
    .filter((w) => (cutoff == null ? true : w.date <= cutoff))
    .sort((a, b) => b.date - a.date)
    .slice(0, 7);

  const recentSessionsText = recent.map((w) => {
    const pace =
      w.avgPaceSecPerKm > 0
        ? fmtPace(w.avgPaceSecPerKm)
        : w.distanceKm > 0
          ? fmtPace(w.durationSec / w.distanceKm)
          : '-';
    const parts = [
      fmtShortDateId(w.date),
      WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
      `${w.distanceKm.toFixed(1)} km`,
      fmtDurationMinSec(w.durationSec),
      `pace ${pace}/km`,
    ];
    if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
    if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
    return parts.join(' · ');
  });

  return {
    age: ctx.profile.age,
    curriculumLabel,
    targetDistance: ctx.profile.targetDistance,
    targetRaceDateText,
    acwrText,
    efTrendText,
    latestMafPaceText,
    recentSessionsText,
  };
}

export function buildAiCoachPrompt(ctx: AiCoachContext): string {
  const s = buildAiCoachSummary(ctx);
  const sessionsBlock =
    s.recentSessionsText.length > 0
      ? s.recentSessionsText.map((line, i) => `${i + 1}. ${line}`).join('\n')
      : 'Belum ada sesi latihan tercatat.';

  return [
    'Anda adalah pelatih lari pribadi berbasis sains olahraga. Berikan evaluasi latihan personal dan rekomendasi sesi berikutnya dalam Bahasa Indonesia.',
    'Aturan jawaban: tulis tepat 3–4 poin ringkas (pakai awalan "- "), langsung ke inti, praktis, dan tanpa basa-basi pembuka/penutup.',
    '',
    'Ringkasan Pelari:',
    `- Usia: ${s.age} tahun`,
    `- Kurikulum aktif: ${s.curriculumLabel}`,
    `- Target lomba: ${s.targetDistance} (Tanggal: ${s.targetRaceDateText})`,
    `- Nilai ACWR: ${s.acwrText}`,
    `- Tren Efficiency Factor (EF): ${s.efTrendText}`,
    `- Pace MAF terbaru: ${s.latestMafPaceText}`,
    '- Maksimal 7 sesi terakhir:',
    sessionsBlock,
  ].join('\n');
}

// ───────────────────────── Objective 80:20 & Rest Day Helpers ─────────────────────────

const FIXED_REST_DAYS: readonly number[] = [1, 4]; // Senin & Kamis

interface ObjectiveTrainingStats {
  sessions7d: number;
  km7d: number;
  sessions28d: number;
  km28d: number;
  easyPct28d: number | null;
  qualityPct28d: number | null;
}

function summarizeObjectiveStats(workouts: Workout[], now: number): ObjectiveTrainingStats {
  const valid = workouts.filter((w) => w.date <= now);
  const w7 = valid.filter((w) => now - w.date <= 7 * 86_400_000);
  const w28 = valid.filter((w) => now - w.date <= 28 * 86_400_000);
  let lowSec = 0;
  let highSec = 0;
  for (const w of w28) {
    const dur = Math.max(0, w.durationSec);
    if (w.workoutType === 'easy' || w.workoutType === 'long_run') {
      lowSec += dur;
    } else {
      highSec += dur;
    }
  }
  const totalSec = lowSec + highSec;
  const easyPct28d = totalSec > 0 ? Math.round((lowSec / totalSec) * 100) : null;
  const qualityPct28d = easyPct28d != null ? 100 - easyPct28d : null;
  return {
    sessions7d: w7.length,
    km7d: Math.round(w7.reduce((s, w) => s + w.distanceKm, 0) * 10) / 10,
    sessions28d: w28.length,
    km28d: Math.round(w28.reduce((s, w) => s + w.distanceKm, 0) * 10) / 10,
    easyPct28d,
    qualityPct28d,
  };
}

function getKarvonenZoneMap(
  profile: Pick<UserProfile, 'maxHr' | 'restingHr' | 'hrMethod'>,
  workouts: Workout[],
): Record<HrZoneNumber, [number, number]> {
  const maxHr = resolveMaxHr(profile, workouts) ?? 195;
  const restingHr = zoneRestingHr({
    restingHr: profile.restingHr,
    hrMethod: profile.hrMethod ?? 'hrr',
  });
  const zone = (z: HrZoneNumber): [number, number] => {
    const res = calcHrZonePresetRange(z, maxHr, restingHr);
    return res ? [res.min, res.max] : [130, 150];
  };
  return {
    1: zone(1),
    2: zone(2),
    3: zone(3),
    4: zone(4),
    5: zone(5),
  };
}

function hasRecentHardSession48h(workouts: Workout[], refDateIso: IsoDate, now: number): boolean {
  const refDay = dayNum(refDateIso);
  return workouts.some((w) => {
    if (w.date > now) return false;
    const wIso = isoFromLocal(w.date);
    const diffDays = refDay - dayNum(wIso);
    if (diffDays < 0 || diffDays > 2) return false;
    return (
      w.workoutType === 'interval' ||
      w.workoutType === 'tempo' ||
      w.workoutType === 'race' ||
      (w.rpe != null && w.rpe >= 7)
    );
  });
}

function formatZonesText(zones: Record<HrZoneNumber, [number, number]>): string {
  return ([1, 2, 3, 4, 5] as const)
    .map((z) => `Z${z}: ${zones[z][0]}–${zones[z][1]} bpm`)
    .join(', ');
}

export type AiWeekCondition = 'normal' | 'night_shift' | 'hot_humid';

export const AI_WEEK_CONDITION_LABEL: Record<AiWeekCondition, string> = {
  normal: 'Normal',
  night_shift: 'Habis Shift Malam',
  hot_humid: 'Cuaca Panas/Lembap',
};

const AI_WEEK_CONDITION_RULE: Record<AiWeekCondition, string> = {
  normal: 'Normal: Kondisi fisik standar; jaga keseimbangan Easy/Long/Speed sesuai ACWR.',
  night_shift:
    'Habis Shift Malam (kurang tidur/pemulihan parsial): Kurangi volume atau hindari interval berat di awal minggu; prioritaskan lari santai Zona 1–2 atau pemulihan.',
  hot_humid:
    'Cuaca Panas/Lembap: Terapkan aturan HR-First secara ketat, turunkan target pace atau perpanjang waktu pemulihan antar ulangan, dan tekankan hidrasi.',
};

export interface AiTrainingPlanInput {
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'> & {
    hrMethod?: UserProfile['hrMethod'];
  };
  curriculum?: CurriculumId;
  programTitle?: string;
  trainingDays: number[];
  condition?: AiWeekCondition;
  weekStartIso?: IsoDate;
  weekEndIso?: IsoDate;
  acwr: Acwr;
  efTrend: EfTrend;
  latestDriftPct: number | null;
  weeklyVolumeKm: number;
  latestAvgPaceSec: number | null;
  workouts: Workout[];
  todayIso?: IsoDate;
  now?: number;
}

export function buildAiTrainingPlanPrompt(input: AiTrainingPlanInput): string {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const curriculumLabel =
    input.programTitle?.trim() || (input.curriculum ? CURRICULUM_LABEL[input.curriculum] : undefined) || 'Program Latihan Kustom';
  const daysText = input.trainingDays.length > 0
    ? input.trainingDays.map((d) => WEEKDAY_SHORT[d] ?? String(d)).join(', ')
    : 'Sel, Kam, Min';

  const acwrText =
    input.acwr.ratio != null && Number.isFinite(input.acwr.ratio)
      ? `${input.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[input.acwr.status]})`
      : ACWR_STATUS_ID[input.acwr.status];

  let efText = 'Belum cukup data';
  if (input.efTrend.recent != null && input.efTrend.changePct != null) {
    const sign = input.efTrend.changePct > 0 ? '+' : '';
    efText = `${input.efTrend.recent.toFixed(2)} (${sign}${input.efTrend.changePct.toFixed(1)}% vs 14 hari sebelumnya)`;
  } else if (input.efTrend.recent != null) {
    efText = `${input.efTrend.recent.toFixed(2)} (belum ada pembanding)`;
  }

  const driftText =
    input.latestDriftPct != null && Number.isFinite(input.latestDriftPct)
      ? `${input.latestDriftPct.toFixed(1)}%`
      : 'Belum ada data';

  const latestPaceText =
    input.latestAvgPaceSec != null && Number.isFinite(input.latestAvgPaceSec) && input.latestAvgPaceSec > 0
      ? `${fmtPace(input.latestAvgPaceSec)} /km`
      : 'Belum ada data';

  const recentWorkouts = [...input.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 10);

  const historyBlock =
    recentWorkouts.length > 0
      ? recentWorkouts
          .map((w, i) => {
            const pace =
              w.avgPaceSecPerKm > 0
                ? fmtPace(w.avgPaceSecPerKm)
                : w.distanceKm > 0
                  ? fmtPace(w.durationSec / w.distanceKm)
                  : '-';
            const parts = [
              isoFromLocal(w.date),
              WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
              `${w.distanceKm.toFixed(1)} km`,
              fmtDurationMinSec(w.durationSec),
              `pace ${pace}/km`,
            ];
            if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
            if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada riwayat latihan tercatat.';

  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const stats = summarizeObjectiveStats(input.workouts, now);
  const ratio8020Text =
    stats.easyPct28d != null ? `${stats.easyPct28d}:${stats.qualityPct28d} (Easy:Kualitas)` : 'Belum ada data 28 hari (mulai dengan fondasi 80:20)';
  const recentHard = hasRecentHardSession48h(input.workouts, todayIso, now);
  const conditionRule = input.condition ? AI_WEEK_CONDITION_RULE[input.condition] : null;
  const hasWeekWindow = Boolean(input.weekStartIso && input.weekEndIso);
  const horizonLine = hasWeekWindow
    ? `Anda adalah pelatih lari pribadi berbasis sains olahraga. Susun jadwal latihan terstruktur (target 3 sesi terdistribusi merata) untuk minggu aktif ${input.weekStartIso} s.d. ${input.weekEndIso} (atau hingga sebelum hari lomba bila lebih dekat) dalam Bahasa Indonesia.`
    : 'Anda adalah pelatih lari pribadi berbasis sains olahraga. Susun program latihan terstruktur untuk 2–4 minggu ke depan (atau hingga sebelum hari lomba bila lebih dekat) dalam Bahasa Indonesia.';

  return [
    horizonLine,
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON, sesuai skema persis berikut:',
    '{ "summary": string, "sessions": [{ "date": "YYYY-MM-DD", "kind": "recovery" | "long" | "speed", "name": string, "distanceKm": number | null, "durationMin": number | null, "hr": [number, number] | null, "steps": string[], "note": string }] }',
    '',
    'Aturan penyusunan objektif:',
    `- Tanggal hari ini: ${todayIso}. Tanggal sesi harus >= ${todayIso}${hasWeekWindow ? ` dan berada dalam minggu ${input.weekStartIso} s.d. ${input.weekEndIso}` : ''}${raceIso ? ` dan WAJIB lebih awal dari tanggal lomba (${raceIso}) — jangan buat sesi pada atau setelah ${raceIso}` : ''}.`,
    '- Hari istirahat tetap: Senin & Kamis (JANGAN menjadwalkan sesi lari pada hari Senin atau Kamis).',
    `- Hari latihan aktif yang tersedia: ${daysText} (prioritas pola terdistribusi dengan jeda pemulihan).`,
    `- Prinsip Rasio 80:20 & Zona Karvonen (% HRR): jaga ~80% porsi latihan pada Zona 1–2 dan ~20% pada intensitas sedang/tinggi (Zona 3–5).`,
    `  * Jika ACWR > ${ACWR_HIGH_STR} (kelelahan tinggi): turunkan beban ke Easy Recovery Z1–Z2 (25–30 menit) saja.`,
    `  * Jika terdapat sesi berat 48 jam terakhir atau porsi santai 28 hari < ${EASY_RATIO_RANGE[0]}%: prioritaskan Easy Run / Long Run Zona 2 Karvonen.`,
    `  * Jika ACWR <= ${ACWR_HIGH_STR} dan tidak ada sesi berat beruntun: jadwalkan maksimal 1 sesi kualitas (Tempo Z3 atau Interval VO2 Max Z4–Z5), 1 Long Run Zona 2, dan sesi Easy Zona 2.`,
    ...(conditionRule ? [`- Catatan kondisi tambahan: ${conditionRule}`] : []),
    `- Sesi berat dalam 48 jam terakhir: ${recentHard ? 'Ya (hindari interval berat beruntun)' : 'Tidak'}.`,
    `- Zona HR Karvonen (% HRR) pelari: ${formatZonesText(zones)}.`,
    '- Gunakan kind "recovery" untuk lari santai/pemulihan, "long" untuk lari terjauh mingguan, dan "speed" untuk interval/tempo/tes.',
    '- Untuk recovery/long sertakan durationMin dan distanceKm yang realistis; untuk speed sertakan durationMin, steps detail (pemanasan, ulangan, pendinginan), dan note.',
    '',
    'Profil Pelari:',
    `- Usia: ${input.profile.age} tahun`,
    `- HR istirahat: ${input.profile.restingHr} bpm`,
    `- HR maksimal: ${input.profile.maxHr} bpm`,
    `- Target jarak lomba: ${input.profile.targetDistance}`,
    `- Tanggal target lomba: ${raceIso ?? 'Belum diatur'}`,
    `- Target waktu lomba: ${fmtDurationMinSec(input.profile.targetTimeSec)}`,
    '',
    'Metrik Terkini (7–28 Hari):',
    `- Program aktif: ${curriculumLabel}`,
    ...(input.condition ? [`- Kondisi pelari: ${AI_WEEK_CONDITION_LABEL[input.condition]}`] : []),
    `- Hari latihan rutin: ${daysText} (Senin & Kamis istirahat tetap)`,
    `- Distribusi 80:20 (28 hari): ${ratio8020Text}`,
    `- Aktivitas 7 hari terakhir: ${stats.sessions7d} sesi (${stats.km7d.toFixed(1)} km)`,
    `- Volume 28 hari terakhir: ${stats.sessions28d} sesi (${stats.km28d.toFixed(1)} km total · rata-rata ${input.weeklyVolumeKm.toFixed(1)} km/minggu)`,
    `- ACWR: ${acwrText}`,
    `- Tren EF: ${efText}`,
    `- Cardiac drift terakhir: ${driftText}`,
    `- Pace rata-rata terbaru: ${latestPaceText}`,
    '',
    'Maksimal 10 riwayat sesi terakhir:',
    historyBlock,
  ].join('\n');
}

export interface DailyAiWorkoutInput {
  dateIso: IsoDate;
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'> & {
    hrMethod?: UserProfile['hrMethod'];
  };
  acwr: Acwr;
  efTrend: EfTrend;
  latestDriftPct: number | null;
  weeklyVolumeKm: number;
  latestAvgPaceSec: number | null;
  workouts: Workout[];
  now?: number;
}

export function buildRuleBasedDailyWorkout(input: DailyAiWorkoutInput): DailyAiWorkoutResult {
  const now = input.now ?? Date.now();
  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const recentHard = hasRecentHardSession48h(input.workouts, input.dateIso, now);
  const stats = summarizeObjectiveStats(input.workouts, now);
  const paceEst = input.latestAvgPaceSec && input.latestAvgPaceSec > 0 ? input.latestAvgPaceSec : 390;
  const weekday = weekdayOf(input.dateIso);
  const isRestDay = FIXED_REST_DAYS.includes(weekday);
  const isWeekend = weekday === 0 || weekday === 6;

  if (input.acwr.status === 'high_fatigue' || isRestDay) {
    const hr: [number, number] = [zones[1][0], zones[2][1]];
    const durationMin = input.acwr.status === 'high_fatigue' ? 28 : 25;
    const distanceKm = Math.round(((durationMin * 60) / (paceEst * 1.12)) * 10) / 10;
    const summary =
      input.acwr.status === 'high_fatigue'
        ? `ACWR tinggi (>${ACWR_HIGH_STR}): beban diturunkan ke Easy Recovery Z1–Z2 ${durationMin} menit untuk pemulihan.`
        : `Senin & Kamis adalah hari istirahat tetap: disarankan Rest Day atau pemulihan ringan Z1–Z2 ${durationMin} menit.`;
    return {
      source: 'fallback',
      summary,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'recovery',
        name: isRestDay && input.acwr.status !== 'high_fatigue' ? 'Pemulihan Ringan (Hari Istirahat)' : 'Easy Recovery (Pemulihan)',
        steps: [
          `Lari sangat santai ${durationMin} menit di Zona 1–2 (${hr[0]}–${hr[1]} bpm).`,
          isRestDay
            ? 'Senin & Kamis dijadwalkan sebagai hari istirahat tetap; lewati lari jika ingin pemulihan penuh.'
            : 'Jika napas berat atau kaki pegal, ubah menjadi jalan santai atau Rest Day.',
        ],
        structuredSteps: [
          {
            id: `daily-rec-${input.dateIso}`,
            type: 'step',
            kind: 'run',
            durationType: 'time',
            durationValue: durationMin * 60,
            targetType: 'custom_hr',
            hrRange: hr,
          },
        ],
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm,
        durationMin,
        zone: 'easy',
        hr,
        note: 'Prioritaskan pemulihan dan hidrasi sebelum sesi berkualitas berikutnya.',
      },
    };
  }

  const easyShareOk = stats.easyPct28d == null || stats.easyPct28d >= EASY_RATIO_RANGE[0];

  if (!recentHard && isWeekend) {
    const hr = zones[2];
    const baseLongKm = Math.max(6, Math.min(16, Math.round((input.weeklyVolumeKm * 0.36 || 8) * 10) / 10));
    const durationMin = Math.max(40, Math.round((baseLongKm * paceEst) / 60));
    return {
      source: 'fallback',
      summary: `Target ${input.profile.targetDistance} & ACWR terkontrol: Long Run terukur ${baseLongKm.toFixed(1)} km di Zona 2 Karvonen (fondasi 80%).`,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'long',
        name: 'Long Run Terukur',
        steps: [
          `10 menit pemanasan santai (${zones[1][0]}–${zones[2][0]} bpm).`,
          `Pertahankan ritme stabil di Zona 2 (${hr[0]}–${hr[1]} bpm) hingga ${baseLongKm.toFixed(1)} km.`,
        ],
        structuredSteps: [
          {
            id: `daily-long-${input.dateIso}`,
            type: 'step',
            kind: 'run',
            durationType: 'distance',
            durationValue: Math.round(baseLongKm * 1000),
            targetType: 'hr_zone',
            hrZone: 2,
          },
        ],
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm: baseLongKm,
        durationMin,
        zone: 'easy',
        hr,
        note: 'Jaga konsistensi detak jantung agar tidak melonjak ke Zona 3 di akhir jarak.',
      },
    };
  }

  if (!recentHard && easyShareOk) {
    if (input.acwr.status === 'sweet_spot' && input.weeklyVolumeKm >= 15) {
      const workHr: [number, number] = [zones[4][0], zones[5][1]];
      const blocks = structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks);
      const rep = blocks[1];
      if (rep && rep.type === 'repeat' && rep.steps[0]) {
        rep.steps[0].hrRange = workHr;
      }
      return {
        source: 'fallback',
        summary: `Rasio 80:20 terjaga & ACWR optimal tanpa sesi berat 48 jam terakhir: sesi kualitas VO2 Max Norwegian 4×4 di Zona 4–5 (${workHr[0]}–${workHr[1]} bpm).`,
        session: {
          id: `ai-${input.dateIso}-daily`,
          weekNo: 1,
          phase: 'build',
          kind: 'speed',
          name: 'Norwegian 4×4 (VO2 Max)',
          steps: [
            `Warm Up 10 menit di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm).`,
            `4× [4 menit lari Zona 4–5 (${workHr[0]}–${workHr[1]} bpm) + 3 menit recovery Zona 2].`,
            'Cool Down 5 menit santai di Zona 1.',
          ],
          structuredSteps: blocks,
          date: input.dateIso,
          baseDate: input.dateIso,
          distanceKm: 7.2,
          durationMin: 43,
          zone: 'interval',
          hr: workHr,
          note: 'Fokus menjaga HR berada di Z4–Z5 pada 2 menit terakhir tiap interval.',
        },
      };
    }

    const hr = zones[3];
    const durationMin = 32;
    const distanceKm = Math.round(((durationMin * 60) / (paceEst * 0.96)) * 10) / 10;
    return {
      source: 'fallback',
      summary: `Target ${input.profile.targetDistance} · sesi kualitas 20% terkontrol di Zona 3 (${hr[0]}–${hr[1]} bpm) sesuai riwayat 28 hari terakhir.`,
      session: {
        id: `ai-${input.dateIso}-daily`,
        weekNo: 1,
        phase: 'build',
        kind: 'speed',
        name: 'Tempo Ringan Zona 3',
        steps: [
          `10 menit pemanasan Zona 1–2.`,
          `15 menit lari tempo stabil Zona 3 (${hr[0]}–${hr[1]} bpm).`,
          '7 menit pendinginan Zona 1.',
        ],
        structuredSteps: [
          { id: `d-w-${input.dateIso}`, type: 'step', kind: 'warmup', durationType: 'time', durationValue: 600, targetType: 'hr_zone', hrZone: 2 },
          { id: `d-r-${input.dateIso}`, type: 'step', kind: 'run', durationType: 'time', durationValue: 900, targetType: 'hr_zone', hrZone: 3 },
          { id: `d-c-${input.dateIso}`, type: 'step', kind: 'cooldown', durationType: 'time', durationValue: 420, targetType: 'hr_zone', hrZone: 1 },
        ],
        date: input.dateIso,
        baseDate: input.dateIso,
        distanceKm,
        durationMin,
        zone: 'interval',
        hr,
        note: 'Jangan memaksakan ke Zona 4; jaga ritme tetap terkontrol.',
      },
    };
  }

  const hr = zones[2];
  const durationMin = 35;
  const distanceKm = Math.round(((durationMin * 60) / paceEst) * 10) / 10;
  return {
    source: 'fallback',
    summary: recentHard
      ? `Sesi berat tercatat dalam 48 jam terakhir: jadwalkan Easy Run Aerobik Zona 2 (${hr[0]}–${hr[1]} bpm) untuk menjaga pemulihan & rasio 80:20.`
      : `Menjaga keseimbangan 80:20 (porsi santai 28 hari ${stats.easyPct28d ?? 0}%): jadwalkan Easy Run Aerobik Zona 2 (${hr[0]}–${hr[1]} bpm).`,
    session: {
      id: `ai-${input.dateIso}-daily`,
      weekNo: 1,
      phase: 'build',
      kind: 'recovery',
      name: 'Easy Run Aerobik',
      steps: [
        `Lari santai ${durationMin} menit di Zona 2 (${hr[0]}–${hr[1]} bpm).`,
        'Pastikan napas nyaman dan masih bisa berbicara dalam kalimat pendek.',
      ],
      structuredSteps: [
        {
          id: `daily-ez-${input.dateIso}`,
          type: 'step',
          kind: 'run',
          durationType: 'time',
          durationValue: durationMin * 60,
          targetType: 'hr_zone',
          hrZone: 2,
        },
      ],
      date: input.dateIso,
      baseDate: input.dateIso,
      distanceKm,
      durationMin,
      zone: 'easy',
      hr,
    },
  };
}

export function buildDailyAiWorkoutPrompt(input: DailyAiWorkoutInput): string {
  const now = input.now ?? Date.now();
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const recentHard = hasRecentHardSession48h(input.workouts, input.dateIso, now);
  const stats = summarizeObjectiveStats(input.workouts, now);
  const ratio8020Text =
    stats.easyPct28d != null ? `${stats.easyPct28d}:${stats.qualityPct28d}` : 'Belum ada data 28 hari';
  const acwrText =
    input.acwr.ratio != null && Number.isFinite(input.acwr.ratio)
      ? `${input.acwr.ratio.toFixed(2)} (${ACWR_STATUS_ID[input.acwr.status]})`
      : ACWR_STATUS_ID[input.acwr.status];

  const recentWorkouts = [...input.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 5)
    .map((w, i) => {
      const pace = w.avgPaceSecPerKm > 0 ? fmtPace(w.avgPaceSecPerKm) : '-';
      return `${i + 1}. ${isoFromLocal(w.date)} · ${WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType} · ${w.distanceKm.toFixed(1)} km · ${fmtDurationMinSec(w.durationSec)} · pace ${pace}/km${w.avgHr ? ` · HR ${Math.round(w.avgHr)}` : ''}`;
    })
    .join('\n') || 'Belum ada riwayat aktivitas.';

  return [
    `Anda adalah pelatih lari pribadi berbasis sains olahraga. Buat tepat 1 sesi latihan lari optimal untuk tanggal ${input.dateIso} dalam Bahasa Indonesia.`,
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON sesuai skema berikut:',
    '{ "summary": string, "session": { "date": "YYYY-MM-DD", "kind": "recovery" | "long" | "speed", "name": string, "distanceKm": number | null, "durationMin": number | null, "hr": [number, number] | null, "steps": string[], "note": string } }',
    '',
    'Aturan Wajib Objektif:',
    `- Tanggal sesi WAJIB persis "${input.dateIso}"${raceIso ? ` (lebih awal dari lomba ${raceIso})` : ''}.`,
    '- Hari istirahat tetap: Senin & Kamis. Jika tanggal target jatuh pada Senin atau Kamis, berikan hanya sesi pemulihan ringan Z1–Z2 (25 menit).',
    '- Prinsip 80:20: jaga ~80% porsi latihan Z1–Z2 dan ~20% intensitas kualitas Z3–Z5.',
    `- Jika ACWR > ${ACWR_HIGH_STR} atau ada sesi berat dalam 48 jam terakhir (${recentHard ? 'ADA sesi berat 48 jam terakhir' : 'TIDAK ada sesi berat 48 jam terakhir'}), WAJIB prioritaskan kind "recovery" di Zona 1–2 Karvonen (${zones[1][0]}–${zones[2][1]} bpm).`,
    `- Jika ACWR <= ${ACWR_HIGH_STR}, tidak ada sesi berat 48 jam terakhir, bukan Senin/Kamis, dan porsi santai 28 hari >= ${EASY_RATIO_RANGE[0]}%, boleh menjadwalkan Tempo Z3 / Interval VO2 Max Z4–Z5 (${zones[4][0]}–${zones[5][1]} bpm) atau Long Run Zona 2 di akhir pekan.`,
    `- Target lomba: ${input.profile.targetDistance} (${raceIso ?? 'tanggal belum diatur'}, target ${fmtDurationMinSec(input.profile.targetTimeSec)}).`,
    `- Zona HR Karvonen (% HRR): ${formatZonesText(zones)}.`,
    `- Distribusi 80:20 (28 hari): ${ratio8020Text} · Aktivitas 7 hari: ${stats.sessions7d} sesi (${stats.km7d.toFixed(1)} km).`,
    `- ACWR terkini: ${acwrText}.`,
    `- Volume 28 hari rata-rata: ${input.weeklyVolumeKm.toFixed(1)} km/minggu.`,
    '',
    '5 Aktivitas Terakhir:',
    recentWorkouts,
  ].join('\n');
}

export function parseDailyAiWorkoutResponse(raw: string, input: DailyAiWorkoutInput): DailyAiWorkoutResult {
  return parseDailyAiWorkoutPayload(raw, input, () => buildRuleBasedDailyWorkout(input));
}

export function buildRuleBasedWeeklySchedule(input: AiTrainingPlanInput): AiTrainingPlanResult {
  const now = input.now ?? Date.now();
  const todayIso = input.todayIso ?? isoFromLocal(now);
  const weekStart = input.weekStartIso ?? todayIso;
  const weekEnd = input.weekEndIso ?? addDays(weekStart, 6);
  const raceIso = input.profile.targetRaceDate > 0 ? isoFromRaceTs(input.profile.targetRaceDate) : null;
  const raceLimit = raceIso ? dayNum(raceIso) : null;

  const minDay = Math.max(dayNum(weekStart), dayNum(todayIso));
  const maxDay = raceLimit != null ? Math.min(dayNum(weekEnd), raceLimit - 1) : dayNum(weekEnd);

  const restSet = new Set(FIXED_REST_DAYS);
  const candidateDays: IsoDate[] = [];
  for (let d = minDay; d <= maxDay; d++) {
    const iso = fromDayNum(d);
    if (!restSet.has(weekdayOf(iso))) {
      candidateDays.push(iso);
    }
  }

  const filteredPreferred = input.trainingDays.filter((d) => !restSet.has(d));
  const preferredDays = filteredPreferred.length > 0 ? filteredPreferred : [2, 3, 5, 6, 0];
  let chosen = candidateDays.filter((iso) => preferredDays.includes(weekdayOf(iso)));
  if (chosen.length === 0) chosen = candidateDays;

  if (chosen.length > 3) {
    chosen = [chosen[0], chosen[Math.floor(chosen.length / 2)], chosen[chosen.length - 1]];
  }

  if (chosen.length === 0) {
    let safeDate = raceLimit != null && dayNum(todayIso) >= raceLimit ? fromDayNum(raceLimit - 1) : todayIso;
    if (restSet.has(weekdayOf(safeDate))) {
      const shifted = addDays(safeDate, 1);
      if (raceLimit == null || dayNum(shifted) < raceLimit) {
        safeDate = shifted;
      }
    }
    chosen = [safeDate];
  }

  const zones = getKarvonenZoneMap(input.profile, input.workouts);
  const stats = summarizeObjectiveStats(input.workouts, now);
  const paceEst = input.latestAvgPaceSec && input.latestAvgPaceSec > 0 ? input.latestAvgPaceSec : 390;
  const baseVol = Math.max(12, input.weeklyVolumeKm || 16);
  const volFactor =
    input.acwr.status === 'high_fatigue'
      ? 1 - DELOAD_VOLUME_CUT_PCT / 100
      : input.acwr.status === 'undertraining'
        ? 0.9
        : 1;
  const targetWeekKm = Math.round(baseVol * volFactor * 10) / 10;
  const easyShareOk = stats.easyPct28d == null || stats.easyPct28d >= EASY_RATIO_RANGE[0];

  const sessions: PlanSession[] = chosen.map((dateIso, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === chosen.length - 1;

    if (input.acwr.status === 'high_fatigue') {
      const hr: [number, number] = [zones[1][0], zones[2][1]];
      const durationMin = isLast && chosen.length >= 2 ? 32 : 26;
      const km = Math.round((targetWeekKm / chosen.length) * 10) / 10;
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'recovery',
        name: isFirst ? 'Easy Recovery (Pemulihan)' : 'Easy Run Zona 1–2',
        steps: [`Lari santai ${durationMin} menit menjaga HR di ${hr[0]}–${hr[1]} bpm.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: km,
        durationMin,
        zone: 'easy',
        hr,
      };
    }

    if (chosen.length >= 2 && isLast) {
      const longKm = Math.max(5, Math.round(targetWeekKm * 0.4 * 10) / 10);
      const durationMin = Math.max(35, Math.round((longKm * paceEst) / 60));
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'long',
        name: 'Long Run Aerobik',
        steps: [`Pertahankan ritme nyaman di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm) sepanjang ${longKm.toFixed(1)} km.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: longKm,
        durationMin,
        zone: 'easy',
        hr: zones[2],
      };
    }

    if (chosen.length >= 3 && idx === 1) {
      if (!easyShareOk) {
        const hr = zones[2];
        return {
          id: `ai-${dateIso}-${idx}`,
          weekNo: 1,
          phase: 'build',
          kind: 'recovery',
          name: 'Easy Steady Zona 2',
          steps: [`Lari santai stabil 32 menit di Zona 2 (${hr[0]}–${hr[1]} bpm) untuk menjaga porsi 80% aerobik.`],
          date: dateIso,
          baseDate: dateIso,
          distanceKm: 4.8,
          durationMin: 32,
          zone: 'easy',
          hr,
        };
      }
      if (input.acwr.status === 'sweet_spot' && baseVol >= 15) {
        const workHr: [number, number] = [zones[4][0], zones[5][1]];
        const blocks = structuredClone(WORKOUT_PRESETS.norwegian4x4.blocks);
        const rep = blocks[1];
        if (rep && rep.type === 'repeat' && rep.steps[0]) rep.steps[0].hrRange = workHr;
        return {
          id: `ai-${dateIso}-${idx}`,
          weekNo: 1,
          phase: 'build',
          kind: 'speed',
          name: 'Norwegian 4×4 (VO2 Max)',
          steps: [
            `Warm Up 10 mnt Z2, 4×4 mnt Z4–Z5 (${workHr[0]}–${workHr[1]} bpm) jeda 3 mnt Z2, Cool Down 5 mnt.`,
          ],
          structuredSteps: blocks,
          date: dateIso,
          baseDate: dateIso,
          distanceKm: 7.0,
          durationMin: 43,
          zone: 'interval',
          hr: workHr,
        };
      }
      const hr = zones[3];
      return {
        id: `ai-${dateIso}-${idx}`,
        weekNo: 1,
        phase: 'build',
        kind: 'speed',
        name: 'Tempo Terkontrol Zona 3',
        steps: [`10 mnt pemanasan Z2, 15 mnt tempo stabil Z3 (${hr[0]}–${hr[1]} bpm), 7 mnt pendinginan.`],
        date: dateIso,
        baseDate: dateIso,
        distanceKm: 5.2,
        durationMin: 32,
        zone: 'interval',
        hr,
      };
    }

    const easyKm = Math.max(3.5, Math.round((targetWeekKm * 0.28) * 10) / 10);
    const durationMin = Math.max(25, Math.round((easyKm * paceEst) / 60));
    return {
      id: `ai-${dateIso}-${idx}`,
      weekNo: 1,
      phase: 'build',
      kind: 'recovery',
      name: 'Easy Run Aerobik',
      steps: [`Lari santai ${durationMin} menit di Zona 2 (${zones[2][0]}–${zones[2][1]} bpm).`],
      date: dateIso,
      baseDate: dateIso,
      distanceKm: easyKm,
      durationMin,
      zone: 'easy',
      hr: zones[2],
    };
  });

  const summary =
    input.acwr.status === 'high_fatigue'
      ? `ACWR tinggi (>${ACWR_HIGH_STR}): jadwal mingguan ${sessions.length} sesi (Senin & Kamis istirahat tetap) fokus pemulihan ringan Z1–Z2.`
      : `Jadwal mingguan 80:20 (${sessions.length} sesi, Senin & Kamis istirahat tetap) disusun dari target ${input.profile.targetDistance}, ACWR, dan riwayat 7–28 hari terakhir.`;

  return {
    summary,
    sessions,
    source: 'fallback',
  };
}

export interface ProgramSessionSnapshot {
  date: IsoDate;
  kind: SessionKind;
  name: string;
  status: 'done' | 'missed' | 'upcoming';
  targetDistanceKm?: number | null;
  targetDurationMin?: number | null;
  targetHr?: [number, number] | null;
}

export interface ProgramEvaluationInput {
  profile: Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'targetDistance' | 'targetRaceDate' | 'targetTimeSec'>;
  programTitle?: string;
  plannedSessions: ProgramSessionSnapshot[];
  workouts: Workout[];
  todayIso?: IsoDate;
  now?: number;
  deterministicComplianceScore?: number | null;
  cycleEvaluation?: CycleProgressionEvaluation | null;
}

const PLAN_STATUS_ID: Record<ProgramSessionSnapshot['status'], string> = {
  done: 'Selesai',
  missed: 'Terlewat',
  upcoming: 'Mendatang',
};

export function buildProgramEvaluationPrompt(ctx: ProgramEvaluationInput): string {
  const now = ctx.now ?? Date.now();
  const todayIso = ctx.todayIso ?? isoFromLocal(now);
  const raceIso = ctx.profile.targetRaceDate > 0 ? isoFromRaceTs(ctx.profile.targetRaceDate) : null;
  const programName = ctx.programTitle?.trim() || 'Program Latihan Saya';

  const doneCount = ctx.plannedSessions.filter((s) => s.status === 'done').length;
  const missedCount = ctx.plannedSessions.filter((s) => s.status === 'missed').length;
  const upcomingCount = ctx.plannedSessions.filter((s) => s.status === 'upcoming').length;
  const computedCompliance = ctx.deterministicComplianceScore ?? computeProgramCompliancePct(ctx.plannedSessions);

  const scheduleBlock =
    ctx.plannedSessions.length > 0
      ? ctx.plannedSessions
          .slice(0, 16)
          .map((s, i) => {
            const parts = [
              s.date,
              s.kind,
              s.name,
              `status ${PLAN_STATUS_ID[s.status]}`,
            ];
            if (s.targetDistanceKm != null) parts.push(`${s.targetDistanceKm.toFixed(1)} km`);
            if (s.targetDurationMin != null) parts.push(`${Math.round(s.targetDurationMin)} mnt`);
            if (s.targetHr) parts.push(`HR ${s.targetHr[0]}–${s.targetHr[1]} bpm`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada sesi terjadwal.';

  const recentWorkouts = [...ctx.workouts]
    .filter((w) => w.date <= now)
    .sort((a, b) => b.date - a.date)
    .slice(0, 10);

  const workoutBlock =
    recentWorkouts.length > 0
      ? recentWorkouts
          .map((w, i) => {
            const pace =
              w.avgPaceSecPerKm > 0
                ? fmtPace(w.avgPaceSecPerKm)
                : w.distanceKm > 0
                  ? fmtPace(w.durationSec / w.distanceKm)
                  : '-';
            const parts = [
              isoFromLocal(w.date),
              WORKOUT_TYPE_ID[w.workoutType] ?? w.workoutType,
              `${w.distanceKm.toFixed(1)} km`,
              fmtDurationMinSec(w.durationSec),
              `pace ${pace}/km`,
            ];
            if (w.avgHr != null) parts.push(`HR ${Math.round(w.avgHr)} bpm`);
            if (w.rpe != null) parts.push(`RPE ${w.rpe}/10`);
            return `${i + 1}. ${parts.join(' · ')}`;
          })
          .join('\n')
      : 'Belum ada realisasi latihan tercatat.';

  const deterministicLines: string[] = [];
  if (computedCompliance != null) {
    deterministicLines.push(`- Skor kepatuhan jadwal deterministik (WAJIB dipakai apa adanya): ${computedCompliance}% (ambang lulus ${COMPLIANCE_PASS_PCT}%).`);
  }
  if (ctx.cycleEvaluation) {
    deterministicLines.push(`- Keputusan akhir siklus deterministik (DILARANG diubah): ${ctx.cycleEvaluation.label}.`);
    deterministicLines.push(`- Alasan keputusan siklus: ${ctx.cycleEvaluation.reasons.join(' ')}`);
    deterministicLines.push(`- Arah aksi siklus berikutnya: ${ctx.cycleEvaluation.recommendation}`);
  }

  return [
    'Anda adalah pelatih lari pribadi berbasis sains olahraga. Tugas Anda HANYA menjelaskan secara ilmiah dan praktis keputusan evaluasi serta metrik yang SUDAH dihitung secara deterministik oleh sistem — JANGAN mengarang skor kepatuhan atau keputusan progresi baru.',
    'Kembalikan HANYA JSON valid tanpa teks tambahan di luar JSON, sesuai skema persis berikut:',
    '{ "complianceScore": number, "summary": string, "analysisPoints": [string, string, string], "nextAdjustments": [string, string] }',
    '',
    'Aturan isi:',
    computedCompliance != null
      ? `- complianceScore WAJIB persis ${computedCompliance} sesuai perhitungan deterministik aplikasi (jangan ubah).`
      : '- complianceScore: bilangan bulat 0–100 menilai kepatuhan jadwal dan konsistensi sesi.',
    '- summary: 1 kalimat ringkas yang menjelaskan status pencapaian dan keputusan akhir siklus saat ini (tanpa markdown).',
    '- analysisPoints: tepat 3 poin singkat yang menjelaskan kepatuhan jadwal, tren EF GAP-setara, dan kesesuaian HR/beban ACWR.',
    '- nextAdjustments: 2–3 langkah praktis yang konsisten dengan keputusan akhir siklus di atas.',
    '',
    'Profil & Program:',
    `- Nama program: ${programName}`,
    `- Target lomba: ${ctx.profile.targetDistance} (Tanggal: ${raceIso ?? 'Belum diatur'}, Target waktu: ${fmtDurationMinSec(ctx.profile.targetTimeSec)})`,
    `- Tanggal evaluasi: ${todayIso}`,
    `- Ringkasan status jadwal: ${doneCount} selesai, ${missedCount} terlewat, ${upcomingCount} mendatang`,
    ...deterministicLines,
    '',
    'Jadwal Program Terencana (maks 16 sesi):',
    scheduleBlock,
    '',
    'Realisasi Latihan Terbaru (maks 10 sesi):',
    workoutBlock,
  ].join('\n');
}

