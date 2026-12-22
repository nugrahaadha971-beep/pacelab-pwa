# LAJU (sebelumnya PACELAB)

Aplikasi Progressive Web App (PWA) **100% *local-first offline*** untuk analitik lari, pemantauan beban latihan, dan manajemen program latihan berbasis tanggal nyata — tanpa server backend maupun pengiriman data ke cloud.

> **Teknologi Utama:** React · TypeScript · Vite · Tailwind CSS · Dexie.js (IndexedDB) · Capacitor (Android APK)

---

## Fitur Utama

### 1. Impor & Pencatatan Sesi
- **Impor `.FIT` & `.GPX`:** Decoder biner FIT mandiri (`fitParser.ts`) dan parser GPX (DOMParser) dengan dukungan waktu bergerak (*moving time*), lap per km, HR, elevasi, dan deteksi cadence (`toSpm` tidak menggandakan nilai ≥ 120).
- **Filter Non-Lari:** Menolak otomatis aktivitas selain lari (sepeda, renang, dayung, ski).
- **Deteksi Duplikat:** Mencegah impor ulang berkas yang sama (selisih waktu mulai ≤ 2 menit dan jarak ≤ 0,1 km).
- **Input & Edit Manual:** Dukungan edit penuh di tab **Riwayat** (tanggal, jarak, durasi, RPE 1–10, jenis sesi, sepatu, catatan) dengan hitung ulang TRIMP & EF otomatis.

### 2. Analitik Performa & Beban Latihan
- **Metrik Inti:** Tanaka Max HR, Banister TRIMP (opsi `male`/`female`), Session-RPE, **Efficiency Factor (EF)** + tren 14 hari, **ACWR** (baseline kronis 28 hari ÷ minggu riwayat, minimal 14 hari sebelum dinilai), **Cardiac Drift** (`steadyDrift` khusus sesi `easy`/`long_run`), **VDOT** (Daniels), dan **Prediksi Riegel**.
- **Evaluasi per Sesi:** Menilai setiap sesi terhadap zona HR target, drift, pacing split, durasi rencana, dan EF (`optimal`, `caution`, `off_target`, `incomplete`).
- **Ringkasan Perkembangan:** Perbandingan periode `7 / 28 / 90` hari untuk jarak, pace santai, EF, HR, kadens, drift, dan keseimbangan intensitas 80/20.

### 3. Program Latihan Adaptif & Kustom
- **Pilihan Kurikulum:** *Smart Plan Selector* (`auto`, `progressive5k`, `nike5k`, `maf`, `custom`) dengan pemetaan kalender mundur dari `targetRaceDate`, penyesuaian hari latihan, dan penyesuaian adaptif berbasis ACWR/EF/drift.
- **Dukungan Program Kustom (JSON):**
  - Mendukung impor payload berformat `weeks` maupun `customSessions` (termasuk `startDate`, `endDate`, `totalWeeks`, `targetTimeSec`, `targetRaceDate`, dan `raceCheckpoints`).
  - **Ekspor JSON aman lintas platform:** Menggunakan helper `saveBackupFile` (`src/db/backupFile.ts`) yang mendukung Capacitor Android, File System Access API, Web Share API, dan fallback `<a download>`.
- **Program MAF (Maffetone):** Rumus `180 − usia` (`165` untuk usia ≤ 16) + penyesuaian kondisi, pelacak pace zona MAF, proyeksi lini masa (`mafRaceOutlook`), dan aturan pengurangan durasi −20% saat ACWR tinggi.

### 4. Penyimpanan Lokal & Cadangan
- **Offline-First & Persistensi:** Data tersimpan di IndexedDB via **Dexie.js** dan `localStorage`, dilengkapi permintaan `navigator.storage.persist()` serta pengingat cadangan bila ekspor terakhir > 14 hari.
- **Ekspor/Impor Cadangan JSON v3:** Mendukung mode **Gabung** (melewati duplikat) dan **Ganti semua** (unduh otomatis salinan pengaman sebelum menimpa), serta validasi ketat via `src/db/validate.ts`.
- **Font Lokal:** `@fontsource/dm-sans` dan `@fontsource/jetbrains-mono` dibundel offline.

---

## Navigasi & UI

Antarmuka mengadopsi desain ***flat dark*** (`#0C0C0E` / `#151518`, border `border-white/[0.08]`, aksen lime `#C6F432`, angka `tabular-nums`, area sentuh minimal `44px`):
- **Hari Ini (`Beranda`)** — Sesi hari ini, proyeksi ACWR, status beban, dan pengingat cadangan.
- **Jadwal (`Program`)** — Peta minggu, progres & kepatuhan, *Atur Program* (Buat/Ganti, Buat Sendiri, Impor/Ekspor JSON), dan *sticky footer* modal.
- **Target Lomba** — Prediksi Riegel, checkpoint, dan kesiapan hari lomba.
- **Statistik (`Analitik`) & Riwayat** — Grafik SVG perkembangan, evaluasi per sesi, filter jarak/jenis sesi, dan modal detail sesi.
- **Profil** — Pengaturan fisik (usia, jenis kelamin, RHR/MHR), rotasi sepatu, cadangan data, dan aksi *"Hapus semua data lokal"*.

---

## Menjalankan Secara Lokal

**Prasyarat:** **Node.js 22** (minimal `22.6` untuk `--experimental-strip-types`) dan `npm`.

```bash
npm ci               # instal dependensi sesuai package-lock.json
npm run dev          # jalankan dev server Vite (port 3000)
npm run typecheck    # cek tipe TypeScript
npm test             # jalankan unit test (Node 22+)
npm run build        # build produksi ke dist/
npm run preview      # pratinjau hasil build
```

### Variabel Lingkungan (Opsional)
Secara default `vite.config.ts` mengikat server ke `localhost` (`port: 3000`). Untuk akses jaringan lokal (LAN), preview eksternal, atau build Android Capacitor:

```bash
# Akses LAN / preview eksternal
VITE_DEV_HOST=0.0.0.0 VITE_DEV_ALLOWED_HOSTS=<ip-atau-host> npx vite

# Build khusus Capacitor Android
CAPACITOR_BUILD=true npm run build
```

---

## Penyimpanan `localStorage` & Migrasi

Kunci aktif (`src/db/localKeys.ts`):
- `laju_schedule_v1` — penyesuaian jadwal, status selesai manual, & skor tidur harian (ikut di cadangan JSON `schedule`).
- `laju_shoes_v1` / `laju_shoe_v1` — daftar sepatu lari aktif/pensiun.
- `laju_plan_mode_v1` — mode program (`auto`, `progressive5k`, `nike5k`, `maf`, `custom`).
- `laju_maf_adj_v1` — penyesuaian kondisi MAF (`-10`, `-5`, `0`, `+5`).
- `laju_k5_v1` — input waktu 5K pada tab Program.
- `laju_last_backup_v1` — stempel waktu cadangan JSON terakhir.
- `laju_custom_programs_v1` & `laju_active_custom_program_v1` — daftar & ID program kustom aktif (tersinkron dengan IndexedDB `customPrograms`).
- `laju_achievements_v1` — pencapaian & badge bertingkat (tersinkron dengan IndexedDB `achievements`).
- Metadata internal: `laju_db_migrated_v1`, `laju_schema_version`.

> **Catatan Migrasi:** Kunci lama `pacelab.*` / `pacelab_*` dimigrasikan otomatis satu kali ke `laju_*` oleh `migrateLegacyLocalStorage()` dan ikut dibersihkan oleh aksi *"Hapus semua data lokal"*.

---

## Deploy & Build APK (GitHub Actions)

`base` pada konfigurasi Vite bersifat relatif (`./`) sehingga aman untuk GitHub Pages tanpa mengubah nama repositori.

1. Pastikan `package-lock.json` selalu sinkron (`npm install --package-lock-only` bila dependensi berubah).
2. Di GitHub: **Settings → Pages → Source: GitHub Actions**.
3. Setiap push ke `main` memicu dua workflow (keduanya memakai **Node 22** & `npm ci`):
   - `.github/workflows/deploy.yml` — tes, build web, dan deploy ke GitHub Pages.
   - `.github/workflows/build-apk.yml` — `typecheck`, `npm test`, build `CAPACITOR_BUILD=true`, lalu menghasilkan APK Android.

---

## Catatan & Keputusan Desain Penting

- **ACWR:** Baseline kronis = rata-rata mingguan dari 28 hari (`÷ min(4, historyDays/7)`), tidak dinilai sebelum 14 hari riwayat.
- **Penalti Riegel:** 12% volume & 8% long run berlaku untuk 21,1K (ambang long run 18 km) dan 42,2K; **10K tidak dikenai penalti**.
- **MAF (Terkunci):**
  1. Pace perkiraan sesi MAF tidak pernah memakai pace VDOT (`Sesuai HR` sampai ada ≥ 1 sesi MAF ≥ 3 km).
  2. Tren pace MAF meredam anomali menggunakan rata-rata `k = min(3, ⌊n/2⌋)` sampel awal vs akhir saat catatan ≥ 4.
  3. Pace lari santai di Analitik mencakup seluruh sesi `easy`/`long_run` tanpa filter HR MAF.
  4. Kartu proyeksi PB tetap tampil pada mode MAF dengan keterangan fondasi aerobik.
