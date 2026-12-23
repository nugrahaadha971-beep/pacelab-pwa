# Laporan Refactor Fase 5–6 (`laju-pwa`)

**Tanggal:** 22 Desember 2026  
**Baseline:** `docs/reports/refactor-fase-3-4-report.md` (572 lulus / 0 gagal, 46 suite)  
**Hasil akhir:** **577 lulus / 0 gagal** (47 suite), `typecheck` 0 error, `build` sukses (2.309 modul, 11,23 dtk)

---

## 1. Pra-cek 3 Celah & Audit Read-Only

| Item | Status | Ringkasan |
| --- | --- | --- |
| Guard `CHRONIC_BASELINE_MIN_TRIMP` (`30`) di `evaluateCycleProgression` | Ditutup | `src/engine/analytics/progressSummary.ts` menerima `ewmaChronic?: number | null`; trigger `deload` mensyaratkan `hasMatureChronic && acwrOverLimit`, dan menambah alasan informatif bila ACWR > `1,3` dengan baseline rendah. Diuji di `src/analytics/progressSummary.test.ts` (kasus 4–5). |
| Penerusan `ewmaChronic` di `adaptiveEngine.ts` & `programProgressionEngine.ts` | Ditutup | `gatherAdaptiveInput` mengisi `ewmaChronic: workload.ewmaChronic` (baik cabang `!last` maupun normal). `programProgressionEngine.ts` meneruskan `ewmaChronic: workloadV2.ewmaChronic` ke `evaluateCycleProgression`. Diuji di `src/plans/adaptiveEngine.test.ts`. |
| Sinkronisasi tulis tidur (`dailySleepStore.ts` & `scheduleStore.ts`) | Ditutup | `dailySleepStore.ts` menambah `loadCanonicalSleepHistory()`, dukungan `globalThis.localStorage`, `syncLegacyScheduleSleep()` (menyelaraskan `laju_schedule_v1.sleepHistory`/`sleepScores` hanya bila key sudah ada & mempertahankan skor numerik saat status selaras), serta sinkron hapus di `removeDailySleepCondition`. `scheduleStore.ts` menyinkronkan tulis tidur sebelum `saveScheduleState`. Diuji 2 kasus baru di `src/storage/dailySleepStore.test.ts`. |
| Audit read-only `src/analytics/coachEngine.ts` | Tidak dihapus | Satu-satunya pemanggil di `src/` adalah `src/analytics/coach.test.ts:5` (`coachAdvice`). **0 pemanggil UI**. |
| Audit read-only `dev-dist/` & `.gitignore` | Temuan saja | Direktori `dev-dist/` ada di disk (`sw.js`, `workbox-f0c192c2.js`, hasil `vite-plugin-pwa`) dan **belum tercantum di `.gitignore`** (baris 1–11). Tidak dimodifikasi pada turn ini. |

---

## 2. Migrasi Modul, File Baru, & Pengalihan UI

### 2.1 Sisa `src/analytics/` & `src/plans/pace.ts`
| Sumber Lama | Tujuan Murni | Catatan |
| --- | --- | --- |
| `src/plans/pace.ts` | `src/engine/core/pace.ts` | Diekspor di `src/engine/core/index.ts` tanpa duplikasi `fmtKm`/`fmtPace`/`fmtRangeKm`. |
| `src/analytics/types.ts` | `src/engine/types.ts` | Diubah menjadi `export type * from '../engine/types.ts';`. |
| `src/analytics/activityAnalysis.ts` | `src/engine/analytics/activityAnalysis.ts` | Terdaftar di `src/engine/analytics/index.ts` & `src/engine/index.ts`. |
| `src/analytics/activityInsightsTypes.ts` | `src/engine/analytics/activityInsightsTypes.ts` | Mempertahankan `MIN_WORK_BOUT_SEC = 20`. |
| `src/analytics/activityInsightsMetrics.ts` | `src/engine/analytics/activityInsightsMetrics.ts` | Shim lama sudah 0 impor dan dihapus di Fase 6. |
| `src/analytics/activityInsights.ts` | `src/engine/analytics/activityInsights.ts` | Terdaftar di barrel engine. |
| `src/analytics/lapSplitUtils.ts` | `src/engine/analytics/lapSplitUtils.ts` | Terdaftar di barrel engine. |

### 2.2 Migrasi `src/engine/planner/` (22 modul murni)
- **Templates (`src/engine/planner/templates/`):** `nike5k.ts`, `progressive5k.ts`, `beginner8020Template.ts`, `preset8020Templates.ts`, `scheduleTemplates.ts`.
- **Root (`src/engine/planner/`):** `workoutTypes.ts`, `customProgramTypes.ts`, `customProgramBlocks.ts`, `customProgramModel.ts`, `planSelector.ts`, `schedule.ts`, `scheduleMutations.ts`, `scheduleAdherence.ts`, `adaptiveEngine.ts`, `sleepAdaptation.ts` (dari `src/plans/sleepScheduleAdaptation.ts`), `programBuilder.ts`, `programProgressionEngine.ts`, `raceCheckpoints.ts`, `sessionGuidance.ts`, `raceDay.ts` (re-export `raceDayUiStore.ts` dilepas agar murni), `programReport.ts` (dari `src/utils/programReport.ts`), `beginnerInsights.ts` (dari `src/utils/beginnerInsights.ts`).
- **Barrel baru:** `src/engine/planner/index.ts` (mengatasi tabrakan `DRIFT_LIMIT_PCT` antara `planSelector.ts` dan `adaptiveEngine.ts`).

### 2.3 File Baru (Facade, Hook Memo, & Tes)
- `src/engine/index.ts` — facade publik tunggal + `buildCoreSnapshot`, `buildAnalyticsSnapshot`, `buildRecoverySnapshot`, `buildPlannerSnapshot`, dan orchestrator `buildAppContext(input: AppEngineInput)`. `calcWorkloadMetricsV2` dihitung **sekali**; `predictRaceDistance` dihitung untuk 5K lalu `base5K` dipakai ulang bila jarak target ≠ 5K.
- `src/hooks/useAppEngineContext.ts` — React Context + hook `useAppEngine()` & `useAppEngineContext()` dengan 4 lapisan `useMemo` terpisah (`core`, `analytics`, `recovery`, `planner`) + `computeStableNowMs(todayIso, workouts)` tanpa `Date.now()` mentah saat render.
- `src/engine/index.test.ts` — 3 tes baru (input kosong/profil minimal/tidur unknown, paritas penuh dengan pemanggilan terpisah, guard `ewmaChronic < 30` vs `>= 30`).
- Penyesuaian kecil: `predictAllStandardDistancesFrom5K` di `src/engine/core/racePrediction.ts` menerima opsional `base5K` agar simulator dapat memakai ulang `engineCtx.core.prediction5k.base5K`.

### 2.4 Pengalihan UI ke Konteks Ter-memoisasi
| Komponen | Perubahan Utama |
| --- | --- |
| `src/App.tsx` | Membungkus shell aplikasi dengan `<AppEngineReactContext.Provider value={engineCtx}>` dan memuat `sleepHistory` kanonis lewat `loadCanonicalSleepHistory()`. |
| `src/components/RaceDayIgnitionModal.tsx` | Memakai `useAppEngine()?.analytics.workload.ewmaAcwr`. |
| `src/components/RaceDayView.tsx` | Memakai `useAppEngine()?.analytics.workload` dengan optional chaining aman (`acwrState?.ewmaAcwr`). |
| `src/components/RacePacingStrategyCard.tsx` | Memakai `useAppEngine()?.analytics.workload` dengan optional chaining aman (`workloadV2?.ewmaAcwr`). |
| `src/components/nextSession.ts` | Menerima parameter opsional ke-4 `engineCtx?: AppEngineContext | null`; memakai ulang `predictionTarget`, `adaptation.decision`, dan skor tidur kanonis hari ini sambil menjaga riwayat `st.sleepScores` tanggal lain. |
| `src/components/Beranda.tsx` | Memakai `useAppEngine()` untuk `workloadV2` & `canonicalTodaySleep`, meneruskan `engineCtx` ke `nextSession`, dan selalu memanggil `onScheduleChanged?.()` saat tidur disimpan/dibatalkan agar context segar. |
| `src/components/Program.tsx` | Memakai `useAppEngine()` untuk `predictionTarget`, `workloadV2`, dan `todaySleep` kanonis; menjaga penyalinan `sleepScores`/`sleepHistory` saat ganti program. |
| `src/components/TargetLomba.tsx` | Memakai `useAppEngine()` untuk `workloadV2` dan meneruskan `base5K` saat cuaca `'cool'` ke `predictAllStandardDistancesFrom5K`. |
| `src/components/Riwayat.tsx` | Memakai `useAppEngine()` di `buildAnalysisContext` untuk `prediction5k`, `planSelection`, `adaptation.decision`, dan skor tidur kanonis hari ini. |

---

## 3. Pembersihan Re-Export Shim

Hasil pemindaian impor di seluruh `src/` (termasuk `*.ts`, `*.tsx`, dan `*.test.ts`):

- **Dihapus (0 impor tersisa — 2 file):**
  1. `src/analytics/activityInsightsMetrics.ts`
  2. `src/plans/progressive5k.ts`
- **Dipertahankan (≥ 1 impor — 51 file shim + 1 non-shim):**
  - **Shim di `src/analytics/` (21 file):** `achievements.ts` (10), `activityAnalysis.ts` (3), `activityInsights.ts` (4), `activityInsightsTypes.ts` (1), `engineV2.ts` (5), `engineV2Readiness.ts` (1), `engineV2Types.ts` (7), `engineV2Workload.ts` (1), `lapSplitUtils.ts` (2), `predictor.ts` (9), `progressSummary.ts` (1), `progressionStats.ts` (4), `raceDayAnalyzer.ts` (5), `raceEvaluation.ts` (2), `racePrediction.ts` (4), `raceRoadmap.ts` (3), `sessionAnalysis.ts` (3), `sessionPatterns.ts` (3), `thresholds.ts` (10), `types.ts` (61), `workload.ts` (22).
  - **Shim di `src/plans/` (28 file):** `adaptiveEngine.ts` (5), `beginner8020Template.ts` (1), `customProgramBlocks.ts` (1), `customProgramModel.ts` (7), `customProgramStore.ts` (7), `customProgramTypes.ts` (2), `hrZones.ts` (9), `k5Store.ts` (4), `maf.ts` (2), `nike5k.ts` (2), `pace.ts` (10), `planSelector.ts` (5), `preset8020Templates.ts` (3), `programBuilder.ts` (3), `programProgressionEngine.ts` (1), `raceCheckpoints.ts` (4), `raceDay.ts` (5, tetap mempertahankan re-export `raceDayUiStore.ts`), `raceDayPacing.ts` (1), `schedule.ts` (24), `scheduleAdherence.ts` (5), `scheduleDates.ts` (7), `scheduleMutations.ts` (4), `scheduleStore.ts` (12), `scheduleTemplates.ts` (3), `sessionGuidance.ts` (2), `shoeStore.ts` (10), `sleepScheduleAdaptation.ts` (4), `workoutTypes.ts` (13).
  - **Shim di `src/utils/` (2 file):** `beginnerInsights.ts` (1), `programReport.ts` (2).
  - **Non-shim dipertahankan (1 file):** `src/analytics/coachEngine.ts` (1 ref: `src/analytics/coach.test.ts:5`).
  - Alasan: masih diimpor oleh tes lama, `src/parsers/`, `src/db/`, atau komponen sekunder (`Analitik.tsx`, `TrainingPlan.tsx`, `ScheduleSessionModal.tsx`, `QuickLog.tsx`, dll.) sehingga aman dipertahankan tanpa refactor massal di luar cakupan.

---

## 4. Verifikasi & Pemeriksaan Akhir

### 4.1 Checkpoint Fase 5 (pra-Fase 6)
- `npm run typecheck`: **PASS (0 error)**
- `node --experimental-strip-types --test "src/**/*.test.ts"`: **574 pass / 0 fail** (46 suite, 8,88 dtk)
- `npm run build`: **PASS** (2.304 modul, 11,20 dtk, precache 30 entri, warning chunk `index-C1xYwWah.js` **2.296,82 kB**)

### 4.2 Verifikasi Akhir (pasca-Fase 6 & hapus shim)
- **Boundary grep `src/engine/` (exclude `*.test.ts`):** **0 pelanggaran non-komentar** (4 baris cocok hanyalah komentar/JSDoc):
  - `src/engine/analytics/shoeMileage.ts:1` (komentar)
  - `src/engine/types.ts:2` (komentar)
  - `src/engine/index.ts:2` (komentar)
  - `src/engine/index.ts:338` (JSDoc)
- **Cek duplikasi `src/components/` (`calcWorkloadMetricsV2(` / `predictRaceDistance(`):** **8 baris, seluruhnya fallback saat `engineCtx == null` atau scaler `base5K`**, tidak ada perhitungan ganda saat berjalan di dalam `<AppEngineReactContext.Provider>`:
  - `Beranda.tsx:223`, `Program.tsx:287`, `TargetLomba.tsx:245` (`engineCtx?.analytics.workload ?? calcWorkloadMetricsV2(...)`)
  - `Program.tsx:226`, `Riwayat.tsx:121`, `nextSession.ts:63`, `nextSession.ts:212` (`engineCtx?.core.prediction* ?? predictRaceDistance(...)` / helper standalone)
  - `TargetLomba.tsx:283` (`predictRaceDistance` dengan `base5K: predictionPack.base5K` untuk mempertahankan `confidenceLabel` & `extrapolationWarning`)
- **`npm run typecheck`:** **PASS (0 error)** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`)
- **`node --experimental-strip-types --test "src/**/*.test.ts"`:** **577 pass / 0 fail** (47 suite, 9.024 ms; +5 tes dibanding baseline 572)
- **`npm run build`:** **PASS** (2.309 modul, 11,23 dtk)
  - PWA precache: **30 entri (3.906,36 KiB)** (`dist/sw.js`, `dist/workbox-f0c192c2.js`)
  - Warning chunk Vite > 500 kB: `dist/assets/index-DdC91_M2.js` **2.318,92 kB** (gzip **579,88 kB**) — tidak diubah (`manualChunks` di luar cakupan).

---

## 5. Checklist Uji Manual (Browser / HP)

- [ ] **Beranda:** Buka tab Hari Ini, pilih kondisi tidur (`Cukup` / `Kurang` / `Pendek`), pastikan badge kesiapan, proyeksi ACWR 7 hari, dan sesi berikutnya langsung selaras; tekan `Urungkan` dan pastikan status kembali bersih setelah reload.
- [ ] **Program / Jadwal:** Pastikan badge kesiapan & sinkronisasi tidur hari ini cocok dengan pilihan di Beranda; ganti/terapkan program dan pastikan riwayat `sleepHistory` tidak hilang.
- [ ] **Target Lomba:** Toggle cuaca `Sejuk` vs `+3%` (Panas), ubah jarak/target waktu di simulator, pastikan angka prediksi, pace, dan gap berubah konsisten tanpa lag.
- [ ] **Riwayat:** Filter pola sesi (`Easy`, `Tempo`, `Interval`, dll.) lalu buka detail sesi dan pastikan perbandingan pola serta metrik TRIMP/split tampil normal.
- [ ] **Analitik:** Pastikan grafik progres, status beban ACWR, dan daftar sepatu/achievement termuat tanpa error konsol.
- [ ] **Mode Hari H (RaceDay):** Buka pratinjau Hari H, cek modal ignition dan kartu strategi pacing menampilkan nilai ACWR yang sama dengan Beranda/Target.
- [ ] **ActivityInsightsCard:** Impor/buka sesi `.FIT` dengan `intervalLaps` dan pastikan rincian interval & catatan sensor tetap akurat.
