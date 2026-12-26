# Patch Analitik Batch 1 — LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Acuan:** `docs/reports/audit-analitik-menyeluruh.md`
- **Status Umum:** **Selesai (`8/8` poin ditangani — seluruh tes & build lulus)**
- **Batasan yang Dipatuhi:** *targeted diff minimal*, tidak menyatukan ulang 3 definisi EF, tidak menambah fitur Mode Puasa, dan tidak mengubah file di luar daftar tugas.

---

## 1. Status per Poin (1–8)

| # | Poin Perbaikan | Status | Catatan |
| --- | --- | --- | --- |
| 1 | `src/engine/thresholds.ts` — tambah & ekspor `ACWR_HIGH_RISK = 1.5` | **Fixed** | Konstanta terpusat diekspor di `src/engine/thresholds.ts:16` dan otomatis tersedia lewat re-export `src/analytics/thresholds.ts`. |
| 2 | `src/engine/analytics/progressionStats.ts` — guard `ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP`, format ACWR `1.3001–1.3049`, & `runsCurrent14Count === 0` di `summaryText` | **Fixed** | Helper `formatAcwrAboveLimit` diekspor, badge `'Beban Terlalu Cepat'` kini mensyaratkan `hasMatureChronic`, dan `runsCurrent14Count === 0 && runsPrev14Count > 0` mengembalikan pesan absen 14 hari (bukan `"fase adaptasi stabil"`). |
| 3 | `src/components/Analitik.tsx` — pakai `ACWR_HIGH_RISK`, tampilan ACWR 3 desimal di batas `1.3001–1.3049`, & guard `buildH2HSummary` | **Fixed** | Kartu ACWR & `aria-label` memakai `acwrDisplay` dan `ACWR_HIGH_RISK`; `buildH2HSummary` memakai guard `Math.round(Math.abs(...)) > 0` untuk pace & HR (EF tidak diformat oleh `buildH2HSummary`, dan di `analyticsNarrative.ts:121` sudah terjaga `Number(Math.abs(val).toFixed(1)) > 0`). |
| 4 | `src/parsers/detectActivityCategory.ts` — `MIN_WORK_BOUT_SEC` (`20 dtk`) & deteksi dini **Easy + Strides** | **Fixed** | Syarat `workLaps` dinaikkan ke `MIN_WORK_BOUT_SEC` (`20 dtk`). Profil blok easy panjang dominan (`>= 600 dtk && >= 65%` total durasi) + rep `run` pendek di akhir (`avg/median <= 45 dtk`, `distanceKm <= 0.25`) mengembalikan `false` (tetap `'easy'`). Billat 30-30 dan interval `2×120 dtk` tetap `'interval'`. |
| 5 | `src/engine/analytics/progressSummary.ts` — `cardiacDrift` dengan `{ durationSec, walkShare }` & guard numerik | **Fixed** | Pemanggilan `cardiacDrift` di `summarizeWindow` dan `compareProgress` kini meneruskan `{ durationSec, walkShare: getWorkoutWalkShare(w) }`. Filter validitas `date`, `distanceKm > 0`, `durationSec > 0`, dan `avgPaceSecPerKm > 0` diterapkan pada `summarizeWindow`, `bothEasyElev`, dan `series`. |
| 6 | `src/components/statistikHelpers.ts` — bobot lap parsial di `calc8020IntensitySplit` | **Fixed** | `lapDur` kini dihitung sebagai `lap.paceSec * distKm` menggunakan `lap.distM / 1000` (fallback `1` bila `distM` tidak valid/kosong). |
| 7 | `src/engine/analytics/analyticsNarrative.ts` — komentar penjelas `hrDelta >= 4` vs `>= 5` | **Fixed** | Komentar singkat ditambahkan tepat di atas pengecekan `hrDelta >= 4` (`watch`). |
| 8 | Unit test minimal di 4 file tes | **Fixed** | `6` tes baru ditambahkan di `detectActivityCategory.test.ts` (+1), `progressionStats.test.ts` (+3), `progressSummary.test.ts` (+1), dan `statistikHelpers.test.ts` (+1). |

---

## 2. Diff Utama per File

### `src/engine/thresholds.ts`
```diff
 /** ACWR batas atas zona aman (sweet spot). Di atas 1.30 memicu deload / penurunan beban. */
 export const ACWR_SWEET_SPOT_MAX = 1.3;
 
+/** ACWR batas atas kategori waspada; di atas 1.50 masuk kategori risiko tinggi. */
+export const ACWR_HIGH_RISK = 1.5;
```

### `src/engine/analytics/progressionStats.ts`
```diff
-import { ACWR_SWEET_SPOT_MAX, ACTIVE_RUN_PACE_MAX_SEC } from '../thresholds.ts';
+import {
+  ACWR_SWEET_SPOT_MAX,
+  ACTIVE_RUN_PACE_MAX_SEC,
+  CHRONIC_BASELINE_MIN_TRIMP,
+} from '../thresholds.ts';
...
+export function formatAcwrAboveLimit(acwr: number, limit = ACWR_SWEET_SPOT_MAX): string {
+  const limitLabel = limit.toFixed(2).replace('.', ',');
+  if (Number(acwr.toFixed(2)) <= limit) {
+    return `sedikit di atas batas aman ${limitLabel} (ACWR ${acwr.toFixed(3).replace('.', ',')})`;
+  }
+  return `ke ${acwr.toFixed(2).replace('.', ',')} (di atas batas aman ${limitLabel})`;
+}
...
   const workload = calcWorkloadMetricsV2(workouts, profile, now);
   const ewmaAcwr = workload.ewmaAcwr;
+  const hasMatureChronic =
+    Number.isFinite(workload.ewmaChronic) && workload.ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP;
...
-  if (ewmaAcwr != null && ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
+  if (hasMatureChronic && ewmaAcwr != null && ewmaAcwr > ACWR_SWEET_SPOT_MAX) {
     badge = 'Beban Terlalu Cepat';
...
-      `Rasio beban EWMA ACWR naik ke ${ewmaAcwr.toFixed(2).replace('.', ',')} (di atas batas aman 1,30), menandakan lonjakan beban terlalu cepat dalam 7 hari terakhir.`,
+      `Rasio beban EWMA ACWR naik ${formatAcwrAboveLimit(ewmaAcwr, ACWR_SWEET_SPOT_MAX)}, menandakan lonjakan beban terlalu cepat dalam 7 hari terakhir.`,
...
+  } else if (currentRuns.length === 0 && prevRuns.length > 0) {
+    sentences.push(
+      'Belum ada sesi lari dalam 14 hari terakhir dibanding 2 minggu sebelumnya.',
+    );
+    sentences.push('Mulai kembali dengan lari santai ringan agar perbandingan periode kembali aktif.');
   } else if (prevRuns.length === 0) {
```

### `src/components/Analitik.tsx`
```diff
 import {
+  ACWR_HIGH_RISK,
   ACWR_SWEET_SPOT_MAX,
   ACWR_SWEET_SPOT_MIN,
   CURRENT_PARSER_VERSION,
 } from '../analytics/thresholds';
...
-  if (paceDelta != null && paceDelta !== 0) { ... Math.round(Math.abs(paceDelta)) ... }
-  if (hrDelta != null && hrDelta !== 0) { ... Math.round(Math.abs(hrDelta)) ... }
+  if (paceDelta != null) {
+    const absPace = Math.round(Math.abs(paceDelta));
+    if (absPace > 0) { ... }
+  }
+  if (hrDelta != null) {
+    const absHr = Math.round(Math.abs(hrDelta));
+    if (absHr > 0) { ... }
+  }
...
+  const acwrDisplay =
+    acwrVal != null && Number.isFinite(acwrVal)
+      ? dec(
+          acwrVal,
+          acwrVal > ACWR_SWEET_SPOT_MAX && Number(acwrVal.toFixed(2)) <= ACWR_SWEET_SPOT_MAX
+            ? 3
+            : 2,
+        )
+      : '–';
...
-    if (acwrVal > 1.5) {
+    if (acwrVal > ACWR_HIGH_RISK) {
       return {
         label: 'Risiko tinggi',
         cls: 'text-rose-400',
-        note: 'Beban 7 hari melampaui 1,50. Prioritaskan istirahat atau lari ringan.',
+        note: `Beban 7 hari melampaui ${dec(ACWR_HIGH_RISK, 2)}. Prioritaskan istirahat atau lari ringan.`,
       };
     }
...
-                {acwrVal != null ? dec(acwrVal, 2) : '–'}
+                {acwrDisplay}
...
-                aria-label={`Rasio beban ${dec(acwrVal!, 2)}, rentang aman ${dec(ACWR_SWEET_SPOT_MIN, 2)} sampai ${dec(ACWR_SWEET_SPOT_MAX, 2)}`}
+                aria-label={`Rasio beban ${acwrDisplay}, rentang aman ${dec(ACWR_SWEET_SPOT_MIN, 2)} sampai ${dec(ACWR_SWEET_SPOT_MAX, 2)}`}
```

### `src/parsers/detectActivityCategory.ts`
```diff
+import { MIN_WORK_BOUT_SEC } from '../engine/analytics/activityInsightsTypes.ts';
...
-  const workLaps = intervalLaps.filter((l) => l.stepType === 'run' && l.durationSec >= 15);
+  const workLaps = intervalLaps.filter(
+    (l) => l.stepType === 'run' && l.durationSec >= MIN_WORK_BOUT_SEC,
+  );
   const recoverLaps = intervalLaps.filter((l) => l.stepType === 'recover' && l.durationSec >= 10);
   if (workLaps.length < 2 || recoverLaps.length < 1) return false;
+  // Guard Easy + Strides: blok non-recover/cooldown >= 300 dtk berjumlah >= 600 dtk & >= 65% durasi total,
+  // serta seluruh rep 'run' setelah blok panjang tsb memiliki jarak <= 0.25 km dan avg/median durasi <= 45 dtk -> return false.
```

### `src/engine/analytics/progressSummary.ts`
```diff
+import { getWorkoutWalkShare } from '../core/walkShare.ts';
...
-  const list = workouts.filter((w) => w.workoutType !== 'walk' && w.date > startMs && w.date <= endMs);
+  const list = workouts.filter(
+    (w) =>
+      w.workoutType !== 'walk' &&
+      Number.isFinite(w.date) &&
+      w.date > startMs &&
+      w.date <= endMs &&
+      Number.isFinite(w.distanceKm) &&
+      w.distanceKm > 0 &&
+      Number.isFinite(w.durationSec) &&
+      w.durationSec > 0,
+  );
...
-    .map((w) => cardiacDrift(w.laps))
+    .map((w) => cardiacDrift(w.laps, { durationSec: w.durationSec, walkShare: getWorkoutWalkShare(w) }))
...
-    easyAvgPaceSec: avg(easyRuns.map((w) => w.avgPaceSecPerKm)),
+    easyAvgPaceSec: avg(
+      easyRuns.map((w) => w.avgPaceSecPerKm).filter((p) => Number.isFinite(p) && p > 0),
+    ),
```
*(Guard validitas `date`/`distanceKm`/`durationSec`, `easyPaceSec`, dan `cardiacDrift(..., { durationSec, walkShare })` yang sama juga diterapkan di `bothEasyElev` dan `series` pada `compareProgress`.)*

### `src/components/statistikHelpers.ts`
```diff
       for (const lap of hrLaps) {
-        const lapDur = lap.paceSec;
+        const distKm =
+          lap.distM != null && Number.isFinite(lap.distM) && lap.distM > 0 ? lap.distM / 1000 : 1;
+        const lapDur = lap.paceSec * distKm;
```

### `src/engine/analytics/analyticsNarrative.ts`
```diff
+    // Ambang peringatan dini (watch) sengaja 1 bpm lebih rendah dari pemicu 'Butuh Pemulihan' (>= 5 bpm di progressionStats.ts).
     if (hrDelta != null && hrDelta >= 4 && !usedInHeadline.has('hr')) {
```

---

## 3. Hasil Verifikasi

### Tes Fokus (5 file)
- **Perintah:** `node --experimental-strip-types --test src/analytics/progressSummary.test.ts src/analytics/progressionStats.test.ts src/engine/analytics/analyticsNarrative.test.ts src/parsers/detectActivityCategory.test.ts src/components/statistikHelpers.test.ts`
- **Status:** **LULUS (`57` tes / `8` suite / `57` pass / `0` fail, `1934.22 ms`)**
- **Tes baru yang ditambahkan (+6 tes):**
  - `src/parsers/detectActivityCategory.test.ts`: `Batch 1: membedakan Easy + Strides (tetap easy) dari Billat 30-30 (tetap interval)` (termasuk varian 20 dtk & 15 dtk strides).
  - `src/analytics/progressionStats.test.ts`:
    - `menahan badge Beban Terlalu Cepat saat ewmaChronic < 30 walau ACWR > 1.30`
    - `tidak menulis "fase adaptasi stabil" pada summaryText saat absen 14 hari terakhir`
    - `memformat ACWR 1.304 dengan 3 desimal agar tidak kontradiktif dengan batas 1,30`
  - `src/analytics/progressSummary.test.ts`: `Batch 1: mengabaikan avgPaceSecPerKm: 0 dan sesi easy < 20 menit dari avgDriftPct`
  - `src/components/statistikHelpers.test.ts`: `calc8020IntensitySplit memboboti lap parsial sesuai distM/1000`

### Verifikasi Penuh & Build
- `npx tsc --noEmit && npm test && npm run build`: **LULUS (exit code `0`)**
  - `npm test`: **`645` tes / `52` suite / `645` pass / `0` fail** (`23.42 s`)
  - `vite build`: selesai (`18.34 s`), PWA `dist/sw.js` (`34 entries`, `3303.58 KiB`).
- `compile_applet` & `lint_applet`: **LULUS** (`Build succeeded`, `tsc --noEmit` bersih).

---

## 4. Sisa Risiko / TODO (Untuk Batch 2 / Cek Manual)

- **Cek manual UI di `Analitik.tsx`:** pastikan tampilan kartu beban tetap rapi bila angka ACWR melebar menjadi 3 desimal (`1,304`) pada layar HP/tablet sempit, dan pastikan `buildH2HSummary` tidak menampilkan `"0 dtk/km"` pada data nyata.
- **Lanjutan ke Batch 2 (sengaja tidak disentuh di Batch 1):**
  - Ganti hardcoded `1.5` di `src/engine/analytics/workloadV2.ts:54,793` agar ikut memakai `ACWR_HIGH_RISK`.
  - Selaraskan 3 definisi tren EF (`progressionStats.ts` vs `progressSummary.ts` vs `workloadV2.ts`) dan 2 definisi 80/20 (`statistikHelpers.ts` vs `progressSummary.ts`).
  - Optimasi `layout` `useMemo` di `src/components/ProgressionChartsCard.tsx:83-217` agar tidak menghitung ulang semua 3 plot saat scrubbing `selectedIdx`.
  - Pertimbangkan migrasi `computeHeadToHeadComparison` dari `workoutType` ke `sessionPattern` (`findPreviousSamePatternWorkout`) serta penghilangan duplikasi parser H2H antara `Analitik.tsx` dan `analyticsNarrative.ts`.
  - Periksa penggunaan `SLEEP_*_THRESHOLD` di `src/engine/thresholds.ts:119-126` terhadap `sleepScheduleAdaptation.test.ts` sebelum menghapus konstanta lama.
  - Perluasan fitur tren mingguan & toleransi mode puasa/Ramadan sesuai peta di `docs/reports/audit-analitik-menyeluruh.md` bagian 4.
  - Catatan: `calcWorkloadMetricsV2` saat ini membulatkan `ewmaAcwr` ke 2 desimal (`workloadV2.ts:450`), sehingga guard 3 desimal di `Analitik.tsx` dan `formatAcwrAboveLimit` berperan sebagai pengaman bila nilai mentah 3+ desimal dikirim.
