# Laporan Perbaikan — Waktu `.FIT` Tertukar & Fase "Lari" Palsu pada Sesi Jalan Kaki

Seluruh perbaikan dikerjakan dengan pendekatan **TDD** (menulis tes yang gagal lebih dulu), **diff minimal**, tanpa mengubah skema Dexie, tanpa menambah store/entitas baru, dan tanpa mengubah nilai `PREDICTION_RIEGEL_EXPONENT` (`1.09`), `RUN_MIN_SPEED_MS` (`1.8`), maupun `RUN_MIN_CADENCE_SPM` (`135`).

---

## 1. Perubahan per Bug & Tes yang Ditambahkan

### Bug 1 — Field waktu `session` `.FIT` tertukar (HIGH)
- **Akar masalah:** Pada `session` message (global `18`) profil FIT, field `7` adalah `total_elapsed_time` dan field `8` adalah `total_timer_time`. Kode sebelumnya membaca keduanya terbalik.
- **File yang diubah:**
  - `src/parsers/core/fitActivity.ts:236-238` — Menukar pembacaan menjadi `rawElapsed = num(sess, 7)` dan `rawTimer = num(sess, 8)`, serta memperbarui komentar. Logika `movingSec = timerSec ?? elapsedSecRaw ?? spanSec` dan `elapsedSec = elapsedSecRaw ?? movingSec` tetap dipertahankan sehingga guard log korup (`durationSec <= elapsedSec`) di `src/plans/raceCheckpoints.ts:98` tetap berlaku tanpa menyembunyikan data korup.
- **Pemakai lain:** `parseFitLegacy` sudah tidak ada di `src/parsers/fitParser.ts` (seluruhnya sudah memakai `fitToActivity` + `toDraft`). Message `lap` (global `19`) di `src/parsers/core/fitActivity.ts:400-401` sudah memakai urutan yang benar (`8 = timer`, `7 = elapsed`).
- **Tes yang ditambahkan:**
  - `src/parsers/fitParser.test.ts:457-482` — `FIT: profil session field 7=total_elapsed_time (730274 ms) dan field 8=total_timer_time (535263 ms)`
    - Gagal sebelum perbaikan (`movingSec=730.274`).
    - Lulus sesudah perbaikan (`movingSec ≈ 535.263`, `elapsedSec ≈ 730.274`, `durationSec = 535`, `elapsedSec = 730`, `avgPaceSecPerKm ≈ 696.6` → `11:36/km` untuk `768,4 m`, dan `durationSec <= elapsedSec`).
- **Penanganan data lama:**
  - Aplikasi **tidak menyimpan berkas `.FIT`/`.GPX` asli** di IndexedDB/Dexie maupun `localStorage` (hanya objek `Workout` hasil parsing yang disimpan; `file.arrayBuffer()` hanya dibaca sesaat di `QuickLog.tsx:246` dan `ScheduleSessionModal.tsx:503`).
  - Sesuai instruksi, **tidak ada migrasi diam-diam** dan **tidak ada tombol palsu** yang ditambahkan. Data workout lama dibiarkan tidak berubah; jika pengguna ingin memperbaiki sesi lama, pengguna dapat mengimpor ulang berkas `.FIT` aslinya secara manual.

### Bug 2 — Fase "Lari" palsu pada sesi jalan kaki (MEDIUM)
- **Akar masalah:** Lonjakan kecepatan/kadens singkat (~18 dtk) sudah cukup membentuk fase "Lari" lengkap dengan pace, kadens, HR, dan EF Lari pada sesi jalan.
- **File yang diubah:**
  - `src/analytics/thresholds.ts:53-54` — Menambahkan konstanta `export const MIN_RUN_PHASE_SEC = 60;`.
  - `src/analytics/activityAnalysis.ts:8` — Mengimpor `MIN_RUN_PHASE_SEC`.
  - `src/analytics/activityAnalysis.ts:234-253` — Bila `runSec > 0 && runSec < MIN_RUN_PHASE_SEC`, seluruh akumulasi segmen lari (`runSec`, `runDistM`, bobot kadens, panjang langkah, dan HR) digabungkan kembali ke fase jalan (`walk*`), seluruh akumulasi `run*` dikosongkan sehingga metrik turunan (`runPaceSecPerKm`, `runAvgCadence`, `runAvgStepLengthM`, `runAvgHr`, `runEfficiencyFactor`) menjadi `null`/`undefined`, dan `walkCount` direset ke `0`.
  - `src/components/SessionAnalysisTab.tsx:262-263` — Memindahkan `isWalkWorkout = w.workoutType === 'walk'` ke atas dan menyembunyikan kartu `Lari vs Jalan` (termasuk `walkCount` / "jeda jalan" dan baris `Lari`) ketika `isWalkWorkout === true`.
  - `src/components/SessionAnalysisTab.tsx:277` — Menyembunyikan subteks `Lari X:XX/km` pada kartu **Pace & Split** untuk `workoutType === 'walk'`.
  - `src/components/SessionAnalysisTab.tsx:284` — Menyembunyikan subteks `EF Lari ...` pada kartu **Efisiensi (EF)** untuk `workoutType === 'walk'`.
- **Tes yang ditambahkan:**
  - `src/parsers/core/activityParsers.test.ts:571-615` — `Bug 2: sesi jalan 8 menit (5 km/jam) dengan 10 titik cepat singkat (< 60 dtk) → runSec=0 & metrik lari null`
    - Gagal sebelum perbaikan (`actual: 20 !== expected: 0`).
    - Lulus sesudah perbaikan (`runSec = 0`, `runPaceSecPerKm = null`, `runAvgCadence`/`runAvgStepLengthM`/`runAvgHr`/`runEfficiencyFactor = undefined`, `walkCount = 0`, `walkSec = 480`).
  - `src/parsers/core/activityParsers.test.ts:617-660` — `Bug 2 (sebaliknya): sesi run-walk dengan fase lari ≥ 60 dtk tetap menghasilkan metrik lari`
    - Lulus (`runSec = 90`, `walkSec = 30`, `walkCount = 1`, metrik lari terisi).

### Bug 3 — Gap/jeda dihitung sebagai waktu bergerak (MEDIUM)
- **Status kode:** Guard `dt > PAUSE_GAP_SEC` (`30` dtk, dari `src/analytics/activityInsightsTypes.ts:6`) **sudah ada** di `src/analytics/activityAnalysis.ts:154`, sehingga interval `dt > 30` dtk sudah dilewati (tidak masuk ke `movingSec`, `runSec`/`walkSec`, `totalDistM`, maupun bobot kadens/HR/langkah). Tidak ada perubahan logika duplikat yang diperlukan di `activityAnalysis.ts`.
- **Tes yang ditambahkan:**
  - `src/parsers/core/activityParsers.test.ts:662-712` — `Bug 3: gap 195 dtk di tengah sesi jalan tidak masuk walkSec/runSec dan tidak mengubah kadens rata-rata`
    - Lulus (`walkSec + runSec` dengan gap `195` dtk tidak melebihi `120` dtk tanpa gap, `walkAvgCadence` identik, `runSec = 0`).

---

## 2. Daftar Tes Lama yang Disesuaikan & Alasannya

1. **`src/parsers/fitParser.test.ts:57,60,82`** — `buildFitWithSessionExtra` & tes `'FIT: memakai total_timer_time (field 8) bila ada, fallback ke total_elapsed_time (field 7)'`
   - **Alasan:** Fixture lama menaruh `elapsed` (`420_000`) di field `8` dan `timer` (`timerSec * 1000`) di field `7` (terbalik dari profil FIT). Sebelum disesuaikan, tes ini gagal dengan `420 !== 300`.
2. **`src/parsers/fitParser.test.ts:126`** — Komentar definisi `session`
   - **Alasan:** Komentar sebelumnya tertulis `timer(7), elapsed(8)` padahal keduanya bernilai sama (`780_000`). Diperbarui menjadi `elapsed(7), timer(8)` agar akurat.
3. **`src/parsers/fitParser.test.ts:341-354`** — `'FIT: file bersatuan spm dengan titik jalan 118 spm tidak digandakan menjadi 236 spm'`
   - **Alasan:** Fixture lama memakai `dt = 5` dtk untuk 5 interval lari (`25` dtk < `MIN_RUN_PHASE_SEC = 60` dtk). Setelah Bug 2 diperbaiki, fase lari `25` dtk digabungkan ke jalan sehingga `walkAvgCadence` berubah dari `117` menjadi `151`. Interval diubah menjadi `dt = 15` dtk (5 × 15 = `75` dtk ≥ `60` dtk, jarak & `session` field `8` diskalakan proporsional) agar tujuan asli tes (memeriksa satuan `spm` vs `rpm_per_foot`) tetap teruji akurat.
4. **`src/parsers/core/activityParsers.test.ts:63-71`** — `'mendukung big-endian (arch = 1) dan beberapa local message types dalam satu berkas'`
   - **Alasan:** Fixture lama menaruh `300_000` di field `7` (dianggap `timer`) dan `320_000` di field `8` (dianggap `elapsed`). Dibalik menjadi field `7 = 320_000` (`total_elapsed_time`) dan field `8 = 300_000` (`total_timer_time`) agar sesuai spesifikasi FIT.

---

## 3. Hasil Verifikasi (Tes, `tsc`, dan Build)

| Perintah | Hasil | Detail |
|---|---|---|
| `node --experimental-strip-types --test "src/**/*.test.ts"` | **PASS** | `541` pass, `0` fail, `0` skipped, `42` suites (seluruh tes termasuk tes `dexie` ikut lulus karena `dexie` terpasang di lingkungan ini) |
| `npx tsc --noEmit` | **PASS** | Exit code `0`, tidak ada error tipe |
| `npm run build` | **PASS** | `Build succeeded - the applet is compiled` |

### Verifikasi fase merah (TDD sebelum perbaikan)
- `Bug 1` (`src/parsers/fitParser.test.ts:457`): gagal — `movingSec=730.274` (seharusnya `≈ 535.263`).
- `Bug 2` (`src/parsers/core/activityParsers.test.ts:571`): gagal — `actual: 20 !== expected: 0` (seharusnya `runSec = 0`).
- `Bug 3` (`src/parsers/core/activityParsers.test.ts:662`): lulus sejak awal karena `activityAnalysis.ts:154` sudah melewati `dt > PAUSE_GAP_SEC`.

---

## 4. Temuan Baru (Tidak Diperbaiki)

1. **`src/parsers/core/fitActivity.ts:318-328` (perhitungan `laps[]` per km pada FIT):** Guard jeda lap memakai `dt > FIT_LAP_PAUSE_MIN_DT_SEC (10) && (dM - prevD) / dt < FIT_LAP_PAUSE_MAX_SPEED_MS (0.5)`. Jika ada gap `195` dtk tetapi jarak bertambah ≥ `97,5 m`, gap tersebut tidak dianggap jeda sehingga ikut menambah `movingLapSec`. Selain itu, `hrSum`/`hrN` pada baris `325-328` tetap dijumlahkan meskipun `isPause === true`.
2. **`src/parsers/core/fitActivity.ts:308`:** Setiap `ActivityPoint` dari FIT masih diberi `seg: 0` secara statis (tidak menaikkan nomor segmen ketika terjadi jeda panjang atau event timer stop/start).
3. **`src/parsers/core/fitActivity.ts:256-259`:** Saat `sess[18]` (`avg_cadence`) tidak tersedia, fallback `avgCadenceSpm` memakai rata-rata tidak berbobot waktu (`mean(cads)`).
4. **`src/analytics/activityAnalysis.ts:148-151`:** Nilai `b.hr` tetap dimasukkan ke `validHrSeries` sebelum pengecekan `dt > PAUSE_GAP_SEC` di baris `154`, sehingga HR saat titik pasca-jeda masih memengaruhi `sanitizeHrPeak` (meski tidak memengaruhi HR rata-rata berbobot waktu maupun zona HR).
5. **`src/analytics/sessionAnalysis.ts:1055-1105`:** Untuk workout lama bertipe `walk` yang sudah terlanjur menyimpan `runPaceSecPerKm` / `runEfficiencyFactor` di Dexie, `analyzeWorkoutSession` masih meneruskan nilai tersebut ke objek `metrics` (saat ini sudah disembunyikan di `SessionAnalysisTab.tsx`, tetapi tetap ada pada output analitik mentah).
6. **Fixture tes lama yang hanya menyetel field `7` tunggal:** `src/parsers/fitParser.test.ts` (baris `182`, `222`, `253`, `286`, `316`, `380`, `415`, `443`) dan `src/parsers/core/activityParsers.test.ts` (baris `116`, `222`, `448`, `522`) hanya mendefinisikan field `7` (kini `total_elapsed_time`). Semuanya masih lulus melalui fallback `movingSec = timerSec ?? elapsedSecRaw ?? spanSec`, tetapi sebaiknya secara bertahap menggunakan field `8` (`total_timer_time`) agar fixture mencerminkan berkas FIT nyata.
7. **Tidak ada penyimpanan berkas `.FIT` asli:** Skema Dexie saat ini tidak menyimpan blob/buffer berkas `.FIT` sumber, sehingga fitur hitung ulang otomatis dari berkas asli tidak dimungkinkan untuk data historis tanpa penambahan skema/penyimpanan baru.
