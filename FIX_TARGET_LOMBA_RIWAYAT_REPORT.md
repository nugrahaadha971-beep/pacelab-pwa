# Ringkasan Perbaikan: `TargetLomba.tsx` — Status "Riwayat Belum Ada" & Perbaikan Terkait

**Tanggal:** 21 Desember 2026  
**Status:** Selesai & Terverifikasi

---

## 1. Masalah Utama: `TargetLomba.tsx` Menampilkan "Riwayat Belum Ada" Padahal Ada 32 Sesi

### Gejala
- Tab **Riwayat** menampilkan **32 sesi** (campuran jalan kaki, lari, dan *run-walk*).
- Kartu **Evaluasi Kemampuan Riwayat** di `TargetLomba.tsx` berhasil menghitung **`EWMA ACWR 1,06`**.
- Kartu **Kemampuan Saat Ini** justru menampilkan **"Riwayat Belum Ada · 5K · Data belum cukup · Butuh lari ≥ 1,5 km"**.

### Akar Masalah
1. **Perbedaan cakupan data dengan `EWMA ACWR`:**
   - `calcWorkloadMetricsV2` (`src/analytics/engineV2Workload.ts:361-363,388`) menghitung seluruh sesi dengan `date <= now` hingga **120 hari** ke belakang, termasuk `walk`, `interval`, *run-walk*, dan `< 1,5 km`.
   - `calculate5KPrediction` (`src/analytics/racePrediction.ts`) dan `extractActiveRunSegmentFor5K` (`src/analytics/racePrediction.ts:224-347`) hanya menerima sesi lari kontinu dalam **42 hari** terakhir dengan syarat:
     - Bukan `workoutType === 'walk'` (`racePrediction.ts:226`)
     - Bukan `workoutType === 'interval'`, pola `interval`/`easy_strides`, atau catatan `/\bfartlek\b/i` (`racePrediction.ts:242`)
     - `walkShare <= DRIFT_MAX_WALK_SHARE` (`0.15`, `racePrediction.ts:246`)
     - Segmen lari aktif `>= 1,5 km` (`PREDICTION_MIN_SEGMENT_KM = 1.5`, satuan sudah konsisten dalam **km**)
2. **Label UI yang menyesatkan:**
   - `src/components/TargetLomba.tsx:606,624` (sebelum perbaikan) selalu menampilkan **"Riwayat Belum Ada"** dan **"Butuh lari ≥ 1,5 km"** setiap kali `!hasPredData`, bahkan saat `workouts.length > 0` atau saat penyebab sebenarnya adalah riwayat > 42 hari, `walkShare > 15%`, atau syarat `≥ 5 km` untuk `HM`/`FM`.
3. **Catatan data riil:**
   - Rincian pasti ke-32 sesi berada di IndexedDB lokal perangkat pengguna dan tidak dapat dibaca dari lingkungan build ini. Dengan diagnostik baru ini, kartu **Kemampuan Saat Ini** kini akan menampilkan rincian jumlah & alasan saringan langsung dari data perangkat.

### Perubahan yang Dilakukan

| Berkas | Baris | Perubahan |
| :--- | :--- | :--- |
| `src/analytics/racePrediction.ts` | `50-75`, `504-775` | Menambahkan tipe `PredictionExclusionStats`, helper `formatEmptyPredictionReason` & `buildEmpty5KPrediction`, serta *fallback* otomatis ke sesi lari kontinu `≥ 1,5 km` **terbaru di luar 42 hari** (`usedFallbackHistory: true`, `basisAgeDays`, `confidence: 'rendah'`). Filter integritas `walk` dan `walkShare > 0.15` tetap dipertahankan agar Riegel 5K tidak tercemar jalan kaki/*run-walk* berat (selaras dengan kontrak `detectActivityCategory.ts:153` dan `racePrediction.test.ts:312,383`). |
| `src/analytics/raceEvaluation.ts` | `233-239` | Membedakan `decisionSummary` saat `workouts.length === 0` vs `workouts.length > 0`. |
| `src/components/TargetLomba.tsx` | `595-646` | Menampilkan **"Riwayat Belum Ada"** hanya jika `workouts.length === 0`. Saat `workouts.length > 0` dan belum ada lari memenuhi syarat, menampilkan badge **`Ada N sesi`** beserta alasan spesifik (`emptyReasonSummary` atau syarat `≥ 5 km` HM/FM). Saat memakai *fallback* riwayat lama, menampilkan badge **`Keyakinan Rendah · Riwayat Lama`** dan label **`(estimasi dari riwayat lama · X hari lalu)`**. |
| `src/analytics/racePrediction.test.ts` | `530-593` | Menambahkan 2 unit test baru: (1) *fallback* ke sesi kontinu `≥ 1,5 km` terbaru di luar 42 hari, (2) akurasi `exclusionStats` & `emptyReasonSummary` saat `workouts` ada tetapi seluruhnya tersaring. |

### Hasil Verifikasi
- `npm run typecheck` (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`): **LULUS** (exit code 0)
- `node --experimental-strip-types --test "src/**/*.test.ts"`: **LULUS** (`552 pass, 0 fail, 43 suites`)
- `npm run build` (`compile_applet` + `lint_applet`): **LULUS** (`Build succeeded`)

---

## 2. Lampiran: Perbaikan Lain pada Sesi Ini

### A. Dialog Konfirmasi "Hapus sesi ini?" Muncul di Belakang Modal Detail
- **Akar masalah:** `ConfirmDialog.tsx` sebelumnya memakai `z-[60]` tanpa `createPortal`, sedangkan modal detail di `Riwayat.tsx:772,1109` dirender lewat `createPortal(..., document.body)` pada `z-[60]`.
- **Perubahan:** `src/components/ConfirmDialog.tsx:2,27,29,63` — menambahkan `createPortal(..., document.body)` dan menaikkan `z-index` ke `z-[120]`.
- **Audit:** Semua dialog konfirmasi overlay (`Riwayat.tsx:525`, `Profil.tsx:491`, `Profil.tsx:518`) menggunakan `ConfirmDialog`. `role="alertdialog"` lain (`Program.tsx:889,937`, `QuickLog.tsx:501`, `ScheduleSessionModal.tsx:1249`) berupa panel inline.
- **Verifikasi:** `tsc --noEmit` & `npm run build` **LULUS**.

### B. Error TypeScript Berkas Tes pada CI `build-apk`
- **Perintah CI** (`.github/workflows/build-apk.yml:32,37`): `npm run typecheck && npm test` dan `CAPACITOR_BUILD=true npm run build`.
- **Temuan:** `npm run typecheck` mengungkap **20 error** di 8 berkas tes (seluruhnya fixture tes; **tidak ada tipe produksi yang diubah**).
- **Berkas diperbaiki:** `src/analytics/analytics.test.ts:70-73`, `src/analytics/lapSplitUtils.test.ts:73-75`, `src/analytics/sessionPatterns.test.ts:125,127,133,134,305`, `src/parsers/core/activityParsers.test.ts:708`, `src/plans/raceCheckpoints.test.ts:413`, `src/db/validate.test.ts:14,282,411`, `src/plans/programBuilder.test.ts:42,45,283`, `src/plans/sessionGuidance.test.ts:35,38`.
- **Verifikasi:** `npm run typecheck` (**0 error**), `npm test` (**550 pass** saat perbaikan tersebut, kini **552 pass**), dan `npm run build` **LULUS**.
