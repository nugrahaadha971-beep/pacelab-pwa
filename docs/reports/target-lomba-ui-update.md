# Laporan Pembaruan UI — Target Lomba (`laju-pwa`)

Pembaruan terarah pada halaman **Target Lomba** untuk memperkuat hierarki visual kartu **`TARGET AKTIF`** sebagai *hero card* utama dan menstandarkan singkatan hari (`90h`, `42h`, `28h`) ke kata penuh **`hari`**. Tidak ada perubahan pada rumus perhitungan, skema Dexie, maupun file di luar cakupan halaman Target Lomba.

## 1. Ringkasan Perubahan

### A. Hero Card `TARGET AKTIF` (`src/index.css`, `src/components/TargetLomba.tsx`)
- Menambahkan class komponen `.target-hero-card` di `@layer components` (`src/index.css`) agar konsisten dengan pola `.race-hero-glow` dan `.finish-hero-glow`:
  - Surface sedikit terangkat dari `#151518` (`linear-gradient(155deg, #1b1e16 0%, #17171b 52%, #151518 100%)`).
  - *Subtle radial gradient glow* brand lime di sudut kiri atas (`rgba(198, 244, 50, 0.11)`).
  - Border lime halus (`1px solid rgba(198, 244, 50, 0.42)`).
- Memisahkan jarak lomba (mis. `5K`) menjadi *pill badge* lime solid (`bg-[#C6F432] text-[#09090B]`).
- Memperbesar angka target waktu (`text-4xl sm:text-5xl font-extrabold tabular-nums text-white`) dan menggunakan formatter dinamis `formatSplitClock(strategy.targetSeconds)` dari `src/engine/analytics/raceDayPacing.ts`:
  - Durasi `< 1 jam` ditampilkan sebagai `MM:SS` (mis. `42:30`, tanpa awalan `00:`).
  - Durasi `>= 1 jam` tetap ditampilkan sebagai `H:MM:SS` (mis. HM/FM).
  - Diterapkan juga pada notifikasi simpan (`savedNotice`) dan referensi target *stepping-stone*.
- Menampilkan pace target (`{fmtPace(...)} /km`) dan `VDOT` (dengan fallback jarak km bila `targetVdot` kosong) sebagai *chip* sekunder rapi (`border-white/[0.1] bg-white/[0.04]`).
- Memperkuat CTA **`Atur Tanggal Lomba`** dengan outline/tint lime lembut (`border-[#C6F432]/45 bg-[#C6F432]/[0.09] text-[#C6F432]`) serta *micro copy* saat `profile.targetRaceDate <= 0` (*"Tentukan hari lomba untuk hitung mundur & fase taper."*).
- Mempertahankan tombol **`Ubah Target`** sebagai tombol sekunder (`border-white/[0.14] bg-white/[0.05] text-zinc-100`).

### B. Penyeimbangan Visual `KEMAMPUAN SAAT INI` (`src/components/TargetLomba.tsx`)
- Meredam bobot visual badge status prediksi (termasuk **`Prediksi 5K (lari–jalan)`**) dari gaya kontras tinggi menjadi *soft tinted badge* berborder halus:
  - Amber: `border-amber-400/25 bg-amber-400/[0.06] text-amber-200/90`
  - Sky: `border-sky-400/25 bg-sky-400/[0.06] text-sky-200/90`
  - Bobot font diturunkan dari `font-bold` menjadi `font-semibold`.

### C. Standardisasi Istilah `hari` & Responsivitas 360px
- **`src/engine/analytics/raceEvaluation.ts`:**
  - `'0 sesi (42h)'` → `'0 sesi (42 hari)'`
  - `'Lari Terpanjang (90h)'` → `'Lari Terpanjang (90 hari)'`
  - `pace terbaik 90h (` → `pace terbaik 90 hari terakhir (`
  - `Pace terbaik 90h sudah menyentuh` → `Pace terbaik 90 hari terakhir sudah menyentuh`
  - `Jarak terpanjang 90h (` → `Jarak terpanjang 90 hari terakhir (`
- **`src/components/RacePacingReadinessBanner.tsx`:**
  - `Speed Proof (28h):` → `Speed Proof (28 hari):`
  - `Speed Proof (28h)` → `Speed Proof (28 hari)`
  - `{readiness.validSessionCount} sesi (42h)` → `{readiness.validSessionCount} sesi (42 hari)`
- **`src/components/TargetLomba.tsx` (baris *Modal dari Riwayat*):**
  - Menggunakan `flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5` dengan `min-w-0` pada label dan `shrink-0` pada nilai agar label panjang seperti `Lari Terpanjang (90 hari)` tidak bertabrakan dengan nilai jarak pada layar `360px`.

## 2. Daftar File yang Diubah / Dibuat
- **Diubah:**
  1. `src/index.css` — menambah class `.target-hero-card` di `@layer components`.
  2. `src/components/TargetLomba.tsx` — hero card `TARGET AKTIF`, formatter dinamis `formatSplitClock`, chip pace/VDOT, CTA `Atur Tanggal Lomba` + *micro copy*, pelembutan badge `KEMAMPUAN SAAT INI`, dan layout responsif `flex-wrap`/`min-w-0`.
  3. `src/engine/analytics/raceEvaluation.ts` — mengganti 5 singkatan `42h`/`90h` ke `hari`.
  4. `src/components/RacePacingReadinessBanner.tsx` — mengganti 3 singkatan `28h`/`42h` ke `hari`.
- **Dibuat:**
  5. `docs/reports/target-lomba-ui-update.md` — laporan ini.

## 3. Hasil Verifikasi
- `grep -rnIE '[0-9]+h\b' src/engine/analytics/ src/components/ src/engine/core/` → **0 temuan tersisa**.
- `npx tsc --noEmit` → **Lulus (0 error)**.
- `npm test` → **607 lulus / 0 gagal** (50 suite, durasi ~12,2 detik).
- `npm run build` (`tsc --noEmit && vite build`) → **Lulus** (built dalam 12,96 detik, PWA v0.20.5).
- `compile_applet` & `lint_applet` → **Lulus** (`Build succeeded`, `Linting completed successfully`).

## 4. Catatan Kompatibilitas & Risiko
- **Zero perubahan skema Dexie** maupun format backup JSON.
- **Zero perubahan rumus fisiologi / prediksi** (`racePrediction.ts`, `raceEvaluation.ts` hanya perubahan copy teks label).
- `fmtHms` pada bagian hasil lomba pasca-race/checkpoint di `TargetLomba.tsx` dibiarkan tetap agar diff minimal.
