# FIX TAHAP 2: Prediksi 5K, `parserVersion`, TRIMP V2, Paritas GPX/`DetailModal` & Guard (`laju-pwa`)

Acuan: `AUDIT_STAGE2_DATA_INTEGRITY.md`. Mode: *targeted edits* tanpa migrasi Dexie *breaking*.

## Keputusan Ambang & Konstanta

|Konstanta|Nilai|Lokasi|Alasan|
|---|---|---|---|
|`CURRENT_PARSER_VERSION`|`2`|`src/analytics/thresholds.ts:54`|Menandai rekaman pasca-audit Tahap 2; rekaman lama tanpa field dianggap v1 (`?? 1`) agar kompatibel penuh.|
|`MAX_VALID_SPEED_MS`|`9`|`src/analytics/thresholds.ts:57`|Selaras `DEFAULT_GPX_MAX_SPEED_MS` (`≈ 1:51/km`) untuk menolak lonjakan GPS di FIT maupun GPX.|
|`DRIFT_MAX_WALK_SHARE`|`0.15`|`src/analytics/thresholds.ts:19`|Dipakai ulang pada `racePrediction.ts` agar sesi *run-walk* (`> 15%` jalan) tidak masuk Riegel 5K kontinu.|
|`MIN_VALID_HR_BPM` / `MAX_VALID_HR_BPM`|`35` / `220`|`src/analytics/thresholds.ts:22,25`|Diseragamkan di FIT, GPX, `calcZoneWeightedTrimpV2`, `buildWorkoutSplitAnalysis`, dan `normalizeWorkout`.|
|`MAX_VALID_CADENCE_SPM`|`220`|`src/analytics/thresholds.ts:60`|Diseragamkan di FIT, GPX, dan `normalizeWorkout` (nilai `> 220` diset `null`/dibuang).|
|`PAUSE_GAP_SEC` di GPX|`30` dtk (saat diam)|`src/parsers/core/gpxActivity.ts:364`|Jeda `dt > PAUSE_GAP_SEC && stepSpeed < minMoveSpeedMs` dilewati dari akumulasi lap agar track GPX renggang namun bergerak tetap utuh.|

## Ringkasan Perubahan (`file:baris`)

|#|Area|File:Baris|Ringkasan Patch|
|---|---|---|---|
|1|Prediksi 5K|`src/analytics/racePrediction.ts:7-8,205-296,408-420`|Impor `DRIFT_MAX_WALK_SHARE` & `resolveSessionPattern` (bebas *circular import*); tolak `interval`, `easy_strides`, dan catatan `\bfartlek\b`; *early return* `null` bila `walkShare > 0.15` (agar tidak jatuh ke Prioritas #4); boboti Prioritas #3 memakai `(l.distM ?? 1000) / 1000`.|
|2|`parserVersion` & Hint UI|`src/analytics/thresholds.ts:54`; `src/analytics/types.ts:82`; `src/parsers/core/toDraft.ts:4,49`; `src/db/validate.ts:95-100,136`; `src/components/Analitik.tsx:10-14,94-103,212-216`|Tambah field opsional `parserVersion?: number` di `Workout`, isi `CURRENT_PARSER_VERSION = 2` di `toDraft.ts`, validasi integer positif opsional di `normalizeWorkout`, tampilkan hint 1 baris non-blokir di `Analitik.tsx` bila ada sesi 30 hari dengan `(w.parserVersion ?? 1) < 2`.|
|3|Paritas GPX vs FIT|`src/parsers/core/sensorSanitize.ts:1-130` (baru); `src/parsers/core/fitActivity.ts:1-19,200-206`; `src/parsers/core/gpxActivity.ts:1-34,265-485`; `src/parsers/gpxParser.ts:10,64-70,300-308`|Ekstrak helper sanitasi murni bersama (`sanitizeHrBpm`, `sanitizeSpeedMs`, `resolveSanitizedMaxHr`, `resolveSanitizedMaxCadence`). GPX kini menolak HR luar `35..220`, `maxCadence > 220`, memakai guard jeda `PAUSE_GAP_SEC`, bobot `Δt` pada `laps[]`, *flush* km terakhir parsial (`>= 100 m` / split tunggal) dengan `distM` & `isPartial: true`, serta meneruskan `hrOpts` pada wrapper `analyzeGpxPoints`/`parseGpx`. Akumulasi `hrSum`/`cadSum` ringkasan tetap mulai dari `i = 1` agar tidak mengubah rata-rata GPX eksisting.|
|4|TRIMP V2|`src/analytics/engineV2Workload.ts:3-9,189-242`; `src/components/Riwayat.tsx:644-647`; `src/components/ShareRunModal.tsx:80-83`; `src/components/statistikHelpers.ts:313-315`|Validasi HR `35..220` di `intervalLaps`, `laps`, dan `avgHr`; boboti `laps` memakai `lap.paceSec * ((lap.distM ?? 1000) / 1000)`. Seragamkan tampilan TRIMP di `Riwayat`, `ShareRunModal`, dan `statistikHelpers` memakai `calcZoneWeightedTrimpV2` (selaras 100% dengan `EWMA ACWR`), tetap pertahankan `w.trimp` di DB untuk backward-compat.|
|5|HR Pulih|`src/analytics/sessionPatterns.ts:78-80,669-702`; `src/components/SessionAnalysisTab.tsx:435-456`|Hitung selisih bertanda `wHr - rHr` untuk semua pasangan berurutan `(run, recover)` ber-HR valid (termasuk `wHr <= rHr`); tambah `hrRecoveryPairsUsed`, `hrRecoveryPairsTotal`, `avgHrRecoveryRateBpmPerMin`; format tanda aman (`>0 → −X`, `<0 → +X`, `0 → 0`) & tampilkan `(n/m rep)`.|
|6|Paritas `DetailModal`|`src/components/statistikHelpers.ts:8,469-546`|Format `kmLabel` parsial (`KM 3 (0,30 km)`), hitung `avgPaceSec` berbobot `distM` (mengecualikan ekor `< 500 m` jika `>= 2` lap substansial), dan filter HR blok dengan `35..220`.|
|7|Sanitasi Backup & Upgrade Merge|`src/db/validate.ts:15-35,45-137,313-366`; `src/db/database.ts:15,462-467`|`normalizeWorkout` menyaring `maxCadence > 220` dan HR di luar `35..220` menjadi `null`/`undefined`. Ekspor `mergeWorkoutsDetailed` (`{ fresh, upgraded }`) yang meng-upgrade duplikat bila `(incoming.parserVersion ?? 1) > (existing.parserVersion ?? 1)` sambil menjaga `id`, `linkedScheduleId`, `rpe`, `note`, dan `shoeId`. `restoreBackup('merge')` memakai `bulkAdd(fresh)` + `bulkPut(upgraded)`. Signature `mergeWorkouts` lama tetap dipertahankan.|
|8|Guard Kecepatan GPS FIT|`src/parsers/core/fitActivity.ts:390`|Terapkan `sanitizeSpeedMs(speedMs)` (`<= 0` atau `> 9 m/s` → `null`) sebelum masuk `points[]` dan `deriveStepLengthM`.|
|9|Guard Drift `long_run` & Label Pembanding|`src/analytics/sessionPatterns.ts:936-939,1022-1037`|Teruskan `{ durationSec, walkShare }` ke kedua panggilan `cardiacDrift(...)` di perbandingan `long_run`. Tambahkan sufiks `(workoutType)` pada label `vs ...` saat `prev.workoutType !== current.workoutType`.|
|10|Catatan `movingSec` tanpa `sess[7]`|`src/parsers/core/fitActivity.ts:337-343`|Prioritas `sess[7] ?? sess[8] ?? spanSec` **tidak diubah** sesuai arahan (tanpa fixture nyata). Perlu penanda tambahan hanya bila nanti ditemukan berkas FIT tanpa field `7` (`total_timer_time`) dengan jeda manual panjang.|

## Catatan Penyesuaian Tes Eksisting

- `src/parsers/core/activityParsers.test.ts:365-370`: Diperbarui dari `assert.equal(act.laps.length, 2)` menjadi `3` (`KM 3`, `isPartial: true`, `distM` sekitar `500 m`) karena test menyuplai 26 titik sepanjang `~2.500 m` dan GPX sekarang melakukan *flush* km terakhir parsial `>= 100 m`.

## Unit Test Baru

- `src/analytics/racePrediction.test.ts`: menolak *run-walk* (`walkShare > 0.15`), `easy_strides`, dan `fartlek`; Prioritas #3 menghitung `distM` parsial.
- `src/parsers/gpxParser.test.ts`: sanitasi HR `0`/`245`, `maxCadence > 220`, *flush* km parsial `>= 100 m`, bobot `Δt` lap, `parserVersion === 2`, dan forwarding `hrOpts` (`hrr` vs `hrmax`).
- `src/parsers/fitParser.test.ts`: `speedMs > 9` diset `null` dan `parserVersion === CURRENT_PARSER_VERSION`.
- `src/analytics/sessionPatterns.test.ts`: `avgHrRecoveryBpm` bertanda menyertakan pasangan `wHr <= rHr` + `hrRecoveryPairsUsed`/`Total` + `avgHrRecoveryRateBpmPerMin`; guard drift `long_run`; sufiks `(easy)` lintas `workoutType`.
- `src/db/validate.test.ts`: sanitasi `maxCadence`/`hr` korup & validasi `parserVersion` pada `normalizeWorkout`; `mergeWorkoutsDetailed` meng-upgrade `parserVersion` lebih tinggi sambil menjaga `id`, `linkedScheduleId`, `rpe`, `note`, dan `shoeId`.
- `src/components/statistikHelpers.test.ts`: label km parsial `KM 3 (0,30 km)`, `avgPaceSec` berbobot jarak (ekor `< 500 m` dikecualikan), dan filter HR `> 220`.

## Hasil Verifikasi

- `npx tsc --noEmit`: **PASS (0 error)**
- `npm test`: **PASS (`482/482`, 39 suites, 0 fail, 0 skipped)**
- `npm run build`: **PASS (`built in 10.49s`, `PWA v0.20.5`, precache `30 entries / 3678.21 KiB`, `dist/sw.js` generated)**
