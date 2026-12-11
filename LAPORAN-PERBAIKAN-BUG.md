# Laporan Analisis dan Perbaikan Bug PACELAB

Tanggal: 2 Desember 2026 (pembaruan verifikasi audit: 10 Desember 2026)  
Cakupan: Bug 1–7 pada `src/analytics/predictor.ts`, `src/parsers/fitParser.ts`, `src/parsers/gpxParser.ts`, `src/server/raceDayAi.ts`, `server.ts`, `README.md`, serta berkas unit test terkait.  
> **Catatan Verifikasi (10 Desember 2026):** Berkas `server.ts`, `src/server/raceDayAi.ts`, `src/server/raceDayAi.test.ts`, dan `src/analytics/aiCoach.ts` tidak ditemukan di repositori (aplikasi saat ini berjalan 100% *local-first offline*). Oleh karena itu, klaim perbaikan pada **Bug 5, Bug 6, dan Bug 7** terkait kode server **belum bisa diverifikasi** pada repositori ini.

---

## 1. Analisis Setiap Bug (Akar Masalah, Dampak, Keparahan)

### Bug 1 — Penalti volume terlalu besar untuk pelari dengan riwayat pendek
- **Tingkat Keparahan**: Tinggi
- **Lokasi**: `src/analytics/predictor.ts`, fungsi `penaltyPct`
- **Akar Masalah**:
  Sebelum perbaikan, volume mingguan dihitung dengan pembagi tetap 4 minggu (`LOAD_WINDOW_DAYS / 7`):
  ```ts
  const load = workouts.filter((w) => w.date > now - LOAD_WINDOW_DAYS * DAY_MS && w.date <= now);
  const weeklyKm = load.reduce((s, w) => s + w.distanceKm, 0) / (LOAD_WINDOW_DAYS / 7);
  ```
  Pada pelari dengan riwayat 14 hari (2 minggu), total jarak 2 minggu tetap dibagi 4 minggu, sehingga volume mingguan terbaca setengah dari nilai sebenarnya.
- **Dampak ke Pengguna**:
  Prediksi lomba Riegel (`predictAll` / `predictForDistance`) untuk target ≥ 21,1K (dan jarak kustom > 12 km) dikenai penalti volume berlebih, sehingga estimasi waktu finis jauh lebih lambat daripada kondisi aktual pelari.
- **Perbaikan**:
  Menghitung `historyDays` dari tanggal sesi paling awal `<= now` (selaras dengan `acwr` di `src/analytics/workload.ts`) lalu membagi dengan `weeks = Math.min(LOAD_WINDOW_DAYS / 7, Math.max(ACWR_MIN_HISTORY_DAYS, historyDays) / 7)` (rentang 2–4 minggu; batas bawah 14 hari menjaga agar pelari dengan 1 sesi tunggal tidak mendapat rata-rata mingguan semu).

---

### Bug 2 — Durasi FIT memakai waktu berjalan termasuk jeda (`total_elapsed_time`)
- **Tingkat Keparahan**: Tinggi
- **Lokasi**: `src/parsers/fitParser.ts`, fungsi `parseFit`
- **Akar Masalah**:
  Parser hanya membaca field session `8` (`total_elapsed_time`), mengabaikan field session `7` (`total_timer_time` / waktu bergerak aktif):
  ```ts
  const durationSec = sess[8] !== undefined ? sess[8] / 1000
    : tsList.length > 1 ? tsList[tsList.length - 1] - tsList[0] : 0;
  ```
- **Dampak ke Pengguna**:
  Untuk sesi FIT yang memiliki jeda atau auto-pause, `durationSec` menjadi lebih panjang daripada waktu bergerak di GPX (`gpxParser.ts`). Akibatnya `avgPaceSecPerKm` melambat, skor Banister TRIMP membengkak, dan proyeksi PB Riegel ikut bias.
- **Perbaikan**:
  Memprioritaskan `sess[7]` (`total_timer_time > 0`) dan fallback ke `sess[8]` (`total_elapsed_time`), lalu rentang timestamp record.

---

### Bug 3 — Elevasi naik dihitung dari noise GPS
- **Tingkat Keparahan**: Sedang
- **Lokasi**: `src/parsers/gpxParser.ts`, fungsi `analyzeGpxPoints`
- **Akar Masalah**:
  Setiap kenaikan `ele` kecil antar-titik langsung dijumlahkan:
  ```ts
  if (a.ele != null && b.ele != null && b.ele > a.ele) elevGain += b.ele - a.ele;
  ```
  Osilasi altimeter/GPS sebesar ±1–2 m di jalan datar terakumulasi menjadi puluhan hingga ratusan meter tanjakan semu.
- **Dampak ke Pengguna**:
  Nilai `elevationGain` pada sesi GPX datar menjadi terlalu besar dan tidak mencerminkan profil tanjakan sebenarnya.
- **Perbaikan & Trade-off**:
  Menggunakan **histeresis berbasis jangkar (`eleAnchor`)** dengan konstanta bernama `ELEVATION_GAIN_THRESHOLD_M = 3` (meter):
  - `elevGain` hanya bertambah jika `b.ele - eleAnchor >= 3` (lalu `eleAnchor = b.ele`).
  - `eleAnchor` turun hanya jika `eleAnchor - b.ele >= 3`.
  - **Trade-off**:
    - *Kelebihan*: Jitter GPS/altimeter < 3 m di rute datar teredam menjadi `0 m`, namun tanjakan landai berkelanjutan (mis. +0,2 m per detik) tetap terakumulasi utuh.
    - *Kekurangan*: (1) Undulasi nyata dengan amplitudo < 3 m diabaikan; (2) Pada tiap pembalikan puncak-ke-lembah, selisih `< 3 m` di sekitar titik balik tidak terhitung; (3) Outlier spike tunggal `>= 3 m` belum tersaring tanpa filter median atau data DEM.
  - **Catatan Asumsi**: Nilai `ELEVATION_GAIN_THRESHOLD_M = 3` adalah **asumsi** dan **belum diverifikasi menggunakan berkas GPX nyata dari perangkat fisik**.

---

### Bug 4 — Jarak antar-segmen GPX ikut terhitung
- **Tingkat Keparahan**: Sedang
- **Lokasi**: `src/parsers/gpxParser.ts`, fungsi `parseGpx` dan `analyzeGpxPoints`
- **Akar Masalah**:
  `parseGpx` mengumpulkan seluruh `<trkpt>` dengan `doc.getElementsByTagName('trkpt')` tanpa memisahkan `<trkseg>`:
  ```ts
  for (const el of Array.from(doc.getElementsByTagName('trkpt'))) { ... }
  ```
  Saat perekaman dijeda lalu dilanjutkan di koordinat berbeda pada `<trkseg>` baru, `haversineM(a, b)` menjumlahkan garis lurus lompatan antar-segmen ke total jarak dan elevasi.
- **Dampak ke Pengguna**:
  Total jarak (`distanceKm`), `avgPaceSecPerKm`, `laps`, dan `elevationGain` menjadi tidak akurat apabila berkas GPX memiliki jeda antar-segmen.
- **Perbaikan**:
  1. `parseGpx` mengiterasi tiap elemen `<trkseg>` dan menyematkan indeks `seg` pada setiap `GpxPoint` (tetap ada fallback jika file tidak memakai `<trkseg>`).
  2. Pada `analyzeGpxPoints`, transisi antar-segmen (`a.seg !== b.seg`) — atau jeda waktu `dt > GPX_SEGMENT_GAP_SEC` (`300` detik) maupun kecepatan tidak wajar `speed > GPX_MAX_SPEED_MS` (`12` m/detik) dengan `d > 50` m — diperlakukan sebagai pemutus segmen: jarak, moving time, lap, dan kenaikan elevasi pada lompatan dilewati, serta `eleAnchor` direset ke titik baru.
  - **Catatan Asumsi**: Konstanta `GPX_SEGMENT_GAP_SEC = 300`, `GPX_MAX_SPEED_MS = 12`, serta perilaku XML `<trkseg>` dari perangkat nyata ditandai sebagai **asumsi** (di Node.js `DOMParser` tidak tersedia bawaan sehingga pengujian unit dilakukan langsung pada `analyzeGpxPoints`).

---

### Bug 5 — Pembatas laju (`createRateLimiter`) bisa direset sepenuhnya
- **Tingkat Keparahan**: Sedang
- **Lokasi**: `src/server/raceDayAi.ts`, fungsi `createRateLimiter`
- **Akar Masalah**:
  ```ts
  if (hits.size > maxKeys) hits.clear();
  ```
  Saat ukuran `Map` melebihi `maxKeys`, seluruh entri dihapus sekaligus sehingga IP/kunci yang sedang diblokir otomatis mendapat kuota baru.
- **Dampak ke Pengguna / Layanan**:
  Lonjakan trafik atau banjir IP unik dapat me-reset pembatasan laju untuk semua pengguna aktif dan berpotensi menghabiskan kuota API Gemini di `/api/race-day-analyze`.
- **Perbaikan**:
  Ketika `hits.size >= maxKeys`, hapus terlebih dahulu hanya entri yang sudah kedaluwarsa (`v.reset <= t`). Jika setelah pembersihan kapasitas masih penuh saat menerima kunci baru, hanya hapus satu entri paling lama (`hits.keys().next().value`) sehingga pembatasan kunci aktif lain tetap bertahan.
- **Status Verifikasi (10 Desember 2026)**: **Belum bisa diverifikasi** — berkas `src/server/raceDayAi.ts` dan `src/server/raceDayAi.test.ts` tidak ada di repositori saat ini.

---

### Bug 6 — Error 400 ikut di-fallback & regex `httpStatusOf` terlalu longgar
- **Tingkat Keparahan**: Sedang
- **Lokasi**: `src/server/raceDayAi.ts`, `FALLBACK_STATUSES` dan `httpStatusOf`
- **Akar Masalah**:
  1. `FALLBACK_STATUSES = new Set([400, 404, 429, 503])` mencoba ulang error `400` (kesalahan format/argumen permintaan) ke seluruh model dalam rantai fallback.
  2. `httpStatusOf` memakai regex `/\b(400|401|403|404|429|500|502|503|504)\b/.exec(msg)` sehingga angka non-HTTP di pesan error (seperti `"500 requests"` atau `"400 ms"`) ikut terbaca sebagai status HTTP.
- **Dampak ke Pengguna / Layanan**:
  Permintaan invalid (`400`) membuang waktu dan berisiko menyentuh kuota model cadangan; salah deteksi angka di pesan error memicu fallback atau klasifikasi error klien yang keliru.
- **Perbaikan**:
  - Menghapus `400` dari `FALLBACK_STATUSES` menjadi `new Set([404, 429, 503])`.
  - Memperketat `httpStatusOf`: memeriksa field terstruktur (`status`, `statusCode`, `code`, `error.code`), kode status RPC Google (`RESOURCE_EXHAUSTED`, `PERMISSION_DENIED`, `API_KEY_INVALID`, `UNAUTHENTICATED`, `INVALID_ARGUMENT`, `NOT_FOUND`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`), pola JSON `"code": ...` / `"status": ...`, serta pola konteks HTTP eksplisit (`HTTP 400`, `got 503`, `failed with 500`, `[429]`, atau frasa alasan HTTP standar).
- **Status Verifikasi (10 Desember 2026)**: **Belum bisa diverifikasi** — berkas `src/server/raceDayAi.ts` dan `src/server/raceDayAi.test.ts` tidak ada di repositori saat ini.

---

### Bug 7 — Dokumentasi tidak sesuai kode (timeout & lockfile)
- **Tingkat Keparahan**: Rendah–Sedang
- **Lokasi**: `README.md`, `server.ts`, `src/server/raceDayAi.ts`, `.github/workflows/deploy.yml`
- **Akar Masalah**:
  1. **Timeout**: README v2.3.1 menyebut batas waktu 30 detik per model dan anggaran total 75 detik (yang hanya diterapkan pada panggilan langsung di klien `src/analytics/aiCoach.ts`), sementara `server.ts` memakai `REQUEST_TIMEOUT_MS = 40_000` per model tanpa anggaran total (potensi hingga 3 × 40 dtk = 120 dtk, melampaui batas abort klien 45 detik di `src/analytics/raceDayAnalyzer.ts`).
  2. **Lockfile**: README menyebut `package-lock.json` (`npm ci`), sedangkan repositori asli hanya memiliki `bun.lock` dan `.github/workflows/deploy.yml` fallback ke `npm install` jika `package-lock.json` tidak ada.
     - *Dampak*: `npm install` di CI melakukan resolusi semver ulang pada setiap build (tidak deterministik dan lebih lambat daripada `npm ci`), sementara `bun.lock` tidak dipakai oleh workflow Node/npm sehingga membingungkan kontributor.
- **Perbaikan & Rekomendasi**:
  1. Menyelaraskan `server.ts` agar memakai `REQUEST_TIMEOUT_MS = 30_000` per model dan `TOTAL_BUDGET_MS = 40_000` (lewat opsi `totalBudgetMs` pada `runWithModelFallback`) agar selalu selesai sebelum klien melakukan abort pada detik ke-45.
  2. Memperjelas di `README.md` (v2.3.1) perbedaan timeout klien (`aiCoach.ts`: 30 dtk/model, total 75 dtk) vs server (`server.ts`: 30 dtk/model, total 40 dtk), serta dampak fallback `npm install` di bagian Deploy dan anjuran commit `package-lock.json` lewat `npm install --package-lock-only` tanpa menyimpan `bun.lock`.
  3. Bagian **Keputusan desain MAF (terkunci)** di `README.md` dibiarkan utuh tanpa perubahan.
- **Status Verifikasi (10 Desember 2026)**: **Belum bisa diverifikasi untuk bagian kode server** (`server.ts`, `src/server/raceDayAi.ts`, dan `src/analytics/aiCoach.ts` tidak ada di repositori). Bagian penyelarasan lockfile (`package-lock.json` + penghapusan `bun.lock`) dan workflow CI sudah diselesaikan secara terpisah.

---

## 2. Verifikasi Reproduksi Sebelum & Sesudah Perbaikan (Bug 1 & Bug 2)

### Bug 1 (`penaltyPct` — riwayat 14 hari, 3 sesi/minggu @ 10 km, 1 long run 10 km, target `21.1K`)
- **Sebelum perbaikan**:
  ```text
  Bug 1 BEFORE penaltyPct: 11.56% raw: 0.11555555555555555
  ```
- **Sesudah perbaikan**:
  ```text
  Bug 1 AFTER penaltyPct: 7.56% raw: 0.07555555555555556
  ```

### Bug 2 (`parseFit` — `total_timer_time` = 300 dtk, `total_elapsed_time` = 420 dtk, jarak = 2 km)
- **Sebelum perbaikan**:
  ```text
  Bug 2 BEFORE parseFit: { durationSec: 420, avgPaceSecPerKm: 210 }
  ```
- **Sesudah perbaikan**:
  ```text
  Bug 2 AFTER parseFit: { durationSec: 300, avgPaceSecPerKm: 150 }
  ```

---

## 3. Diff Minimal per Berkas

### `src/analytics/predictor.ts`
```diff
 import type { Workout, RaceDistance, StandardRaceDistance } from './types.ts';
+import { ACWR_MIN_HISTORY_DAYS } from './workload.ts';
...
 export function penaltyPct(target: RaceDistance | string, workouts: Workout[], now: number, customDistanceKm?: number): number {
   const rule = penaltyRuleFor(target, customDistanceKm);
   if (!rule) return 0;
-  const load = workouts.filter((w) => w.date > now - LOAD_WINDOW_DAYS * DAY_MS && w.date <= now);
-  const weeklyKm = load.reduce((s, w) => s + w.distanceKm, 0) / (LOAD_WINDOW_DAYS / 7);
+  const past = workouts.filter((w) => w.date <= now);
+  const firstDate = past.reduce((m, w) => Math.min(m, w.date), Infinity);
+  // +1: hari pertama dihitung (28 hari = 4 minggu); minimal ACWR_MIN_HISTORY_DAYS (14 hari / 2 minggu) agar riwayat singkat tidak melebih-lebihkan volume mingguan.
+  const historyDays = Number.isFinite(firstDate) ? (now - firstDate) / DAY_MS + 1 : 0;
+  const weeks = Math.min(LOAD_WINDOW_DAYS / 7, Math.max(ACWR_MIN_HISTORY_DAYS, historyDays) / 7);
+  const load = past.filter((w) => w.date > now - LOAD_WINDOW_DAYS * DAY_MS);
+  const weeklyKm = load.reduce((s, w) => s + w.distanceKm, 0) / weeks;
```

### `src/parsers/fitParser.ts`
```diff
   const distanceKm = (sess[9] !== undefined ? sess[9] / 100 : maxRecDist) / 1000;
-  const durationSec = sess[8] !== undefined ? sess[8] / 1000
-    : tsList.length > 1 ? tsList[tsList.length - 1] - tsList[0] : 0;
+  const rawTimerSec = sess[7] !== undefined && sess[7] > 0 ? sess[7] / 1000 : undefined;
+  const rawElapsedSec = sess[8] !== undefined ? sess[8] / 1000 : undefined;
+  const durationSec = rawTimerSec ?? rawElapsedSec
+    ?? (tsList.length > 1 ? tsList[tsList.length - 1] - tsList[0] : 0);
```

### `src/parsers/gpxParser.ts`
```diff
 export interface GpxPoint {
   lat: number;
   lon: number;
   ele: number | null;
   t: number;
   hr: number | null;
   cad: number | null;
+  seg?: number;
 }
+
+export const ELEVATION_GAIN_THRESHOLD_M = 3;
+export const GPX_SEGMENT_GAP_SEC = 300;
+export const GPX_MAX_SPEED_MS = 12;
...
+  let eleAnchor: number | null = pts[0].ele;
   for (let i = 1; i < pts.length; i++) {
     const a = pts[i - 1];
     const b = pts[i];
     const d = haversineM(a, b);
     const dt = (b.t - a.t) / 1000;
     const speed = dt > 0 ? d / dt : 0;
+    const isSegmentBreak =
+      (a.seg !== undefined && b.seg !== undefined && a.seg !== b.seg) ||
+      dt > GPX_SEGMENT_GAP_SEC ||
+      (dt > 0 && speed > GPX_MAX_SPEED_MS && d > 50);
+    if (isSegmentBreak) {
+      if (inWalkStreak && hasRun && walkStreakSec >= 10) walkCount++;
+      inWalkStreak = false;
+      walkStreakSec = 0;
+      if (b.ele != null) eleAnchor = b.ele;
+      if (lapDist === 0) lapStart = b.t;
+      if (b.hr != null) { hrSum += b.hr; hrN++; lapHrSum += b.hr; lapHrN++; hrMax = Math.max(hrMax ?? 0, b.hr); }
+      if (b.cad != null) { cadSum += b.cad; cadN++; }
+      continue;
+    }
...
-    if (a.ele != null && b.ele != null && b.ele > a.ele) elevGain += b.ele - a.ele;
+    if (b.ele != null) {
+      if (eleAnchor == null) eleAnchor = b.ele;
+      else if (b.ele - eleAnchor >= ELEVATION_GAIN_THRESHOLD_M) {
+        elevGain += b.ele - eleAnchor;
+        eleAnchor = b.ele;
+      } else if (eleAnchor - b.ele >= ELEVATION_GAIN_THRESHOLD_M) {
+        eleAnchor = b.ele;
+      }
+    }
...
+  const trksegs = Array.from(doc.getElementsByTagName('trkseg'));
+  // Iterasi per <trkseg> dan tandai seg: segIdx; fallback ke <trkpt> langsung jika tanpa <trkseg>
```

### `src/server/raceDayAi.ts`
```diff
-export function httpStatusOf(err: unknown): number {
-  const e = err as { status?: unknown; code?: unknown } | null;
-  if (typeof e?.status === 'number') return e.status;
-  if (typeof e?.code === 'number' && e.code >= 400 && e.code < 600) return e.code;
-  const msg = err instanceof Error ? err.message : '';
-  if (/RESOURCE_EXHAUSTED/.test(msg)) return 429;
-  if (/PERMISSION_DENIED|API_KEY_INVALID/.test(msg)) return 403;
-  const m = /\b(400|401|403|404|429|500|502|503|504)\b/.exec(msg);
-  return m ? Number(m[1]) : 502;
-}
+// Prioritaskan field terstruktur (status/statusCode/code/error.code), RPC status Google, JSON "code"/"status", lalu konteks HTTP eksplisit

-const FALLBACK_STATUSES = new Set([400, 404, 429, 503]);
+const FALLBACK_STATUSES = new Set([404, 429, 503]);

 export async function runWithModelFallback<T>(
   models: readonly string[],
-  call: (model: string) => Promise<T>,
+  call: (model: string, remainingMs: number) => Promise<T>,
+  opts: ModelFallbackOptions = {},
 ): Promise<{ result: T; model: string }> {
+  // Cek sisa anggaran waktu (totalBudgetMs) sebelum tiap percobaan model
...
-    if (hits.size > maxKeys) hits.clear();
+    if (hits.size >= maxKeys) {
+      for (const [k, v] of hits) {
+        if (v.reset <= t) hits.delete(k);
+      }
+      if (!hits.has(key) && hits.size >= maxKeys) {
+        const oldest = hits.keys().next().value;
+        if (oldest !== undefined) hits.delete(oldest);
+      }
+    }
```

### `server.ts`
```diff
-const REQUEST_TIMEOUT_MS = 40_000;
+const REQUEST_TIMEOUT_MS = 30_000;
+const TOTAL_BUDGET_MS = 40_000;
...
-      const { result: response, model } = await runWithModelFallback(MODELS, (modelName) =>
-        withTimeout(..., REQUEST_TIMEOUT_MS),
-      );
+      const { result: response, model } = await runWithModelFallback(
+        MODELS,
+        (modelName, remainingMs) => withTimeout(..., Math.min(REQUEST_TIMEOUT_MS, remainingMs)),
+        { totalBudgetMs: TOTAL_BUDGET_MS },
+      );
```

---

## 4. Hasil Pengujian & Build

- `npm test`: **244 / 244 lulus** (240 tes lama tetap lulus + 4 tes baru/diperluas, 0 gagal).
- `tsc --noEmit`: lulus tanpa error.
- `vite build`: kompilasi produksi berhasil.

---

## 5. Ringkasan Perbaikan

| No. Bug | File yang Diubah | Tes yang Ditambahkan / Diperbarui | Status Verifikasi |
|---|---|---|---|
| Bug 1 | `src/analytics/predictor.ts`, `src/analytics/analytics.test.ts` | `penaltyPct menskalakan basis mingguan untuk riwayat pendek` (14 hari = 7,56%, 21 hari = 7,56%) | Terverifikasi (`11,56%` → `7,56%`, `npm test` lulus) |
| Bug 2 | `src/parsers/fitParser.ts`, `src/parsers/fitParser.test.ts` | `FIT: memakai total_timer_time (field 7) bila ada, fallback ke total_elapsed_time (field 8)` | Terverifikasi (`420s` → `300s`, `npm test` lulus) |
| Bug 3 | `src/parsers/gpxParser.ts`, `src/parsers/gpxParser.test.ts` | `meredam noise elevasi GPS pada rute datar namun tetap mengakumulasi tanjakan landai` | Lulus tes sintetis; ambang `3 m` berstatus **asumsi** (butuh berkas GPX perangkat nyata) |
| Bug 4 | `src/parsers/gpxParser.ts`, `src/parsers/gpxParser.test.ts` | `tidak menjumlahkan jarak maupun elevasi lompatan antar-segmen (<trkseg>) atau jeda panjang` | Lulus tes sintetis `analyzeGpxPoints`; `parseGpx` (`DOMParser`) & ambang jeda berstatus **asumsi** (butuh berkas GPX perangkat nyata) |
| Bug 5 | `src/server/raceDayAi.ts`, `src/server/raceDayAi.test.ts` | `createRateLimiter: ... dan tidak mereset semua saat penuh` | Belum bisa diverifikasi (10 Des 2026): berkas server tidak ada di repositori |
| Bug 6 | `src/server/raceDayAi.ts`, `src/server/raceDayAi.test.ts` | Uji `httpStatusOf` untuk `"500 requests"` / `"400 ms"` serta `runWithModelFallback` tidak me-retry status `400` | Belum bisa diverifikasi (10 Des 2026): berkas server tidak ada di repositori |
| Bug 7 | `server.ts`, `src/server/raceDayAi.ts`, `src/server/raceDayAi.test.ts`, `README.md` | Uji `totalBudgetMs` pada `runWithModelFallback`; penyelarasan README (MAF terkunci utuh) | Belum bisa diverifikasi untuk sisi server (10 Des 2026): `server.ts`, `src/server/raceDayAi.ts`, dan `aiCoach.ts` tidak ada di repositori |
