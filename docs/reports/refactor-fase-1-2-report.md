# Laporan Refactor Fase 1–2 (`laju-pwa`): Pondasi `src/engine/` & Pemisahan `src/storage/`

> **Referensi:** `audit-engine-terpadu.md` (Bagian 3.1, 3.2, 3.4)
> **Status:** Selesai & terverifikasi
> **Batasan yang dipatuhi:** Tanpa perubahan rumus, ambang batas (ACWR `1.25`/`1.30`/`1.35`, Max HR `180` vs `195`, zona HR, `sex` pada `calcZoneWeightedTrimpV2`), semantik tidur `null` (`84` vs `'unknown'`), skema/versi Dexie, maupun modifikasi file di `src/components/`.

---

## 1. Daftar Perubahan File

### A. File Baru — Pondasi Murni `src/engine/`
Seluruh modul menggunakan ekstensi `.ts` relatif serta `import type` / `export type` agar kompatibel dengan Node 22 (`--experimental-strip-types`) dan bebas efek samping.

| File | Peran |
| :--- | :--- |
| `src/engine/types.ts` | Kontrak tipe bersama murni lintas grup (`IsoDate`, `UserProfile`, `Workout`, `HrBounds`, `SleepCondition`, `SleepStatus`, `CurriculumId`, `PlanSession`, dll.) tanpa import I/O/UI. |
| `src/engine/thresholds.ts` | Pusat konstanta dari `src/analytics/thresholds.ts` ditambah `CHRONIC_BASELINE_MIN_TRIMP = 30`, `DEFAULT_MAX_HR = 195`, dan `DEFAULT_RESTING_HR = 58` (nilai tidak berubah). |
| `src/engine/dates.ts` | Utilitas tanggal kalender ISO murni dari `src/plans/scheduleDates.ts`. |
| `src/engine/format.ts` | Helper format pace murni (`fmtPace`, `fmtKm`, `fmtRangeKm`). |
| `src/engine/core/riegel.ts` | Helper kanonis `projectRiegelTimeSec(t1Sec, d1Km, d2Km, opts?)` yang mengembalikan `number \| null` (selaras `racePrediction.ts`). |
| `src/engine/core/walkShare.ts` | Helper kanonis `getWorkoutWalkShare(w)` (proporsi `0..1`, selaras `racePrediction.ts`). |
| `src/engine/core/hrBounds.ts` | Helper kanonis `resolveMaxHr` dan `resolveHrBounds` (selaras `hrZones.ts` & `engineV2Types.ts`, tanpa mengubah fallback Tanaka `180` maupun `DEFAULT_MAX_HR = 195`). |
| `src/engine/foundation.test.ts` | Unit test murni untuk `projectRiegelTimeSec`, `getWorkoutWalkShare`, `resolveMaxHr`, dan `resolveHrBounds`. |

### B. File Baru / Dipindah — Pemisahan I/O ke `src/storage/`

| File | Asal / Peran |
| :--- | :--- |
| `src/storage/dailySleepStore.ts` | Memindahkan `DAILY_SLEEP_STORAGE_KEY` (`'laju.daily_sleep_v2'`), `loadDailySleepCondition`, `saveDailySleepCondition`, dan `removeDailySleepCondition` dengan guard `window`/`localStorage`. |
| `src/storage/raceDayUiStore.ts` | Memindahkan prefix dan fungsi persistensi checklist & welcome flag Hari H dari `src/plans/raceDay.ts` dengan guard `window`/`localStorage`. |
| `src/storage/k5Store.ts` | Dipindah dari `src/plans/k5Store.ts` dengan guard `typeof localStorage === 'undefined'`. |
| `src/storage/shoeStore.ts` | Dipindah dari `src/plans/shoeStore.ts`; memakai `src/engine/dates.ts` dan guard `localStorage`. |
| `src/storage/customProgramStore.ts` | Dipindah dari `src/plans/customProgramStore.ts` (tetap sinkron Dexie + fallback `localStorage`). |
| `src/storage/scheduleStore.ts` | Dipindah dari `src/plans/scheduleStore.ts`; memanggil `saveDailySleepCondition` dari `./dailySleepStore.ts` dengan guard `localStorage`. |
| `src/storage/raceDaySnapshotAdapter.ts` | Wrapper I/O yang memuat sepatu dari `shoeStore.ts` sebelum memanggil `buildRaceDaySnapshot` / `buildLocalRaceDayAnalysis`. |
| `src/storage/storageFallback.test.ts` | Unit test fallback aman seluruh store saat `localStorage`/`window` tidak tersedia. |

### C. File yang Dijadikan *Re-export Shim* / Dibersihkan dari I/O

| File | Perubahan |
| :--- | :--- |
| `src/analytics/thresholds.ts` | Re-export shim tipis ke `../engine/thresholds.ts`. |
| `src/plans/scheduleDates.ts` | Re-export shim tipis ke `../engine/dates.ts`. |
| `src/plans/pace.ts` | Mengimpor & me-re-export `fmtPace`, `fmtKm`, `fmtRangeKm` dari `../engine/format.ts`. |
| `src/plans/hrZones.ts` | Mengimpor & me-re-export `DEFAULT_MAX_HR`, `DEFAULT_RESTING_HR` dari `../engine/thresholds.ts`. |
| `src/analytics/engineV2Workload.ts` | Mengimpor & me-re-export `CHRONIC_BASELINE_MIN_TRIMP` dari `./thresholds.ts`. |
| `src/analytics/engineV2Types.ts` | Me-re-export `DAILY_SLEEP_STORAGE_KEY` dari `../storage/dailySleepStore.ts`. |
| `src/analytics/engineV2Readiness.ts` | Menghapus akses langsung `window.localStorage`; me-re-export fungsi tidur dari `../storage/dailySleepStore.ts`. |
| `src/plans/raceDay.ts` | Menghapus akses langsung `window.localStorage`; me-re-export helper checklist & welcome flag dari `../storage/raceDayUiStore.ts`. |
| `src/analytics/raceDayAnalyzer.ts` | Menghapus `safeLoadShoes` / `localStorage` dan import `loadShoes`; membaca `input.shoes ?? []`. |
| `src/plans/k5Store.ts` | Re-export shim ke `../storage/k5Store.ts`. |
| `src/plans/shoeStore.ts` | Re-export shim ke `../storage/shoeStore.ts`. |
| `src/plans/customProgramStore.ts` | Re-export shim ke `../storage/customProgramStore.ts`. |
| `src/plans/scheduleStore.ts` | Re-export shim ke `../storage/scheduleStore.ts`. |

---

## 2. Hasil Verifikasi

| Pemeriksaan | Hasil |
| :--- | :--- |
| `npm run typecheck` | **Lulus** (`tsc --noEmit` bersih) |
| `node --experimental-strip-types --test "src/**/*.test.ts"` | **562 lulus / 0 gagal** (44 suite; termasuk 4 tes baru dari Fase 1–2) |
| `npm run build` | **Lulus** (`dist/` & service worker PWA terbangun; catatan ukuran bundle chunk Vite > 500 kB merupakan warning pra-existing) |
| `compile_applet` & `lint_applet` | **Lulus** |
| `grep` `localStorage\|window\.` di `src/engine/` (non-komentar) | **CLEAN — 0 temuan** |

---

## 3. Cek Cepat Parser `.fit` / `.gpx` & `src/db/validate.ts` (Read-Only)

- **Aman dari bloat trackpoint / koordinat mentah / biner:**
  - `src/parsers/fitParser.ts` (`fitToActivity` → `toDraft`) dan `src/parsers/gpxParser.ts` (`gpxToActivity` → `toDraft`) sama-sama melewati `src/parsers/core/toDraft.ts`, yang membuang array `activity.points` dan hanya mengembalikan ringkasan numerik, `laps` (`LapSplit[]` per km), opsional `intervalLaps` (`IntervalLap[]`), serta tuple `hrZonePct` (5 angka).
  - `normalizeWorkout` di `src/db/validate.ts` menerapkan *allowlist* eksplisit sehingga tidak ada `points`, `trackpoints`, `lat`/`lon`, `Blob`, atau `ArrayBuffer` yang dapat masuk ke tabel `workouts`.
- **Risiko bloat ringan:**
  - `laps`, `intervalLaps`, dan `note` belum memiliki batas panjang maksimum pada `normalizeWorkout`.

---

## 4. Catatan & Tindak Lanjut untuk Fase 3–4

- `src/analytics/raceDayAnalyzer.ts` sudah bebas `localStorage` dan `loadShoes`, tetapi masih mengimpor helper murni `calcAllShoesMileage` (serta tipe `ShoeItem`/`ShoeMileageEntry`) dari `src/storage/shoeStore.ts`. Sebaiknya kalkulasi jarak tempuh sepatu dipindah ke `src/engine/analytics/` pada Fase 3.
- Perbaikan kecil selama Fase 2: bug typo `typeof parsed === 'object'` yang sempat ditulis pada `removeDailySleepCondition` di `src/storage/dailySleepStore.ts` sudah diperbaiki menjadi `typeof parsed !== 'object'`.
- Penyelarasan ambang ACWR (`1.25`/`1.30`/`1.35`), fallback Max HR (`180` vs `195`), penyatuan `HR_ZONES`/`HR_ZONE_PRESETS`, `sex` pada `calcZoneWeightedTrimpV2`, dan unifikasi 3 representasi tidur sengaja belum diubah dan dijadwalkan untuk Fase 3–4.
