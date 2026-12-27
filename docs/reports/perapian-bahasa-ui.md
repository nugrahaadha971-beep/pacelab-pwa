# Laporan Perapian Bahasa UI — LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Cakupan:** Penggantian singkatan lokal/ambigu dan istilah campuran Inggris–Indonesia pada teks UI (`src/components/*.tsx`) agar mudah dipindai pada layar HP `360px`, tanpa mengubah logika kalkulasi, skema data, variabel/tipe, maupun warna/font global.

---

## 1. Daftar Penggantian Teks

Total: **29 label** diperbarui di **10 file**.

| File:Baris | Teks Lama | Teks Baru | Alasan |
| --- | --- | --- | --- |
| `Analitik.tsx:465` | `Parsial` | `Minggu berjalan` | Lebih langsung menjelaskan mengapa total minggu ini belum penuh |
| `Analitik.tsx:476-478` | `Rata 4M` | `Rata-rata` / `4 minggu` (2 baris) | Menghapus singkatan ambigu `4M` (bisa terbaca 4 bulan/menit) sekaligus aman di kolom `360px` |
| `Analitik.tsx:530` | `Easy Pace / HR` | `Pace Santai / HR` | Bahasa Indonesia konsisten dengan `Rasio Mudah` di bawahnya |
| `Analitik.tsx:575` | `vs minggu lalu:` | `dibanding minggu lalu:` | Lebih natural pada kalimat ringkasan |
| `FlexibleProgramBuilderPanel.tsx:27` | `Santai (+5%/mgg)` | `Santai (+5%/minggu)` | Menghapus singkatan `mgg` |
| `FlexibleProgramBuilderPanel.tsx:28` | `Normal (+8%/mgg)` | `Normal (+8%/minggu)` | Menghapus singkatan `mgg` |
| `FlexibleProgramBuilderPanel.tsx:29` | `Progresif (+10%/mgg)` | `Progresif (+10%/minggu)` | Menghapus singkatan `mgg` |
| `FlexibleProgramBuilderPanel.tsx:251` | `{w} mgg` | `{w} minggu` | Lebih jelas; angka dipisah `font-mono tabular-nums`, kata `minggu` memakai `font-sans` |
| `FlexibleProgramBuilderPanel.tsx:417` | `2 Sesi Kualitas / Mgg` | `2 Sesi Kualitas / Minggu` | Menghapus singkatan `Mgg` |
| `FlexibleProgramBuilderPanel.tsx:510` | `Termasuk ${preview.taperWeeks} mgg taper` | `Termasuk ${preview.taperWeeks} minggu taper` | Menghapus singkatan `mgg` pada kalimat ringkasan |
| `FlexibleProgramBuilderPanel.tsx:515` | `km/mgg` | `km/minggu` | Menghapus singkatan `mgg` pada satuan volume mingguan |
| `Program.tsx:972` | `{activeProgram.totalWeeks} mgg · Mulai ...` | `{activeProgram.totalWeeks} minggu · Mulai ...` | Menghapus singkatan `mgg` |
| `Program.tsx:1194` | `{prog.totalWeeks} mgg · Mulai ...` | `{prog.totalWeeks} minggu · Mulai ...` | Menghapus singkatan `mgg` |
| `Program.tsx:1292` | `{prog.totalWeeks} mgg · Mulai ...` | `{prog.totalWeeks} minggu · Mulai ...` | Menghapus singkatan `mgg` |
| `ProgramReportModal.tsx:257` | `Avg HR Z2` | `Rata-rata HR Z2` | Menghapus singkatan `Avg` |
| `ProgramReportModal.tsx:414` | `{draft.totalWeeks} mgg · ...` | `{draft.totalWeeks} minggu · ...` | Menghapus singkatan `mgg` |
| `Riwayat.tsx:532` | `Avg HR` | `HR` | Menjaga baris 4 kolom tetap 1 baris sejajar (`Jarak | Waktu | Pace | HR`) tanpa singkatan `Avg` |
| `Riwayat.tsx:923` | `Avg Pace` | `Pace Rata-rata` | Lebih jelas di kartu detail 3 kolom |
| `Riwayat.tsx:934` | `Avg HR` | `HR Rata-rata` | Lebih jelas di kartu detail 3 kolom |
| `RaceDayView.tsx:616` | `Cadence` | `Kadens` | Konsisten dengan istilah Indonesia di komponen lain |
| `RacePacingPhasesAndSplits.tsx:98` | `Target Cadence` | `Target Kadens` | Konsisten dengan istilah Indonesia |
| `HrZoneCard.tsx:92` | `HR maks ... Max HR` | `HR maksimal ... HR Maksimal` | Menyeragamkan bahasa & menghapus singkatan/campuran Inggris |
| `ScheduleSessionModal.tsx:1256` | `1 mudah · 10 maks` | `1 mudah · 10 maksimal` | Menghapus singkatan `maks` pada label skala RPE |
| `ShareRunModal.tsx:203` | `'AVG PACE'` | `'RATA-RATA PACE'` | Label poster kanvas berbahasa Indonesia jelas |
| `ShareRunModal.tsx:285` | `'AVG HEART RATE'` | `'RATA-RATA HR'` | Selaras dengan 2 metrik footer poster lainnya |
| `ShareRunModal.tsx:287` | `'AVG CADENCE'` | `'RATA-RATA KADENS'` | Selaras & berbahasa Indonesia |
| `ShareRunModal.tsx:559` | `Avg Pace` | `Pace` | Ringkas di preview sempit tanpa singkatan `Avg` |
| `ShareRunModal.tsx:606` | `Avg HR` | `HR` | Ringkas di preview sempit tanpa singkatan `Avg` |
| `ShareRunModal.tsx:610` | `Cadence` | `Kadens` | Konsisten dengan poster kanvas & UI utama |

---

## 2. Daftar Singkatan & Istilah yang Sengaja Dipertahankan

Singkatan/istilah universal berikut tetap dipertahankan agar tampilan mobile tetap ringkas dan tes kontrak eksisting tidak terganggu:

- **Satuan universal:** `km`, `m`, `bpm`, `spm`, `kkal`, `dtk/km` (pada ruang angka sempit seperti strip delta).
- **Istilah metrik & zona standar lari:** `HR`, `EF`, `ACWR` (memiliki tombol Kamus `?` di tab Analitik), `RPE`, `TRIMP`, `Z1–Z5`, `5K`, `10K`, `HM`, `FM`, `Pace`.
- **Kontrak tes eksisting:** `Est. Pace` pada helper panduan Garmin (`sessionModalGuide.test.ts:137,154,181,435` dan `programBuilder.test.ts`), serta pemisah singkat `vs` di antara dua tanggal pendek pada tombol akordeon `Analitik.tsx:777`.
- **Variabel/tipe internal:** tidak ada nama fungsi, prop, maupun field data yang diubah (`H2H`, `avg4Weeks`, `easyAvgPaceSecPerKm`, dll.).

---

## 3. Hasil Verifikasi

- **`npx tsc --noEmit`:** PASS (`0` error)
- **`npm test`:** PASS (`655/655` tes lulus, `53` suite, `0` fail, `0` cancelled, `0` skipped)
- **`npm run build`:** PASS (`vite build` `16.01s`, CSS `81.64 kB`, PWA precache `35 entries / 3326.09 KiB`)
- **Migrasi Dexie/Backup:** Tidak ada perubahan skema data maupun logika analitik.

---

## 4. Catatan Cek Manual Mobile (`360px`)

1. **`Analitik.tsx` (kartu Tren Mingguan):** pastikan header kolom 2 baris `Rata-rata` / `4 minggu` sejajar rapi dengan `Minggu Ini` dan `Minggu Lalu`, serta badge **`Minggu berjalan`** dan label **`Pace Santai / HR`** tidak meluap atau terpotong berlebihan.
2. **`FlexibleProgramBuilderPanel.tsx`:** cek tombol 3 kolom `4 minggu` / `6 minggu` / `8 minggu` dan teks `km/minggu` agar tidak memaksa *wrap* canggung.
3. **`Riwayat.tsx`:** cek keselarasan 4 kolom ringkasan (`Jarak | Waktu | Pace | HR`) dan 3 kolom detail (`Pace Rata-rata`, `HR Rata-rata`).
4. **`ShareRunModal.tsx`:** cek *preview* poster dan hasil unduh PNG (`RATA-RATA PACE`, `RATA-RATA HR`, `RATA-RATA KADENS`, `BEBAN TRIMP`) tidak bertabrakan antar kolom.
