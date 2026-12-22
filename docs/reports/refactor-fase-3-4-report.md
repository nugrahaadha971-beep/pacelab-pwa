# Laporan Refactor Fase 3–4 (`laju-pwa`)

**Tanggal:** 2026-12-22  
**Baseline Fase 1–2:** 562 lulus / 0 gagal (44 suite)  
**Hasil Fase 3–4:** **572 lulus / 0 gagal (46 suite)** · `typecheck` bersih · `build` berhasil · `grep` batas murni **0 hit non-komentar**

---

## 1. Peta File Baru, Migrasi, Shim Re-export, dan Relokasi Dokumen

### A. Modul Baru & Migrasi di `src/engine/`
| File Tujuan | Sumber / Peran | Catatan DAG & Boundary |
|---|---|---|
| `src/engine/types.ts` | Diperluas dari Fase 1–2 | Menambah `CanonicalSleepStatus`, `SleepEntrySource`, `SleepEntry`, `ShoeConfig`, `ShoeItem`, `ShoeStatus`, `ShoeMileage`, `ShoeMileageEntry`. |
| `src/engine/core/math.ts` | Ekstraksi dari `workload.ts` | `DAY_MS`, `safeDivide`. |
| `src/engine/core/driftMath.ts` | Ekstraksi `cardiacDrift` | Dipakai bersama `core/maf.ts` & `analytics/drift.ts` agar tidak terjadi impor `core -> analytics`. |
| `src/engine/core/sessionPatternBase.ts` | Ekstraksi dasar pola sesi | `SESSION_PATTERNS`, `SESSION_PATTERN_SET`, `resolveBaseSessionPattern` untuk `core/racePrediction.ts` & `analytics/sessionPatterns.ts`. |
| `src/engine/core/walkShare.ts` | Diperbarui dari Fase 1–2 | Mengembalikan `number \| null`, menghormati `walkShare` eksplisit (`0..1`), mengembalikan `null` bila data tidak memadai. |
| `src/engine/core/hrBounds.ts` | Diperbarui dari Fase 1–2 | `tanakaMaxHr` dengan fallback `DEFAULT_MAX_HR` (`195`, menghapus magic `180`). |
| `src/engine/core/physiology.ts` | Migrasi dari `predictor.ts` + `calcWeeklyVolumeKm28` | Memusatkan VDOT, `RACE_KM`, `distanceToKm`, `penaltyPct`, dan `calcWeeklyVolumeKm28` (window bergulir 14–28 hari). |
| `src/engine/core/hrZones.ts` | Migrasi dari `src/plans/hrZones.ts` | `ZONE_LABEL` diselaraskan ke label sesi (`Easy Aerobik`, `Interval`, `Race`, `Threshold`, `Zona MAF`). |
| `src/engine/core/maf.ts` | Migrasi dari `src/plans/maf.ts` | Mendefinisikan `MafTemplateSession`/`MafTemplateWeek` lokal agar bebas impor ke `src/plans/`. |
| `src/engine/core/racePrediction.ts` | Migrasi dari `src/analytics/racePrediction.ts` | Seluruh scaling Riegel memakai `projectRiegelTimeSec`, menangani `walkShare: number \| null`, memakai `resolveBaseSessionPattern`. |
| `src/engine/core/index.ts` | Barrel `core/` | Tanpa `resolveMaxHr` ganda (eksplisit re-export). |
| `src/engine/analytics/drift.ts` | Baru | Re-export `cardiacDrift` + `steadyDrift` berbasis `getWorkoutWalkShare`. |
| `src/engine/analytics/shoeMileage.ts` | Dipindah dari `src/storage/shoeStore.ts` | `calcAllShoesMileage`, `calcShoeMileage` murni tanpa I/O. |
| `src/engine/analytics/workloadBase.ts` | Migrasi dari `src/analytics/workload.ts` | Banister TRIMP, Session-RPE, EF, `efTrend`, `acwrHistoryDays`. |
| `src/engine/analytics/workloadTypes.ts` | Migrasi dari `src/analytics/engineV2Types.ts` | Tanpa re-export `DAILY_SLEEP_STORAGE_KEY` (ditempatkan hanya di shim). `resolveHrBoundsV2` meneruskan `sex?: Sex`. |
| `src/engine/analytics/workloadV2.ts` | Migrasi dari `src/analytics/engineV2Workload.ts` | `calcZoneWeightedTrimpV2` mendukung faktor `sex?: Sex` selaras Banister; memakai `getWorkoutWalkShare`. |
| `src/engine/analytics/speedProof.ts` | Ekstraksi dari `src/analytics/engineV2.ts` | `evaluateSpeedProof28d`. |
| `src/engine/analytics/raceDayPacing.ts` | Migrasi dari `src/plans/raceDayPacing.ts` | Dipindah ke `analytics/` karena mengimpor workload V2 & prediksi lomba. |
| `src/engine/analytics/raceRoadmap.ts` | Migrasi dari `src/analytics/raceRoadmap.ts` | Impor internal `src/engine/`. |
| `src/engine/analytics/raceEvaluation.ts` | Migrasi dari `src/analytics/raceEvaluation.ts` | `acwrOverload` diselaraskan ke `ACWR_SWEET_SPOT_MAX` (`1.3`) + guard `ewmaChronic >= 30`. |
| `src/engine/analytics/raceDayAnalyzer.ts` | Migrasi dari `src/analytics/raceDayAnalyzer.ts` | Impor `calcAllShoesMileage` dari `./shoeMileage.ts` & `projectRiegelTimeSec` dari `../core/riegel.ts` (bebas `src/storage/`). |
| `src/engine/analytics/progressSummary.ts` | Migrasi dari `src/analytics/progressSummary.ts` | Impor internal `src/engine/`. |
| `src/engine/analytics/progressionStats.ts` | Migrasi dari `src/analytics/progressionStats.ts` | Impor internal `src/engine/`. |
| `src/engine/analytics/sessionPatterns.ts` | Migrasi dari `src/analytics/sessionPatterns.ts` | Memakai `SESSION_PATTERNS` dari `core/sessionPatternBase.ts` & `getWorkoutWalkShare`. |
| `src/engine/analytics/sessionAnalysis.ts` | Migrasi dari `src/analytics/sessionAnalysis.ts` | Memakai `getWorkoutWalkShare` (`?? 0`). |
| `src/engine/analytics/achievements.ts` | Migrasi dari `src/analytics/achievements.ts` | Impor internal `src/engine/`. |
| `src/engine/analytics/index.ts` | Barrel `analytics/` | — |
| `src/engine/recovery/sleepModel.ts` | Baru (Fase 4) | Model kanonis `SleepEntry`, konversi 3 format, & resolver konflik. |
| `src/engine/recovery/sleepDebt.ts` | Ekstraksi dari `sleepScheduleAdaptation.ts` | `computeSleepDebtStatus` sadar status `'unknown'`. |
| `src/engine/recovery/readiness.ts` | Migrasi dari `src/analytics/engineV2Readiness.ts` | `ACWR_SWEET_SPOT_MAX = 1.3`, guard `ewmaChronic >= 30`, tidur `null` → `'unknown'` / `sleepScore: null`. |
| `src/engine/recovery/index.ts` | Barrel `recovery/` | — |

### B. Shim Re-export Tipis (Path Lama Dipertahankan)
- `src/analytics/`: `predictor.ts` (`riegelProject` → `projectRiegelTimeSec`, mengembalikan `number | null`), `workload.ts`, `engineV2Types.ts` (mempertahankan re-export `DAILY_SLEEP_STORAGE_KEY` dari `../storage/dailySleepStore.ts`), `engineV2Workload.ts`, `engineV2Readiness.ts` (mempertahankan `load/save/removeDailySleepCondition` & menambah `loadCanonicalSleepEntry`), `engineV2.ts`, `racePrediction.ts`, `progressSummary.ts`, `progressionStats.ts`, `sessionAnalysis.ts`, `sessionPatterns.ts`, `achievements.ts`, `raceDayAnalyzer.ts`, `raceEvaluation.ts`, `raceRoadmap.ts`.
- `src/plans/`: `hrZones.ts`, `maf.ts`, `raceDayPacing.ts`.
- `src/storage/shoeStore.ts`: mere-export `calcAllShoesMileage`, `calcShoeMileage`, dan tipe sepatu dari `src/engine/`.
- `src/storage/dailySleepStore.ts`: diperbarui menjadi *read-compatible* lintas 3 kunci penyimpanan lama tanpa menghapus kunci lama.
- `src/plans/adaptiveEngine.ts`, `src/plans/programBuilder.ts`, `src/plans/sessionGuidance.ts`, `src/plans/raceCheckpoints.ts`, `src/plans/sleepScheduleAdaptation.ts`, `src/utils/programReport.ts`: diperbarui agar memakai helper kanonis dan guard fondasi kronis.

### C. File Tidak Diubah & Relokasi Laporan `.md`
- **Tidak diubah:** `src/db/database.ts` (skema/versi Dexie), `src/db/validate.ts`, `src/analytics/coachEngine.ts`, `README.md`, `.github/`, serta tidak membuat `src/engine/index.ts` (ditargetkan di Fase 5–6).
- **Dipindah ke `docs/reports/`:**
  - `audit-engine-terpadu.md` → `docs/reports/audit-engine-terpadu.md`
  - `refactor-fase-1-2-report.md` → `docs/reports/refactor-fase-1-2-report.md`
  - `walkthrough.md` → `docs/reports/walkthrough.md`
  - Laporan baru: `docs/reports/refactor-fase-3-4-report.md`

---

## 2. Temuan `buildRaceDaySnapshot`, `w.walkShare`, dan `sessionGuidance.ts`

1. **`buildRaceDaySnapshot` / `buildLocalRaceDayAnalysis`:** tidak memiliki pemanggil UI di `src/components/` (hanya didefinisikan/direferensikan di `raceDayAnalyzer.ts`, `raceDaySnapshotAdapter.ts`, dan unit test). Adapter penyimpanan tetap siap dipakai ketika fitur UI dihubungkan.
2. **Properti ad-hoc `w.walkShare`:** ditemukan di `src/plans/programBuilder.ts:515-516` dan `src/plans/sessionGuidance.ts:80-85`. Keduanya kini dialihkan ke `getWorkoutWalkShare(w)` di `src/engine/core/walkShare.ts`, yang tetap menghormati field eksplisit `walkShare` valid (di-clamp `0..1`) dan mengembalikan `null` bila data tidak memadai.
3. **`src/plans/sessionGuidance.ts:518,550`:** tidak melakukan komputasi `Math.pow` Riegel, melainkan hanya memformat label eksponen (`input.riegelExponent ?? PREDICTION_RIEGEL_EXPONENT`) pada teks panduan.
4. **Koreksi `totalMoveSec` & `calcWeeklyVolumeKm28`:** selama migrasi, `calcWeeklyVolumeKm28` di `core/physiology.ts` diselaraskan ke jendela bergulir 14–28 hari milik `workload.ts` agar perilaku `penaltyPct`, prediksi, dan laporan tetap konsisten di satu sumber.

---

## 3. Penyelarasan 6 Angka & Perubahan Ekspektasi Tes

| # | Penyelarasan | Perubahan Kode | Ekspektasi Tes yang Diubah & Alasan |
|---|---|---|---|
| 1 | `riegelProject` mengembalikan `number \| null` untuk input tidak valid | `src/analytics/predictor.ts` mere-export `projectRiegelTimeSec` sebagai `riegelProject`; `programReport.ts` & `raceDayAnalyzer.ts` menjaga `null`. | `src/analytics/predictor.test.ts`: ekspektasi `0` → `null` untuk input `0`/negatif/`NaN`/`Infinity`; `src/analytics/analytics.test.ts`: guard `proj != null`. Alasan: membedakan proyeksi tidak valid dari durasi nol. |
| 2 | Fallback `tanakaMaxHr(0)` diselaraskan ke `DEFAULT_MAX_HR` (`195`) | `src/engine/core/hrBounds.ts` mengganti magic `180` dengan `DEFAULT_MAX_HR` (`195`). | `src/analytics/workload.test.ts:50`: `tanakaMaxHr(0)` `180` → `195`. Alasan: satu sumber fallback HR maks di seluruh engine. |
| 3 | `getWorkoutWalkShare` mengembalikan `null` bila data gerak tidak tersedia | `src/engine/core/walkShare.ts` mengembalikan `number \| null`; pemanggil (`racePrediction.ts`, `raceCheckpoints.ts`, `workloadV2.ts`, `sessionAnalysis.ts`, `sessionPatterns.ts`, `programBuilder.ts`, `sessionGuidance.ts`, `programReport.ts`) menangani `null`. | `src/engine/foundation.test.ts`: ekspektasi `{ walkSec: undefined, runSec: undefined, durationSec: 0 }` berubah `0` → `null`, ditambah kasus `durationSec: 1200` tanpa `walkSec`/`runSec` → `null`, serta test `walkShare` eksplisit & clamp `> 1`. Alasan: membedakan "0% jalan" dari "tidak diketahui". |
| 4 | Ambang ACWR seragam (`0.8–1.3`) + guard `ewmaChronic >= 30` | `readiness.ts` mengganti `1.25`/`1.35` → `ACWR_SWEET_SPOT_MAX` (`1.3`) dengan guard `ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP` (`30`); `raceEvaluation.ts` mengganti `> 1.35` → `> ACWR_SWEET_SPOT_MAX` + guard kronis; `adaptiveEngine.ts` menambah `ewmaChronic?: number \| null` opsional. | Tidak ada tes lama yang gagal; ditambah unit test baru di `src/engine/recovery/sleepModel.test.ts` (ACWR `1.32` kronis `40` memicu downgrade; ACWR `1.45` kronis `20` terlindung guard). |
| 5 | Faktor jenis kelamin `sex?: Sex` pada `calcZoneWeightedTrimpV2` | `workloadTypes.ts` meneruskan `sex` di `resolveHrBoundsV2`; `workloadV2.ts` menerapkan `male`/kosong = `1.0` (kompatibel mundur) dan `female` = rasio Banister `(0.86·e^{1.67·dhr}) / (0.64·e^{1.92·dhr})` pada titik tengah zona berbobot (`[0.55, 0.65, 0.75, 0.85, 0.95]`). | Tidak ada tes lama yang gagal; ditambah test baru di `src/engine/recovery/sleepModel.test.ts` yang memverifikasi default === `male` dan `female` > `male`. |
| 6 | Label `ZONE_LABEL` dipisahkan dari preset `Z1–Z5` | `src/engine/core/hrZones.ts`: `ZONE_LABEL` memakai `'Easy Aerobik'`, `'Interval'`, `'Race'`, `'Threshold'`, `'Zona MAF'` tanpa mengubah batas persen `HR_ZONES` maupun label `HR_ZONE_PRESETS`. | `src/plans/schedule.test.ts:474–475`: `'Zona 2 (%HRmaks 71–82%) · 130–150 bpm'` → `'Easy Aerobik · 130–150 bpm'`, dan `'Zona 4 · 164–175 bpm'` → `'Interval · 164–175 bpm'`. Alasan: mencegah kebingungan antara fraksi %HRmaks khusus sesi dan zona Karvonen `Z1–Z5`. |

---

## 4. Unifikasi Tidur Kanonis & Aturan Prioritas Konflik

### Pemetaan Status Kanonis (`CanonicalSleepStatus`)
| Status Kanonis | `daily_sleep_v2` (`SleepCondition`) | `sleepHistory` (`SleepStatus`) | `sleepScores` (`1..100`) | Skor Default |
|---|---|---|---|---|
| `'adequate'` | `'cukup'` | `'adequate'` | `>= 75` (`SLEEP_MODERATE_ADAPT_THRESHOLD`; prima `>= 80`) | `92` |
| `'low'` | `'kurang'` | `'low'` | `60..74` | `66` |
| `'short'` | `'pendek'` | `'short'` | `< 60` (`SLEEP_LOW_THRESHOLD`) | `34` |
| `'unknown'` | `null` / invalid | `undefined` / invalid | `null` / non-finit | `null` |

### Resolusi Konflik & Read-Compatibility
1. Jika salah satu kandidat memiliki `updatedAt` numerik valid, kandidat dengan `updatedAt` terbaru menang.
2. Jika timestamp tidak ada atau seri, prioritas sumber berlaku: **`sleepScores` > `daily_sleep_v2` > `sleepHistory`**.
3. Jika ketiga sumber kosong atau korup, hasil kanonis adalah `{ date, status: 'unknown', score: null, source: 'none' }`.
4. `src/storage/dailySleepStore.ts` tidak menghapus kunci lama (`laju.daily_sleep_v2`, `laju_schedule_v1`) sehingga aman untuk rollback.
5. Di `calcDailyReadinessV2`, ketika `sleepCondition === null`, `effectiveSleepCondition` dan `sleepStatus` bernilai `'unknown'`, `sleepScore` bernilai `null`, label tidak langsung `'Prima'` (`'Cukup Siap'` bila skor komponen terukur memadai), dan skor kesiapan dinormalisasi ulang dari `acwrScore` (0,35) + `recoveryTimeScore` (0,20) tanpa asumsi optimistis `84`. Di `sleepScheduleAdaptation.ts`, `decideSleepAdaptationMode` kini memiliki cabang eksplisit untuk `'unknown'` (tidak jatuh ke `'short'` dan tidak diasumsikan `'adequate'`).

### Tes Baru yang Ditambahkan
- `src/engine/recovery/sleepModel.test.ts` (7 test): konversi 3 format, prioritas konflik + timestamp, `computeSleepDebtStatus` dengan `'unknown'`, `calcDailyReadinessV2` (`null -> unknown`, ACWR `1.32` vs guard kronis `20`), `adaptiveEngine` guard kronis, faktor `sex` `calcZoneWeightedTrimpV2`, dan `ZONE_LABEL`.
- `src/storage/dailySleepStore.test.ts` (3 test): `window`/`localStorage` tidak tersedia, JSON korup pada kedua kunci, serta baca *read-compatible* lintas kunci + `save`/`removeDailySleepCondition`.

---

## 5. Hasil Verifikasi & Tindak Lanjut Fase 5–6

### Hasil Verifikasi Akhir
- `grep -rnE "localStorage|window\.|src/storage|src/db|src/components|\.\./storage|\.\./db|\.\./components|\.\./plans|from 'react'" src/engine/ --exclude='*.test.ts'` → **0 hit non-komentar** (2 baris komentar dokumentasi di `types.ts` dan `shoeMileage.ts`).
- `npm run typecheck` (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`) → **Lulus (0 error)**.
- `node --experimental-strip-types --test "src/**/*.test.ts"` → **572 lulus / 0 gagal (46 suite, 8,9 detik)**.
- `npm run build` (`tsc --noEmit && vite build`) → **Lulus (2.286 modul, 8,37 detik, PWA precache 30 entri)**.

### Tindak Lanjut Fase 5–6
1. Migrasi modul murni `src/plans/` (builder, guidance, adaptive, schedule templates/mutations) ke `src/engine/planner/`.
2. Bangun facade tunggal `src/engine/index.ts` setelah seluruh grup `core/`, `analytics/`, `recovery/`, dan `planner/` lengkap.
3. Pertimbangkan menghapus shim lama secara bertahap setelah seluruh impor komponen beralih ke `src/engine/`, dan audit chunking Vite (`manualChunks`) bila diperlukan.
4. Hubungkan `src/storage/raceDaySnapshotAdapter.ts` jika panel UI snapshot hari lomba diaktifkan nanti.
