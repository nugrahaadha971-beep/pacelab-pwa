# Ringkasan Hasil Perbaikan & Audit Proyek LAJU

Tanggal: 10 Desember 2026  
Cakupan: Penyelesaian bertahap **Tugas 1 sampai Tugas 7** hasil audit proyek **LAJU / PaceLab** (`React 18 + TypeScript + Vite PWA + Dexie/IndexedDB + Capacitor`).

---

## 1. Ringkasan Hasil Verifikasi

| Pemeriksaan | Perintah | Hasil |
|---|---|---|
| Instalasi deterministik | `npm ci` | **Lulus** (menggunakan `package-lock.json` baru) |
| Pemeriksaan tipe | `npm run typecheck` | **Lulus** (`tsc --noEmit` & `tsc -p tsconfig.test.json --noEmit`, 0 error) |
| Unit test lengkap | `npm test` | **318 / 318 lulus** (9 suite, 0 gagal, 0 *skipped*) |
| 3 suite fokus Tugas 7 | `database.test.ts`, `customProgramStore.test.ts`, `programProgressionEngine.test.ts` | **17 / 17 subtest lulus** (0 gagal, 0 *skipped*) |
| Build produksi | `npm run build` | **Lulus** (`dist/` bebas berkas `*aistudio*`, `*.md`, dan `manifest.json`) |

---

## 2. Rincian Perubahan per Tugas (Tugas 1–7)

### Tugas 1 — Restore Backup Atomik dengan Rollback
- **Berkas berubah:** `src/db/database.ts`, `src/db/database.test.ts`
- **Perubahan:**
  - `importBackup` memvalidasi seluruh isi JSON (`parseBackup`) serta menormalisasi `customPrograms` dan `achievements` di memori sebelum menyentuh penyimpanan.
  - Mengambil snapshot awal tabel IndexedDB (`workouts`, `userProfile`, `achievements`, `customPrograms`) dan kunci `localStorage` terkait (`laju_schedule_v1`, `laju_achievements_v1`, `laju_custom_programs_v1`, `laju_active_custom_program_v1`, dan preferensi) sebelum melakukan mutasi.
  - Menulis keempat tabel IndexedDB dalam **satu transaksi Dexie** (`db.transaction('rw', ...)`) tanpa menelan error `clear()` maupun `bulkPut()`.
  - Pembaruan dan penghapusan `localStorage` (termasuk di mode `replace`) hanya dijalankan setelah transaksi IndexedDB sukses.
  - Apabila terjadi error di tengah proses (misalnya kegagalan penulisan tabel atau `QuotaExceededError` di `localStorage`), fungsi melakukan **rollback** ke snapshot `localStorage` dan IndexedDB, disertai dokumentasi batas atomisitas lintas-penyimpanan karena `localStorage` tidak memiliki mekanisme transaksi bawaan browser.
  - Menambahkan 2 unit test simulasi kegagalan (`db.customPrograms.clear()` gagal dan `localStorage.setItem` gagal) di `src/db/database.test.ts`.
- **Dampak ke pengguna:** Data riwayat lari, profil, jadwal, maupun program kustom tidak lagi hilang separuh apabila impor cadangan gagal di tengah jalan.

### Tugas 2 — Pembersihan Berkas Internal Dev dari Build Produksi
- **Berkas berubah:** `public/assets/aistudio/` → dipindahkan ke `docs/internal/aistudio/`, `.gitignore`
- **Perubahan:**
  - Memindahkan seluruh 19 berkas internal AI Studio (mockup HTML, laporan markdown, prompt, dan tangkapan layar) dari `public/assets/aistudio/` ke `docs/internal/aistudio/`.
  - Memastikan tidak ada referensi aktif di `src/`, `index.html`, atau `vite.config.ts`.
  - Menambahkan `public/assets/aistudio/` ke `.gitignore` (tetap mempertahankan `.aistudio/`) agar artefak mockup/pratinjau yang berada di `public/` tidak ikut masuk repositori maupun bundel rilis apabila dibuat ulang, sementara dokumentasi internal tetap tersimpan rapi di `docs/internal/`.
- **Dampak ke pengguna:** Bundel aplikasi Web/PWA produksi lebih bersih dan ringan tanpa berkas internal pengembangan.

### Tugas 3 — Lockfile Deterministik & Penyelarasan CI
- **Berkas berubah:** `package-lock.json` (dibuat), `bun.lock` (dihapus), `package.json`, `.github/workflows/deploy.yml`, `.github/workflows/build-apk.yml`
- **Perubahan & pertimbangan:**
  - **Standarisasi `npm`:** `bun.lock` dihapus dan diganti `package-lock.json` karena skrip proyek (`npm test`, `npm run build`) dan workflow GitHub Actions seluruhnya menggunakan `npm` dan `node`, bukan `bun`.
  - **Penurunan `@types/node`:** Di `package.json`, versi `@types/node` diturunkan dari `^26.6.6` menjadi **`^22.20.7`** agar tipe TypeScript selaras dengan target runtime **Node 22** di CI dan lingkungan lokal.
  - **Penyelarasan CI:** `.github/workflows/deploy.yml` dan `.github/workflows/build-apk.yml` disamakan menggunakan **Node 22** (diperlukan karena `npm test` memakai `--experimental-strip-types` pada Node ≥ 22.6) dan **`npm ci`** dengan cache npm.
- **Dampak ke pengguna/pengembang:** Proses build PWA dan APK di CI menjadi deterministik dan konsisten dengan pengujian lokal.

### Tugas 4 — Pembersihan Manifest Ganda & Dokumentasi Kunci `localStorage`
- **Berkas berubah:** `public/manifest.json` (dihapus), `README.md`
- **Perubahan:**
  - Menghapus `public/manifest.json` yang tidak terpakai; aplikasi hanya memakai `public/manifest.webmanifest` (terverifikasi via `grep`).
  - Memperbarui `README.md` untuk mereferensikan `manifest.webmanifest`, penggunaan `npm ci`, serta daftar lengkap 11 kunci `localStorage` aktif berawalan `laju_*` (`laju_schedule_v1`, `laju_sleep_score_v1`, `laju_shoes_v1`, `laju_shoe_v1`, `laju_plan_mode_v1`, `laju_maf_adj_v1`, `laju_k5_v1`, `laju_last_backup_v1`, `laju_custom_programs_v1`, `laju_active_custom_program_v1`, `laju_achievements_v1`) plus 2 kunci metadata DB (`laju_db_migrated_v1`, `laju_schema_version`).
  - Menjelaskan bahwa kunci lama `pacelab.*` / `pacelab_*` adalah kunci warisan (*legacy*) yang dimigrasikan otomatis satu kali oleh `src/db/localKeys.ts`.
- **Dampak ke pengguna:** Menghindari kebingungan manifest PWA ganda dan memastikan dokumentasi struktur data lokal sesuai perilaku migrasi otomatis aplikasi.

### Tugas 5 — Pengamanan Dev Server Vite
- **Berkas berubah:** `vite.config.ts`, `README.md`
- **Perubahan:**
  - Mengubah `server.host` dari `'0.0.0.0'` menjadi `process.env.VITE_DEV_HOST || 'localhost'`.
  - Mengubah `server.allowedHosts` dari `true` menjadi pembacaan daftar host dari `VITE_DEV_ALLOWED_HOSTS` dengan nilai default `['localhost']` (`port: 3000` dipertahankan).
  - Menambahkan panduan singkat di `README.md` untuk membuka akses dev server di jaringan lokal (LAN) secara eksplisit menggunakan environment variable.
- **Dampak ke pengguna:** Menutup potensi paparan dev server Vite ke jaringan publik atau *host header* tidak dikenal saat dijalankan lokal.

### Tugas 6 — Verifikasi Status Klaim Bug 5–7
- **Berkas berubah:** `LAPORAN-PERBAIKAN-BUG.md`
- **Perubahan:**
  - Menandai **Bug 5, Bug 6, dan Bug 7** pada `LAPORAN-PERBAIKAN-BUG.md` dengan status **Belum bisa diverifikasi (10 Desember 2026)** karena berkas `server.ts`, `src/server/raceDayAi.ts`, `src/server/raceDayAi.test.ts`, dan `src/analytics/aiCoach.ts` tidak ada di repositori (proyek berjalan 100% *local-first offline*). Tidak ada kode server yang dibuat ulang.
- **Dampak ke pengguna:** Status laporan audit mencerminkan kondisi repositori secara jujur dan akurat.

### Tugas 7 — Verifikasi Ulang 3 Suite Test
- **Perubahan:** Tidak ada penghapusan/skip tes; seluruh suite (`database.test.ts`, `customProgramStore.test.ts`, `programProgressionEngine.test.ts`, dan keseluruhan 318 unit test) diverifikasi berjalan penuh dan lulus (`npm test`).

---

## 3. Hal yang Belum Bisa Diverifikasi
1. **Bug 5, 6, dan 7 (`LAPORAN-PERBAIKAN-BUG.md`):** Terkait kode backend (`createRateLimiter`, `FALLBACK_STATUSES`, `httpStatusOf`, `REQUEST_TIMEOUT_MS`), tidak dapat diverifikasi karena berkas server sudah tidak ada di repositori.
2. **Eksekusi Runner GitHub Actions:** Proses build PWA Pages (`.github/workflows/deploy.yml`) dan kompilasi Android APK dengan `@capacitor/assets` + Gradle (`.github/workflows/build-apk.yml`) baru dapat diverifikasi penuh setelah dijalankan di runner GitHub Actions.

---

## 4. Usulan Penyeragaman Nama Produk (Menunggu Konfirmasi)
- Tampilan UI, `index.html`, `public/manifest.webmanifest`, dan `capacitor.config.json` sudah menggunakan **`LAJU`**, sedangkan `package.json` memakai **`laju-pwa`**.
- Judul `README.md` dan `LAPORAN-PERBAIKAN-BUG.md` serta nama workflow di `deploy.yml` masih mencantumkan **`PACELAB`**.
- **Usulan:** Seragamkan seluruh branding menjadi **`LAJU`** (dengan nama paket internal **`laju-pwa`**). Penyesuaian teks produk yang terlihat pengguna menunggu konfirmasi sebelum diterapkan.

---

## 5. Saran Pesan Commit per Tugas
1. `fix(db): make backup restore atomic with rollback across IndexedDB and localStorage`
2. `chore(build): move internal aistudio docs out of public and update gitignore`
3. `build(ci): standardize on npm lockfile, align @types/node to v22, and unify CI workflows`
4. `docs(pwa): remove unused manifest.json and document active laju_* localStorage keys`
5. `security(vite): restrict dev server host and allowedHosts to localhost by default`
6. `docs(audit): mark server-side Bug 5-7 as unverified due to absent server files`
7. `test: verify all 318 unit tests, typecheck, and production build pass`
