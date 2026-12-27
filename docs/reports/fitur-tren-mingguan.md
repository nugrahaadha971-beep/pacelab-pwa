# Laporan Fitur Tren Mingguan — LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Cakupan:** Penambahan fungsi murni `computeWeeklyTrendSummary` di engine analitik, kartu **Tren Mingguan** ringkas di tab **Analitik**, 3 unit tes baru, dan pembersihan laporan `.md` lama di `docs/reports/`.

---

## 1. Ringkasan Implementasi

### `computeWeeklyTrendSummary(workouts, now)` (`src/engine/analytics/progressionStats.ts`)
- Mengelompokkan sesi lari valid (`workoutType !== 'walk'`, `date`, `distanceKm > 0`, `durationSec > 0` finite, `date <= now`) ke blok kalender **Senin–Minggu** memakai helper eksisting `startOfWeekMondayMs` dan `shiftWeekMondayMs` (aman DST).
- Memanfaatkan `extractActiveRunMetrics` (yang sudah memakai `resolvePositiveEf` dan fallback `durationSec / distanceKm` bila `avgPaceSecPerKm === 0`).
- Struktur output `WeeklyTrendSummary`:
  - **`currentWeek` (`WeeklyTrendBlock`):** minggu berjalan dengan flag `isPartial: now < weekEndMs`.
  - **`previousWeek` (`WeeklyTrendBlock`):** 1 minggu penuh sebelumnya.
  - **`avg4Weeks` (`WeeklyTrendAverage4Weeks`):** rata-rata dari **4 minggu penuh sebelumnya**, dibagi jumlah minggu aktif (`activeWeeksCount`) agar bebas bias minggu kosong dan bebas pembagian nol/`NaN`.
  - **Metrik per blok:** `sessionCount`, `totalDistanceKm`, `totalDurationSec`, `easyAvgPaceSecPerKm` (khusus `easy` / `long_run`), `easyAvgHr`, `easyAvgEf`, `easyPct` (rasio durasi `easy`/`long_run` terhadap total durasi lari minggu itu), dan `status8020` (`insufficient` | `balanced` | `too_hard` | `base_building`, memakai `EASY_RATIO_RANGE = [75, 92]` dari `src/engine/thresholds.ts`).
  - **`deltas` (`currentWeek` vs `previousWeek`):** `distanceDeltaKm`, `easyPaceDeltaSec`, `easyHrDeltaBpm` (seluruhnya `null` bila salah satu sisi kosong).

---

## 2. Diff Utama per File

| File | Ringkasan Perubahan |
| --- | --- |
| `src/engine/analytics/progressionStats.ts` | Impor `EASY_RATIO_RANGE`; tambah tipe `WeeklyTrendIntensityStatus`, `WeeklyTrendBlock`, `WeeklyTrendAverage4Weeks`, `WeeklyTrendSummary`, helper `shiftWeekMondayMs`, `classifyWeekly8020`, `summarizeWeekBlock`, dan fungsi ekspor `computeWeeklyTrendSummary`. |
| `src/components/Analitik.tsx` | Impor `computeWeeklyTrendSummary`, `WeeklyTrendIntensityStatus`, dan `fmtPace`; tambah helper `easyRatioToneClass` & memo `weeklyTrend`; render kartu ringkas **Tren Mingguan** (badge `Parsial`, grid 3 kolom **Minggu Ini / Minggu Lalu / Rata 4M** untuk Jarak, Sesi, Easy Pace/HR, Rasio Mudah, strip delta `vs minggu lalu`, catatan jumlah minggu aktif jika `< 4`, serta empty state bersih). Memakai token `bg-surface`, `bg-inset`, `border-white/[0.08]`, `border-white/15`, `text-accent`, `text-zinc-400`, minimal `text-[11px]`, dan `font-mono tabular-nums` khusus angka. |
| `src/analytics/progressionStats.test.ts` | Tambah `describe('computeWeeklyTrendSummary', ...)` berisi 3 tes baru (batas Minggu 23:59 vs Senin 00:01 + `isPartial`; perhitungan metrik/delta/`avg4Weeks`; riwayat kosong & data parsial bebas `NaN`/`Infinity`). |

Potongan inti API baru:
```ts
export function computeWeeklyTrendSummary(
  workouts: ReadonlyArray<Workout>,
  now = Date.now(),
): WeeklyTrendSummary
```

---

## 3. Hasil Verifikasi

- **`npx tsc --noEmit`:** PASS (`0` error)
- **`npm test`:** PASS (`655/655` tes lulus, `53` suite, **+3 tes baru**, `0` fail, `0` cancelled, `0` skipped)
  - `mengelompokkan sesi kalender Senin–Minggu (Minggu 23:59 vs Senin 00:01) dan menandai isPartial`
  - `menghitung totalDistanceKm, easyAvgPaceSecPerKm, easyAvgHr, easyPct, avg4Weeks, dan delta vs minggu lalu`
  - `aman terhadap riwayat kosong dan data parsial (avgPaceSecPerKm 0, 1 sesi) tanpa NaN atau Infinity`
- **`npm run build`:** PASS (`vite build` `9.61s`, CSS `81.64 kB`, PWA precache `35 entries / 3325.36 KiB`)
- **Migrasi Dexie/Backup:** Tidak ada perubahan skema data maupun Mode Puasa.

---

## 4. Catatan Cek Manual Mobile

1. Pastikan grid 3 kolom (`Minggu Ini`, `Minggu Lalu`, `Rata 4M`) pada kartu **Tren Mingguan** di tab **Analitik** tetap lega di layar HP sempit (`360px`) tanpa *overflow* horizontal.
2. Cek keterbacaan nilai `Easy Pace / HR` (`06:10` + `144 bpm`), badge **`Parsial`**, dan pewarnaan `Rasio Mudah` (`emerald-300` seimbang, `amber-400` terlalu berat, `sky-300` fondasi, `zinc-400` data awal).
3. Cek tampilan empty state saat tidak ada lari dalam 5 minggu terakhir (tidak menampilkan `0` atau `NaN`).

---

## 5. Daftar Report Lama yang Dihapus (`docs/reports/`)

Ketiga laporan `.md` lama berikut sudah dipastikan **0 referensi eksternal** di `README.md`, `src/`, dan `docs/internal/` lalu dihapus sehingga hanya `docs/reports/fitur-tren-mingguan.md` yang tersisa:

1. `docs/reports/audit-warna-dan-font.md`
2. `docs/reports/patch-warna-font-fase-1-2.md`
3. `docs/reports/patch-warna-font-fase-3-4.md`
