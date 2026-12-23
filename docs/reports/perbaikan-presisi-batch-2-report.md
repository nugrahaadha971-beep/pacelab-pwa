# Laporan Perbaikan Presisi Parser FIT/GPX & Analitik (Batch 2 — LAJU)

**Tanggal:** 22 Desember 2026  
**Baseline Batch 1:** 580 lulus / 0 gagal (49 suite)  
**Hasil Akhir Batch 2:** **588 lulus / 0 gagal (49 suite)**

---

## 1. Ringkasan Kepatuhan Batasan
- **Tidak diubah:** skema Dexie (`src/db/database.ts`), komponen UI (`src/components/`), rumus `src/engine/analytics/workloadV2.ts`, serta aturan Batch 1 / preservasi `sessionPatternOverride` saat re-impor `.FIT`.
- **Kompatibilitas Node 22 (`--experimental-strip-types`):** seluruh import relatif memakai ekstensi `.ts` dan `import type` untuk tipe.
- **Pure boundary `src/engine/`:** bersih — tidak ada import runtime dari `react`, `src/storage`, `src/db`, `src/plans`, `src/components`, `src/hooks`, maupun `src/parsers` (hanya `import type` dari `activityModel.ts`), serta tidak memakai `window.` atau `localStorage`.

---

## 2. Ringkasan Patch per File

### Kode Produksi
1. **`src/parsers/core/sensorSanitize.ts`**
   - Menambahkan konstanta fisik: `MIN_VALID_CADENCE_SPM = 40`, `MIN_STEP_LENGTH_M = 0.3`, `MAX_STEP_LENGTH_M = 2.8`.
   - Menambahkan helper sanitasi & validasi silang:
     - `sanitizeCadenceSpm`, `maxPlausibleStepLengthM(speedMs)`, `minPlausibleStepLengthM(speedMs)`, `isPlausibleStepLengthM`, `derivePlausibleStepLengthM`, `reconcileStepLengthM`.
     - `detectCadenceUnitWithStride`: memeriksa `refCad >= 120`, `summaryCad >= 120`, `refCad < 75`, keberadaan sampel valid `>= 120 && <= MAX_VALID_CADENCE_SPM`, batas panjang langkah fisik, dan konteks `sportKind` (`walking` vs `running`) agar kadens jalan/run-walk `100–119 spm` tidak digandakan keliru.
     - `sanitizeHrSeries`: membuang HR di luar `[35, 220]`, lonjakan 1-tick `> 30 bpm` di antara tetangga stabil (`<= 12 bpm`), dan lompatan `> 35 bpm` dari median ±3 tetangga tanpa dukungan `>= 2` tetangga dekat (sehingga penurunan pemulihan nyata 2-tick tetap terjaga).
     - `sanitizeCadenceSeries`: membuang lonjakan kadens terisolasi 1–2 tick `> 30 spm` di atas median ±3 tetangga tanpa dukungan `>= 2` tetangga dekat (menangani kasus spike plateau 2-tick `176 spm` pada sesi `id: 32`).
     - `isSupportedPeak`: memperkuat `resolveSanitizedMaxCadence` dan `resolveSanitizedMaxHr` agar spike 1–2 tick jauh di atas `pRef` ditolak sementara puncak nyata (`>= 3` tick berdekatan) dipertahankan.

2. **`src/parsers/core/fitActivity.ts`**
   - Konstanta baru: `FULL_LAP_MIN_DIST_M = 990`, `MICRO_LAP_MAX_SEC = 15`, `MICRO_LAP_MAX_DIST_M = 10`, `SUMMARY_CAD_DROP_DIFF_SPM = 10`, `SUMMARY_CAD_SPIKE_DIFF_SPM = 25`.
   - `normalizeStepLengthM(raw, speedMs?, cadSpm?)`: memvalidasi silang panjang langkah terhadap batas fisik (`isPlausibleStepLengthM`) dan nilai turunan `speed/(cad/60)` (`absErr <= 0.12 || relErr <= 0.25`); mengembalikan `null` jika kontradiktif.
   - Menggunakan `detectCadenceUnitWithStride`, `sanitizeHrSeries`, dan `sanitizeCadenceSeries` pada array record.
   - Pembobotan `avgHr` sesi & km-split `laps` memakai `dt` non-pause (termasuk record valid pertama dengan `dt` awal saat fallback).
   - `isPartial` pada km-split hanya bernilai `true` jika `remDistM < 990` (sehingga `998.2 m` tidak ditandai parsial, sedangkan `970 m` tetap parsial). Sisa `< 100 m` (mis. `~19.6 m` pada `2.02175 km`) tetap diabaikan untuk paritas noise GPS dengan GPX & `buildSplits`.
   - `chooseConsistentCadence(summaryCad, movingPtCad)` untuk sesi & `intervalLaps`: memprioritaskan kadens titik gerak berbobot `dt` bila summary hilang atau terdistorsi (`movingPtCad - summaryCad >= 10` atau `summaryCad - movingPtCad >= 25`).
   - `intervalLaps`: menyaring micro-lap cooldown (`durSec <= 15 && lapDistM <= 10`) sambil mempertahankan stride nyata (`15 s / 70 m`), batas `lapPts` non-overlap (`< lapEndMs` kecuali lap terakhir `<= lapEndMs`), bobot `dt` non-pause untuk HR/kadens/step, dan fallback intensitas `wktStepIndex != null` dari `'run'` menjadi `'lap'`.
   - Prioritas `avgStepLengthM` (sesi & `intervalLaps`): sensor terverifikasi (`reconcileStepLengthM`) → `validPtStep` dari titik gerak → `deriveStepLengthM` dari kecepatan efektif & kadens, agar nilai tidak terdistorsi oleh kecepatan summary yang terencerkan jeda.

3. **`src/parsers/core/gpxActivity.ts`**
   - Membaca seluruh blok `<trk>` pada `parseGpxXmlPoints` (sebelumnya hanya `<trk>` pertama).
   - Menggunakan `detectCadenceUnitWithStride`, `sanitizeHrSeries`, `derivePlausibleStepLengthM`, dan `FULL_LAP_MIN_DIST_M = 990`.
   - Mengecualikan `stepD` pada segmen `isPauseGap` dari `distM` demi paritas sesi/lap.
   - Membobot `avgHr`, `avgCadenceSpm`, dan `avgStepLengthM` sesi berdasarkan `dt` pada segmen valid non-pause/non-gap.

4. **`src/parsers/detectActivityCategory.ts`**
   - Menurunkan `RUN_WALK_MIN_PACE_SEC` dari `570` (`09:30/km`) menjadi `510` (`08:30/km`) dan menyelaraskan teks banner (`08:30–12:00/km`).
   - Menambahkan `hasStructuredIntervalLaps(intervalLaps)` (`>= 2` lap `run` `>= 15 s`, `>= 1` lap `recover` `>= 10 s`, rata-rata pace recovery `>= 1.15×` rata-rata pace kerja jika keduanya tersedia) sehingga interval terstruktur merekomendasikan `'interval'`, bukan `'easy'`.

5. **`src/engine/analytics/activityAnalysis.ts`**
   - Menambahkan parameter opsional `movingSec?: number` pada objek `activity`.
   - Menjaga validitas `stepM` dengan batas plausibilitas berbasis kecepatan (`Number.isFinite`).
   - Menerapkan batas proporsional `finalRunSec + finalWalkSec <= Math.round(activity.movingSec)` saat `activity.movingSec > 0` (dengan tetap menjaga fase tunggal `0`).

6. **`src/engine/analytics/activityInsights.ts` & `src/engine/analytics/activityInsightsMetrics.ts`**
   - Menambahkan fungsi murni `sanitizeInsightHr` dan `sanitizeInsightCad` (memakai konstanta dari `../thresholds.ts`) saat pembentukan segmen, serta guard `Number.isFinite` / `>= 0` pada loop smoothing `±4 s`.
   - Memperbaiki fallback `buildSplits` (saat `segments.length === 0`) agar menghormati `l.distM`, menghitung `durationSec = Math.round(l.paceSec * distM / 1000)`, mempertahankan `l.avgCadence`, dan menjaga `pushSplit` dari nilai non-finite.

7. **`src/db/validate.ts`**
   - Penambahan minimal invariansi proporsional `runSec + walkSec <= durationSec`: penskalaan `rawRunSec` / `rawWalkSec` dilakukan **sebelum** clamping per field (menjaga rasio, mis. `2000:1800 -> 789:711`, `646:867 -> 640:859` untuk `durationSec = 1499`). Seluruh aturan Batch 1 lainnya tetap utuh.

### File Tes yang Diubah / Ditambah
- `src/parsers/fitParser.test.ts`
- `src/parsers/detectActivityCategory.test.ts`
- `src/parsers/core/activityParsers.test.ts`
- `src/db/validate.test.ts`
- `src/analytics/activityInsights.test.ts`

---

## 3. Hasil Tes Regresi (Backup 22 Des 2026 & Kasus Tambahan)

| Kasus / Skenario | File Tes | Hasil |
|---|---|---|
| **Kasus A (`id: 17`)** — `durationSec = 1499`, `runSec = 646`, `walkSec = 867` diskalakan proporsional menjadi `640 + 859 = 1499` (`toDraft` & `normalizeWorkout`) | `activityParsers.test.ts:714`, `validate.test.ts:491` | Lulus |
| **Kasus B (`id: 18`, `id: 8` lap 1, `id: 9` lap 6)** — `0.31 m` → `0.73 m`, `1.21 m` → `0.70 m`, `1.35 m` → `undefined` (ditolak karena kontradiktif) | `fitParser.test.ts:495` | Lulus |
| **Kasus C (`id: 13`, `25`, `31`, `32`)** — koreksi `avgCadence` summary/intervalLap tercemar `0` ke titik gerak (`106/113/111/120 spm`) serta penolakan spike plateau 2-tick `176 spm` pada `id: 32` | `fitParser.test.ts:524` | Lulus |
| **Micro-lap cooldown (`id: 2`)** — 6 micro-lap `1–13 s / 0–7 m` disaring, stride nyata `15 s / 70 m` dipertahankan | `fitParser.test.ts:583` | Lulus |
| **Split penuh `998.2 m` (`id: 11`)** — tidak ditandai `isPartial: true` | `fitParser.test.ts:627` | Lulus |
| **Tail GPS `< 100 m` (`id: 30`)** — `distanceM = 2021.75`, sisa `~19.6 m` sengaja tidak dijadikan split parsial ke-3 untuk paritas filter noise GPS | `fitParser.test.ts:631` | Lulus |
| **5K `9:00/km` run-walk vs easy murni** — `walkRatio >= 25%` terdeteksi `run_walk`; easy murni `9:00/km` tetap `run` / `easy` | `detectActivityCategory.test.ts:167` | Lulus |
| **Interval terstruktur (`id: 23/24/27`)** — rekomendasi otomatis menjadi `'interval'` | `detectActivityCategory.test.ts:204` | Lulus |
| **GPX multi-`<trk>`** — membaca semua `<trk>`, menjaga kadens jalan `108 spm` tanpa digandakan, dan konsisten `distM` saat pause gap | `activityParsers.test.ts:753` | Lulus |
| **Fallback `buildSplits` parsial & sanitasi** — lap parsial `500 m / 200 s / 168 spm` + HR `0`/`250` & kadens `260` bebas `NaN`/`Infinity` | `activityInsights.test.ts` (test 31) | Lulus |

### Catatan Perubahan Ekspektasi Uji
- **`src/db/validate.test.ts:478-479`:** ekspektasi `extreme.runSec` / `extreme.walkSec` diperbarui dari `1500 / 1500` menjadi `789 / 711` (jumlah tetap `1500`) mengikuti invariansi penskalaan proporsional sebelum clamping (`2000:1800 -> 789:711`).

---

## 4. Status Verifikasi Akhir
- `npm test`: **Lulus** — `# tests 588`, `# suites 49`, `# pass 588`, `# fail 0` (9,56 s).
- `npm run typecheck`: **Lulus** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`).
- `npm run build`: **Lulus** (`vite build` 10,90 s; `index-DW42_DAx.js` 1.420,32 kB / gzip 321,87 kB; `PWA v0.20.5`, precache 34 entri / 3.898,95 KiB).
- Pure boundary `src/engine/`: **Lulus** (tidak ada import runtime terlarang).
- `compile_applet` & `lint_applet`: **Lulus**.

---

## 5. Sisa Risiko & Item Lanjutan (Batch 3)
1. **Re-parse data historis backup 22 Des 2026:** `CURRENT_PARSER_VERSION` masih bernilai `2` (`src/engine/thresholds.ts:66`). Aktivitas yang sudah tersimpan dari parser lama tidak otomatis ter-reparse tanpa kenaikan versi parser atau impor ulang berkas FIT/GPX.
2. **Trailing `< 100 m` pada `laps[]` (`id: 30`):** sengaja tidak dibuat split parsial agar tidak menimbulkan pace ekstrem akibat noise GPS; `distanceM` sesi tetap presisi penuh (`2021.75 m`).
3. **Kalibrasi `eleThresholdM` pada rute berbukit:** default threshold elevasi GPX masih perlu uji lapangan pada variasi kontur/noise barometrik yang lebih luas.
4. **Workout dengan `lap` tanpa `records`:** perlu audit/validasi tambahan saat FIT hanya memuat summary lap tanpa deret record detik-per-detik (mis. beberapa mode indoor/manual lap).
5. **Pengayaan field `Workout` baru (Batch 3):** penambahan metadata presisi/flag kualitas sensor baru (bila dibutuhkan UI atau migrasi skema Dexie) sengaja ditunda ke Batch 3 agar Batch 2 tetap bebas migrasi skema.
