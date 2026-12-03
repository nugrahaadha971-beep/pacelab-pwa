# Daftar Bug & Solusi Perbaikan — PaceLab PWA (Audit v3 / Build 07:36 AM)

> **Konteks Audit:** Dokumen ini mengevaluasi versi terbaru `pacelab-pwa-dec-3-2026-7-36-36-am.zip` (155 entri) setelah refactoring modularisasi (`aiCoach`, `schedule`, `WorkoutBuilderModal`) dan penambahan *unit test*. Struktur folder `public/` dipertahankan penuh untuk kompatibilitas sinkronisasi **Google AI Studio → GitHub**.

---

## Ringkasan Status Perbaikan Sebelumnya
* **Selesai:** Modularisasi `aiCoach.ts`, `schedule.ts`, dan `WorkoutBuilderModal.tsx` menjadi modul-modul kecil yang terpisah tanggung jawabnya.
* **Selesai:** Penambahan *unit test* untuk `database`, `scheduleStore`, `workload`, dan `predictor`.
* **Selesai:** Pembaruan mekanisme update Service Worker (`src/swUpdate.ts`), konfigurasi `vite.config.ts`, serta endpoint `server.ts`.
* **Aman:** Direktori `public/` (termasuk `manifest.json`, `icons/`, dan `assets/aistudio/`) tetap utuh untuk workflow Google AI Studio.

---

## 1. Prioritas Kritis (Berpotensi Menggagalkan Build / Deployment)

### BUG-01: Hilangnya Lockfile (`package-lock.json` / `bun.lock`) pada Workflow GitHub Actions
* **Lokasi:** `.github/workflows/deploy.yml` (1.173 B) & root proyek (`package.json` 1.967 B)
* **Deskripsi Bug:**
  * File `bun.lock` dari versi awal sudah dihapus dan tidak digantikan dengan `package-lock.json`, sementara `package.json` mengalami pembaruan *dependency* dan `.github/workflows/deploy.yml` belum berubah sejak rilis awal.
  * Pipeline GitHub Actions akan **gagal total saat tahap instalasi** apabila menggunakan perintah `npm ci`, `bun install --frozen-lockfile`, atau `actions/setup-node` dengan opsi `cache: 'npm'` tanpa keberadaan file lock.
* **Solusi Perbaikan:**
  1. **Opsi A (Direkomendasikan):** Generate `package-lock.json` melalui terminal (GitHub Codespaces / Termux) dengan menjalankan `npm install`, lalu *commit* dan *push* file `package-lock.json` ke repositori GitHub.
  2. **Opsi B (Ubah `deploy.yml`):** Sesuaikan langkah instalasi pada `.github/workflows/deploy.yml` agar tidak mewajibkan lockfile:
     ```yaml
     - uses: actions/setup-node@v4
       with:
         node-version: '20'
     - run: npm install
     - run: npm run build
     ```

---

## 2. Prioritas Menengah (Risiko Regresi Pasca-Refactoring)

### BUG-02: Potensi *Broken Import* & Ketidaksesuaian Tipe Pasca-Pemecahan 9 Modul Baru
* **Lokasi:**
  * `src/analytics/aiCoach.ts` → `aiPromptBuilder.ts`, `aiCoachService.ts`, `aiResponseParser.ts`
  * `src/plans/schedule.ts` → `scheduleDates.ts`, `scheduleTemplates.ts`, `scheduleMutations.ts`
  * `src/components/WorkoutBuilderModal.tsx` → `workoutBuilderUtils.ts`, `PaceTargetInput.tsx`, `IntervalStepEditor.tsx`
* **Deskripsi Bug:**
  * Pemecahan 3 file besar menjadi 9 file baru dalam satu siklus iterasi AI Studio sering menyisakan *circular dependency* (impor melingkar antar modul baru) atau perbedaan *type signature* pada komponen pemanggil yang tidak tercakup *unit test* (seperti `Beranda.tsx`, `TrainingPlan.tsx`, dan `CoachCard.tsx`).
* **Solusi Perbaikan:**
  1. Jalankan pengecekan tipe TypeScript secara menyeluruh sebelum rilis:
     ```bash
     npx tsc --noEmit
     ```
  2. Pastikan arah ketergantungan impor bersifat satu arah (misalnya: `scheduleTemplates.ts` & `scheduleDates.ts` tidak boleh mengimpor fungsi dari `scheduleMutations.ts`).

### BUG-03: Celah Pengujian pada Modul Edit Riwayat & Store K5
* **Lokasi:**
  * `src/db/workoutEdit.ts` (1.871 B)
  * `src/plans/k5Store.ts` (413 B)
* **Deskripsi Bug:**
  * Kedua modul ini belum memiliki file pengujian otomatis (`.test.ts`). Pada `workoutEdit.ts`, pengeditan jarak atau durasi sesi lari berisiko tidak menghitung ulang *pace* rata-rata atau beban latihan (*workload*) yang sudah tersimpan di database.
* **Solusi Perbaikan:**
  1. Tambahkan pengujian pada `src/db/database.test.ts` (atau buat `src/db/workoutEdit.test.ts`) untuk memverifikasi bahwa perubahan jarak/durasi otomatis memperbarui kalkulasi *pace* dan tetap lolos validasi `src/db/validate.ts`.
  2. Pastikan `k5Store.ts` memiliki nilai *default* yang aman ketika `localStorage` kosong atau berisi JSON rusak.

---

## 3. Prioritas Rendah (Kebersihan Repositori & Pemeliharaan)

### BUG-04: Artifak Internal `.aistudio/` dan Duplikasi Laporan di Root Proyek
* **Lokasi:**
  * `.gitignore` (36 B)
  * `.aistudio/artifacts/brain/...`
  * `LAPORAN-PERBAIKAN-BUG.md` (17.973 B)
* **Deskripsi Bug:**
  * `.gitignore` belum diperbarui sejak awal sehingga log internal `.aistudio/` ikut terindeks di struktur proyek. Selain itu, terdapat beberapa file dokumentasi laporan audit lama yang menumpuk di root dan `public/assets/aistudio/`.
* **Solusi Perbaikan:**
  1. Tambahkan baris berikut ke dalam `.gitignore`:
     ```gitignore
     .aistudio/
     ```
  2. **Aturan Penting Google AI Studio:** Tetap pertahankan folder `public/` dan `public/assets/aistudio/` agar sinkronisasi *push* dari Google AI Studio ke GitHub tidak mengalami konflik.

---

## 4. Checklist Verifikasi Eksekusi

Jalankan urutan perintah berikut di terminal (Codespaces / Termux) setelah melakukan *pull* dari repositori GitHub untuk memastikan aplikasi bebas error:

- [ ] `npm install` — Memastikan seluruh *dependency* di `package.json` terpasang tanpa konflik versi.
- [ ] `npx tsc --noEmit` — Memastikan tidak ada error tipe atau *broken import* hasil refactoring.
- [ ] `npm test` — Memastikan seluruh suite *unit test* (termasuk 4 file test baru) lulus 100%.
- [ ] `npm run build` — Memastikan bundle produksi Vite dan Service Worker PWA ter-build sempurna.