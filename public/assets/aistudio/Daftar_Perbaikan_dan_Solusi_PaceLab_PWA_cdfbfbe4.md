# Daftar Perbaikan & Solusi — PaceLab PWA (`pacelab-pwa-main`)

> **Catatan Audit:** Daftar ini disusun berdasarkan struktur arsitektur, distribusi ukuran file, konfigurasi build/deployment, serta cakupan *unit test* dari arsip `pacelab-pwa-tahap1.zip`.

---

## 1. Prioritas Tinggi (Keamanan & Kompatibilitas Workflow Google AI Studio)

### 1.1 Manajemen Folder `public/` & Aset Google AI Studio
* **Lokasi:** `public/`, `public/manifest.json`, `public/icons/`, dan `public/assets/aistudio/Screenshot_20261201_062346_Google_c65fd9c2.jpg` (~189 KB)
* **Konteks Workflow:** Proyek dikerjakan menggunakan **Google AI Studio** dengan sinkronisasi langsung ke **GitHub**. Direktori `public/` beserta seluruh isinya harus tetap dipertahankan selama iterasi aktif agar proses *push* ke GitHub dari AI Studio berjalan normal tanpa konflik aset.
* **Solusi & Aturan Aman:**
  1. **Jangan menghapus `public/` atau `public/assets/aistudio/`** selama masih aktif melakukan *coding* dan *push* dari Google AI Studio (AI Studio akan otomatis membuat ulang file screenshot dari riwayat *prompt* jika dihapus).
  2. **Pastikan isolasi dari kode produksi:** Lakukan pencarian di seluruh folder `src/` dan pastikan **tidak ada** komponen atau konfigurasi yang mereferensikan path `/assets/aistudio/...`.
  3. **Pembersihan hanya saat rilis final (opsional):** Jika proyek sudah selesai dikerjakan di AI Studio dan pindah sepenuhnya ke pemeliharaan GitHub, file screenshot di `public/assets/aistudio/` dapat dihapus tanpa menyentuh `public/manifest.json` dan `public/icons/`.

### 1.2 Audit Keamanan & Validasi di `server.ts` & `.env.example`
* **Lokasi:** `server.ts` (6,1 KB), `src/server/raceDayAi.ts` (8,8 KB), `.env.example`
* **Masalah:** Endpoint AI rentan terhadap *payload* terlalu besar, *rate-limit* penyalahgunaan kuota API, serta kebocoran *environment variable* jika prefix variabel di Vite tidak dipisahkan secara ketat.
* **Solusi:**
  1. Pastikan API Key AI **tidak** memakai prefix `VITE_` di `.env` agar tidak ikut ter-bundle ke kode JavaScript klien.
  2. Terapkan pembatasan ukuran body JSON (misal maksimal `100kb`), validasi skema input request, dan header `CORS` yang hanya mengizinkan origin domain produksi PWA.
  3. Tambahkan penanganan *timeout* dan *fallback error* yang ramah pengguna saat layanan AI tidak merespons.

---

## 2. Prioritas Menengah (Risiko Bug Tinggi / *Hotspot* Kompleksitas)

### 2.1 Refactoring File Monolitik (`aiCoach.ts`, `schedule.ts`, `WorkoutBuilderModal.tsx`)
* **Lokasi:**
  * `src/analytics/aiCoach.ts` (~65,8 KB)
  * `src/plans/schedule.ts` (~52,7 KB)
  * `src/components/WorkoutBuilderModal.tsx` (~46,1 KB)
* **Masalah:** Ukuran file di atas 45 KB menandakan percampuran tanggung jawab (*tight coupling*). Kondisi ini sangat rawan memicu bug tersembunyi pada mutasi state, parsing respons LLM, serta penurunan performa *re-render* UI.
* **Solusi:**
  1. **Pecah `aiCoach.ts`:** Pisahkan menjadi `aiPromptBuilder.ts` (penyusun konteks & prompt), `aiResponseParser.ts` (validasi & parsing output JSON/teks AI dengan *fallback*), dan `aiCoachService.ts` (pemanggilan API).
  2. **Pecah `schedule.ts`:** Pisahkan definisi template program latihan ke file data/JSON statis, dan sisakan fungsi kalkulasi tanggal/minggu yang bersifat *pure function* (tanpa mutasi langsung pada objek input).
  3. **Pecah `WorkoutBuilderModal.tsx`:** Ekstrak sub-komponen seperti `IntervalStepEditor.tsx`, `PaceTargetInput.tsx`, dan pisahkan validasi form ke hook/utilitas tersendiri.

### 2.2 Pencegahan Bug Kalkulasi Metrik (`NaN`, `Infinity`, & Pembagian Nol)
* **Lokasi:**
  * `src/analytics/sessionAnalysis.ts` (~26,5 KB)
  * `src/analytics/raceDayAnalyzer.ts` (~21,1 KB)
  * `src/analytics/workload.ts` (~5,4 KB)
  * `src/analytics/predictor.ts` (~8,8 KB)
* **Masalah:** File `.gpx` atau `.fit` dari perangkat berbeda sering kali tidak memiliki stream data lengkap (misalnya tanpa sensor *Heart Rate*, tanpa data elevasi, atau durasi 0 detik pada log manual). Hal ini berpotensi menghasilkan `NaN`, `Infinity`, atau grafik error pada komponen `PaceHrChartCard.tsx` dan `AcwrGauge.tsx`.
* **Solusi:**
  1. Buat fungsi helper sanitasi numerik terpusat:
     ```ts
     export const safeDivide = (num: number, den: number, fallback = 0): number =>
       !den || !Number.isFinite(num / den) ? fallback : num / den;
     ```
  2. Pastikan kalkulasi **ACWR** (`workload.ts`) menangani kondisi pengguna baru (riwayat latihan < 28 hari atau *chronic load* = 0) dengan status `"insufficient_data"` alih-alih menghitung rasio pembagian nol.
  3. Pastikan `predictor.ts` (rumus Riegel/Cameron) menolak input jarak/waktu `<= 0` sebelum menghitung eksponen.

### 2.3 Konsistensi Zona Waktu (*Timezone Drift*) pada Jadwal Latihan
* **Lokasi:** `src/plans/schedule.ts`, `src/components/WeekStrip.tsx`, `src/components/weekDays.ts`, `src/components/nextSession.ts`
* **Masalah:** Penggunaan `new Date().toISOString().split('T')[0]` sering menyebabkan pergeseran tanggal mundur 1 hari pada pengguna di zona waktu `UTC+7` (WIB) hingga `UTC+9` (WIT) pada pagi hari (pukul 00:00–06:59 WIB).
* **Solusi:**
  1. Standardisasi seluruh perbandingan tanggal kalender menggunakan format tanggal lokal (`YYYY-MM-DD` berbasis `getFullYear()`, `getMonth()`, `getDate()`) di `weekDays.ts`.
  2. Tambahkan kasus uji (*unit test*) di `weekDays.test.ts` dan `nextSession.test.ts` khusus untuk pergantian hari di zona waktu `Asia/Jakarta` (`UTC+7`).

### 2.4 Sinkronisasi Update Service Worker PWA
* **Lokasi:** `src/swUpdate.ts` (569 B), `vite.config.ts`, `public/manifest.json`
* **Masalah:** Pada aplikasi PWA, pembaruan kode via GitHub Actions (`.github/workflows/deploy.yml`) sering membuat pengguna tetap melihat UI versi lama atau mengalami konflik skema data lokal jika Service Worker baru tertahan di status `waiting`.
* **Solusi:**
  1. Pastikan `swUpdate.ts` mendeteksi event `updatefound` dan menyediakan mekanisme notifikasi/prompt pembaruan atau `skipWaiting()` yang terkontrol.
  2. Selalu jalankan migrasi skema di `src/db/database.ts` sebelum me-render komponen utama ketika versi aplikasi berubah.

---

## 3. Prioritas Peningkatan Kualitas (Cakupan *Unit Test*)

Beberapa modul inti sudah memiliki pengujian otomatis yang baik, namun modul penyimpanan data dan kalkulasi beban latihan berikut **belum memiliki file `.test.ts`** dan wajib ditambahkan:

| Modul Target | File Test Baru | Skenario Pengujian Wajib |
| :--- | :--- | :--- |
| `src/db/database.ts` & `src/db/workoutEdit.ts` | `src/db/database.test.ts` | Simpan/baca sesi, edit durasi/jarak tanpa merusak metadata asli, dan pemulihan saat data korup. |
| `src/analytics/workload.ts` | `src/analytics/workload.test.ts` | Pengguna baru (0 sesi), lonjakan beban mendadak (*spike* ACWR > 1.5), dan sesi tanpa data HR/RPE. |
| `src/analytics/predictor.ts` | `src/analytics/predictor.test.ts` | Prediksi 5K/10K/HM/FM dari jarak pendek, serta validasi input `0` atau negatif. |
| `src/plans/scheduleStore.ts` | `src/plans/scheduleStore.test.ts` | Perubahan target lomba (*target race*), reset jadwal, dan persistensi ke penyimpanan lokal. |

---

## 4. Rencana Eksekusi Bertahap

1. **Langkah 1 (Verifikasi Workflow - 5 Menit):** Pastikan folder `public/` tetap utuh untuk sinkronisasi Google AI Studio → GitHub, dan pastikan tidak ada referensi `aistudio/` di dalam folder `src/`.
2. **Langkah 2 (Kritis - Stabilitas Data):** Audit dan tambahkan *guard clause* anti-`NaN` pada `workload.ts`, `predictor.ts`, dan `sessionAnalysis.ts`, lalu tulis *unit test*-nya.
3. **Langkah 3 (Keamanan):** Periksa validasi input dan manajemen *environment variable* di `server.ts` dan `raceDayAi.ts`.
4. **Langkah 4 (Struktural):** Pecah `aiCoach.ts`, `schedule.ts`, dan `WorkoutBuilderModal.tsx` menjadi modul-modul kecil yang mudah dirawat.