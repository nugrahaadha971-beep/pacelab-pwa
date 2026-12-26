// Sumber kebenaran terpusat untuk ambang evaluasi performa, beban latihan, kesiapan, dan progresi siklus.

/** Pacing: paruh kedua GAP <= -2% (lebih cepat) diklasifikasikan negative split. */
export const PACING_NEGATIVE_PCT = -2;

/** Pacing: paruh kedua GAP >= +3% (lebih lambat) diklasifikasikan positive split / melambat. */
export const PACING_SLOW_PCT = 3;

/** ACWR batas bawah zona optimal. */
export const ACWR_SWEET_SPOT_MIN = 0.8;

/** ACWR batas atas zona aman (sweet spot). Di atas 1.30 memicu deload / penurunan beban. */
export const ACWR_SWEET_SPOT_MAX = 1.3;

/** ACWR batas atas kategori waspada; di atas 1.50 masuk kategori risiko tinggi. */
export const ACWR_HIGH_RISK = 1.5;

/** Ambang fondasi beban kronis minimum sebelum klasifikasi overload EWMA ACWR diaktifkan. */
export const CHRONIC_BASELINE_MIN_TRIMP = 30;

/** Fallback standar detak jantung maksimal (bpm) saat profil dan riwayat tidak tersedia. */
export const DEFAULT_MAX_HR = 195;

/** Fallback standar detak jantung istirahat (bpm) saat profil tidak menyediakan nilai valid. */
export const DEFAULT_RESTING_HR = 58;

/** Durasi kerja minimum (detik) dengan data HR valid untuk menilai cardiac drift (20 menit). */
export const DRIFT_MIN_WORK_SEC = 1200;

/** Batas atas porsi jalan kaki (15%) agar sesi masih layak dinilai cardiac drift. */
export const DRIFT_MAX_WALK_SHARE = 0.15;

/** Batas bawah HR manusia yang valid saat aktivitas (bpm) untuk menolak dropout 0 / artefak sensor. */
export const MIN_VALID_HR_BPM = 35;

/** Batas atas HR manusia yang valid saat aktivitas (bpm) untuk menolak lonjakan sensor korup. */
export const MAX_VALID_HR_BPM = 220;

/**
 * Ambang jeda lap internal FIT (detik & kecepatan m/s) untuk menghitung movingLapSec per km.
 * Sengaja berbeda dari PAUSE_GAP_SEC (30 dtk) di activityInsightsTypes.ts karena parser lap FIT
 * mengabaikan berhenti singkat > 10 dtk saat nyaris diam (< 0,5 m/s) agar pace lap tidak melambat.
 */
export const FIT_LAP_PAUSE_MIN_DT_SEC = 10;
export const FIT_LAP_PAUSE_MAX_SPEED_MS = 0.5;

/** Batas atas cardiac drift kategori baik (< 5%). */
export const DRIFT_GOOD_MAX_PCT = 5;

/** Batas atas cardiac drift kategori sedang (<= 10%). */
export const DRIFT_MODERATE_MAX_PCT = 10;

/** Rasio kecepatan p75/p25 >= 1.25 menandakan distribusi kecepatan bimodal (campuran lari-jalan). */
export const BIMODAL_SPEED_RATIO = 1.25;

/** Segmen dengan kecepatan < 0.6x median kecepatan dianggap jeda jalan. */
export const WALK_PAUSE_SPEED_RATIO = 0.6;

/** Ambang kecepatan minimum (m/s) untuk mengklasifikasikan segmen sebagai lari aktif. */
export const RUN_MIN_SPEED_MS = 1.8;

/** Ambang kadens minimum (spm) untuk mengklasifikasikan segmen sebagai lari aktif. */
export const RUN_MIN_CADENCE_SPM = 135;

/** Durasi minimum (detik) agar segmen lari diakui sebagai fase lari nyata; di bawah ini digabung ke fase jalan. */
export const MIN_RUN_PHASE_SEC = 60;

/** Versi skema/parser aktivitas terkini untuk menandai rekaman pasca-audit Presisi Batch 2/3. */
export const CURRENT_PARSER_VERSION = 3;

/** Batas atas kecepatan lari GPS yang valid (m/s, ≈ 1:51/km) untuk menolak lonjakan GPS. */
export const MAX_VALID_SPEED_MS = 9;

/** Batas atas kadens manusia yang masuk akal (spm) untuk filter artefak sensor. */
export const MAX_VALID_CADENCE_SPM = 220;

/** Batas atas toleransi saat konversi kadens per kaki ke spm (raw × 2). */
export const MAX_DOUBLED_CADENCE_SPM = 225;

/** Batas pace maksimum (detik/km) setara RUN_MIN_SPEED_MS (≈ 9:16/km) untuk segmentasi titik lari vs jalan. */
export const RUN_MAX_PACE_SEC = Math.round(1000 / RUN_MIN_SPEED_MS);

/**
 * Batas pace fase lari aktif untuk analitik tren sesi (progressionStats.ts): < 10:30/km (630 dtk/km).
 * Sengaja lebih longgar daripada RUN_MAX_PACE_SEC (556 dtk/km) agar lari easy santai ~9:47/km tetap terhitung lari.
 */
export const ACTIVE_RUN_PACE_MAX_SEC = 630;

/**
 * Batas pace fase lari aktif untuk prediksi lomba 5K (racePrediction.ts): < 10:00/km (600 dtk/km).
 * Lebih ketat dari ACTIVE_RUN_PACE_MAX_SEC (630 dtk/km) agar proyeksi Riegel tidak tercemar jog/jalan lambat.
 */
export const PREDICTION_ACTIVE_PACE_MAX_SEC = 600;

/** Eksponen tunggal formula Riegel (T2 = T1 × (D2 / D1)^1.09) untuk seluruh proyeksi lomba & checkpoint. */
export const PREDICTION_RIEGEL_EXPONENT = 1.09;

/** Skor kepatuhan minimum (%) untuk lulus / memenuhi syarat naik level. */
export const COMPLIANCE_PASS_PCT = 75;

/** Rentang proporsi waktu lari santai (Z1-Z2) yang seimbang sesuai prinsip 80:20 (%). */
export const EASY_RATIO_RANGE: readonly [number, number] = [75, 92];

/** Ambang kenaikan Efficiency Factor (EF) yang dianggap meningkat (%). */
export const EF_IMPROVEMENT_PCT = 2;

/** Ambang penurunan EF (%) yang menandakan efisiensi menurun (di bawah -2%). */
export const EF_DECLINE_PCT = -2;

/** Selisih elevasi per km maksimum (m/km) agar sesi easy/steady dianggap setara secara profil GAP untuk tren EF. */
export const EF_MAX_GRADE_ELEV_M_PER_KM = 15;

/** Pemotongan volume (%) saat rekomendasi deload dipicu (ACWR > 1.30). */
export const DELOAD_VOLUME_CUT_PCT = 15;

/** Rentang kenaikan volume (%) untuk rekomendasi Naik Level (opsi volume). */
export const LEVEL_UP_VOLUME_PCT_RANGE: readonly [number, number] = [8, 10];

/** Rentang percepatan target pace (detik/km) untuk rekomendasi Naik Level (opsi pace). */
export const LEVEL_UP_PACE_SEC_RANGE: readonly [number, number] = [5, 10];

/** Batas Sleep Score kategori Pemulihan (< 60). */
export const SLEEP_LOW_THRESHOLD = 60;

/** Batas atas Sleep Score yang memicu adaptasi moderat (< 75, yakni 60–74). */
export const SLEEP_MODERATE_ADAPT_THRESHOLD = 75;

/** Batas bawah Sleep Score kategori Prima (>= 80). */
export const SLEEP_PRIMA_THRESHOLD = 80;
