# Laporan Perbaikan Guard & UX Notifikasi `Saran Penyesuaian Jadwal` (`laju-pwa`)

**Tanggal:** 23 Desember 2026  
**Cakupan:** Logika pemicu kepatuhan sesi kunci 14 hari & saran rekalibrasi di `adaptiveEngine.ts`, microcopy + aksi halaman `Hari Ini` (`Beranda.tsx`), kerapian format catatan langkah `< 15 mnt` (`sleepAdaptation.ts`), dan unit test guard.  
**Kompatibilitas:** Zero perubahan skema Dexie, lokal-first murni (state dismiss sementara via `localStorage` `laju_recal_dismissed_v1`), tanpa tombol palsu atau dependensi baru.

---

## 1. Ringkasan Perubahan

1. **Pemisahan Sesi `upcoming` vs `missed` & Guard Sampel Minimal (`src/engine/planner/adaptiveEngine.ts`)**
   - Menambahkan `RECALIBRATION_MIN_PROGRAM_DAYS = 7`.
   - Memperluas `KeySessionComplianceResult` dengan `missedKeySessions` dan `upcomingKeySessions` (tetap kompatibel dengan properti lama).
   - `evaluateKeySessionCompliance14d` kini hanya memasukkan sesi kunci yang **selesai** (`completed`), **terlewat** (`missed`), atau dibatalkan oleh adaptasi tidur (`wasCancelledBySleep`) ke penyebut `totalKeySessions`. Sesi kunci `upcoming` dan `skipped_safe` tidak lagi menghukum rasio kepatuhan.
   - `evaluateTargetRecalibration` tidak menampilkan saran saat program baru dimulai (`completedSessions === 0` dan `missedKeySessions === 0`), serta mensyaratkan sampel minimal (`programActiveDays >= 7` atau `missedKeySessions >= 1`).

2. **Microcopy Ramah Pemula & Aksi Jelas (`src/engine/planner/adaptiveEngine.ts`, `src/components/Beranda.tsx`)**
   - Mengganti istilah teknis `Rekalibrasi` / `Maintenance Week` menjadi **`Saran Penyesuaian Jadwal`**.
   - Kalimat utama menjelaskan inti masalah secara manusiawi (contoh: `"1 sesi latihan utama sudah terlewat. Agar progres tetap aman, pilih cara melanjutkan jadwal:"`).
   - Memindahkan statistik mentah ke properti opsional `detailMetric` (teks kecil `text-[10px] text-zinc-500` + tooltip `title`).
   - Menyesuaikan opsi panduan 1 baris:
     - **`Minggu Santai (Z1–Z2)`** — Lari ringan jaga kebugaran tanpa tambah beban.
     - **`Ulangi Minggu Ini`** — Ulang menu latihan minggu ini di minggu depan.
     - **`Longgarkan Target Pace`** (bila H-15 s.d. H-28 jelang lomba) — Sesuaikan target pace +2%–5% agar tetap realistis menuju hari H.
   - Karena belum ada handler otomatis untuk mengubah jadwal minggu penuh, opsi ditampilkan sebagai teks panduan singkat (tanpa tombol palsu), disertai 2 tombol aksi nyata: **`Atur di Jadwal`** (tautan ke tab jadwal/program) dan **`Lanjut Sesuai Jadwal`** (dismiss sementara yang tersimpan aman di `localStorage`).

3. **Perbaikan Tanda Kurung Bersarang Ganda (`src/engine/planner/sleepAdaptation.ts`)**
   - Catatan langkah `Jalan Santai` (`< 15 mnt`) diubah dari `Jalan santai pemulihan (durasi < 15 mnt; atau pilih Rest)` menjadi `Jalan santai pemulihan · durasi < 15 mnt, atau pilih Rest` agar tidak muncul tanda kurung bersarang ganda saat diformat pada daftar langkah.

---

## 2. Daftar File yang Diedit

1. `src/engine/planner/adaptiveEngine.ts`
2. `src/engine/planner/sleepAdaptation.ts`
3. `src/components/Beranda.tsx`
4. `src/plans/sleepScheduleAdaptation.test.ts`

---

## 3. Hasil Verifikasi Test & Build

- `npx tsc --noEmit`: **PASS** (0 error)
- `npm test`: **PASS** — **617 / 617 lulus**, **51 suite**, 0 gagal (termasuk 2 tes baru untuk guard program baru `0/18`, 1 sesi kunci *upcoming*, `>= 1` sesi kunci *missed* dengan copy ramah + `detailMetric`, serta format catatan langkah `< 15 mnt` tanpa tanda kurung bersarang)
- `npm run build`: **PASS** — Vite production build & PWA v0.20.5 (`dist/sw.js`) berhasil dibuat
- `compile_applet` & `lint_applet`: dijalankan paralel di akhir turn
