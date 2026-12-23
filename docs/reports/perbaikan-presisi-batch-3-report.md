# Laporan Finalisasi Versi Parser, Audit Lap Tanpa Records & Kalibrasi Elevasi (Batch 3 — LAJU)

**Tanggal:** 23 Desember 2026  
**Baseline Batch 2:** 588 lulus / 0 gagal (49 suite)  
**Hasil Akhir Batch 3:** **592 lulus / 0 gagal (49 suite)**

---

## 1. Kepatuhan Batasan
- **Tidak diubah:** skema Dexie (`src/db/database.ts`), komponen UI (`src/components/`), rumus `src/engine/analytics/workloadV2.ts`, serta tidak menambah field `Workout` baru maupun migrasi skema.
- **Kompatibilitas Node 22 (`--experimental-strip-types`):** seluruh import relatif memakai ekstensi `.ts` dan `import type` untuk tipe.
- **Pure boundary `src/engine/`:** bersih — hanya `import type` dari `src/parsers/core/activityModel.ts`; tidak ada import runtime terlarang (`react`, `src/storage`, `src/db`, `src/plans`, `src/components`, `src/hooks`), `window.`, maupun `localStorage`.
- **Preservasi anotasi pengguna:** `sessionPatternOverride`, `rpe`, `hrZonePct` (pada impor backup), `linkedScheduleId`, `note`, dan `shoeId` tetap terjaga.

---

## 2. Audit Referensi `CURRENT_PARSER_VERSION` & `parserVersion`

| Lokasi | Peran | Tindakan Batch 3 |
|---|---|---|
| `src/engine/thresholds.ts:66` | Definisi `CURRENT_PARSER_VERSION` | Diubah `2` → **`3`** |
| `src/engine/types.ts:87` | Field opsional `parserVersion?: number` | Tidak diubah |
| `src/parsers/core/toDraft.ts:3,46` | Mengisi `parserVersion: CURRENT_PARSER_VERSION` | Otomatis menghasilkan `3` |
| `src/components/Analitik.tsx:14,109` | Menghitung `legacyCount30d` dengan `(w.parserVersion ?? 1) < CURRENT_PARSER_VERSION` | Otomatis mengenali sesi `parserVersion: 2` sebagai historis (tanpa ubah UI) |
| `src/db/validate.ts:132-137,181` | Validasi integer positif `parserVersion` opsional | Tidak diubah (sudah menerima `2` & `3`) |
| `src/db/validate.ts:381,400-414` | `mergeWorkoutsDetailed` upgrade bila `incomingVer > prevVer` & menjaga anotasi pengguna | Tidak diubah (sudah menjaga `id`, `linkedScheduleId`, `sessionPatternOverride`, `rpe`, `note`, `shoeId`) |
| `src/db/database.ts:15,464` | Memanggil `mergeWorkoutsDetailed` saat impor | Tidak diubah |
| `src/parsers/fitParser.test.ts:5,439,465` | Assertion dinamis `CURRENT_PARSER_VERSION` | Otomatis memverifikasi `3` |
| `src/parsers/gpxParser.test.ts:189` | Assertion literal `parserVersion: 2` | Diperbarui ke `CURRENT_PARSER_VERSION` (`3`) |
| `src/db/validate.test.ts:392-394,421,433` | Uji kompatibilitas mundur `parserVersion: 2` & upgrade `1 → 2` | Dipertahankan + ditambah uji `2 → 3` (`id: 10`, `id: 29`) |

**Catatan perilaku re-parse:** Aplikasi tidak melakukan *auto-reparse* palsu terhadap sesi historis `parserVersion: 2` ketika deret titik-per-detik mentah tidak tersedia di IndexedDB. Re-impor berkas `.FIT`/`.GPX` asli pada aktivitas `parserVersion < 3` akan memperbarui metrik lewat `mergeWorkoutsDetailed` ke `parserVersion: 3` tanpa menghapus override manual.

---

## 3. Ringkasan Patch per File

### Kode Produksi
1. **`src/engine/thresholds.ts`**
   - Menaikkan `CURRENT_PARSER_VERSION` dari `2` ke **`3`**.
2. **`src/parsers/core/sensorSanitize.ts`**
   - Menambahkan fungsi murni `sanitizeElevationSeries(eles, segs?)`: menolak spike elevasi tunggal 1-tick (`|val - prev| > 10 m && |val - next| > 10 m && |prev - next| <= 5 m`) per segmen kontigu.
3. **`src/parsers/core/gpxActivity.ts`**
   - Memakai `sanitizeElevationSeries` untuk seluruh perhitungan `eleAnchor`, `elevGainM`, dan `activityPoints[].ele` agar spike 1-tick `+30 m` tidak mencemari elevation gain maupun GAP.
   - Mempertahankan `DEFAULT_ELE_THRESHOLD_M = 3` dan memperbarui komentar dokumentasi sesuai hasil kalibrasi Batch 3.
4. **`src/parsers/gpxParser.ts`**
   - Memperbarui komentar `ELEVATION_GAIN_THRESHOLD_M` agar mencerminkan filter spike 1-tick `sanitizeElevationSeries`.
5. **`src/parsers/core/fitActivity.ts`**
   - Hardening summary `lap` tanpa `records`:
     - Membatasi `lapCadRaws` dengan `<= MAX_VALID_CADENCE_SPM` (`220`).
     - Menjaga `lapDistM = distRaw != null && distRaw > 0 ? distRaw / 100 : 0`.
     - Memvalidasi `lapAvgSpeedMs` dan kecepatan turunan melalui `sanitizeSpeedMs` (menolak spike `> 9 m/s`).
     - Menjaga `paceSec` dalam rentang fisik `[1000 / MAX_VALID_SPEED_MS, 3600]` dtk/km (di luar rentang → `0`, bebas `NaN`/`Infinity`/pace ekstrem saat `distM === 0` atau `durSec === 0`).
     - Tidak memancarkan `avgStepLengthM` sensor mentah tak terverifikasi apabila `effectiveSpeedMs == null && (lapDistM === 0 || durSec === 0)` (mencegah nilai korup `0.31 m` lolos).
   - Fallback `wktStepIndex != null` dengan `intensity` kosong/non-standar (`rawIntensity == null || rawIntensity > 6`):
     - Menambahkan `hasUnknownWktContrast` (hanya bila `!looksAutoDistanceLap`, minimal 3 lap ber-`wktStepIndex` dengan `intensity` tidak dikenal, durasi `>= 10 s`, pace valid, dan `maxUnknownPace >= minUnknownPace * 1.28`).
     - Menjaga workout terstruktur interval tetap terklasifikasi `run`/`recover` → `interval`, sementara pola warmup + 1 main + cooldown atau steady tetap `easy`.
6. **`src/engine/analytics/activityInsightsMetrics.ts`**
   - Memperketat fallback `buildSplits` saat `segments.length === 0`:
     - Menambahkan `sanitizeSplitHr` & `sanitizeSplitCad` (berbasis `thresholds.ts`).
     - Saat `activity.laps` kosong namun `activity.intervalLaps` tersedia (FIT summary murni tanpa `records`), membentuk split hanya dari `intervalLaps` yang memiliki `distanceKm > 0`, `durationSec > 0`, dan `paceSec` finit `> 0`.

### File Tes
- `src/parsers/gpxParser.test.ts` — pembaruan `CURRENT_PARSER_VERSION` (`3`) + uji 4 profil elevasi sintetis & filter spike 1-tick `+30 m`.
- `src/db/validate.test.ts` — uji kompatibilitas backup lama `parserVersion: 2` & upgrade `2 → 3` (`id: 10` `"race_test"`, `id: 29` `"interval"`).
- `src/parsers/fitParser.test.ts` — uji FIT lap tanpa `records` (summary murni, campuran, korup `dist=0`/`dur=0`/`step=0.31`/`speed=15 m/s`/`HR=0,245`/`cad=250`) selaras dengan `buildSplits`, serta uji fallback `wktStepIndex` untuk interval vs warmup+main+cooldown.

---

## 4. Matriks Uji Kalibrasi Elevasi (`eleThresholdM`)

Nilai terpilih: **`DEFAULT_ELE_THRESHOLD_M = 3` m** + filter spike 1-tick **`sanitizeElevationSeries`**.

| Profil Sintetis | True Gain | `1 m` | `2 m` | `2.5 m` | **`3 m` (sebelum)** | **`3 m` (sesudah)** | `4 m` | `5 m` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1a. Datar + jitter `±0.6–1.5 m` | 0 m | 122 | 0 | 0 | 0 | **0** | 0 | 0 |
| 1b. Datar sinus `±1.5 m` | 0 m | 30 | 0 | 0 | 0 | **0** | 0 | 0 |
| 1c. Datar bolak-balik ekstrem `±1.5 m` (p2p 3.0 m) | 0 m | 177 | 177 | 177 | 177 | **177** | 0 | 0 |
| 2a. Overpass `3× +3 m` bersih | 9 m | 7 | 7 | 9 | 9 | **9** | 0 | 0 |
| 2b. Overpass `3× +4 m` bersih | 12 m | 11 | 12 | 8 | 10 | **10** | 12 | 0 |
| 2c. Overpass `3× +4 m` + jitter `±0.6 m` | 12 m | 12 | 12 | 9 | 10 | **10** | 13 | 0 |
| 3. Berbukit kontinu `+50 m` + riak `±0.8 m` | 50 m | 67 | 49 | 49 | 49 | **49** | 47 | 48 |
| 4. Spike 1-tick `+30 m` | 0 m | 30 | 30 | 30 | **30** | **0** | 30 | 30 |

**Trade-off:** Ambang `4 m` memotong seluruh overpass `+3 m` menjadi `0 m`, sedangkan `2 m` terlalu sensitif bila noise mendekati `±1 m`. Oleh karena itu `3 m` dipertahankan sebagai titik kompromi terbaik, dan *phantom gain* dari spike 1-tick `+30 m` berhasil dinolkan sepenuhnya lewat `sanitizeElevationSeries` tanpa mengubah sensitivitas tanjakan nyata. Sisa keterbatasan adalah osilasi bolak-balik ekstrem tepat `±1.5 m` (p2p `3.0 m`) tiap tick yang secara fisik tidak lazim pada rekaman GPS/barometrik nyata.

---

## 5. Hasil Tes Regresi & Verifikasi Akhir

| Pengujian | Status |
|---|---|
| `parserVersion: 3` hasil parse FIT/GPX baru | Lulus |
| Kompatibilitas backup `parserVersion: 2` & upgrade `2 → 3` (`id: 10`, `id: 29`) | Lulus |
| FIT `lap` tanpa `records` (summary murni, campuran, korup `dist=0`/`dur=0`/`step=0.31`) + paritas `buildSplits` | Lulus |
| Fallback `wktStepIndex` dengan `intensity` kosong/non-standar (`255/9`) — interval vs warmup+main+cooldown | Lulus |
| Kalibrasi `eleThresholdM = 3` (4 profil sintetis incl. spike `+30 m` → `0 m`) | Lulus |
| Paritas `id: 30` (`distanceM = 2021.75`, tail `< 100 m` tidak menjadi split parsial ke-3) | Lulus |
| `npm test` | **Lulus — 592/592 tes (49 suite, 0 gagal, 9,30 s)** |
| `npm run typecheck` | **Lulus** |
| `npm run build` | **Lulus** (`vite build` 10,88 s; `index-DlTCKlLj.js` 1.421,72 kB; `PWA v0.20.5`, precache 34 entri / 3.900,33 KiB) |
| Pure boundary `src/engine/` | **Lulus** |
| `compile_applet` & `lint_applet` | Dijalankan bersama sebagai verifikasi akhir |

---

## 6. Sisa Item Opsional (Di Luar Cakupan Batch 3)
1. **Validasi lapangan GPX berbukit:** bandingkan `DEFAULT_ELE_THRESHOLD_M = 3` terhadap `total_ascent` perangkat nyata pada >= 5 rute berbukit bila data tersedia.
2. **Pengayaan field `Workout` baru & migrasi skema Dexie:** flag kualitas sensor per-sesi, indikator UI *legacy v2* yang bisa ditindaklanjuti, atau penyimpanan ringkasan sumber elevasi bila suatu saat dibutuhkan (sengaja ditunda agar Batch 3 tetap bebas migrasi).
3. **Batas record timestamp tumpang-tindih (`lapPts`):** saat ini `p.tMs >= lapStartMs && p.tMs < lapEndMs` (kecuali lap terakhir `<= lapEndMs`) sesuai perilaku historis; audit lebih lanjut diperlukan jika ditemui perangkat yang selalu menaruh record akhir lap tepat di `lapStartMs` lap berikutnya.
