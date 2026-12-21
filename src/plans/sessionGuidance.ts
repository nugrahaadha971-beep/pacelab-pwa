// Tipe metadata pola sesi, kalkulasi kadens dasar, dan generator panduan dinamis (murni tanpa UI/DB).
import { DRIFT_MAX_WALK_SHARE, PREDICTION_RIEGEL_EXPONENT } from '../analytics/thresholds.ts';
import type { Workout } from '../analytics/types.ts';

export type PlanSessionPattern =
  | 'easy'
  | 'cadence'
  | 'strides'
  | 'easy_strides'
  | 'race_pace'
  | 'tempo'
  | 'vo2max'
  | 'long'
  | 'recovery'
  | 'checkpoint_tt'
  | 'dress_rehearsal'
  | 'race';

export type PrimaryMetric = 'hr' | 'pace' | 'cadence' | 'form' | 'effort';

export interface ExecutionTip {
  title: string;
  body: string;
}

export interface SessionGuidanceFields {
  sessionPattern?: PlanSessionPattern;
  targetCadenceSpm?: [number, number];
  targetRpe?: [number, number];
  primaryMetric?: PrimaryMetric;
  ignoreHr?: boolean;
  formCues?: string[];
  executionTips?: ExecutionTip[];
}

export const DEFAULT_BASE_CADENCE_SPM = 162;
const MIN_VALID_CADENCE_SPM = 150;
const MAX_VALID_CADENCE_SPM = 200;
const MIN_VALID_CADENCE_SAMPLES = 3;

export const VALID_PLAN_SESSION_PATTERNS: readonly PlanSessionPattern[] = [
  'easy',
  'cadence',
  'strides',
  'easy_strides',
  'race_pace',
  'tempo',
  'vo2max',
  'long',
  'recovery',
  'checkpoint_tt',
  'dress_rehearsal',
  'race',
];

export const VALID_PRIMARY_METRICS: readonly PrimaryMetric[] = [
  'hr',
  'pace',
  'cadence',
  'form',
  'effort',
];

export interface BaseCadenceResult {
  spm: number;
  isEstimated: boolean;
  cadenceEstimated: boolean;
  sampleCount: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

type CadenceWorkoutInput = Pick<Workout, 'workoutType' | 'avgCadence'> &
  Partial<Pick<Workout, 'walkSec' | 'runSec' | 'durationSec'>> & {
    walkShare?: number;
  };

function resolveWalkShare(w: CadenceWorkoutInput): number {
  if (typeof w.walkShare === 'number' && Number.isFinite(w.walkShare)) {
    return w.walkShare;
  }
  const walkSec =
    w.walkSec != null && Number.isFinite(w.walkSec) && w.walkSec > 0 ? w.walkSec : 0;
  if (walkSec <= 0) return 0;
  const runSec =
    w.runSec != null && Number.isFinite(w.runSec) && w.runSec > 0 ? w.runSec : 0;
  const denom =
    runSec + walkSec > 0
      ? runSec + walkSec
      : w.durationSec != null && Number.isFinite(w.durationSec) && w.durationSec > 0
        ? w.durationSec
        : 0;
  return denom > 0 ? walkSec / denom : 0;
}

/**
 * Hitung `baseCadenceSpm` dari median kadens riwayat lari murni.
 * Mengabaikan aktivitas `walk`, nilai kosong/0/NaN, sesi dominan jalan (`walkShare > 0.15`),
 * dan nilai di luar rentang lari murni (150–200 spm).
 * Jika jumlah sampel valid < 3, memakai fallback generik 162 spm (`cadenceEstimated: true`).
 */
export function calcBaseCadenceSpm(
  workouts: ReadonlyArray<CadenceWorkoutInput>,
): BaseCadenceResult {
  const isValidCadence = (c: unknown): c is number =>
    typeof c === 'number' &&
    Number.isFinite(c) &&
    c >= MIN_VALID_CADENCE_SPM &&
    c <= MAX_VALID_CADENCE_SPM;

  const pureRuns = workouts.filter(
    (w) =>
      w.workoutType !== 'walk' &&
      resolveWalkShare(w) <= DRIFT_MAX_WALK_SHARE &&
      isValidCadence(w.avgCadence),
  );
  if (pureRuns.length < MIN_VALID_CADENCE_SAMPLES) {
    return {
      spm: DEFAULT_BASE_CADENCE_SPM,
      isEstimated: true,
      cadenceEstimated: true,
      sampleCount: pureRuns.length,
    };
  }

  const easyRuns = pureRuns.filter(
    (w) => w.workoutType === 'easy' || w.workoutType === 'long_run',
  );
  const pool = easyRuns.length >= MIN_VALID_CADENCE_SAMPLES ? easyRuns : pureRuns;
  const spm = Math.round(median(pool.map((w) => w.avgCadence as number)));
  return {
    spm,
    isEstimated: false,
    cadenceEstimated: false,
    sampleCount: pool.length,
  };
}

export function normalizePlanSessionPattern(raw: unknown): PlanSessionPattern | undefined {
  return typeof raw === 'string' && VALID_PLAN_SESSION_PATTERNS.includes(raw as PlanSessionPattern)
    ? (raw as PlanSessionPattern)
    : undefined;
}

export function normalizePrimaryMetric(raw: unknown): PrimaryMetric | undefined {
  return typeof raw === 'string' && VALID_PRIMARY_METRICS.includes(raw as PrimaryMetric)
    ? (raw as PrimaryMetric)
    : undefined;
}

export function normalizeCadenceRange(raw: unknown): [number, number] | undefined {
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    typeof raw[0] !== 'number' ||
    typeof raw[1] !== 'number' ||
    !Number.isFinite(raw[0]) ||
    !Number.isFinite(raw[1]) ||
    raw[0] <= 0 ||
    raw[1] <= 0
  ) {
    return undefined;
  }
  const a = Math.max(100, Math.min(250, Math.round(raw[0])));
  const b = Math.max(100, Math.min(250, Math.round(raw[1])));
  return [Math.min(a, b), Math.max(a, b)];
}

export function normalizeRpeRange(raw: unknown): [number, number] | undefined {
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    typeof raw[0] !== 'number' ||
    typeof raw[1] !== 'number' ||
    !Number.isFinite(raw[0]) ||
    !Number.isFinite(raw[1])
  ) {
    return undefined;
  }
  const a = Math.max(1, Math.min(10, Math.round(raw[0])));
  const b = Math.max(1, Math.min(10, Math.round(raw[1])));
  return [Math.min(a, b), Math.max(a, b)];
}

export function normalizeFormCues(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 6);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizeExecutionTips(raw: unknown): ExecutionTip[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ExecutionTip[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const body = typeof obj.body === 'string' ? obj.body.trim() : '';
    if (title && body) out.push({ title, body });
  }
  return out.length > 0 ? out.slice(0, 6) : undefined;
}

/** Ekstrak hanya field panduan yang terdefinisi agar kompatibilitas deepEqual sesi lama tetap utuh. */
export function extractSessionGuidanceFields(
  raw: Record<string, unknown>,
): SessionGuidanceFields {
  const sessionPattern = normalizePlanSessionPattern(raw.sessionPattern);
  const targetCadenceSpm = normalizeCadenceRange(raw.targetCadenceSpm);
  const targetRpe = normalizeRpeRange(raw.targetRpe);
  const primaryMetric = normalizePrimaryMetric(raw.primaryMetric);
  const ignoreHr = raw.ignoreHr === true ? true : undefined;
  const formCues = normalizeFormCues(raw.formCues);
  const executionTips = normalizeExecutionTips(raw.executionTips);

  return {
    ...(sessionPattern !== undefined ? { sessionPattern } : {}),
    ...(targetCadenceSpm !== undefined ? { targetCadenceSpm } : {}),
    ...(targetRpe !== undefined ? { targetRpe } : {}),
    ...(primaryMetric !== undefined ? { primaryMetric } : {}),
    ...(ignoreHr !== undefined ? { ignoreHr } : {}),
    ...(formCues !== undefined ? { formCues } : {}),
    ...(executionTips !== undefined ? { executionTips } : {}),
  };
}

export function pickDefinedGuidanceFields(
  input: SessionGuidanceFields,
): SessionGuidanceFields {
  const targetCadenceSpm = normalizeCadenceRange(input.targetCadenceSpm);
  const targetRpe = normalizeRpeRange(input.targetRpe);
  const formCues = normalizeFormCues(input.formCues);
  const executionTips = normalizeExecutionTips(input.executionTips);
  return {
    ...(input.sessionPattern !== undefined ? { sessionPattern: input.sessionPattern } : {}),
    ...(targetCadenceSpm !== undefined ? { targetCadenceSpm } : {}),
    ...(targetRpe !== undefined ? { targetRpe } : {}),
    ...(input.primaryMetric !== undefined ? { primaryMetric: input.primaryMetric } : {}),
    ...(input.ignoreHr === true ? { ignoreHr: true } : {}),
    ...(formCues !== undefined ? { formCues } : {}),
    ...(executionTips !== undefined ? { executionTips } : {}),
  };
}

export interface BuildPatternGuidanceInput {
  pattern: PlanSessionPattern;
  baseCadenceSpm: number;
  repeatCount?: number | null;
  workSec?: number | null;
  recoverSec?: number | null;
  durationMin?: number | null;
  distanceKm?: number | null;
  heatAdjusted?: boolean;
  continuous?: boolean;
  riegelExponent?: number;
}

const fmtSecShort = (sec: number) =>
  sec >= 60 && sec % 60 === 0 ? `${sec / 60} menit` : `${sec} detik`;

export function buildPatternGuidance(input: BuildPatternGuidanceInput): Required<Pick<
  SessionGuidanceFields,
  'sessionPattern' | 'targetCadenceSpm' | 'targetRpe' | 'primaryMetric' | 'formCues' | 'executionTips'
>> & { ignoreHr?: true } {
  const base = Math.max(140, Math.min(200, Math.round(input.baseCadenceSpm || DEFAULT_BASE_CADENCE_SPM)));
  const heatNote = input.heatAdjusted
    ? ' Pace sudah disesuaikan +3% untuk kondisi panas/lembap.'
    : '';
  const reps = input.repeatCount && input.repeatCount > 0 ? input.repeatCount : null;
  const workTxt = input.workSec ? fmtSecShort(input.workSec) : null;
  const recTxt = input.recoverSec ? fmtSecShort(input.recoverSec) : null;
  const durMin = input.durationMin ?? null;

  switch (input.pattern) {
    case 'cadence': {
      const repSummary = reps && workTxt && recTxt
        ? `${reps}×${workTxt} dengan jeda easy ${recTxt}`
        : 'blok repetisi kadens dengan jeda easy';
      return {
        sessionPattern: 'cadence',
        targetCadenceSpm: [base + 4, base + 8],
        targetRpe: [3, 5],
        primaryMetric: 'cadence',
        formCues: [
          'Perpendek langkah, hindari melangkah terlalu jauh di depan tubuh (overstriding).',
          'Mendarat halus tepat di bawah pusat gravitasi/pinggul.',
          'Bahu turun rileks dan ayunkan tangan kompak ke depan-belakang.',
        ],
        executionTips: [
          {
            title: 'Fokus Irama Langkah',
            body: `Eksekusi ${repSummary}. Pertahankan langkah cepat namun ringan di kisaran ${base + 4}–${base + 8} spm tanpa memaksa kecepatan sprint.`,
          },
          {
            title: 'Gunakan Jeda Easy',
            body: 'Saat jeda antar repetisi, kembali ke ritme santai alami agar sistem saraf segar untuk blok kadens berikutnya.',
          },
          {
            title: 'Evaluasi Rasa Usaha',
            body: `Utamakan kadens dan rasa nyaman (RPE 3–5). Detak jantung boleh sedikit naik secara alami saat irama bertambah.${heatNote}`,
          },
        ],
      };
    }

    case 'strides': {
      return {
        sessionPattern: 'strides',
        targetCadenceSpm: [base + 12, base + 20],
        targetRpe: [7, 8],
        primaryMetric: 'form',
        ignoreHr: true,
        formCues: [
          'Akselerasi bertahap dalam 3–4 detik pertama hingga 85–90% usaha (bukan sprint penuh).',
          'Postur tegak sedikit condong dari pergelangan kaki, pandangan lurus ke depan.',
          'Dorong pinggul aktif dengan ayunan lengan cepat dan rahang tetap rileks.',
        ],
        executionTips: [
          {
            title: 'HR Diabaikan pada Strides',
            body: 'Durasi 15–20 detik (~80–100 m) terlalu singkat untuk respons detak jantung. Pantau form, kadens cepat, dan rasa usaha RPE 7–8.',
          },
          {
            title: 'Pemulihan Penuh Antar Repetisi',
            body: 'Ambil 60–90 detik jalan atau jog sangat ringan hingga napas benar-benar lega sebelum memulai stride berikutnya.',
          },
          {
            title: 'Kualitas di Atas Kecepatan Maksimal',
            body: 'Hentikan akselerasi bila bahu mulai tegang atau langkah terasa berat. Tutup tiap stride dengan perlambatan halus.',
          },
        ],
      };
    }

    case 'easy_strides': {
      const strideReps = reps ?? 4;
      const strideSec = input.workSec ?? 18;
      const strideRec = input.recoverSec ?? 75;
      return {
        sessionPattern: 'easy_strides',
        targetCadenceSpm: [base + 12, base + 20],
        targetRpe: [7, 8],
        primaryMetric: 'hr',
        formCues: [
          'Fase Easy: napas santai dan langkah ringan di bawah pinggul sesuai target HR Z2.',
          'Fase Strides: akselerasi mulus 85–90% (RPE 7–8, bukan sprint penuh) dengan postur tinggi.',
          'Turunkan kecepatan perlahan di akhir tiap stride tanpa mengerem mendadak.',
        ],
        executionTips: [
          {
            title: 'Pisahkan Dua Fase Sesi',
            body: `Jaga blok utama Easy tetap terkendali di Zona 2. Setelah selesai, lanjutkan ${strideReps}×${strideSec} detik strides (~80–100 m) pada ${base + 12}–${base + 20} spm.`,
          },
          {
            title: 'Abaikan HR Khusus Blok Stride',
            body: 'Alarm HR hanya relevan di fase Easy Z2. Saat stride berlangsung, fokus pada elastisitas langkah & RPE 7–8.',
          },
          {
            title: 'Pemulihan Penuh 60–90 Detik',
            body: `Ambil jeda ${strideRec} detik jalan atau jog ringan antar stride agar kualitas gerak tetap tajam hingga repetisi terakhir.${heatNote}`,
          },
        ],
      };
    }

    case 'vo2max': {
      return {
        sessionPattern: 'vo2max',
        targetCadenceSpm: [base + 6, base + 12],
        targetRpe: [8, 9],
        primaryMetric: 'pace',
        formCues: [
          'Jaga lutut terangkat ringan dan dorongan kaki cepat tanpa menghentak keras.',
          'Pola napas cepat ritmis (2:2) dengan bahu tetap rileks agar dada tidak sesak.',
          'Fokus menjaga konsistensi split dari repetisi kedua hingga akhir.',
        ],
        executionTips: [
          {
            title: 'Repetisi Pertama Terkontrol',
            body: 'Masuk terkendali di batas bawah/tengah target pace pada repetisi pertama agar energi tidak habis terlalu cepat.',
          },
          {
            title: 'Abaikan HR di Repetisi Pertama',
            body: 'Respons detak jantung memiliki jeda beberapa puluh detik. Gunakan target pace & RPE 8–9 sebagai panduan utama di rep 1.',
          },
          {
            title: 'Rasio Kerja : Pulih 1:1',
            body: `Manfaatkan jeda aktif (jog/jalan ringan) penuh selama durasi kerja untuk menurunkan napas sebelum repetisi berikutnya.${heatNote}`,
          },
        ],
      };
    }

    case 'tempo': {
      return {
        sessionPattern: 'tempo',
        targetCadenceSpm: [base + 3, base + 8],
        targetRpe: [6, 7],
        primaryMetric: 'pace',
        formCues: [
          'Ritme "comfortably hard": cepat namun tetap terkendali dan mampu berbicara 2–3 kata.',
          'Pertahankan postur tegak dan kadens stabil tanpa mengubah panjang langkah secara ekstrem.',
          'Transisi masuk ke blok tempo secara mulus dalam 30 detik pertama.',
        ],
        executionTips: [
          {
            title: 'Hindari Start Terlalu Kencang',
            body: 'Biarkan tubuh menemukan ritme ambang secara bertahap di 1–2 menit awal agar tidak terjadi lonjakan laktat terlalu dini.',
          },
          {
            title: 'Kontrol Napas & Rasa Usaha',
            body: `Jaga RPE 6–7 sepanjang blok kerja. Jika napas berubah terengah-engah di awal, pelankan sedikit pace.${heatNote}`,
          },
          {
            title: 'Pemulihan Aktif Antar Blok',
            body: 'Gunakan jeda antar blok untuk jog ringan/jalan singkat agar siap mengunci pace stabil di blok berikutnya.',
          },
        ],
      };
    }

    case 'race_pace': {
      return {
        sessionPattern: 'race_pace',
        targetCadenceSpm: [base + 2, base + 6],
        targetRpe: [7, 8],
        primaryMetric: 'pace',
        formCues: [
          'Kunci ritme langkah ekonomis yang terasa stabil dan berulang.',
          'Rilekskan rahang, leher, dan kepalan tangan saat pace mulai terasa menantang.',
          'Mendarat halus di bawah tubuh untuk menjaga efisiensi di tiap kilometer.',
        ],
        executionTips: [
          {
            title: 'Stabilitas Split Antar Repetisi',
            body: `Targetkan selisih antar blok tetap rapat di sekitar target race pace. Konsistensi lebih berharga daripada 1 blok super cepat.${heatNote}`,
          },
          {
            title: 'Kenali Ritme Lomba',
            body: 'Gunakan sesi ini untuk melatih kepekaan rasa usaha (RPE 7–8) dan napas agar mudah direplikasi pada hari lomba.',
          },
          {
            title: 'Jaga Jeda Sesuai Rencana',
            body: 'Lakukan pemulihan mudah tepat sesuai durasi jeda agar tubuh terbiasa kembali stabil pada kecepatan lomba.',
          },
        ],
      };
    }

    case 'long': {
      const hydrationBody = durMin != null && durMin >= 40
        ? 'Durasi ≥40 menit: siapkan minum sedikit namun rutin tiap 15–20 menit (air/elektrolit) agar mencegah dehidrasi dan cardiac drift.'
        : 'Siapkan hidrasi cukup sebelum mulai dan minum ringan bila cuaca terasa hangat.';
      return {
        sessionPattern: 'long',
        targetCadenceSpm: [base, base + 4],
        targetRpe: [3, 5],
        primaryMetric: 'hr',
        formCues: [
          'Langkah rileks dan ekonomis dengan pendaratan lembut.',
          'Jaga postur tetap tegak meski kaki mulai terasa lelah di seperempat akhir.',
          'Gunakan napas stabil 3:3 atau 3:4 (masih mampu bicara satu kalimat pendek).',
        ],
        executionTips: [
          {
            title: 'Prioritaskan HR & Rasa Nyaman',
            body: 'Mulai lebih santai pada 10 menit pertama agar detak jantung stabil di zona aerobik hingga akhir sesi.',
          },
          {
            title: 'Strategi Hidrasi',
            body: hydrationBody,
          },
          {
            title: 'Cegah Lonjakan di Akhir',
            body: `Jika HR mulai naik melewati batas zona karena lelah atau panas, perlambat pace atau sisipkan jalan ringan sebentar.${heatNote}`,
          },
        ],
      };
    }

    case 'recovery': {
      return {
        sessionPattern: 'recovery',
        targetCadenceSpm: [Math.max(150, base - 4), base + 2],
        targetRpe: [1, 3],
        primaryMetric: 'hr',
        formCues: [
          'Langkah pendek, sangat ringan, tanpa dorongan agresif.',
          'Bahu rileks dan napas lega (idealnya bisa lewat hidung).',
          'Tidak perlu mengejar angka kecepatan tertentu.',
        ],
        executionTips: [
          {
            title: 'Tujuan Pemulihan Aktif',
            body: 'Sesi ini membantu aliran darah tanpa menambah kelelahan. Jaga RPE 1–3 sepanjang durasi.',
          },
          {
            title: 'Utamakan Zona HR Rendah',
            body: `Jika detak jantung naik di atas Z1 atau kaki terasa berat, selingi jalan kaki santai atau pangkas durasi.${heatNote}`,
          },
          {
            title: 'Fleksibel Sesuai Kondisi',
            body: 'Jika tubuh sedang kurang tidur atau sangat lelah, aman untuk diganti istirahat penuh atau jalan santai.',
          },
        ],
      };
    }

    case 'checkpoint_tt': {
      const exp = input.riegelExponent ?? PREDICTION_RIEGEL_EXPONENT;
      const separateMsg = input.continuous
        ? ' Penting: rekam blok inti Time Trial dalam aktivitas terpisah dari pemanasan (WU) & pendinginan (CD) agar lolos validasi jarak/durasi ±10%.'
        : '';
      return {
        sessionPattern: 'checkpoint_tt',
        targetCadenceSpm: [base + 4, base + 10],
        targetRpe: [8, 9],
        primaryMetric: 'pace',
        formCues: [
          'Pemanasan progresif sebelum start agar tubuh siap masuk kecepatan tinggi.',
          'Jaga ritme stabil di setengah jarak pertama sebelum mendorong bertahap di akhir.',
          'Pertahankan kadens lincah dan napas ritmis saat kelelahan meningkat.',
        ],
        executionTips: [
          {
            title: 'Fungsi Checkpoint Time Trial',
            body: `Tes ini mengukur kebugaran aktual untuk mengkalibrasi proyeksi target lomba melalui model Riegel (eksponen ${exp}).${heatNote}`,
          },
          {
            title: 'Rekam Blok Inti Terpisah',
            body: `Gunakan usaha konsisten (RPE 8–9).${separateMsg || ' Pisahkan rekaman pemanasan dan pendinginan bila memungkinkan agar data split akurat.'}`,
          },
          {
            title: 'Evaluasi Setelah Sesi',
            body: 'Bandingkan waktu aktual dengan target Riegel tanpa memaksakan sprint di 100 m awal agar pacing tetap terkendali.',
          },
        ],
      };
    }

    case 'dress_rehearsal': {
      const exp = input.riegelExponent ?? PREDICTION_RIEGEL_EXPONENT;
      return {
        sessionPattern: 'dress_rehearsal',
        targetCadenceSpm: [base + 2, base + 6],
        targetRpe: [6, 8],
        primaryMetric: 'pace',
        formCues: [
          'Uji perlengkapan, pakaian, dan ritme start yang sama seperti rencana hari lomba.',
          'Jaga transisi halus dari pemanasan ke ritme lomba tanpa lonjakan di awal.',
          'Fokus pada kenyamanan langkah dan kontrol napas.',
        ],
        executionTips: [
          {
            title: 'Fungsi Gladi Resik',
            body: `Simulasi logistik dan ritme menjelang lomba dengan acuan pace berbasis Riegel (${exp}) yang diturunkan ke intensitas aman.${heatNote}`,
          },
          {
            title: 'Jangan Habiskan Tenaga Lomba',
            body: 'Tutup sesi dengan rasa masih punya cadangan tenaga (RPE 6–8), bukan habis total seperti hari lomba sesungguhnya.',
          },
          {
            title: 'Catat Hal yang Perlu Disempurnakan',
            body: 'Perhatikan asupan minum, kenyamanan sepatu/kaus kaki, dan jam pemanasan agar hari lomba berjalan mulus.',
          },
        ],
      };
    }

    case 'race': {
      return {
        sessionPattern: 'race',
        targetCadenceSpm: [base + 4, base + 10],
        targetRpe: [8, 10],
        primaryMetric: 'pace',
        formCues: [
          'Start konservatif 3–5 dtk/km lebih tenang di awal, hindari terbawa arus sprint.',
          'Pertahankan postur tinggi dan ayunan lengan rileks di pertengahan jarak.',
          'Percepat bertahap pada 20% jarak terakhir dengan dorongan kadens.',
        ],
        executionTips: [
          {
            title: 'Eksekusi Strategi Pacing',
            body: `Jaga split rata (even/negative split) sesuai target lomba.${heatNote}`,
          },
          {
            title: 'Pemanasan Singkat Sebelum Start',
            body: 'Lakukan jog ringan dan beberapa akselerasi pendek 10–15 menit sebelum garis start agar otot siap.',
          },
          {
            title: 'Fokus Napas & Hidrasi',
            body: 'Atur pola napas ritmis sejak kilometer awal dan ambil minum secukupnya di pos hidrasi bila tersedia.',
          },
        ],
      };
    }

    case 'easy':
    default: {
      return {
        sessionPattern: 'easy',
        targetCadenceSpm: [base, base + 4],
        targetRpe: [2, 4],
        primaryMetric: 'hr',
        formCues: [
          'Langkah rileks dan pendek tepat di bawah pinggul.',
          'Bahu turun santai, napas tetap lancar (bisa mengobrol).',
          'Biarkan HR menjadi batas utama alih-alih mengejar pace.',
        ],
        executionTips: [
          {
            title: 'Prioritaskan Zona Aerobik (Z2)',
            body: 'Sesi ini membangun fondasi kapiler dan daya tahan tanpa membuat tubuh kelelahan. Jaga RPE 2–4 sepanjang lari.',
          },
          {
            title: 'Atur Kecepatan Sesuai Kondisi',
            body: `Bila tanjakan atau cuaca panas menaikkan HR melewati batas atas Z2, pelankan langkah atau sisipkan jalan ringan.${heatNote}`,
          },
          {
            title: 'Ritme Langkah Santai',
            body: `Pertahankan kadens ringan sekitar ${base}–${base + 4} spm agar tumbukan ke sendi tetap rendah.`,
          },
        ],
      };
    }
  }
}

export const PRIMARY_METRIC_LABEL: Record<PrimaryMetric, string> = {
  hr: 'Zona HR',
  pace: 'Pace',
  cadence: 'Kadens',
  form: 'Form & Kadens',
  effort: 'Rasa Usaha (RPE)',
};

export const PATTERN_BADGE_LABEL: Record<PlanSessionPattern, string> = {
  easy: 'Easy Z2',
  cadence: 'Kadens',
  strides: 'Strides',
  easy_strides: 'Easy + Strides',
  race_pace: 'Race Pace',
  tempo: 'Tempo',
  vo2max: 'VO2max',
  long: 'Long Run',
  recovery: 'Recovery Z1',
  checkpoint_tt: 'Checkpoint TT',
  dress_rehearsal: 'Gladi Resik',
  race: 'Hari Lomba',
};
