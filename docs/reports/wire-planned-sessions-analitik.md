# Sambungkan `plannedSessions` ke `Analitik.tsx` — LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Status:** **Selesai (seluruh tes, typecheck, & build lulus)**
- **Cakupan:** *targeted diff minimal* untuk meneruskan `plannedSessions` yang sudah ada di memori aplikasi ke `computeHeadToHeadComparison`, tanpa menambah query baru atau mengubah styling/rumus.

---

## 1. Ringkasan Perubahan

Alur penerusan `plannedSessions`:

```text
App.tsx (engineCtx?.planner.scheduleItems)
  └─> Statistik.tsx (prop opsional plannedSessions)
        └─> Analitik.tsx (prop opsional plannedSessions)
              └─> computeHeadToHeadComparison(workouts, now, plannedSessions)
```

- Tidak ada query Dexie atau pemanggilan store jadwal baru — `App.tsx` sudah memiliki `engineCtx?.planner.scheduleItems` bertipe `readonly PlanSession[]` yang dimemoisasi oleh `useAppEngineContext`.
- `Statistik.tsx` adalah satu-satunya pemanggil `<Analitik ... />` di dalam `src/`.
- `useMemo` `headToHead` di `Analitik.tsx` kini menyertakan `plannedSessions` pada dependency array `[workouts, now, plannedSessions]`.

---

## 2. Diff Utama per File

### `src/App.tsx`
```diff
             <Statistik
               profile={profile}
               workouts={workouts}
+              plannedSessions={engineCtx?.planner.scheduleItems}
               achievements={achievements}
               reload={reload}
               subTab={statistikTab}
```

### `src/components/Statistik.tsx`
```diff
-import type { UserProfile, Workout } from '../analytics/types';
+import type { PlanSession, UserProfile, Workout } from '../analytics/types';
...
 interface StatistikProps {
   profile: UserProfile;
   workouts: Workout[];
+  plannedSessions?: ReadonlyArray<PlanSession>;
   achievements?: ReadonlyArray<AchievementStatus>;
...
 export default function Statistik({
   profile,
   workouts,
+  plannedSessions,
   reload,
...
         <Analitik
           profile={profile}
           workouts={workouts}
+          plannedSessions={plannedSessions}
           embedded
```

### `src/components/Analitik.tsx`
```diff
-import type { UserProfile, Workout } from '../analytics/types';
+import type { PlanSession, UserProfile, Workout } from '../analytics/types';
...
 export default function Analitik({
   profile,
   workouts,
+  plannedSessions,
   embedded = false,
   onOpenGlossary,
   onNavigateToTarget,
 }: {
   profile: UserProfile;
   workouts: Workout[];
+  plannedSessions?: ReadonlyArray<PlanSession>;
...
   const headToHead = useMemo(
-    () => computeHeadToHeadComparison(workouts, now),
-    [workouts, now],
+    () => computeHeadToHeadComparison(workouts, now, plannedSessions),
+    [workouts, now, plannedSessions],
   );
```

### `src/analytics/progressionStats.test.ts`
```diff
-import type { UserProfile, Workout } from './types.ts';
+import type { PlanSession, UserProfile, Workout } from './types.ts';
...
+  it('mengenali easy_strides dari nama jadwal plannedSessions tanpa sessionPatternOverride manual', () => {
+    // 3 sesi jadwal: Easy Run + 4x Strides (-21 hr), Easy Run Santai Z2 (-16 hr), Easy Run + 4x Strides (-1 hr)
+    // Ketiga workout memiliki workoutType: 'easy' dan TANPA sessionPatternOverride.
+    const h2h = computeHeadToHeadComparison(workouts, NOW, plannedSessions);
+    assert.equal(h2h.available, true);
+    assert.equal(h2h.workoutTypeLabel, 'Easy + Strides');
+    assert.equal(h2h.daysBetween, 20);
+    assert.equal(h2h.rows[1].deltaDisplay, '-4 bpm');
+  });
```

---

## 3. Hasil Verifikasi

- **Perintah:** `npx tsc --noEmit && npm test && npm run build`
- **Status:** **LULUS (exit code `0`)**
  - `tsc --noEmit`: **0 error**
  - `npm test`: **`652` pass / `0` fail** (`52` suite, `16.44 s`; `+1` tes baru dibanding Batch 2 `651/651`)
  - `vite build`: selesai (`19.66 s`), PWA `dist/sw.js` (`34 entries`, `3304.13 KiB`)
- **Tes baru ditambahkan:**
  - `src/analytics/progressionStats.test.ts`: `mengenali easy_strides dari nama jadwal plannedSessions tanpa sessionPatternOverride manual`

---

## 4. Catatan Cek Manual

1. Pastikan terdapat dua sesi lari `workoutType: 'easy'` tanpa `sessionPatternOverride` yang tertaut (`linkedScheduleId` atau tanggal + `kind`) ke jadwal bernama mengandung kata kunci **`Strides`** (mis. `Easy Run + 4x Strides`) dengan jarak waktu **14–35 hari**.
2. Buka tab **Statistik → Analitik → Lihat detail → Bandingkan sesi**.
3. Pastikan label jenis sesi di bagian Head-to-Head tampil sebagai **`Easy + Strides`** (dan tidak tertukar dengan sesi `Easy Run` murni yang tanggalnya lebih dekat).
4. Catatan: `engineCtx?.planner.scheduleItems` berasal dari `resolveScheduleItems`, yang memuat `state.customSessions` saat mode mandiri/tanpa tanggal lomba dan memuat jadwal terflatten saat mode target lomba. Bila suatu saat program kustom aktif disimpan terpisah dari `state.customSessions`, sambungan dapat diperluas di `useAppEngineContext.ts` tanpa mengubah `Analitik.tsx` maupun `Statistik.tsx`.
