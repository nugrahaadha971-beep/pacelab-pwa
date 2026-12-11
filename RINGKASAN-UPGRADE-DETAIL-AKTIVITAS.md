# Ringkasan Upgrade Modal Detail Aktivitas & Parser FIT (LAJU)

Dokumen ini merangkum pembaruan pada ekstraksi data `.fit`/`.gpx`, perhitungan metrik lari aktif & biomekanik, perbaikan bug zona HR serta grafik pace, dan peningkatan tampilan modal **Detail Aktivitas** tanpa memutus kompatibilitas skema Dexie.js (`version(3)`).

---

## 1. Ekstraksi Parser `.fit` / `.gpx` & Metrik Lari Aktif

- **Model Data & Validasi (`src/analytics/types.ts`, `src/parsers/core/activityModel.ts`, `src/db/validate.ts`):**
  - Memperluas `LapSplit` dengan `avgCadence` dan `avgStepLengthM` opsional.
  - Menambahkan tipe `IntervalLap` (`lap`, `durationSec`, `distanceKm`, `paceSec`, `avgHr`, `avgCadence`, `avgStepLengthM`, `calories`).
  - Menambahkan field opsional backward-compatible pada `Workout`: `calories`, `maxCadence`, `avgStepLengthM`, `runAvgCadence`, `runAvgStepLengthM`, `runAvgHr`, `runEfficiencyFactor`, `walkPaceSecPerKm`, `walkAvgHr`, dan `intervalLaps`.
  - Memperbarui `normalizeWorkout` di `src/db/validate.ts` agar semua field baru tervalidasi aman saat ekspor/impor cadangan tanpa membuang rekor lama.

- **Parser FIT (`src/parsers/core/fitActivity.ts`) & GPX (`src/parsers/core/gpxActivity.ts`):**
  - Mengekstrak `total_calories` (session field `11`), `max_cadence` (field `19` dengan normalisasi spm), `avg_step_length` (field `142`/`134`), serta `step_length` per titik record (field `85`, normalisasi skala FIT `0.1 mm`/`mm`/`cm` ke meter dalam rentang `0.3–2.8 m`) atau fallback deterministik `speed / (cadence / 60)`.
  - Mengekstrak pesan FIT `lap` (`globalMsgNum === 19`: `total_elapsed_time`, `total_timer_time`, `total_distance`, `total_calories`, `avg_speed`, `avg_heart_rate`, `avg_cadence`, `avg_step_length`, beserta fallback agregasi dari rentang waktu titik record) menjadi `intervalLaps`.
  - Mengisi `avgCadence` dan `avgStepLengthM` pada tiap split per kilometer (`laps`).

- **Metrik Lari Aktif (`src/analytics/activityAnalysis.ts`, `src/parsers/core/toDraft.ts`):**
  - Segmen lari aktif dideteksi ketika `speed >= 1.8 m/s` atau `cadence >= 135 spm`.
  - Menghitung rata-rata tertimbang waktu untuk `runAvgCadence` (spm), `maxCadence` (spm), `runAvgStepLengthM` (m), `runAvgHr` (bpm), `runEfficiencyFactor` (`kecepatan lari m/menit ÷ runAvgHr`), serta `walkPaceSecPerKm` dan `walkAvgHr`.

---

## 2. Perbaikan Bug Zona HR, Sumbu Pace & Cardiac Drift

- **Target Zona HR Dinamis (`src/analytics/sessionAnalysis.ts`, `src/components/Riwayat.tsx`):**
  - Menghapus label/ambang statis (`71–82% HR maks` / `138–151 bpm`) dari evaluasi sesi.
  - Evaluasi kini membaca konfigurasi metode HR pada profil aktif (`%HRR` Karvonen maupun `%HRmaks`) serta menyambungkan `CustomProgram` aktif, `PlanMode`, dan `mafAdjustment` di `buildAnalysisContext` (`Riwayat.tsx`), sehingga banner status, gauge `HR vs Zona Target`, band zona grafik, dan saran tindak lanjut selaras dengan pengaturan profil (mis. Z2 `140–154 bpm` pada Karvonen).

- **Perbaikan Format & Margin Sumbu Y Pace (`>= 10:00/km`) (`src/plans/pace.ts`, `src/components/SessionAnalysisTab.tsx`, `src/components/PaceHrChartCard.tsx`, `src/components/Analitik.tsx`):**
  - Menambah margin kiri grafik (`left: 4`) dan memperlebar `YAxis` pace (`width={46}` / `width={48}`) serta menggunakan `fmtPaceSafe` (`Math.floor(s / 60):String(s % 60).padStart(2, '0')`) agar digit ratusan menit pada pace `10:00` / `10:20` tidak lagi terpotong menjadi `0:00` / `0:20`.

- **Alasan Cardiac Drift Jelas (`src/analytics/sessionAnalysis.ts`, `src/components/SessionAnalysisTab.tsx`):**
  - Saat `driftPct == null`, sistem menghasilkan `driftReason` yang ringkas (mis. `"Butuh durasi kontinu ≥ 30 mnt"`, `"Sesi interval tidak memakai drift aerobik"`, `"Sesi kombinasi lari-jalan"`, atau `"Butuh min. 4 km dengan data HR"`) dan menampilkannya baik di kartu metrik maupun di daftar checklist (`c.detail`).

---

## 3. Pembaruan UI Modal Detail Aktivitas

- **Banner Evaluasi Target:** Menampilkan status kepatuhan zona profil + 1 baris catatan keseimbangan biomekanik (`Kadens · Panjang Langkah`).
- **Grid Metrik 2×3 (`SessionDetailView`):**
  1. **Detak Jantung:** Avg HR + `Maks {peakHr} bpm • {% HRR / % HRmaks}`
  2. **Pace & Split:** Avg Pace + `Lari {runAvgPace}/km • Split {delta}`
  3. **Kadens & Langkah:** `{runAvgCadence} spm` + `Langkah {runAvgStepLength} m (Maks {maxCadence})`
  4. **Efisiensi (EF):** EF total + `EF Lari {runEF}` + `% vs 28 hr`
  5. **Beban & Drift:** `TRIMP` + elevasi `+{m}` + `Drift %` atau `driftReason`
  6. **Kalori & Sepatu:** `{calories} kkal` + nama sepatu aktif / terpilih
- **Bar Lari vs Jalan:** Tetap mempertahankan bar `#BEF264` / `#38BDF8` dengan rincian pace & HR masing-masing segmen di bawah label.
- **Grafik `Pace, HR & Kadens per Km`:** Menambahkan garis sekunder Kadens (`#F59E0B`) dengan tombol toggle dan menampilkan Kadens + Panjang Langkah di tooltip per km.
- **Accordion Split:** Menambahkan **Split per Lap (Interval)** (dari pesan FIT `lap`) tepat di atas **Split per km** (yang kini juga menampilkan kolom Kadens & Langkah bila tersedia, dengan fallback `–` untuk rekor lama / `.gpx`).

---

## 4. Hasil Verifikasi

- `npm run typecheck`: Lulus tanpa error (`tsc --noEmit` & `tsconfig.test.json`).
- `npm test`: **324/324** pengujian lulus (termasuk test baru untuk FIT `lap`/biomekanik, ambang kadens `135 spm`, zona HR dinamis `%HRR`/`%HRmaks`, `driftReason`, dan `normalizeWorkout`).
- `npm run build`: Lulus (`vite build` + PWA Service Worker `dist/sw.js` berhasil dibuat).
