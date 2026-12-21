# FIX_FEASIBILITY_VERDICT_REPORT — Konsistensi Status, Rentang Minggu, Peluang & Hambatan Evaluasi Target

## 1. Akar Masalah Kontradiksi (`5K 55:42 → 49:00`, `101 hari / 14,4 mgg`, `24%`, `Hambatan Utama` kosong)

|Sumber|Baris|Temuan|
|---|---|---|
|`src/analytics/raceRoadmap.ts`|`171-177`, `187-190`|Untuk lompatan `12,0%` (`55:42 → 49:00`), `idealWeeksMin = 10` dan `idealWeeksMax = 14` (`"10–14 minggu"`), tanpa pemisahan *taper buffer* eksplisit.|
|`src/analytics/racePrediction.ts`|`360-377`|`evaluateGapProbability(3342, 2940)` menghasilkan `diffSec = +402 dtk` → `successProbabilityPct = 24%` (kesiapan **hari ini** tanpa memperhitungkan sisa waktu lomba) dan `fasterThanRealisticPct = 12,03%` → `readinessStatus = 'high_risk'`.|
|`src/analytics/raceEvaluation.ts` (lama)|`200-210`|Cabang merah `'Terlalu Berat untuk Sisa Waktu'` ikut terpicu oleh `readinessStatus === 'high_risk'` **meskipun** `weeksAvailable = 14,4 mgg >= idealWeeksMin (10 mgg)` dan `insufficientRemainingTime === false`, lalu baris `209` mencetak `"Membutuhkan persiapan 10–14 minggu, sementara sisa waktu tinggal 101 hari (14,4 mgg)."`.|
|`src/analytics/raceEvaluation.ts` (lama)|`275-323`|`blockers` hanya memeriksa `pace_gap`, `distance_readiness`, dan `acwr_overload`. Saat `bestPace = 6:02/km` (sudah lebih cepat dari target), `longRun` cukup, dan `ACWR` aman, `blockers` kosong meski status bukan `Terjangkau` dan peluang hanya `24%`.|
|`src/components/TargetLomba.tsx` (lama)|`802`|Langsung menampilkan `"Tidak ada hambatan utama saat ini."` saat `evaluation.blockers.length === 0`, tanpa memeriksa apakah `evaluation.decision === 'terjangkau'` dan `probPct >= 50`.|

## 2. Perubahan yang Diterapkan (`file:baris`)

|File|Baris|Perubahan|
|---|---|---|
|`src/analytics/raceRoadmap.ts`|`64-65`, `186-205`, `410-411`|Menambah `taperWeeks` (`0` bila `improvementPct <= 2%`, `2` bila `idealWeeksMin >= 10`, `1` lainnya) dan `prepWithTaperLabel` (mis. `"10–14 mgg persiapan + 2 mgg taper"`).|
|`src/analytics/racePrediction.ts`|`382-446`|Menambah `evaluateTargetProbabilityWithHorizon(estimatedSec, targetSec, horizon)` tanpa mengubah kurva dasar `evaluateGapProbability`. Saat `weeksAvailable` tersedia: `5K 55:42 → 49:00` dengan `14,4 mgg` menghasilkan `54%` (hari ini `24%`), sedangkan `7 mgg` (`< 10 mgg`) turun ke `17%`.|
|`src/analytics/raceEvaluation.ts`|`21-38`, `73-78`, `182-270`, `355-395`|Menurunkan status langsung dari `weeksAvailable` vs `idealWeeksMin..idealWeeksMax + taperWeeks`: `< idealMin` → merah `Terlalu Berat untuk Sisa Waktu` (`kurang ~X mgg`); `idealMin <= weeksAvailable < idealMax + taper` dengan lompatan tinggi (`impPct > 8%` / `high_risk` / `unrealistic_danger`) → kuning `Menantang / Ambisius` tanpa narasi sisa waktu kurang; `acwrOverload` dengan gap ringan tetap `Butuh Peningkatan`. Menambah `vdot_pace_gap`, `low_weekly_volume` (ambang 5K `10`, 10K `18`, HM `28`, FM `40 km/mgg`), dan guard agar `blockers` tidak pernah kosong saat status bukan `Terjangkau` atau peluang `< 50%`. `Kecepatan Dasar Terbukti` tetap berada di `assets` bila tercapai.|
|`src/analytics/progressionStats.ts`|`11`, `16-17`, `1143-1182`|Menghubungkan `computeActiveTargetProjection` ke `evaluateTargetProbabilityWithHorizon` dengan `targetRaceDate` yang sama sehingga `Peluang Berhasil` di tab `Analitik` dan `Target` selalu identik.|
|`src/components/TargetLomba.tsx`|`470-476`, `733-744`, `797-805`, `1105`|Memakai `evaluation.horizonProbabilityPct`, menampilkan catatan ringan `(hari ini X%)` saat berbeda, memperketat guard `"Tidak ada hambatan utama saat ini."` hanya untuk `terjangkau` & peluang `>= 50%`, dan memakai `roadmap.prepWithTaperLabel` di ringkasan 3 fase.|
|`src/analytics/raceEvaluation.test.ts`|`210-294`|Menambah 2 unit test: (1) `5K 55:42 → 49:00` (`101 hari / 14,4 mgg`, `10–14 mgg + 2 mgg taper`, `6,4 km/mgg`, `bestPace 6:02`) → `Menantang / Ambisius`, tanpa kontradiksi, `Kecepatan Dasar Terbukti` tetap di `assets`, `blockers` memuat `vdot_pace_gap` & `low_weekly_volume`, peluang horizon `> 24%`; (2) `49 hari / 7 mgg < 10 mgg` → `Terlalu Berat untuk Sisa Waktu` dengan `kurang ~3 mgg`.|
|`src/analytics/racePrediction.test.ts`|`513`, `526`|Menyelaraskan `daysRemaining: 13` (`2026-12-27 - 2026-12-14`) dan memverifikasi paritas `statProj.successProbabilityPct === evalRes.horizonProbabilityPct`.|

## 3. Hasil Verifikasi

|Perintah|Hasil|
|---|---|
|`npx tsc --noEmit`|PASS (exit 0)|
|`npm test`|PASS — **496/496** tes lulus (`41` suites, `0` fail)|
|`npm run build`|PASS — `tsc --noEmit && vite build` selesai dalam `11.19s` (PWA precache `30 entries`)|
