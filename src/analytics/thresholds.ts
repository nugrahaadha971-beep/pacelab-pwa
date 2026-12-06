// Sumber kebenaran terpusat untuk ambang evaluasi performa, beban latihan, kesiapan, dan progresi siklus.

/** Pacing: paruh kedua GAP <= -2% (lebih cepat) diklasifikasikan negative split. */
export const PACING_NEGATIVE_PCT = -2;

/** Pacing: paruh kedua GAP >= +3% (lebih lambat) diklasifikasikan positive split / melambat. */
export const PACING_SLOW_PCT = 3;

/** ACWR batas bawah zona optimal. */
export const ACWR_SWEET_SPOT_MIN = 0.8;

/** ACWR batas atas zona aman (sweet spot). Di atas 1.30 memicu deload / penurunan beban. */
export const ACWR_SWEET_SPOT_MAX = 1.3;

/** Durasi kerja minimum (detik) dengan data HR valid untuk menilai cardiac drift (20 menit). */
export const DRIFT_MIN_WORK_SEC = 1200;

/** Batas atas cardiac drift kategori baik (< 5%). */
export const DRIFT_GOOD_MAX_PCT = 5;

/** Batas atas cardiac drift kategori sedang (<= 10%). */
export const DRIFT_MODERATE_MAX_PCT = 10;

/** Rasio kecepatan p75/p25 >= 1.25 menandakan distribusi kecepatan bimodal (campuran lari-jalan). */
export const BIMODAL_SPEED_RATIO = 1.25;

/** Segmen dengan kecepatan < 0.6x median kecepatan dianggap jeda jalan. */
export const WALK_PAUSE_SPEED_RATIO = 0.6;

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
