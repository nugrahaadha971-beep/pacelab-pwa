# CEK CEPAT: Jalur Prediksi 10K, 21K & 42K (`laju-pwa`)

Mode: **Read-only** (tidak ada perubahan kode sumber). Semua jalur prediksi jarak lomba (**5K, 10K, 21.1K, 42.2K, & kustom**) berpusat di `src/analytics/racePrediction.ts`.

## 1. Pemanggil Utama (`predictRaceDistance` / `predictAllStandardDistancesFrom5K`)

|Pemanggil|Lokasi|Fungsi|
|---|---|---|
|`TargetLomba.tsx`|`:243, :267`|`predictAllStandardDistancesFrom5K`, `predictRaceDistance`|
|`Program.tsx`|`:178`|`predictRaceDistance`|
|`Riwayat.tsx`|`:83`|`predictRaceDistance(..., '5K')`|
|`nextSession.ts`|`:56, :192`|`predictRaceDistance`|
|`raceDayAnalyzer.ts`|`:141`|`predictRaceDistance`|
|`raceDayPacing.ts`|`:202`|`predictRaceDistance`|
|`progressionStats.ts`|`:931`|`calculate5KPrediction`|

*(Catatan: `RacePacingStrategyCard.tsx` tidak memanggil fungsi prediksi langsung — menerima hasil dari caller.)*

## 2. Jawaban 4 Poin

|Poin|Hasil Verifikasi|Lokasi|
|---|---|---|
|**Warisan filter 5K?**|**Ya, 100% satu jalur.** `predictRaceDistance` memanggil `calculate5KPrediction` → `extractActiveRunSegmentFor5K` (jadi 10K, 21.1K, & 42.2K otomatis mewarisi filter `interval`, `easy_strides`, `fartlek`, `walkShare > 0.15`, dan bobot `distM`), lalu menskalakan `base5K.estimatedSec`.|`src/analytics/racePrediction.ts:855,947-955,1026-1035`|
|**Parameter per jarak**|Sama untuk semua jarak (`5K`, `10K`, `21.1K`, `42.2K`): eksponen Riegel **`1.09`**, `minSegmentKm` **`1.5 km`**, jendela **`42 hari`**, `pace` cutoff **`600 dtk/km` (`10:00/km`)**. Khusus `21.1K`/`42.2K`/kustom `> 12 km`: syarat tambahan **≥ 1 sesi lari non-`walk` `≥ 5 km`** dalam 42 hari (jika tidak, hasil `null`).|`src/analytics/racePrediction.ts:13-17,903-944`; `src/analytics/thresholds.ts:72`|
|**Penalti volume / *long run* (`21.1K` & `42.2K`)**|**Ya.** Rumus: `0.12 × volShort + 0.08 × lrShort` (maks **+20%**) jendela **28 hari** (`LOAD_WINDOW_DAYS = 28`). Ambang `21.1K`: **`weeklyKm = 45`**, **`longRunKm = 18`**; `42.2K`: **`weeklyKm = 65`**, **`longRunKm = 30`** (`10K` sengaja `penaltyPct = 0`). Kustom `> 12 km`: `defaultWeeklyKmFor` & `min(35, round(km * 0.72))`.|`src/analytics/predictor.ts:17-30,125-156`; `src/analytics/racePrediction.ts:948-951`|
|**`confidence` & peringatan ekstrapolasi**|**Hanya `confidence` di `base5K`**, tidak ada *downgrade* / peringatan ekstrapolasi khusus jarak. `base5K.confidence` (`tinggi`/`sedang`/`rendah`) dinilai dari jumlah sesi, `hasQualityEffort`, `longestSegmentKm`, & `weeklyKm28` (plus `historyWarning` jika `< 3` sesi `≥ 1.5 km`). Jadi saat target `42.2K` hanya bersandar pada basis `5K`–`6K`, tidak ada label peringatan ekstrapolasi tersendiri selain `penaltyPct` dan rentang `optimisticSec`/`conservativeSec` yang ikut dikalikan `scaleFactor × penFactor`.|`src/analytics/racePrediction.ts:561-578,599-602,953-971`|

## 3. Cuplikan Kritis (`src/analytics/racePrediction.ts:946-955`)

```ts
  const is5K = Math.abs(safeDist - 5.0) < 0.05;
  const scaleFactor = is5K ? 1 : Math.pow(safeDist / 5.0, PREDICTION_RIEGEL_EXPONENT);
  const pen = isLongDistance
    ? penaltyPct(canonicalTarget, [...workouts], now, safeDist)
    : 0;
  const penFactor = is5K ? 1 : 1 + pen;

  const estimatedSec = is5K
    ? base5K.estimatedSec
    : Math.max(60, Math.round(base5K.estimatedSec * scaleFactor * penFactor));
```

## 4. Catatan Risiko Kecil

- Guard `has5KmRun` di `src/analytics/racePrediction.ts:907-917` hanya memeriksa `w.workoutType !== 'walk' && w.distanceKm >= 5` (tidak mengecek `walkShare > 0.15`), sehingga sesi *run-walk* `5 km` bertipe `'easy'` tetap membuka gerbang proyeksi `21.1K`/`42.2K`.
