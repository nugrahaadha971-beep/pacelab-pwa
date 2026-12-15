# Ringkasan Hasil Perbaikan & Audit Proyek LAJU

Tanggal: 14 Desember 2026  
Cakupan: Penyelesaian **Tugas 1–7** dan **tindak lanjut audit lanjutan (11 temuan)** pada proyek **LAJU / PaceLab** (`React 18 + TypeScript + Vite PWA + Dexie/IndexedDB + Capacitor`).

---

## 1. Ringkasan Hasil Verifikasi

| Pemeriksaan | Perintah | Hasil |
|---|---|---|
| Sinkronisasi & validasi lockfile | `npm install --package-lock-only && npm ci --dry-run` | **Lulus** (`package-lock.json` sinkron dengan `@capacitor/filesystem` & `@capacitor/share`; `bun.lock` dihapus) |
| Pemeriksaan tipe | `npm run typecheck` | **Lulus** (`tsc --noEmit` & `tsc -p tsconfig.test.json --noEmit`, 0 error) |
| Unit test lengkap | `npm test` | **390 / 390 lulus** (20 suite, 0 gagal, 0 *skipped*) |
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
  - Memperbarui `README.md` untuk mereferensikan `manifest.webmanifest`, penggunaan `npm ci`, serta daftar lengkap 10 kunci `localStorage` aktif berawalan `laju_*` (`laju_schedule_v1`, `laju_shoes_v1`, `laju_shoe_v1`, `laju_plan_mode_v1`, `laju_maf_adj_v1`, `laju_k5_v1`, `laju_last_backup_v1`, `laju_custom_programs_v1`, `laju_active_custom_program_v1`, `laju_achievements_v1`) plus 2 kunci metadata DB (`laju_db_migrated_v1`, `laju_schema_version`). Skor tidur harian tersimpan di dalam `laju_schedule_v1`, sementara kunci warisan `laju_sleep_score_v1` ikut dibersihkan oleh `wipeLocalKeys()`.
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
- **Perubahan:** Tidak ada penghapusan/skip tes; seluruh suite (`database.test.ts`, `customProgramStore.test.ts`, `programProgressionEngine.test.ts`, dan keseluruhan 390 unit test dalam 20 suite) diverifikasi berjalan penuh dan lulus (`npm test`).

### Tugas Tambahan — Tindak Lanjut Audit Lanjutan (14 Desember 2026)
- **Sinkronisasi Lockfile & CI:** `bun.lock` dihapus, `package-lock.json` disinkronkan (`npm install --package-lock-only`) agar mencakup `@capacitor/filesystem@^6` dan `@capacitor/share@^6`, serta `.github/workflows/deploy.yml` dan `.github/workflows/build-apk.yml` diubah memakai `npm ci` (terverifikasi lewat `npm ci --dry-run`).
- **Dokumentasi `README.md`:** Menghapus referensi `server.ts`, `npm start`, `tsx`, `/api/race-day-analyze`, `GEMINI_MODELS`, pembatas laju per IP, dan `laju_sleep_score_v1` sebagai kunci aktif agar selaras dengan arsitektur 100% *local-first offline*.
- **Kebersihan `public/` & `dist/`:** Menghapus direktori serta berkas sisa di `public/assets/aistudio/` sehingga `dist/` bebas dari berkas maupun folder `*aistudio*`.
- **Pembatasan Ukuran Berkas Cadangan (`20 MB`):** Menambahkan `MAX_BACKUP_FILE_BYTES` dan `assertBackupFileSize` di `src/db/backupFile.ts`, menerapkannya di `pickImport` dan `doImport` pada `src/components/Profil.tsx` sebelum `file.text()`, serta menambah unit test di `src/db/backupFile.test.ts`.
- **Pembersihan Kode Mati:** Menghapus penulisan ganda `laju_sleep_score_v1` dari `src/plans/scheduleStore.ts` dan `ALL_LOCAL_KEYS` (`src/db/localKeys.ts`, tetap dibersihkan oleh `wipeLocalKeys()`), serta menghapus fungsi `loadShoeConfig` dan `saveShoeConfig` yang tidak terpakai di `src/plans/shoeStore.ts`.
- **Pemecahan Modul Besar:** Memecah 5 berkas >1.000 baris (`src/analytics/engineV2.ts`, `src/plans/raceDay.ts`, `src/analytics/activityInsights.ts`, `src/components/RacePacingStrategyCard.tsx`, dan `src/plans/customProgramModel.ts`) menjadi modul fokus dengan tetap mengekspor ulang seluruh API publik.

---

## 3. Hal yang Belum Bisa Diverifikasi & Catatan Dependensi
1. **Bug 5, 6, dan 7 (`LAPORAN-PERBAIKAN-BUG.md`):** Terkait kode backend (`createRateLimiter`, `FALLBACK_STATUSES`, `httpStatusOf`, `REQUEST_TIMEOUT_MS`), tidak dapat diverifikasi karena berkas server sudah tidak ada di repositori.
2. **Eksekusi Runner GitHub Actions:** Proses build PWA Pages (`.github/workflows/deploy.yml`) dan kompilasi Android APK dengan `@capacitor/assets` + Gradle (`.github/workflows/build-apk.yml`) baru dapat diverifikasi penuh setelah dijalankan di runner GitHub Actions.
3. **Catatan `npm audit`:** Peringatan `npm audit` hanya berasal dari rantai dependensi alat build/dev (`@capacitor/cli` v6 dengan dependensi transitif `rimraf`/`tar`, serta advisory dev-server `esbuild`). Peningkatan otomatis ke `@capacitor/cli` v8 tidak dilakukan karena Capacitor core/Android/plugin aplikasi terkunci pada v6.

---

## 4. Usulan Penyeragaman Nama Produk (Menunggu Konfirmasi)
- Tampilan UI, `index.html`, `public/manifest.webmanifest`, dan `capacitor.config.json` sudah menggunakan **`LAJU`**, sedangkan `package.json` memakai **`laju-pwa`**.
- Judul `README.md` dan `LAPORAN-PERBAIKAN-BUG.md` serta nama workflow di `deploy.yml` masih mencantumkan **`PACELAB`**.
- **Usulan:** Seragamkan seluruh branding menjadi **`LAJU`** (dengan nama paket internal **`laju-pwa`**). Penyesuaian teks produk yang terlihat pengguna menunggu konfirmasi sebelum diterapkan.

---

## 5. Saran Pesan Commit per Tugas
1. `fix(db): make backup restore atomic with rollback across IndexedDB and localStorage`
2. `chore(build): move internal aistudio docs out of public and update gitignore`
3. `build(ci): sync package-lock.json with capacitor plugins, remove bun.lock, and use npm ci`
4. `docs(pwa): clean README server claims, document active laju_* keys, and align audit summary`
5. `security(import): enforce 20 MB backup file size limit before reading into memory`
6. `refactor: remove dead sleep/shoe storage helpers and split 5 oversized modules`
7. `test: verify all 390 unit tests across 20 suites, typecheck, and production build pass`
