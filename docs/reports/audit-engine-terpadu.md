# Audit Arsitektur Engine (`laju-pwa`): Peta Konsolidasi ke `src/engine/`

> **Status dokumen:** Audit arsitektur saja (**nol** perubahan kode sumber, rumus, maupun skema Dexie).
> **Baseline pengujian saat audit:** 558 unit test lulus (44 suite).
> **Tujuan:** Memetakan seluruh logika perhitungan murni yang tersebar di `src/analytics/`, `src/plans/`, dan `src/utils/`, mengidentifikasi duplikasi/inkonsistensi/efek samping, serta merancang konsolidasi ke satu engine bergrup di `src/engine/` dengan orkestrator tunggal `buildAppContext`.

---

## Ringkasan Eksekutif

Aplikasi saat ini sudah memiliki fondasi perhitungan lari yang kaya, tetapi terpecah menjadi tiga direktori (`src/analytics/`, `src/plans/`, `src/utils/`) tanpa arah dependensi satu arah (*DAG*). Tiga temuan paling kritis:

1. **Tiga representasi tidur paralel dengan semantik `null` yang bertentangan:** `laju.daily_sleep_v2` (`'cukup' | 'kurang' | 'pendek'`), `laju_schedule_v1.sleepScores` (`1..100`), dan `laju_schedule_v1.sleepHistory` (`'adequate' | 'low' | 'short'`) hidup berdampingan. Ketika data tidur `null`, `calcDailyReadinessV2` mengasumsikan skor optimistis **`84`** (`'cukup'`), sedangkan `evaluateAdaptation`/`evaluateReadiness` di `adaptiveEngine.ts` memperlakukannya sebagai **`'unknown'`** dan menolak asumsi kesiapan optimal.
2. **Dependensi silang dua arah (`src/analytics/` ↔ `src/plans/`) & efek samping `localStorage` di modul logika murni:** Lebih dari 10 file di `src/analytics/` mengimpor balik dari `src/plans/` (termasuk `raceDayAnalyzer.ts` yang menarik `shoeStore.ts`), sementara hampir seluruh file `src/plans/` mengimpor dari `src/analytics/`. Selain itu, `engineV2Readiness.ts`, `raceDayAnalyzer.ts`, dan `raceDay.ts` mengakses `window.localStorage` secara langsung.
3. **Duplikasi rumus & divergensi ambang batas kritis:** Rumus Riegel diimplementasikan di 3 tempat (`predictor.ts`, `racePrediction.ts`, dan inline di `racePrediction.ts`/`sessionGuidance.ts`); fallback Max HR berbeda (`195` di `hrZones.ts` vs `180` di `tanakaMaxHr`); definisi **Zona 2 / Zona 4** berbeda di dalam file `hrZones.ts` yang sama (`HR_ZONES` vs `HR_ZONE_PRESETS`); ambang ACWR terpecah di **4 angka berbeda** (`1.25`, `1.30`, `1.35`, `1.50`); dan `walkShare` dihitung ulang di sedikitnya 5 file dengan perilaku `undefined`/`0`/`null` yang berbeda.

---

## 1. Inventaris Engine Saat Ini

### 1.1 Grup Core: Target, Fisiologi, HR, Pace & Prediksi Lomba

| File | Fungsi / Konstanta Utama | Input → Output | Dependensi Lintas Modul | Sifat |
| :--- | :--- | :--- | :--- | :--- |
| `src/analytics/thresholds.ts` | `ACWR_SWEET_SPOT_MIN` (`0.8`), `ACWR_SWEET_SPOT_MAX` (`1.3`), `PREDICTION_RIEGEL_EXPONENT` (`1.09`), `DRIFT_MAX_WALK_SHARE`, `SLEEP_*` | Konstanta global | — | Murni |
| `src/analytics/predictor.ts` | `riegelProject`, `vdot`, `currentVdot`, `velocityFor`, `distanceToKm`, `normalizeRaceDistance`, `ZONE_FRACTION`, `defaultWeeklyKmFor` | `(t1Sec, d1Km, d2Km) → number` (`0` bila invalid) | `thresholds.ts` | Murni |
| `src/analytics/racePrediction.ts` | `predictRaceDistance`, `projectRiegelTimeSec`, `getWorkoutWalkShare`, `calculate5KPrediction` (Prioritas 1 lari kontinu + Prioritas 2 fallback run-walk `>= 1,5 km`) | `(workouts, targetDistance, opts) → RacePrediction` | `thresholds.ts`, `plans/pace.ts` (`fmtPace`) | Murni |
| `src/plans/hrZones.ts` | `DEFAULT_MAX_HR` (`195`), `DEFAULT_RESTING_HR` (`58`), `HR_ZONES`, `HR_ZONE_PRESETS`, `hrRange`, `resolveMaxHr`, `calcHrZonePresetRange`, `detectHrZoneLabel`, `formatHrWithZone`, `speedHrSegments`, `zoneRestingHr`, `buildHrZoneTable`, `detectPeakHr` | `(profile, workouts, zone) → [min, max] \| null` / tabel zona | `analytics/types.ts` | Murni |
| `src/plans/maf.ts` | `mafHr`, `mafFormula`, `mafZone`, `mafTests`, `latestMafPaceSec`, `mafTrend`, `mafRaceOutlook` (`MAF_DISTANCE_EXPONENT = 0.06`, `MAF_GAIN_SEC_PER_BLOCK = 12`, `MAF_GAIN_BLOCK_WEEKS = 4`) | `(age, adj) → number \| null`; `MafRaceOutlookParams → MafRaceOutlook` | `analytics/workload.ts` (`cardiacDrift`), `analytics/predictor.ts` (`distanceToKm`), `analytics/types.ts` | Murni |
| `src/plans/raceDayPacing.ts` | Strategi pace & split lomba berbasis prediksi 5K + beban | `(profile, workouts, ...) → RacePacingPlan` | `analytics/engineV2.ts`, `analytics/racePrediction.ts`, `analytics/workload.ts`, `analytics/types.ts` | Murni |
| `src/plans/raceDay.ts` | Kalkulasi Hari H lomba + persistensi checklist/welcome flag | `raceDateIso → checklist/welcomed` | `analytics/predictor.ts`, `analytics/workload.ts`, `analytics/types.ts` | **Tercampur (`localStorage`)** (`:491,507,521-531`) |
| `src/analytics/raceDayAnalyzer.ts` | Analisis pasca-lomba & evaluasi terhadap target (`riegelProject`, `mafTests`, sepatu) | `(workouts, profile, ...) → analisis` | `plans/hrZones.ts`, `plans/maf.ts`, `plans/pace.ts`, `plans/schedule.ts`, **`plans/shoeStore.ts`** | **Tercampur (`localStorage`)** (`:125`) |
| `src/analytics/raceEvaluation.ts` / `raceRoadmap.ts` | Evaluasi lomba & peta jalan zona HR/pacing | `(data) → evaluasi / roadmap` | `plans/pace.ts`, `plans/raceDayPacing.ts`, `plans/hrZones.ts` | Murni |

### 1.2 Grup Analitik: Beban Latihan, Efisiensi, Drift, & Evaluasi Sesi

| File | Fungsi / Konstanta Utama | Input → Output | Dependensi Lintas Modul | Sifat |
| :--- | :--- | :--- | :--- | :--- |
| `src/analytics/workload.ts` | `tanakaMaxHr`, `banisterTrimp`, `sessionTrimp`, `efficiencyFactor`, `acwrHistoryDays`, `cardiacDrift`, `steadyDrift`, `calcWeeklyVolumeKm28`, `safeDivide` | `(workouts, profile, now) → metrik beban / drift` | `types.ts` | Murni |
| `src/analytics/engineV2Types.ts` | `DAILY_SLEEP_STORAGE_KEY = 'laju.daily_sleep_v2'`, tipe `WorkloadMetricsV2`, `SleepCondition`, `resolveHrBoundsV2` | Tipe + utilitas batas HR | `thresholds.ts`, `plans/hrZones.ts`, `plans/schedule.ts` | Murni (menyimpan konstanta key storage) |
| `src/analytics/engineV2Workload.ts` | `calcZoneWeightedTrimpV2`, `calcWorkloadMetricsV2`, `CHRONIC_BASELINE_MIN_TRIMP` (`30`), `classifyAcwrWithFloor` | `(workouts, profile, now) → WorkloadMetricsV2` | `thresholds.ts`, `workload.ts` (`cardiacDrift`), `plans/scheduleDates.ts`, `plans/schedule.ts` | Murni |
| `src/analytics/engineV2.ts` | Facade parsial untuk ekspor V2 | Re-export & helper | `plans/pace.ts` | Murni |
| `src/analytics/progressSummary.ts` | `computeProgramCompliancePct`, `evaluateCycleProgression`, `summarizeWindow`, `compareProgress` | `(workouts, days, now) → ProgressComparison` / `CycleProgressionEvaluation` | `predictor.ts`, `thresholds.ts`, `workload.ts` | Murni |
| `src/analytics/progressionStats.ts` | `computeActiveTargetProjection`, `computeDevelopmentStatus30d`, `computeHeadToHeadComparison` | `(workouts, profile) → statistik progres` | `plans/scheduleDates.ts`, `plans/pace.ts` | Murni |
| `src/analytics/sessionAnalysis.ts` | `analyzeWorkoutSession`, `analyzeWorkoutPeriod` | `(workout, SessionAnalysisContext) → SessionAnalysis` | `workload.ts`, `plans/hrZones.ts`, `plans/maf.ts`, `plans/schedule.ts` | Murni |
| `src/analytics/sessionPatterns.ts` | Deteksi pola sesi & perbandingan `prevSamePattern` (`walkShareOf`) | `(workouts) → SessionPattern` | `plans/hrZones.ts`, `plans/scheduleDates.ts`, `plans/scheduleTemplates.ts`, `plans/workoutTypes.ts` | Murni |
| `src/analytics/coachEngine.ts` | `DRIFT_WARN_PCT` (`5`), `coachAdvice` (aturan EF + ACWR + MAF) | `CoachInput → CoachAdvice` | `workload.ts`, `types.ts`, `plans/schedule.ts` (`CurriculumId`) | Murni (catatan: komponen `CoachCard.tsx` sudah tidak ada di `src/components/`) |
| `src/analytics/achievements.ts` | Evaluasi pencapaian pengguna | `(workouts) → AchievementStatus[]` | `plans/scheduleDates.ts` | Murni |
| `src/utils/beginnerInsights.ts` | `computeBeginnerInsights` (hero insight & kartu ramah pemula) | `(workouts, profile, ...) → BeginnerInsightsResult` | `engineV2Workload.ts` (via import) | Murni |

### 1.3 Grup Tidur & Pemulihan (*Recovery*)

| File / Store | Kunci Storage / Field | Skala & Semantik `null` | Konsumen Utama | Sifat |
| :--- | :--- | :--- | :--- | :--- |
| `src/analytics/engineV2Types.ts` + `src/analytics/engineV2Readiness.ts` | `laju.daily_sleep_v2` (`DAILY_SLEEP_STORAGE_KEY`) | `'cukup' \| 'kurang' \| 'pendek'` (`sleepCondition === null` → diasumsikan `'cukup'`, skor **`84`** di `engineV2Readiness.ts:118-121`) | `Beranda.tsx:147,152`, `Program.tsx:316`, `engineV2Readiness.ts:103` | **Tercampur (`window.localStorage`)** (`engineV2Readiness.ts:29-78`) |
| `src/plans/scheduleMutations.ts` + `src/plans/scheduleStore.ts` | `laju_schedule_v1.sleepScores` | Numerik `1..100` (`sleep == null` → **`'unknown'`** di `adaptiveEngine.ts:177-196`) | `adaptiveEngine.ts:467,516,559`, `nextSession.ts:106,140`, `Riwayat.tsx:146`, `beginner8020Template.ts` | State murni di `scheduleMutations.ts`, I/O di `scheduleStore.ts` |
| `src/plans/scheduleMutations.ts` + `src/plans/sleepScheduleAdaptation.ts` | `laju_schedule_v1.sleepHistory` | `'adequate' \| 'low' \| 'short'` (default di `sleepScheduleAdaptation.ts:2834` → **`'adequate'`**) | `sleepScheduleAdaptation.ts:793,2524,2655,2811,2834`, `Program.tsx:358` | Murni di `sleepScheduleAdaptation.ts`, I/O di `scheduleStore.ts` |

### 1.4 Grup Planner: Pemilihan, Penjadwalan, Adaptasi, Checkpoint & Laporan Program

| File | Fungsi Utama | Input → Output | Dependensi Lintas Modul | Sifat |
| :--- | :--- | :--- | :--- | :--- |
| `src/plans/planSelector.ts` | `best5kSec`, `selectBestPlan`, `resolvePlan` (`SLOW_5K_SEC = 2400`, `MIN_WEEKLY_FREQ = 3`, `EASY_HR_LIMIT = 0.8`, `DRIFT_LIMIT_PCT = 5`) | `(workouts, { maxHr }, opts) → PlanSelection` | `analytics/workload.ts`, `analytics/types.ts`, `scheduleTemplates.ts`, `preset8020Templates.ts` | Murni |
| `src/plans/schedule.ts` | Barrel re-export (`scheduleDates`, `scheduleTemplates`, `scheduleMutations`) + penjadwalan kalender mundur dari `targetRaceDate` | `(opts) → Plan / PlanSession[]` | `nike5k.ts`, `hrZones.ts`, `scheduleDates.ts`, `scheduleTemplates.ts`, `scheduleMutations.ts` | Murni |
| `src/plans/adaptiveEngine.ts` | `ACWR_HIGH` (`1.3`), `ACWR_LOW` (`0.8`), `evaluateAdaptation`, `gatherAdaptiveInput`, `buildAdaptiveSuggestions`, `applyAcceptedSuggestions` | `(state, workouts, sleepScores) → ReadinessEvaluation & saran` | `analytics/thresholds.ts`, `analytics/engineV2Workload.ts`, `analytics/workload.ts` | Murni |
| `src/plans/sleepScheduleAdaptation.ts` | `computeSleepDebtStatus`, adaptasi sesi & jadwal berdasarkan utang tidur | `(state, sleepHistory, workload) → jadwal teradaptasi` | `analytics/engineV2Types.ts`, `engineV2Readiness.ts`, `engineV2Workload.ts`, `analytics/workload.ts` | Murni |
| `src/plans/programBuilder.ts` | Pembangun program fleksibel & time-trial (`projectRiegelTimeSec`) | `(input) → CustomProgram` | `analytics/predictor.ts`, `analytics/racePrediction.ts`, `analytics/workload.ts` | Murni |
| `src/plans/programProgressionEngine.ts` | Evaluasi progresi lintas blok program | `(program, workouts) → progresi` | `analytics/thresholds.ts`, `analytics/progressSummary.ts`, `analytics/engineV2Workload.ts`, `analytics/workload.ts` | Murni |
| `src/plans/raceCheckpoints.ts` | `matchWorkoutToCheckpoints`, `applyCheckpointMatch`, `matchWorkoutToFinalRace`, `evaluateRaceResultDisplay`, `recalculateCheckpointPredictions`, `planProgramAutoLink`, `matchBatchWorkoutsToCheckpoints` | `(workout, state) → hasil match / prediksi baru` | `analytics/racePrediction.ts` (`getWorkoutWalkShare`, `projectRiegelTimeSec`) | Murni |
| `src/plans/scheduleAdherence.ts` | Kepatuhan jadwal & `isTodaySessionDone` | `(sessions, workouts) → adherence` | `analytics/predictor.ts`, `analytics/engineV2Workload.ts`, `analytics/workload.ts` | Murni |
| `src/plans/sessionGuidance.ts` | Panduan target sesi (`riegelExponent` dapat di-override) | `(input) → guidance` | `analytics/thresholds.ts`, `analytics/types.ts` | Murni |
| `src/utils/programReport.ts` | `buildProgramReport`, `generateNextProgramDraft`, `formatProgramReportText`, `computeWalkShare` | `(program, runs) → ProgramReport / CustomProgramDraft` | `analytics/types.ts`, `plans/*` | Murni |
| `src/plans/*Store.ts` (`scheduleStore.ts`, `customProgramStore.ts`, `shoeStore.ts`, `k5Store.ts`) | Persistensi `localStorage` & Dexie | Read/Write store | `src/db/database.ts`, `analytics/types.ts` | **Store / Side-effect** (tidak seharusnya berada satu level dengan logika murni) |

### 1.5 Peta Titik Pemanggilan Konteks di Komponen Utama

| Komponen / Helper UI | Engine / Store yang Dipanggil Langsung | Catatan Duplikasi |
| :--- | :--- | :--- |
| `src/components/Beranda.tsx` | `calcWorkloadMetricsV2` (`:213`), `loadDailySleepCondition` (`:147,152`), `resolveScheduleItems` (`:170`), `loadShoes`/`calcAllShoesMileage` (`:64`), `buildNextSessionView` (`:66`) | Menghitung ulang beban V2, jadwal, dan tidur secara independen |
| `src/components/nextSession.ts` | `predictRaceDistance` (`:56,192`), `currentVdot`, `loadScheduleState` (`:19`), `st.sleepScores` (`:106,140`), `loadK5` (`:20`) | Memakai `sleepScores` (bukan `laju.daily_sleep_v2` yang dipakai `Beranda.tsx`!) |
| `src/components/Program.tsx` | `calcWorkloadMetricsV2` (`:290`), `predictRaceDistance` (`:229`), `resolveScheduleItems` (`:273`), `loadDailySleepCondition` (`:316`), `st.sleepHistory` (`:358`), `st.sleepScores` (`:505-506`), `buildProgramReport` (`:110`) | Menyentuh **ketiga** field tidur sekaligus dalam satu layar |
| `src/components/TargetLomba.tsx` | `calcWorkloadMetricsV2` (`:244`), `evaluateSpeedProof28d` (`:18`), `predictRaceDistance` (`:280`), `loadScheduleState` (`:58`) | Menghitung ulang `calcWorkloadMetricsV2` & `predictRaceDistance` sendiri |
| `src/components/Riwayat.tsx` | `predictRaceDistance` (`:84`), `selectBestPlan` (`:98`), `loadPlanMode` (`:96`), `loadMafAdj` (`:97`), `st.sleepScores` (`:146`), `analyzeWorkoutSession` (`:10`), `calcZoneWeightedTrimpV2` (`:6`) | Hanya `Riwayat.tsx` yang memanggil `selectBestPlan` di antara layar yang diaudit |
| `src/components/Analitik.tsx` | `progressionStats.ts` (`computeActiveTargetProjection`, `computeDevelopmentStatus30d`, `computeHeadToHeadComparison`), `thresholds.ts`, `loadShoes` (`:18`) | Tidak memanggil `calcWorkloadMetricsV2` maupun `selectBestPlan` secara langsung |
| `src/components/Statistik.tsx` | Wrapper tab tipis (`Analitik` + `Riwayat` + `GlossarySheet`) | Tanpa komputasi engine langsung |
| `src/components/RaceDayView.tsx` | `calcWorkloadMetricsV2` (`:127`) | Hitung ulang beban V2 |
| `src/components/RacePacingStrategyCard.tsx` | `calcWorkloadMetricsV2` (`:295`) | Hitung ulang beban V2 |
| `src/components/RaceDayIgnitionModal.tsx` | `calcWorkloadMetricsV2` (`:41`) | Hitung ulang beban V2 dengan `Date.now()` tanpa memo |

> **Catatan file:** `CoachCard.tsx` sudah tidak ada di `src/components/`. Engine `coachEngine.ts` tetap ada di `src/analytics/` namun tidak lagi dirender oleh kartu khusus tersebut.

---

## 2. Temuan Masalah & Duplikasi

### 2.1 Logika Duplikat & Divergensi Ambang Batas

1. **Proyeksi Riegel di 3 tempat dengan kontrak berbeda:**
   - `src/analytics/predictor.ts:108-121` (`riegelProject`): mengembalikan `number` (`0` saat invalid), tanpa pembulatan (`Math.round`).
   - `src/analytics/racePrediction.ts:222-237` (`projectRiegelTimeSec`): mengembalikan `number | null`, dibulatkan dengan `Math.round`.
   - Formula inline `Math.pow(..., PREDICTION_RIEGEL_EXPONENT)` tersebar di `src/analytics/racePrediction.ts:775,998,1255` dan `src/plans/sessionGuidance.ts:518,550` (mengizinkan override `input.riegelExponent`).
   - *Risiko:* perbedaan 1 detik karena pembulatan dan ketidakseragaman penanganan input `0`/`NaN`.

2. **Inkonsistensi fallback Max HR (`195` vs `180`):**
   - `src/plans/hrZones.ts:10` menetapkan `DEFAULT_MAX_HR = 195` dan `DEFAULT_RESTING_HR = 58`.
   - `src/analytics/workload.ts:30` (`tanakaMaxHr`) mengembalikan `180` ketika umur tidak valid/kosong (sehingga jalur kode yang memanggil `tanakaMaxHr` tanpa guard `DEFAULT_MAX_HR` mendapat selisih **15 bpm**).
   - Sementara `resolveMaxHr` (`src/plans/hrZones.ts:63`) dan `resolveHrBoundsV2` (`src/analytics/engineV2Types.ts`) dipakai bersama di beberapa file secara berulang.

3. **Dua skema zona HR berbeda nama sama di `src/plans/hrZones.ts`:**
   - `HR_ZONES` (`hrZones.ts:17-22`): `easy: [0.71, 0.82]` (dilabeli `'Zona 2 (%HRmaks 71–82%)'` di `:25`), `interval: [0.90, 0.96]`, `race: [0.90, 0.95]`, `test: [0.88, 0.95]`.
   - `HR_ZONE_PRESETS` (`hrZones.ts:42-48`): `Z2: [0.60, 0.70]`, `Z3: [0.70, 0.80]`, `Z4: [0.80, 0.90]`, `Z5: [0.90, 1.00]`.
   - *Risiko:* pengguna melihat label `"Zona 2"` atau `"Zona 4"` dengan rentang bpm berbeda antara jadwal sesi (`hrRange`), tabel zona (`buildHrZoneTable`), dan analisis sesi (`detectHrZoneLabel`).

4. **Ambang ACWR / EWMA ACWR tidak seragam (4 cutoff berbeda):**
   - `src/analytics/thresholds.ts:10,13`: `ACWR_SWEET_SPOT_MIN = 0.8`, `ACWR_SWEET_SPOT_MAX = 1.3`.
   - `src/analytics/engineV2Workload.ts:40,47,81,661,780`: memakai batas kronis `CHRONIC_BASELINE_MIN_TRIMP = 30` sebelum mengklasifikasikan kelelahan tinggi.
   - `src/analytics/engineV2Readiness.ts:124-131`: sweet spot berakhir di **`1.25`**, zona hati-hati `1.25–1.35`, dan penalti curam baru aktif di **`> 1.35`** (hanya jika `hasMatureChronic`).
   - `src/plans/adaptiveEngine.ts:29,130,187`: memakai `ACWR_HIGH = 1.3` secara tegas (`> 1.3`) tanpa pengecekan `hasMatureChronic` seperti `engineV2Readiness.ts`.
   - `src/analytics/progressSummary.ts:182-183`: memakai `> ACWR_SWEET_SPOT_MAX` (`1.3`).
   - *Risiko:* satu kondisi beban (`ACWR = 1.32` dengan basis kronis belum matang) dapat dibaca *aman/optimal* di `Beranda` (readiness V2) tetapi memicu *pemulihan/downgrade* di `adaptiveEngine` dan `progressSummary`.

5. **Perhitungan `walkShare` diduplikasi di ≥ 5 lokasi dengan nilai kosong berbeda:**
   - `src/analytics/workload.ts:251`: `(w.walkSec ?? 0) / moveSec`, mengembalikan `undefined` bila `moveSec <= 0`.
   - `src/analytics/racePrediction.ts:212` (`getWorkoutWalkShare`): mengembalikan `0` bila kosong (dan dipakai ulang oleh `raceCheckpoints.ts:9,209`).
   - `src/analytics/sessionAnalysis.ts:401`: dihitung inline (`0` bila kosong).
   - `src/analytics/engineV2Workload.ts:458,502`: dihitung inline (`undefined` bila kosong).
   - `src/analytics/sessionPatterns.ts:1048` (`walkShareOf`): helper lokal terpisah.
   - `src/utils/programReport.ts:138` (`computeWalkShare`): mengembalikan `null` bila data tidak memadai.
   - Selain itu, `programBuilder.ts:515-516` dan `sessionGuidance.ts:80-85` membaca field ad-hoc `w.walkShare` yang bahkan bukan kontrak standar `Workout`.

6. **Dua sistem TRIMP berdampingan (satu memperhatikan `sex`, satu mengabaikan):**
   - `src/analytics/workload.ts:36,66` (`banisterTrimp`, `sessionTrimp`) memperhitungkan koefisien jenis kelamin.
   - `src/analytics/engineV2Workload.ts:169` (`calcZoneWeightedTrimpV2`) memakai tanda tangan `Pick<UserProfile, 'age' | 'restingHr' | 'maxHr' | 'hrMethod'>` (sebagaimana terlihat juga di `engineV2Readiness.ts:109`) tanpa `sex`.

### 2.2 Ketergantungan Silang Dua Arah & Pencampuran Side Effect

- **`src/analytics/` → `src/plans/` (terbalik dari hierarki domain alami):**
  - `engineV2Types.ts:5-6` → `plans/hrZones.ts`, `plans/schedule.ts`
  - `engineV2Readiness.ts:5-7` → `plans/hrZones.ts`, `plans/scheduleDates.ts`, `plans/schedule.ts`
  - `engineV2Workload.ts:17-18` → `plans/scheduleDates.ts`, `plans/schedule.ts`
  - `raceDayAnalyzer.ts:17-20,26` → `plans/hrZones.ts`, `plans/maf.ts`, `plans/pace.ts`, `plans/schedule.ts`, **`plans/shoeStore.ts`** (store I/O!)
  - `sessionAnalysis.ts:26-31`, `sessionPatterns.ts:6-9`, `raceRoadmap.ts:4-6`, `progressionStats.ts:17-18`, `achievements.ts:3-4`, `coachEngine.ts:3`, `racePrediction.ts:13`, `raceEvaluation.ts:1`, `engineV2.ts:5`.
- **`src/plans/` → `src/analytics/`:**
  - `adaptiveEngine.ts:10-12`, `sleepScheduleAdaptation.ts:2-20`, `planSelector.ts:2-3`, `raceDay.ts:4-6`, `raceDayPacing.ts:2-10`, `scheduleAdherence.ts:2-5`, `programBuilder.ts:3-9`, `programProgressionEngine.ts:11-19`, `raceCheckpoints.ts:9`, `sessionGuidance.ts:2-3`, `maf.ts:3-5`, `hrZones.ts:2`, `beginner8020Template.ts:2`.
- **Akses `localStorage` di dalam modul yang diklaim murni:**
  - `src/analytics/engineV2Readiness.ts:29-30,43,45,58,66-67,76,78`
  - `src/analytics/raceDayAnalyzer.ts:125`
  - `src/plans/raceDay.ts:491,507,521-522,530-531`
  - Plus seluruh `*Store.ts` (`scheduleStore.ts`, `customProgramStore.ts`, `shoeStore.ts`, `k5Store.ts`) yang bercampur di `src/plans/`.

### 2.3 Fragmentasi Data Tidur & Edge Case (`null`, `[]`, `0`)

- **3 sumber tidur berbeda** (`laju.daily_sleep_v2` vs `sleepScores` vs `sleepHistory`) membuat pengguna dapat melihat status tidur berbeda antara `Beranda`, `nextSession`, dan `Program`.
- **Semantik `null` berlawanan:**
  - `engineV2Readiness.ts:118-121`: `sleepCondition === null` → skor **`84`** (`'cukup'`).
  - `adaptiveEngine.ts:177-196`: `sleepScore == null` → **`'unknown'`** ("tidak diasumsikan kesiapan optimal").
  - `sleepScheduleAdaptation.ts:2834`: tidak ada entri hari ini → **`'adequate'`**.
- **Edge case `[]` dan `0`:** `riegelProject` mengembalikan `0` (rentan lolos bila hanya dicek `!= null`) sementara `projectRiegelTimeSec` mengembalikan `null`; `walkShare` berganti-ganti antara `undefined`, `0`, dan `null`.

### 2.4 Komputasi Konteks Berulang di UI

- `calcWorkloadMetricsV2` dipanggil ulang secara terpisah di **6 komponen UI** (`Beranda.tsx:213`, `Program.tsx:290`, `TargetLomba.tsx:244`, `RaceDayView.tsx:127`, `RacePacingStrategyCard.tsx:295`, `RaceDayIgnitionModal.tsx:41` — yang terakhir bahkan tanpa `useMemo` dengan `Date.now()`) serta di dalam beberapa fungsi internal (`engineV2Readiness.ts:115`, `adaptiveEngine.ts`, `sleepScheduleAdaptation.ts`, `scheduleAdherence.ts`, `programProgressionEngine.ts`).
- `predictRaceDistance` dipanggil ulang di `Program.tsx:229`, `TargetLomba.tsx:280`, `Riwayat.tsx:84`, dan `nextSession.ts:56,192`.
- `resolveScheduleItems` dipanggil ulang di `Beranda.tsx:170` dan `Program.tsx:273`.

---

## 3. Rancangan Struktur Target (`src/engine/`)

### 3.1 Pohon Direktori Bersih

```text
src/
  storage/                 ← Semua I/O localStorage & Dexie (dipindah dari analytics/ & plans/)
    dailySleepStore.ts     ← migrasi & unifikasi 3 key tidur ke satu adapter
    scheduleStore.ts
    customProgramStore.ts
    shoeStore.ts
    raceDayUiStore.ts      ← checklist & welcomed flag dari plans/raceDay.ts
    k5Store.ts

  engine/                  ← 100% PURE TypeScript (tanpa React, window, localStorage, Dexie)
    types.ts               ← Kontrak bersama: UserProfile, Workout, SleepEntry, AppEngineInput/Context
    thresholds.ts          ← Satu sumber konstanta (ACWR, Riegel, DRIFT_MAX_WALK_SHARE, HR default, sleep)
    dates.ts               ← Utilitas tanggal ISO murni (dari plans/scheduleDates.ts)
    format.ts              ← Helper format murni (fmtPace dari plans/pace.ts bila dibutuhkan engine)

    core/                  ← Grup 1: Fisiologi, HR, Pace, Riegel, MAF, Prediksi Lomba
      hrZones.ts           ← Satu sumber zona HR + pemetaan eksplisit ke 5-zona & zona sesi
      physiology.ts        ← tanakaMaxHr, resolveHrBounds, vdot, currentVdot, getWorkoutWalkShare
      riegel.ts            ← SATU fungsi projectRiegelTimeSec (null bila invalid, opsi pembulatan jelas)
      maf.ts               ← mafHr, mafTests, mafTrend, mafRaceOutlook
      racePrediction.ts    ← predictRaceDistance (Prioritas 1 + fallback run-walk), raceDayPacing
      index.ts

    analytics/             ← Grup 2: Beban Latihan, EF, Drift, Analisis Sesi & Progres
      workload.ts          ← Banister TRIMP, Zone-Weighted TRIMP V2, EWMA ACWR + CHRONIC_BASELINE_MIN_TRIMP
      drift.ts             ← cardiacDrift, steadyDrift (menggunakan physiology.getWorkoutWalkShare)
      progressSummary.ts   ← summarizeWindow, compareProgress, evaluateCycleProgression
      progressionStats.ts  ← status pengembangan 30 hari & head-to-head
      sessionAnalysis.ts   ← analyzeWorkoutSession, analyzeWorkoutPeriod, sessionPatterns
      achievements.ts
      coachAdvice.ts       ← coachAdvice (opsional tetap dipelihara / digabung ke insight)
      index.ts

    recovery/              ← Grup 3: Unifikasi Tidur, Readiness & Utang Tidur
      sleepModel.ts        ← Satu skema kanonis SleepEntry + adapter konversi dari 3 format lama
      readiness.ts         ← calcDailyReadiness (semantik null konsisten: 'unknown', bukan skor optimistis)
      sleepDebt.ts         ← computeSleepDebtStatus
      index.ts

    planner/               ← Grup 4: Kurikulum, Jadwal, Adaptasi, Checkpoint & Laporan Program
      planSelector.ts      ← selectBestPlan, resolvePlan, best5kSec
      templates/           ← nike5k, beginner8020, preset8020, scheduleTemplates
      schedule.ts          ← buildPlan, scheduleMutations (murni)
      adaptiveEngine.ts    ← evaluateAdaptation & saran adaptasi (memakai hasil recovery & analytics)
      sleepAdaptation.ts   ← penyesuaian jadwal karena utang tidur
      programBuilder.ts    ← pembangun program kustom & time-trial
      raceCheckpoints.ts   ← pencocokan & pembaruan checkpoint
      programReport.ts     ← buildProgramReport & generateNextProgramDraft
      sessionGuidance.ts   ← panduan target sesi
      index.ts

    index.ts               ← Orchestrator/facade tunggal: buildAppContext(input): AppEngineContext
```

### 3.2 Aturan Arah Dependensi (DAG Ketat)

```text
types.ts / thresholds.ts / dates.ts
   └── core/
          └── analytics/
                 └── recovery/
                        └── planner/
                               └── index.ts (buildAppContext)
```

- **Larangan keras:** Modul di `src/engine/` tidak boleh mengimpor dari `src/storage/`, `src/db/`, `src/components/`, React, `window`, atau `localStorage`.
- **Arah satu arah:** Grup bawah tidak boleh mengimpor grup atas (misal `core/` dan `analytics/` dilarang mengimpor dari `planner/`). Tipe bersama seperti `IsoDate`, `CurriculumId`, dan `PlanSession` ditempatkan di `src/engine/types.ts`.

### 3.3 Kontrak `src/engine/index.ts` (`buildAppContext`)

```ts
export interface AppEngineInput {
  profile: UserProfile;
  workouts: readonly Workout[];
  scheduleState: ScheduleState;
  activeCustomProgram: CustomProgram | null;
  sleepHistory: readonly SleepEntry[];   // dinormalisasi oleh src/storage/dailySleepStore.ts
  planMode: PlanMode;
  mafAdjustment: MafAdjustment;
  shoes: readonly ShoeRecord[];
  todayIso: IsoDate;
  now: number;
}

export interface CoreSnapshot {
  hrBounds: HrBounds;
  vdot: number | null;
  mafHr: number | null;
  predictionTarget: RacePrediction;
  prediction5k: RacePrediction;
}

export interface AnalyticsSnapshot {
  workload: WorkloadMetricsV2;           // dihitung SEKALI untuk seluruh app
  progress28d: ProgressComparison;
  weeklyVolumeKm28: number;
  lastDriftPct: number | null;
}

export interface RecoverySnapshot {
  todaySleep: SleepEntry | null;         // null tetap 'unknown'
  sleepDebt: SleepDebtStatus;
  readiness: DailyReadinessV2;
}

export interface PlannerSnapshot {
  planSelection: PlanSelection;
  resolvedCurriculum: CurriculumId;
  scheduleItems: readonly ResolvedScheduleItem[];
  todaySession: PlanSession | null;
  adaptation: AdaptationEvaluation;
  beginnerInsights: BeginnerInsightsResult;
}

export interface AppEngineContext {
  core: CoreSnapshot;
  analytics: AnalyticsSnapshot;
  recovery: RecoverySnapshot;
  planner: PlannerSnapshot;
}

export function buildAppContext(input: AppEngineInput): AppEngineContext;
```

**Manfaat langsung:** `Beranda`, `Program`, `TargetLomba`, `Riwayat`, `Analitik`, `RaceDayView`, `RacePacingStrategyCard`, dan `RaceDayIgnitionModal` cukup membaca satu `AppEngineContext` (di-memo sekali di level `App.tsx` atau `useAppEngineContext`), menghapus komputasi ganda `calcWorkloadMetricsV2` dan `predictRaceDistance`.

### 3.4 Urutan Migrasi Aman (Tanpa Merusak 558 Unit Test)

| Fase | Tindakan | Strategi Kompatibilitas | Verifikasi |
| :--- | :--- | :--- | :--- |
| **1. Pondasi & Konstanta** | Buat `src/engine/types.ts`, `thresholds.ts`, `dates.ts`, dan satukan helper murni kecil (`projectRiegelTimeSec`, `getWorkoutWalkShare`, `resolveHrBounds`). | File lama (`analytics/thresholds.ts`, `plans/scheduleDates.ts`) tetap ada sebagai *re-export shim*. | `npm test` (558/558 lulus) + `npm run typecheck`. |
| **2. Pemisahan I/O ke `src/storage/`** | Pindahkan akses `localStorage` dari `engineV2Readiness.ts`, `raceDayAnalyzer.ts`, `raceDay.ts`, dan `*Store.ts` ke `src/storage/`. | Tambahkan wrapper di path lama bila ada test/UI yang masih memanggil fungsi I/O. | `grep` memastikan nol `localStorage`/`window.` di `src/engine/`. |
| **3. Migrasi `core/` & `analytics/`** | Pindahkan logika fisiologi, HR zones, MAF, Riegel, prediksi lomba, TRIMP, EWMA ACWR, drift, `progressSummary`, `sessionAnalysis`. Putuskan seluruh import `analytics → plans`. | Pertahankan *re-export shim* di `src/analytics/*` agar import existing & unit test tetap berjalan. | Test unit `core` & `analytics` lulus; cek tidak ada divergensi ACWR/MaxHR/Riegel. |
| **4. Unifikasi `recovery/` (Tidur)** | Buat `SleepEntry` kanonis + adapter baca-tulis di `src/storage/dailySleepStore.ts` yang membaca ketiga key lama (`laju.daily_sleep_v2`, `sleepScores`, `sleepHistory`) tanpa menghapus data pengguna. Selaraskan semantik `null` → `'unknown'` (dengan catatan UI bila berbeda dari skor `84`). | Uji migrasi untuk data lama `cukup/kurang/pendek`, skor `1..100`, dan `adequate/low/short`. | Unit test khusus migrasi tidur + seluruh 558 test lulus. |
| **5. Migrasi `planner/`** | Pindahkan `planSelector`, `schedule`, `adaptiveEngine`, `sleepScheduleAdaptation`, `programBuilder`, `raceCheckpoints`, `programReport`, `sessionGuidance` ke `src/engine/planner/`. | Re-export sementara di `src/plans/*` dan `src/utils/programReport.ts`. | `npm test` & `npm run build` lulus. |
| **6. Facade `buildAppContext` & Pembersihan UI** | Implementasikan `src/engine/index.ts`, pasang hook `useAppEngineContext` di shell aplikasi, lalu alihkan `Beranda`, `Program`, `TargetLomba`, `Riwayat`, `Analitik`, dan komponen `RaceDay*` ke satu konteks. Hapus *re-export shim* yang sudah tidak dipakai. | Migrasi UI per tab (satu PR/commit per tab). | `typecheck`, `lint`, `build`, dan seluruh unit test lulus; verifikasi manual di viewport mobile. |

### 3.5 Keputusan Produk yang Perlu Diselaraskan Sebelum Eksekusi Fase 3–4

1. **Ambang ACWR tunggal:** Pilih satu perilaku resmi ketika basis kronis belum matang (`ewmaChronic < 30`) dan batas peringatan (`1.25` vs `1.30` vs `1.35`).
2. **Semantik tidur kosong (`null`):** Sepakati apakah belum mengisi tidur berarti `'unknown'` (konservatif, tidak menyarankan intensitas berat otomatis) atau diasumsikan netral/cukup.
3. **Nama & batas zona HR:** Tegaskan satu tabel kanonis (mis. `HR_ZONES` %HRmaks vs `HR_ZONE_PRESETS` 5-zona) agar label `"Zona 2"` dan `"Zona 4"` identik di seluruh layar.
4. **Fallback Max HR:** Gunakan `DEFAULT_MAX_HR = 195` secara konsisten atau `tanakaMaxHr` tanpa angka ajaib `180` yang berbeda antar fungsi.
