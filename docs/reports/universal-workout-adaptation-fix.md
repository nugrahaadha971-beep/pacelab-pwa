# Laporan Audit & Perbaikan Adaptasi Sesi Universal (`laju-pwa`)

**Tanggal:** 23 Desember 2026  
**Cakupan:** Helper penyesuaian sesi (`Normal` / `Ringan` / `Rest` × tidur `Cukup` / `Kurang` / `Pendek`) di `src/engine/`, penyimpanan jadwal lokal, label UI, dan matriks unit test universal.  
**Kompatibilitas:** Zero perubahan skema Dexie, lokal-first murni, tanpa dependensi baru, Node 22 `--experimental-strip-types` (`.ts` + `import type`).

---

## 1. Akar Masalah per Tipe Sesi & Komponen

| Area / Tipe Sesi | Akar Masalah Sebelumnya | Perbaikan |
| --- | --- | --- |
| **Single Source of Truth & Konstanta** | Angka durasi (`35`, `25`, `20`), BPM (`[125, 138]`), dan warmup (`5:00`) di-hardcode di beberapa fungsi (`adjustSessionForSleep`, `buildSessionVariant`, `scheduleStore.ts`, `Program.tsx`, `Beranda.tsx`). | Ekspor `PLANNED_FALLBACK_MINUTES` dari `workloadV2.ts`; pusatkan `MIN_RUNNING_SESSION_MIN = 15`, `MAX_WARM_COOL_TOTAL_SHARE = 0.3`, `QUALITY_SAFE_WARMUP_SEC = 300`, `SEVERE_RECOVERY_MAX_MIN = 20`, `RECOVERY_WALK_JOG_PACE_RANGE = [660, 750]`, dan `ADAPTATION_DURATION_RATIOS` di `sleepAdaptation.ts`. Semua zona HR dibaca dinamis via `resolveAdaptationHrZones(profile, workouts)`. |
| **Easy / Recovery / Long (Time-Based)** | `ensureWarmupCooldownStages` menambahkan warmup/cooldown 3–5 mnt *di atas* durasi yang sudah dipangkas sehingga sesi pendek bisa lebih panjang saat `Ringan`. Selain itu `Long Run` pada tidur `pendek` masih mempertahankan `kind: 'long'`. | `targetTotal` dihitung lebih dulu (dibatasi `<= Math.floor(origDur)` saat rasio `< 1`), lalu WU + inti + CD dibentuk **di dalam** anggaran `targetTotal` via `computeAdaptiveWarmCoolBudget` (WU+CD maks 30%). `Long Run` saat `severeRecovery` (`pendek`) diturunkan ke `kind: 'recovery'` dengan `convertedFrom: 'long'`. |
| **Sesi Sangat Pendek (`< 15 mnt`)** | Tidak ada batas aman minimum; `pendek` sebelumnya memakai `Math.min(20, Math.max(15, origDur))` yang membuat `Pendek > Kurang` pada sesi 15–20 mnt (mis. 20 mnt → `pendek` 20 mnt vs `kurang` 16 mnt). | Menghapus clamp naik `Math.max(15, ...)`; `pendek` dan `kurang` sama-sama melalui `buildSessionVariant`. Bila `targetDurMin < 15`, sesi otomatis dialihkan ke `Jalan Santai ${zone} · ${dur} mnt` (saran `Rest` opsional). |
| **Easy + Strides (`easy_strides`)** | `stripStridesFromName` hanya menghapus kata `strides`, menyisakan potongan judul seperti `Easy Run + 4× Ringan`. | Memperbaiki regex `stripStridesFromName` untuk membersihkan token hitungan (`+ 4×`, `4×15 dtk`) sebelum `strides`, serta membuang seluruh blok/langkah strides sebelum alokasi durasi inti. |
| **Walk-Run (Lari–Jalan)** | Saat `severeRecovery`, struktur repetisi di-flatten tetapi judul lama `6×(1m Jog / 2m Jalan)` masih tersisa; pada mode ringan, pemangkasan repetisi tidak mempertimbangkan anggaran inti secara ketat. | Menambahkan `isWalkRunSession`, `findWalkRunRepeatInfo`, `parseWalkRunTextSpec`, dan `buildWalkRunBlocksWithinBudget` agar mode `Ringan` menjaga struktur lari–jalan dengan repetisi bulat di dalam anggaran. Saat `forceContinuousRecovery` (`pendek`), judul dibersihkan menjadi `Recovery ${zone} · ${dur} mnt`. |
| **Quality (Interval / Tempo / Threshold)** | Jalur `adjustSessionForSleep('kurang')` untuk sesi dengan `repeat` block tetapi tanpa `sessionPattern` tidak menurunkan sesi ke Easy (tidak konsisten dengan `buildSessionVariant('light')`). | Menyatukan `adjustSessionForSleep` ke `buildSessionVariant` sehingga seluruh sesi kualitas (dengan maupun tanpa `sessionPattern`) diturunkan konsisten ke `Easy Run` (`kurang`) / `Recovery` (`pendek`), tanpa blok `repeat`, dengan warmup aman `300 dtk` bila anggaran mencukupi. |
| **TRIMP & Proyeksi ACWR** | `projectAcwrForAdaptiveMode` menghitung beban dari estimator agregat dan memotongnya dengan batas arbitrer `normalTrimp * 0.85`, terpisah dari array `structuredSteps` final. | Menghitung ulang `targetDayTrimp`, `projectedAcwr`, dan `projectedEndAcwr` langsung dari `estimateTrimpFromBlocks` pada `structuredSteps` final (dengan fallback aman hanya bila array kosong). |
| **Label Dinamis & Penjelasan Override** | Banner/catatan masih memuat teks statis `-12%`, `-20%`, `Z1–Z2`, dan `(25 mnt)`, serta belum menjelaskan koeksistensi tidur `Kurang`/`Pendek` + override manual. | Label zona (`formatActualZoneShortLabel`), potongan `%` aktual (`computeActualCutPct`), judul sesi, banner `Program.tsx`, dan pesan `Beranda.tsx` diturunkan dinamis dari hasil adaptasi aktual; `applyAdaptiveSleepSchedule` mencantumkan alasan sumber tidur + override manual secara eksplisit. |

---

## 2. Daftar File yang Diubah

1. `src/engine/analytics/workloadV2.ts` — ekspor `PLANNED_FALLBACK_MINUTES`.
2. `src/engine/planner/sleepAdaptation.ts` — sentralisasi konstanta, penyatuan `adjustSessionForSleep` → `buildSessionVariant`, adaptasi Walk-Run/Quality/Easy/Ultra-short di dalam anggaran `targetTotal`, pembersihan judul strides & Walk-Run recovery, downgrade `Long Run` saat `pendek`, perhitungan `TRIMP`/ACWR langsung dari `structuredSteps` final, label zona/potongan `%` dinamis, dan penjelasan override + tidur.
3. `src/storage/scheduleStore.ts` — `downgradeTodaySessionToEasyState` didelegasikan ke `buildSessionVariant` + `resolveAdaptationHrZones` (tanpa angka `25`, `3.5`, atau warmup tetap).
4. `src/components/Program.tsx` — menghapus label statis `(-20%)` dan `Z1` tetap dari heading banner penyesuaian tidur.
5. `src/components/Beranda.tsx` — mengganti teks `(25 mnt)` statis dengan `(${dailyReadiness.recommendedEasyMinutes} mnt)`.
6. `src/plans/sleepScheduleAdaptation.test.ts` — memperbarui 4 asersi lama yang menguji nilai hardcoded/perilaku pra-unifikasi, dan menambahkan suite **Matriks Adaptasi Universal 3×3 & Invariant Steps/Monotonisitas** (8 tes baru).

---

## 3. Tabel Sebelum vs Sesudah

| Aspek | Sebelum | Sesudah (Profil HRR 34 th, 58/186 bpm → Z1 `122–135`, Z2 `135–148`) |
| --- | --- | --- |
| **Easy Run 35 mnt (`kurang` / `pendek` / `rest`)** | `28 mnt` / `20 mnt` (HR hardcoded `[125, 138]`) / `0 mnt` | `31 mnt` (`4.4 km`, `[122, 148]`) / `20 mnt` (`1.7 km`, `[122, 135]`) / `0 mnt` (`0 km`) |
| **Sesi Pendek 18 mnt (`kurang` / `pendek`)** | Rawan overflow akibat WU/CD di atas durasi; `pendek` bisa `>= kurang` | `16 mnt` (`2.2 km`) / `11 mnt` (`0.9 km`, `Jalan Santai Z1 · 11 mnt`) |
| **Sesi Sangat Pendek 14 mnt (`kurang` / `pendek`)** | Tetap dilabeli lari / `pendek` dipaksa 15 mnt | `12 mnt` (`Jalan Santai Z1 · 12 mnt`) / `8 mnt` (`Jalan Santai Z1 · 8 mnt`) |
| **Easy + 4× Strides 35 mnt** | Judul menyisakan `+ 4×` setelah strides dihapus | Judul bersih (`Easy Run Ringan` / `Easy Run · Pemulihan Z1`), strides terbuang penuh |
| **Walk-Run `6×(1m/2m)` 24 mnt (`kurang` / `pendek`)** | Flattening tidak konsisten & label repetisi tertinggal di `pendek` | `kurang`: struktur `repeat` bulat `< 6×` tetap terjaga; `pendek`: `Recovery Z1 · 14 mnt` tanpa label `6×` lama |
| **Quality Interval 40 mnt tanpa `sessionPattern` (`kurang`)** | Tetap blok `repeat` `4×` (`24 mnt`, HR `[155, 165]`) | Diturunkan penuh ke `Easy Run Z2 · 30 mnt` (`[135, 148]`, tanpa `repeat`, warmup aman `300 dtk`) |
| **Tempo 35 mnt (`pendek`)** | HR hardcoded `[125, 138]` | `Recovery Z1 · 20 mnt` (`1.7 km`, HR dinamis `[122, 135]`) |
| **Long Run 70 mnt (`kurang` / `pendek`)** | `56 mnt` (`8.0 km`, `[130, 143]`) / `kind: 'long'` tertinggal di `pendek` | `55 mnt` (`7.9 km`, `[122, 148]`) / `20 mnt` (`1.7 km`, `kind: 'recovery'`, `[122, 135]`) |
| **Sinkronisasi `steps` & ACWR** | Terpisah oleh cap `0.85 × normalTrimp` | `durationMin === Math.round(sum(steps) / 60)`, WU+CD `<= 30%`, `Rest <= Pendek <= Kurang <= Normal` untuk `targetDayTrimp`, `projectedAcwr`, dan `projectedEndAcwr` |

---

## 4. Hasil Verifikasi

- `npx tsc --noEmit`: **PASS** (0 error)
- `npm test`: **PASS** — **615 / 615 lulus**, **51 suite**, 0 gagal
- `npm run build`: **PASS** — Vite production build & PWA v0.20.5 (`dist/sw.js`) berhasil dibuat
- `compile_applet` & `lint_applet`: dijalankan paralel di akhir turn
- Cakupan matriks baru di `src/plans/sleepScheduleAdaptation.test.ts`:
  - Easy Run normal (`35 mnt`)
  - Sesi pendek (`18 mnt`)
  - Sesi sangat pendek (`14 mnt` → `Jalan Santai`)
  - Easy + Strides (`35 mnt`)
  - Walk-Run `6×(1m Jog / 2m Jalan)` (`24 mnt`)
  - Quality Interval tanpa `sessionPattern` (`40 mnt`)
  - Quality Tempo dengan `sessionPattern` (`35 mnt`)
  - Penjelasan eksplisit override manual (`light`, `normal`, `rest`) bersama tidur `kurang` / `pendek`
