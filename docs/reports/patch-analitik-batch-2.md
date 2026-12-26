# Patch Analitik Batch 2 — LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Acuan:** `docs/reports/patch-analitik-batch-1.md` & `docs/reports/audit-analitik-menyeluruh.md`
- **Status Umum:** **Selesai (`7/7` poin ditangani — seluruh tes, typecheck, & build lulus)**
- **Batasan yang Dipatuhi:** *targeted diff minimal*, tidak menambah fitur Mode Puasa, tidak mengubah styling global (warna/font), dan tidak memutus kontrak tes eksisting.

---

## 1. Status per Poin (1–7)

| # | Poin Perbaikan | Status | Catatan |
| --- | --- | --- | --- |
| 1 | Pusatkan `ACWR_HIGH_RISK` di `src/engine/analytics/workloadV2.ts` | **Fixed** | Impor `ACWR_HIGH_RISK` dari `../thresholds.ts`; ganti angka hardcoded `1.5` di `classifyEwmaAcwrZone` dan `evaluateDualGuardAcwr`, serta format `zoneLabel` dari `ACWR_SWEET_SPOT_MAX` & `ACWR_HIGH_RISK` tanpa mengubah pembulatan `ewmaAcwr` / `classifyAcwrWithFloor`. |
| 2 | Selaraskan 3 definisi tren EF | **Fixed (Guard & Helper Aman)** / **Deferred (Penyatuan Kontrak Penuh)** | Helper tunggal `resolvePositiveEf` diekspor di `workloadBase.ts` dan dipakai di `workloadV2.ts`, `progressSummary.ts`, `progressionStats.ts`, serta `efTrend`. `workloadV2.ts` kini memakai `EF_IMPROVEMENT_PCT` (bukan `2`) dan guard `Number.isFinite(w.avgHr) && w.avgHr > 0`. Penyatuan cakupan sesi/elevasi/ambang sengaja ditunda agar tidak merusak kontrak produk & tes eksisting (lihat Tabel Bagian 3). |
| 3 | Selaraskan 2 definisi rasio 80/20 | **Fixed** | `calc8020IntensitySplit` di `statistikHelpers.ts` kini mengimpor `EASY_RATIO_RANGE` (`[75, 92]`) dan mengekspor `intensityStatus` 4-nilai yang identik dengan `progressSummary.ts` (`insufficient`, `balanced`, `too_hard`, `base_building`). |
| 4 | Optimasi memoization `src/components/ProgressionChartsCard.tsx` | **Fixed** | Memo `layout` dipecah menjadi `geometry = useMemo(..., [chartData])` (3 plot Bezier SVG tidak dihitung ulang saat `selectedIdx` berubah) dan `layout = useMemo(..., [geometry, selectedIdx])`. Guard `Number.isFinite(e.val) && e.val > 0` ditambahkan pada `paceEntries` / `paceCoords` (serta `efEntries`, `hrEntries`, `cadEntries`). |
| 5 | Migrasi & deduplikasi H2H | **Fixed** | `computeHeadToHeadComparison` menerima `plannedSessions?` opsional, memakai `resolveSessionPattern` & `findPreviousSamePatternWorkout` pada jendela 14–28 hari (fallback 14–35 hari), dan tidak lagi menyamakan `easy_strides` dengan `easy` murni (label `'Easy + Strides'`). Parsing delta H2H disatukan lewat `parseHeadToHeadDeltas` di `analyticsNarrative.ts` dan dipakai ulang oleh `Analitik.tsx` (`buildH2HSummary`). |
| 6 | Audit konstanta `SLEEP_*_THRESHOLD` di `src/engine/thresholds.ts` | **Fixed (Dipertahankan)** | **Jangan dihapus** — ketiga konstanta (`SLEEP_LOW_THRESHOLD`, `SLEEP_MODERATE_ADAPT_THRESHOLD`, `SLEEP_PRIMA_THRESHOLD`) masih aktif dipakai oleh `src/engine/recovery/sleepModel.ts`, `src/engine/planner/adaptiveEngine.ts`, `src/engine/planner/templates/beginner8020Template.ts`, serta re-export `src/engine/index.ts`. |
| 7 | Unit test minimal | **Fixed** | `+6` tes baru ditambahkan di `engineV2.test.ts` (+1), `progressionStats.test.ts` (+2), `analyticsNarrative.test.ts` (+1), dan `statistikHelpers.test.ts` (+2). |

---

## 2. Diff Utama per File

### `src/engine/analytics/workloadBase.ts`
```diff
+/** Ambil nilai EF valid (> 0, finite) dari field tersimpan atau hitung ulang dari jarak/durasi/HR. */
+export function resolvePositiveEf(
+  w: Pick<Workout, 'efficiencyFactor' | 'distanceKm' | 'durationSec' | 'avgHr'>,
+): number | null {
+  if (
+    w.efficiencyFactor != null &&
+    Number.isFinite(w.efficiencyFactor) &&
+    w.efficiencyFactor > 0
+  ) {
+    return w.efficiencyFactor;
+  }
+  return efficiencyFactor(w);
+}
...
-      .map((w) => {
-        const ef = w.efficiencyFactor ?? efficiencyFactor(w);
-        return ef != null && Number.isFinite(ef) && ef > 0 ? ef : null;
-      })
-      .filter((v): v is number => v != null);
+      .map((w) => resolvePositiveEf(w))
+      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
```

### `src/engine/analytics/workloadV2.ts`
```diff
 import {
+  ACWR_HIGH_RISK,
   ACWR_SWEET_SPOT_MAX,
   ACWR_SWEET_SPOT_MIN,
   CHRONIC_BASELINE_MIN_TRIMP,
   DRIFT_MIN_WORK_SEC,
+  EF_IMPROVEMENT_PCT,
   MAX_VALID_HR_BPM,
   MIN_VALID_HR_BPM,
 } from '../thresholds.ts';
-import { efficiencyFactor } from './workloadBase.ts';
+import { resolvePositiveEf } from './workloadBase.ts';
...
-  if (acwr <= 1.5) {
+  if (acwr <= ACWR_HIGH_RISK) {
     return {
       zone: 'caution',
       status: 'high_fatigue',
-      zoneLabel: 'Waspada (1,3–1,5)',
+      zoneLabel: `Waspada (${ACWR_SWEET_SPOT_MAX.toFixed(1).replace('.', ',')}–${ACWR_HIGH_RISK.toFixed(1).replace('.', ',')})`,
     };
   }
   return {
     zone: 'high_fatigue',
     status: 'high_fatigue',
-    zoneLabel: 'Risiko Tinggi (> 1,5)',
+    zoneLabel: `Risiko Tinggi (> ${ACWR_HIGH_RISK.toFixed(1).replace('.', ',')})`,
   };
...
-    const ef = w.efficiencyFactor ?? efficiencyFactor(w);
+    const ef = resolvePositiveEf(w);
...
-    if (ef != null && Number.isFinite(ef) && ef > 0 && w.avgHr && isZone2Or3Run(w, hrBounds)) {
+    if (ef != null && w.avgHr != null && Number.isFinite(w.avgHr) && w.avgHr > 0 && isZone2Or3Run(w, hrBounds)) {
...
-  const efImproving = efChangePct != null && efChangePct >= 2;
+  const efImproving = efChangePct != null && efChangePct >= EF_IMPROVEMENT_PCT;
...
-  const isHighPeak = peakAcwr != null && peakAcwr > 1.5;
+  const isHighPeak = peakAcwr != null && peakAcwr > ACWR_HIGH_RISK;
```

### `src/engine/analytics/progressSummary.ts`
```diff
-import { efficiencyFactor } from './workloadBase.ts';
+import { resolvePositiveEf } from './workloadBase.ts';
...
-      ef: w.efficiencyFactor ?? efficiencyFactor(w),
+      ef: resolvePositiveEf(w),
...
-      item.ef != null && Number.isFinite(item.ef));
+      item.ef != null && Number.isFinite(item.ef) && item.ef > 0);
...
-        ef: isEfComparable ? (w.efficiencyFactor ?? efficiencyFactor(w)) : null,
+        ef: isEfComparable ? resolvePositiveEf(w) : null,
```

### `src/components/statistikHelpers.ts`
```diff
+import { EASY_RATIO_RANGE, MAX_VALID_HR_BPM, MIN_VALID_HR_BPM } from '../analytics/thresholds.ts';
+export type Intensity8020Status = 'insufficient' | 'balanced' | 'too_hard' | 'base_building';
 export interface Intensity8020Summary {
   ...
+  intensityStatus: Intensity8020Status;
   statusLabel: string;
   isIdeal: boolean;
 }
...
+  const [easyMinPct, easyMaxPct] = EASY_RATIO_RANGE;
   const easyPct = Math.round((easySec / totalSec) * 100);
   const hardPct = Math.max(0, 100 - easyPct);
-  const isIdeal = easyPct >= 75;
-  const statusLabel = isIdeal ? 'Ideal ≥75% Mudah' : easyPct >= 60 ? 'Perlu lebih santai' : 'Terlalu keras';
+  if (easyPct >= easyMinPct && easyPct <= easyMaxPct) {
+    intensityStatus = 'balanced'; isIdeal = true; statusLabel = `Ideal ${easyMinPct}–${easyMaxPct}% Mudah`;
+  } else if (easyPct > easyMaxPct) {
+    intensityStatus = 'base_building'; isIdeal = false; statusLabel = `Fondasi Aerobik (>${easyMaxPct}%)`;
+  } else {
+    intensityStatus = 'too_hard'; isIdeal = false; statusLabel = easyPct >= 60 ? 'Perlu lebih santai' : 'Terlalu keras';
+  }
```

### `src/components/ProgressionChartsCard.tsx`
```diff
-  const layout = useMemo(() => {
+  const geometry = useMemo(() => {
     ...
+    const paceEntries = pts
+      .map((p, idx) => ({ p, idx, val: p.paceSecPerKm }))
+      .filter((e) => Number.isFinite(e.val) && e.val > 0);
     // (guard Number.isFinite && > 0 juga ditambahkan pada efEntries, hrEntries, cadEntries)
     ...
-  }, [chartData, selectedIdx]);
+  }, [chartData]);
+
+  const layout = useMemo(() => {
+    if (!geometry) return null;
+    const n = geometry.pts.length;
+    const safeIdx = selectedIdx != null && selectedIdx >= 0 && selectedIdx < n ? selectedIdx : n - 1;
+    return { ...geometry, safeIdx, activePt: geometry.pts[safeIdx] };
+  }, [geometry, selectedIdx]);
```

### `src/engine/analytics/progressionStats.ts`
```diff
+import {
+  findPreviousSamePatternWorkout,
+  matchPlanForWorkout,
+  PATTERN_PROFILES,
+  resolveSessionPattern,
+} from './sessionPatterns.ts';
...
-  let ef: number | null = w.efficiencyFactor != null && Number.isFinite(w.efficiencyFactor) && w.efficiencyFactor > 0 ? w.efficiencyFactor : efficiencyFactor(w);
+  let ef: number | null = resolvePositiveEf(w);
...
-    const efs = items.map(({ m }) => m.ef).filter((v): v is number => v != null && v > 0);
+    const efs = items.map(({ m }) => m.ef).filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
...
 export function computeHeadToHeadComparison(
   workouts: ReadonlyArray<Workout>,
   now = Date.now(),
+  plannedSessions?: ReadonlyArray<PlanSession>,
 ): HeadToHeadComparison {
   ...
+  const latestPlan = matchPlanForWorkout(latest, plannedSessions);
+  const latestPattern = resolveSessionPattern(latest, latestPlan);
+  const typeLabel =
+    latestPattern === 'easy_strides'
+      ? PATTERN_PROFILES.easy_strides.label
+      : (TYPE_LABEL_ID[latest.workoutType] ?? PATTERN_PROFILES[latestPattern].label);
+  const baseline =
+    findPreviousSamePatternWorkout(latest, latestPattern, in2to4Weeks, plannedSessions) ??
+    findPreviousSamePatternWorkout(latest, latestPattern, in2to5Weeks, plannedSessions) ??
+    null;
```

### `src/engine/analytics/analyticsNarrative.ts` & `src/components/Analitik.tsx`
```diff
+export interface ParsedH2HDeltas {
+  paceSecDelta: number | null;
+  hrBpmDelta: number | null;
+  efPctDelta: number | null;
+  cadenceSpmDelta: number | null;
+}
+export function parseHeadToHeadDeltas(headToHead: HeadToHeadComparison): ParsedH2HDeltas { ... }
```
```diff
 // src/components/Analitik.tsx
-  const parseNum = ...;
-  const paceDelta = parseNum(paceRow?.deltaDisplay);
-  const hrDelta = parseNum(hrRow?.deltaDisplay);
+  const { paceSecDelta: paceDelta, hrBpmDelta: hrDelta } = parseHeadToHeadDeltas(headToHead);
```

---

## 3. Keputusan Penyelarasan EF & 80/20

### A. Tiga Definisi Tren EF (Sebelum vs Sesudah)

| Modul | Sebelum | Sesudah | Keputusan Teknis |
| --- | --- | --- | --- |
| `workloadV2.ts` (`calcWorkloadMetricsV2`) | Z2–Z3 (`avgHr` atau `easy`/`long_run`), EF mentah inline, jendela 14 vs 14–28 hr, ambang hardcoded `>= 2%` | Sama untuk cakupan Z2–Z3 & jendela; memakai `resolvePositiveEf`, guard `Number.isFinite(w.avgHr) && w.avgHr > 0`, dan konstanta `EF_IMPROVEMENT_PCT` (`2%`) | Mempertahankan semantik aerobik Z2–Z3 untuk `raceEvaluation.ts` tanpa hardcode ambang. |
| `progressSummary.ts` (`compareProgress`) | `easy`/`long_run`, EF mentah inline tanpa cek `> 0` pada filter, filter elevasi `EF_MAX_GRADE_ELEV_M_PER_KM` (`15 m/km`), ambang `+2% / -2%` | Memakai `resolvePositiveEf` + filter `Number.isFinite(ef) && ef > 0`; filter elevasi GAP & ambang `EF_IMPROVEMENT_PCT`/`EF_DECLINE_PCT` dipertahankan | Menjaga perbandingan progresi siklus tetap bebas bias tanjakan (`elevationGain`). |
| `progressionStats.ts` (`computeDevelopmentStatus30d`) | Semua sesi lari (`non-walk`), EF fase aktif (`extractActiveRunMetrics`), jendela 14 vs 14–28 hr, ambang `+1.5% / -3%` | Memakai `resolvePositiveEf` & guard `Number.isFinite(v) && v > 0` pada ringkasan `efs`; cakupan fase aktif & ambang `+1.5% / -3%` dipertahankan | Menyatukan penuh ke filter elevasi/Z2–Z3 akan mengubah status badge & memutus ekspektasi tes `progressionStats.test.ts`. |

### B. Dua Definisi Rasio 80/20 (Sebelum vs Sesudah)

| Modul | Sebelum | Sesudah | Keputusan Teknis |
| --- | --- | --- | --- |
| `progressSummary.ts` (`compareProgress`) | Basis tipe sesi (`easy`/`long_run`), rentang `EASY_RATIO_RANGE` (`[75, 92]`), status 4 nilai (`insufficient`, `balanced`, `too_hard`, `base_building`) | Tidak berubah (acuan standar) | Tetap berbasis tipe sesi untuk laporan siklus. |
| `statistikHelpers.ts` (`calc8020IntensitySplit`) | Basis durasi zona HR (fallback tipe sesi), hardcoded `easyPct >= 75`, **tanpa** `base_building` (`> 92%` dianggap `Ideal`) | Memakai `EASY_RATIO_RANGE` (`[75, 92]`), menambah `intensityStatus` 4 nilai identik (`balanced` = `isIdeal: true`, `> 92%` = `base_building` dengan `isIdeal: false`) | Rentang & klasifikasi kini 100% seragam; perbedaan basis (zona HR vs tipe sesi) dipertahankan sesuai peruntukan masing-masing. |

---

## 4. Hasil Verifikasi

- **Perintah:** `npx tsc --noEmit && npm test && npm run build`
- **Status:** **LULUS (exit code `0`)**
  - `tsc --noEmit`: **0 error**
  - `npm test`: **`651` pass / `0` fail** (`52` suite, `17.68 s`; `+6` tes dari baseline Batch 1 `645/645`)
  - `vite build`: selesai (`17.34 s`), PWA `dist/sw.js` (`34 entries`, `3304.02 KiB`)
- **Tes baru / diubah:**
  - `src/analytics/engineV2.test.ts` (+1): `Batch 2: ACWR_HIGH_RISK konsisten di classifyEwmaAcwrZone & evaluateDualGuardAcwr serta resolvePositiveEf aman`
  - `src/analytics/progressionStats.test.ts` (+2):
    - `Batch 2: tidak menyamakan easy_strides dengan easy murni saat baseline pola sama belum ada`
    - `Batch 2: memasangkan easy_strides dengan easy_strides sebelumnya walau ada easy murni lebih dekat`
  - `src/engine/analytics/analyticsNarrative.test.ts` (+1): `Batch 2: parseHeadToHeadDeltas mem-parsing delta tunggal secara konsisten`
  - `src/components/statistikHelpers.test.ts` (+2 & +assertion `intensityStatus`):
    - `Batch 2: calc8020IntensitySplit membedakan balanced (75–92%) vs base_building (>92%)`
    - `Batch 2: ProgressionChartsCard memisahkan memo geometry dari selectedIdx dan memfilter pace finite > 0`

---

## 5. Sisa Risiko / TODO

- **Cek manual UI mobile:**
  - Uji *pointer scrubbing* pada `ProgressionChartsCard` (tab Efisiensi, Pace & HR, Kadens) di layar HP/tablet untuk memastikan respons terasa ringan dan tidak ada lonjakan SVG.
  - Periksa tampilan label baru `'Fondasi Aerobik (>92%)'` dan `'Ideal 75–92% Mudah'` bila suatu kartu UI menampilkan `calc8020IntensitySplit().statusLabel`.
- **Tindak lanjut opsional:**
  - `Analitik.tsx` belum menerima prop `plannedSessions`, sehingga resolusi `sessionPattern` pada H2H otomatis mengandalkan `workout.sessionPatternOverride` dan `workout.workoutType`. Bila ke depan ingin mengenali `easy_strides` dari nama jadwal program tanpa override manual di tab Analitik, teruskan `plannedSessions` ke `computeHeadToHeadComparison(workouts, now, plannedSessions)`.
  - Konstanta `SLEEP_LOW_THRESHOLD`, `SLEEP_MODERATE_ADAPT_THRESHOLD`, dan `SLEEP_PRIMA_THRESHOLD` di `src/engine/thresholds.ts:122-129` masih terhubung ke `sleepModel.ts`, `adaptiveEngine.ts`, dan `beginner8020Template.ts`; audit pembersihan terpisah diperlukan jika seluruh jalur adaptasi tidur lama suatu saat dipensiunkan.
