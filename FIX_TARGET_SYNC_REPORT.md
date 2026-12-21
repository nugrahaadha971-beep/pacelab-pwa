# FIX_TARGET_SYNC_REPORT — Sinkronisasi Proyeksi Target Aktif & Satu Sumber VDOT/Peluang

## 1. Akar Perbedaan VDOT (`14,1` vs `14,7` untuk `5K 55:42`)

|Sumber|Rumus Sebelumnya|Nilai untuk `5K 55:42` (`3342 dtk`)|
|---|---|---|
|`TargetLomba.tsx` (`src/analytics/raceEvaluation.ts:152-159`)|`vdot(distanceKm * 1000, input.predictedSeconds)` → `vdot(5000, 3342)`|**`14,1`** (`14.109`)|
|`Analitik.tsx` (`src/analytics/progressionStats.ts` → `src/analytics/racePrediction.ts:589`)|`best.vdotScore`, dihitung dari segmen pendek mentah **sebelum** ekstrapolasi Riegel `1,09`, blend Top-2, dan `weatherFactor` (mis. `vdot(2000, 3342 / 2.5^1.09) = 14.878`, `vdot(3000, 3342 / (5/3)^1.09) = 14.514`)|**`~14,7`**|

**Perbaikan:** `calculate5KPrediction` (`src/analytics/racePrediction.ts:589-593`) dan `predictRaceDistance` (`src/analytics/racePrediction.ts:1039-1049`) kini menghitung `vdotScore` langsung dari `(5000, estimatedSec)` dan `(safeDist * 1000, estimatedSec)` (fallback ke `best.vdotScore` / `base5K.vdotScore` hanya bila hasil tidak valid). Kedua tab kini membaca satu sumber VDOT yang identik (**`14,1`**).

## 2. Catatan Kurva `Peluang Berhasil` (`45:00` = `11%` vs `40:00` = `10%`)

Kedua tab memakai fungsi yang sama: `evaluateGapProbability(estimatedSec, targetSec)` di `src/analytics/racePrediction.ts:336-380`.

Pada cabang `diffSec > 300` (`src/analytics/racePrediction.ts:360-363`):
```ts
prob = Math.round(30 - ((diffSec - 300) / 360) * 20);
prob = Math.max(10, Math.min(30, prob));
```
Dan nilai akhir di-clamp pada `Math.max(10, Math.min(95, prob))` (`src/analytics/racePrediction.ts:377`).

Untuk estimasi saat ini **`55:42` (`3342 dtk`)**:
- **Target `45:00` (`2700 dtk`):** `diffSec = +642 dtk` → `30 - ((642 - 300) / 360) * 20 = 11.0%` → **`11%`**.
- **Target `40:00` (`2400 dtk`):** `diffSec = +942 dtk` → `30 - ((942 - 300) / 360) * 20 = -5.67%` → terpotong batas bawah (**floor**) **`10%`**.

Floor `10%` tercapai mulai `diffSec >= 660 dtk` (`+11:00`). Sesuai instruksi, **kurva tidak diubah**.

## 3. Ringkasan Perubahan (`file:baris`)

|File|Baris|Perubahan|
|---|---|---|
|`src/analytics/racePrediction.ts`|`134`, `589-593`, `1039-1049`|Menambah field opsional `vdotScore` pada `UnifiedRaceDistancePrediction`; menyatukan perhitungan `vdotScore` di `calculate5KPrediction` dan `predictRaceDistance` menggunakan `estimatedSec` jarak target.|
|`src/analytics/raceEvaluation.ts`|`49`, `276`, `295-302`, `341`|Melebarkan tipe `assets` menjadi `HistoryAssetItem[]`; memindahkan `'Kecepatan Dasar Terbukti'` (`positive: true`) ke `assets` (`Modal dari Riwayat`) saat `targetPaceSec - fastestRecentPaceSec >= -5` (bukan `blockers`).|
|`src/analytics/progressionStats.ts`|`12`, `137-166`, `1032-1168`|Mengimpor `predictRaceDistance`, menutup interface `Sub40Projection` yang sempat terbuka, dan menambah `ActiveTargetProjection` + `computeActiveTargetProjection` (mendukung `5K`, `10K`, `HM`, `FM`, `Custom`, serta fallback netral bila belum ada target). `computeSub40Projection` tetap diekspor untuk kompatibilitas tes lama.|
|`src/components/Analitik.tsx`|`5`, `58-65`, `84-88`, `399-550`|Mengganti kartu hardcoded `Sub-40:00` (`40:00`, `08:00/km`, `Patokan 60:00`) ke target aktif profil lewat `computeActiveTargetProjection`. Menampilkan estimasi, target aktif, selisih waktu/pace, progress bar dinamis, VDOT, peluang berhasil, `extrapolationWarning` bila ada, tombol `Detail & Simulator →`, dan fallback `"Belum ada target aktif"` + `Atur Target →`.|
|`src/components/Statistik.tsx`|`18`, `25`, `96`|Meneruskan prop opsional `onNavigateToTarget` ke `<Analitik />`.|
|`src/App.tsx`|`450`|Mengoper `onNavigateToTarget={() => setTab('target')}` ke `<Statistik />`.|
|`src/components/TargetLomba.tsx`|`781-804`|Menampilkan state kosong hijau `"Tidak ada hambatan utama saat ini."` saat `evaluation.blockers.length === 0`.|
|`src/analytics/progressionStats.test.ts`|`379-452`|Unit test `computeActiveTargetProjection` untuk `5K 45:00` (tanpa teks `Sub-40`), `10K 1:05:00`, dan fallback tanpa target.|
|`src/analytics/racePrediction.test.ts`|`446-528`|Unit test kesamaan VDOT **`14,1`** untuk `5K 55:42` di `calculate5KPrediction`, `predictRaceDistance`, `computeActiveTargetProjection`, dan `evaluateTargetFromHistory`, serta verifikasi floor kurva `evaluateGapProbability` (`45:00 → 11%`, `40:00 → 10%`).|
|`src/analytics/raceEvaluation.test.ts`|`90-97`, `166-200`|Memastikan `'Kecepatan Dasar Terbukti'` masuk `assets` (`positive: true`) dan bukan `blockers` saat kecepatan dasar terpenuhi, serta `pace_gap` masuk `blockers` saat pace terbaik > 5 dtk/km lebih lambat.|

## 4. Hasil Verifikasi

|Perintah|Hasil|
|---|---|
|`npx tsc --noEmit`|PASS (exit 0)|
|`npm test`|PASS — **489/489** tes lulus (`40` suites, `0` fail)|
|`npm run build`|PASS — `tsc --noEmit && vite build` selesai dalam `10.70s` (PWA precache `30 entries`)|
