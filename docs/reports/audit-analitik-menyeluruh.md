# Audit Lengkap Modul Analitik LAJU (`pacelab-pwa`)

- **Tanggal:** 2026-12-26
- **Mode:** *Read-only* (0 modifikasi kode sumber maupun tes)
- **Ringkasan Temuan:** `0` Kritis · `2` Tinggi · `7` Sedang · `10` Rendah
- **Baseline Tes:** **LULUS (`43` tes / `8` suite / `43` pass / `0` fail)**

---

## 1. Status Patch Narasi

Audit silang terhadap seluruh `14` temuan pada `docs/reports/audit-build-analytics-narrative.md`:

| Temuan Sebelumnya | Status (Sudah/Belum) | Bukti (File:Baris) |
| --- | --- | --- |
| Label `"30 hari"` kontradiktif dengan jendela perbandingan `14 hari` | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:226,257,276,282,295-296,299,302` memakai `"dua minggu"`/`"2 minggu"`/`"14 hari"`; `src/components/Analitik.tsx:302` menampilkan `"14 hari terakhir vs 14 hari sebelumnya"`. *(Catatan: `legacyCount30d` di `Analitik.tsx:221-230,326-332` memang sengaja berlabel `"30 hari terakhir"`.)* |
| Cabang `Adaptasi Stabil` tidak menangani `runsCurrent14Count === 0 && runsPrev14Count > 0` | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:280-282` |
| ACWR `1.304` memicu teks kontradiktif `"1,30, di atas batas 1,30"` | **Sebagian** (Sudah di narasi, Belum di kartu UI) | `src/engine/analytics/analyticsNarrative.ts:49-55,231,346` memakai `formatAcwrAboveLimit` (`3` desimal saat dibulatkan `<= 1,30`); **namun** `src/components/Analitik.tsx:249-254,362` masih menampilkan `dec(acwrVal, 2)` (`"1,30"`) di samping `"Waspada"` & `"di atas rentang aman 0,80–1,30"`. |
| `Butuh Pemulihan` menyembunyikan `hrDelta >= 5` saat `easyPaceDelta` kecil | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:246-253` (`Math.round(hrDelta) >= 5 \|\| !usedInHeadline.has('easyPace')`) |
| `Beban Terlalu Cepat` tetap menampilkan sorotan `good` H2H | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:309` membungkus seluruh blok `good` dengan `if (status30d.badge !== 'Beban Terlalu Cepat')` |
| Filter duplikasi `watch` H2H belum memeriksa angka aktual & `cadence` | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:374-408` memeriksa `ef`, `easyPace`, `hr`, dan `cadence` beserta pencocokan nilai numerik |
| Guard `Math.round(Math.abs(val)) > 0` & duplikasi `buildH2HSummary` | **Sebagian** (Sudah di narasi, Belum di `Analitik.tsx`) | `src/engine/analytics/analyticsNarrative.ts:92-93,107-108,121,134-135` sudah aman; **namun** `src/components/Analitik.tsx:115-143` (`buildH2HSummary`) masih mengecek `!== 0` sebelum `Math.round` (`:127,:134`) dan menduplikasi parsing delta H2H |
| `now = useMemo(() => Date.now(), [workouts])` melanggar `exhaustive-deps` | **Sudah** | `src/components/Analitik.tsx:196` menjadi `useMemo(() => Date.now(), [])` *(catatan baru: membeku jika tab terbuka melewati tengah malam)* |
| Duplikasi konstanta `CADENCE_IDEAL_MIN`/`MAX` | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:6,35` mengimpor `CADENCE_TARGET_RANGE` dari `./progressionStats.ts` |
| `sanitizeText` menghapus semua en-dash `\u2013` termasuk `"Lari–Jalan"` | **Sudah** | `src/engine/analytics/analyticsNarrative.ts:201` memakai regex `/(?:^|\s)\u2013(?=\s|$)/g` |
| Ambang `hrDelta >= 4` (`analyticsNarrative.ts`) vs `>= 5` (`progressionStats.ts`) | **Belum** | `src/engine/analytics/analyticsNarrative.ts:354` tetap `>= 4` vs `src/engine/analytics/progressionStats.ts:555` `>= 5` tanpa komentar penjelas |
| Hardcode rentang bar & teks ACWR `0,80–1,30` serta ambang `1.5` | **Sebagian** | `ACWR_SWEET_SPOT_MIN`/`MAX` sudah dipakai di `src/components/Analitik.tsx:232,271-275,375`, **namun** ambang `1.5` (`:242,246`) dan batas atas skala `2` (`:271,274,278`) masih hardcoded |
| `font-mono` membungkus teks non-angka `'Sama'` / `'–'` | **Sudah** | `src/components/Analitik.tsx:589-590,602-627` memakai `isNonNumeric` → `font-sans` |
| Label rata-rata grafik tanpa `typeFilter` & selisih batas `>=` vs `>` | **Sebagian** | `src/components/ProgressionChartsCard.tsx:256-263` sudah menyertakan `activeTypeLabel`; **namun** `src/components/Analitik.tsx:226` masih memakai `w.date >= minDate` vs `src/engine/analytics/progressionStats.ts:476` `w.date > now - 30 * DAY_MS` |

---

## 2. Temuan Bug & Inkonsistensi

| Severity | File:Baris | Masalah | Dampak |
| --- | --- | --- | --- |
| Tinggi | `src/engine/analytics/progressionStats.ts:550` | `computeDevelopmentStatus30d` memicu badge `'Beban Terlalu Cepat'` hanya dari `ewmaAcwr > ACWR_SWEET_SPOT_MAX` tanpa memeriksa fondasi kronis `ewmaChronic >= CHRONIC_BASELINE_MIN_TRIMP (30)`, berbeda dengan `classifyAcwrWithFloor` (`src/engine/analytics/workloadV2.ts:73-92`), `src/engine/analytics/progressSummary.ts:186-195`, dan `readiness.ts:72,121`. | Pelari dengan beban kronis tipis (`< 30 TRIMP`) bisa melihat peringatan `'Beban Terlalu Cepat'` di `Analitik.tsx` padahal `workloadV2` mengembalikan `'Membangun Fondasi'`. |
| Tinggi | `src/components/Analitik.tsx:249-254,362` & `src/engine/analytics/progressionStats.ts:572` | Pembulatan `2` desimal saat nilai `ewmaAcwr` berada di `1.3001–1.3049` membuat UI kartu ACWR menampilkan `"1,30"` di samping status `"Waspada"` dan catatan `"di atas rentang aman 0,80–1,30"`. Hal serupa terjadi pada `summaryText` di `progressionStats.ts:572`. | Pesan kontradiktif secara matematis antara angka utama dan status/penjelasan kartu. |
| Sedang | `src/engine/analytics/progressionStats.ts:483-509` vs `src/engine/analytics/progressSummary.ts:297-330` vs `src/engine/analytics/workloadV2.ts:480-498` | Tiga definisi perhitungan tren EF yang tidak seragam: `progressionStats` merata-ratakan **semua** tipe lari memakai fase aktif tanpa filter elevasi (ambang `+1.5%` / `-3%`); `progressSummary` hanya `easy`/`long_run` mentah dengan filter elevasi GAP-setara `<= 15 m/km` (ambang `+2%` / `-2%`); `workloadV2` memakai Z2–Z3 berbasis `avgHr` tanpa filter elevasi maupun fase aktif. | Angka dan arah tren EF bisa berbeda antar modul untuk riwayat latihan yang sama. |
| Sedang | `src/components/statistikHelpers.ts:173-243` (`:214`) vs `src/engine/analytics/progressSummary.ts:320-321,406-422` | Dua definisi 80/20 berbeda: `calc8020IntensitySplit` berbasis zona HR dalam 28 hari dengan syarat ideal `easyPct >= 75` (tanpa batas atas `92%`) dan **bug bobot lap** `const lapDur = lap.paceSec` (`:214`) tanpa dikalikan `distM / 1000`; `progressSummary` berbasis `workoutType` dengan rentang `[75, 92]`. | Lap parsial (mis. `0,3 km`) mendapat bobot `1 km` penuh di `calc8020IntensitySplit`, dan `100% easy` dinilai `'Ideal ≥75% Mudah'` alih-alih `'base_building'`. |
| Sedang | `src/engine/analytics/progressSummary.ts:299-301,440` | `cardiacDrift(w.laps)` dipanggil tanpa `{ durationSec, walkShare }`, berbeda dari `src/engine/analytics/workloadV2.ts:476-477,516-518` dan `src/engine/analytics/sessionPatterns.ts:1062-1069`. | Sesi easy `< 20 menit` (`DRIFT_MIN_WORK_SEC`) atau run-walk ikut masuk `avgDriftPct` dan mendistorsi drift periode. |
| Sedang | `src/engine/analytics/progressSummary.ts:290,328,337,437` | `summarizeWindow` dan `compareProgress` tidak memvalidasi `avgPaceSecPerKm > 0 && Number.isFinite(...)` untuk `easyAvgPaceSec`/`easyPaceDeltaSec` (hanya `bestPaceSec` di `:317` yang disaring), dan tidak menyaring `distanceKm > 0` / `durationSec > 0`. | Data korup (`avgPaceSecPerKm: 0` atau negatif) dapat merusak rata-rata pace santai dan `headline`. |
| Sedang | `src/engine/analytics/progressionStats.ts:624-641` | `summaryText` pada `computeDevelopmentStatus30d` (cabang `else`) tidak memeriksa `runsCurrent14Count === 0 && runsPrev14Count > 0`. Meski `Analitik.tsx` memakai `analyticsNarrative.ts`, fungsi publik ini tetap mengembalikan teks `"fase adaptasi stabil"`. | Berisiko menyesatkan bila `summaryText` dipakai ulang oleh tampilan atau ekspor laporan lain. |
| Sedang | `src/components/Analitik.tsx:115-143` | `buildH2HSummary` menduplikasi parsing angka delta H2H dari `src/engine/analytics/analyticsNarrative.ts:64-146` dan memeriksa `paceDelta !== 0` / `hrDelta !== 0` sebelum `Math.round(Math.abs(...))` (`:127,:134`). | Berpotensi mencetak `"Lebih cepat 0 dtk/km"` / `"HR 0 bpm lebih rendah"` pada input float kecil (mis. `-0,4`) dan rawan divergensi format. |
| Sedang | `src/engine/analytics/workloadV2.ts:54,488,793` & `src/components/Analitik.tsx:242,246` | Ambang ACWR risiko tinggi `1.5` di-hardcode di beberapa file (belum terpusat di `src/engine/thresholds.ts`), dan `efSeries` (`workloadV2.ts:488`) memakai `durationSec / distanceKm` sedangkan modul lain memakai `avgPaceSecPerKm` / fase aktif. | Risiko inkonsistensi ambang saat tuning dan sedikit beda angka pace/EF antar grafik. |
| Rendah | `src/engine/thresholds.ts:119-126` | Konstanta `SLEEP_LOW_THRESHOLD`, `SLEEP_MODERATE_ADAPT_THRESHOLD`, dan `SLEEP_PRIMA_THRESHOLD` masih tersimpan di file ambang utama. | Perlu audit dependensi (mis. `sleepScheduleAdaptation.test.ts`) sebelum dibersihkan agar tidak melanggar batas penghapusan fitur Sleep Score. |
| Rendah | `src/components/ProgressionChartsCard.tsx:83-217,132-145` | `useMemo` `layout` menghitung ulang ketiga plot Bezier SVG (`efPlot`, `pace/hr`, `cadPlot`) setiap kali `selectedIdx` berubah (pointer scrubbing), dan `paceCoords` (`:132-145`) tidak punya guard lokal `> 0 && Number.isFinite`. | Kerja CPU berlebih saat menggeser titik di tablet; bergantung penuh pada sanitasi hulu `buildProgressionChartData`. |
| Rendah | `src/components/Analitik.tsx:196,221-230,271-278` | `now = useMemo(() => Date.now(), [])` membeku bila tab aktif melewati tengah malam; `legacyCount30d` memakai `86_400_000` inline dan `>=` (`vs >`); batas atas skala bar ACWR `2` hardcoded. | Data tanggal dapat tertinggal jika aplikasi dibiarkan terbuka lintas hari; kecilnya konsistensi minor. |
| Rendah | `src/engine/analytics/analyticsNarrative.ts:354` vs `src/engine/analytics/progressionStats.ts:555` | Ambang sorotan `watch` memakai `hrDelta >= 4`, sedangkan pemicu `Butuh Pemulihan` memakai `hrDelta >= 5` tanpa komentar dokumentasi. | Berpotensi dikira bug saat perawatan kode di masa depan. |
| Rendah | `src/components/statistikHelpers.ts:156,160-162` vs `src/engine/analytics/progressionStats.ts:477` | `build14DayConsistencyDots` memakai batas inklusif `>= now - 14 * DAY_MS`, sedangkan `computeDevelopmentStatus30d` memakai eksklusif `> now - 14 * DAY_MS`. | Selisih 1 ms pada perhitungan batas jendela 14 hari. |
| Rendah | `src/engine/analytics/progressionStats.ts:452-463` vs `src/engine/analytics/workloadV2.ts:354-364` | `isEasyZ2Run` di `progressionStats.ts` meloloskan semua `easy`/`long_run` tanpa mengecek `avgHr`, berbeda dengan `isZone2Or3Run` di `workloadV2.ts` yang memprioritaskan `avgHr`. | Sesi `easy` yang berlari terlalu keras (Z3/Z4) tetap masuk rata-rata `easyPace`. |
| Rendah | `src/engine/analytics/progressionStats.ts:728-792` | Saat `filtered.length > 14`, `buildProgressionChartData` mengelompokkan mingguan (`slice(-14)`) tanpa menandai minggu berjalan yang parsial, dan `avgEf`/`avgPace`/`avgHr`/`avgCad` (`:784-792`) memakai rata-rata dari rata-rata mingguan (*unweighted mean of means*). | Minggu dengan 1 sesi memiliki bobot sama dengan minggu berisi 5 sesi pada garis rata-rata grafik. |
| Rendah | `src/engine/analytics/progressionStats.ts:809-870` | `computeHeadToHeadComparison` masih memasangkan sesi berdasarkan `workoutType` (`sameTypePrior`), belum berbasis `sessionPattern` seperti `findPreviousSamePatternWorkout` (`src/engine/analytics/sessionPatterns.ts:927-947`). | Sesi `easy_strides` dapat dibandingkan langsung dengan `easy` murni di tabel H2H Analitik. |
| Rendah | `src/engine/analytics/progressionStats.ts:1083` | `computeActiveTargetProjection` memanggil `predictRaceDistance` dengan `weatherCondition: 'cool'` hardcoded. | Proyeksi target di Analitik tidak selalu mengikuti pilihan cuaca simulator di Target Lomba. |
| Rendah | `src/components/Statistik.tsx:14,21-28`, `src/components/statistikHelpers.ts:173,285`, `src/engine/analytics/progressionStats.ts:959` | Props `achievements` di `Statistik.tsx` tidak dipakai; `calc8020IntensitySplit`, `buildTrendChartSeries`, dan `computeSub40Projection` hanya dipanggil oleh unit test (tidak ada konsumen UI aktif). | Beban pemeliharaan & potensi kebingungan saat refactoring. |

---

## 3. Audit `detectActivityCategory.ts` (Strides vs Interval)

### Aturan Deteksi Saat Ini (`src/parsers/detectActivityCategory.ts:43-61,157-159`)
1. `hasStructuredIntervalLaps(intervalLaps)` mengembalikan `true` jika seluruh syarat berikut terpenuhi:
   - `intervalLaps.length >= 3`
   - `workLaps` = `stepType === 'run' && durationSec >= 15` berjumlah **`>= 2`**
   - `recoverLaps` = `stepType === 'recover' && durationSec >= 10` berjumlah **`>= 1`**
   - Bila `workLaps` dan `recoverLaps` sama-sama punya `paceSec` valid: `avgRecoverPace >= avgWorkPace * 1.15`
2. Jika `category !== 'walk'` dan `hasStructuredIntervalLaps(...) === true`, baris `158-159` langsung menyetel **`recommendedWorkoutType = 'interval'`**.

### Penyebab `Easy + Strides` Salah Diklasifikasikan sebagai `Interval`
- Sesi `Easy + Strides` Garmin tipikal berisi `1` lap Easy panjang (`stepType: 'run'`, 25–40 mnt) + `4–6` rep Strides singkat (`stepType: 'run'`, **15–20 dtk**) dengan jeda jalan/jog (`stepType: 'recover'`, 45–60 dtk).
- Ambang `durationSec >= 15` (`:45`) **lebih rendah dari guardrail `MIN_WORK_BOUT_SEC = 20`** di `src/engine/analytics/activityInsightsTypes.ts:9`, sehingga strides 15–20 dtk ikut terhitung sebagai `workLaps`.
- Tidak ada pemeriksaan **dominasi blok aerobik mudah** (mis. 1 lap panjang >= 10 mnt / porsi durasi non-stride >= 65–70%) ataupun pola akselerasi singkat yang berkumpul di akhir sesi. Akibatnya syarat `workLaps >= 2`, `recoverLaps >= 1`, dan `avgRecoverPace >= avgWorkPace * 1.15` langsung terpenuhi.
- **Dampak ke 80/20:** `recommendedWorkoutType = 'interval'` mendorong modal konfirmasi impor menyimpan sesi sebagai `interval` (intensitas berat), sehingga menggeser porsi *hard* secara palsu di `progressSummary.ts` (berbasis `workoutType`) maupun fallback tanpa HR di `statistikHelpers.ts:237-242`.
- **Catatan terkait di `sessionPatterns.ts:496-503`:** `extractEasyStridesBreakdown` memakai batas `durationSec <= 75 && distanceKm <= 0.3` (lebih longgar dibanding tipikal strides 15–20 dtk).

### Titik Perubahan Minimal yang Aman (Tanpa Merusak Rasio 80/20 & Tes Eksisting)
- Fokuskan patch hanya di `hasStructuredIntervalLaps` (`src/parsers/detectActivityCategory.ts:43-61`):
  1. **Deteksi profil `Easy + Strides` terlebih dulu (kembalikan `false`):** bila terdapat blok `warmup`/`run` panjang (mis. `>= 600 dtk` atau total porsi blok easy/panjang `>= 65–70%` durasi total) dan sisa rep `run` pendek di akhir memiliki durasi rata-rata/median `<= 30–45 dtk` (dengan `distanceKm <= 0.25`), jangan rekomendasikan `'interval'` — biarkan `'easy'` agar rasio 80/20 tetap bersih.
  2. **Selaraskan dengan `MIN_WORK_BOUT_SEC = 20` (`src/engine/analytics/activityInsightsTypes.ts:9`):** tolak rep kerja `< 20 dtk` sebagai bukti interval terstruktur sehingga strides 15 dtk tidak memicu `'interval'`, sedangkan **Billat 30-30** (`~30 dtk >= 20 dtk`, berulang tanpa blok easy dominan `>= 65–70%`) tetap terdeteksi `'interval'`.
  3. **Jaga kompatibilitas tes `src/parsers/detectActivityCategory.test.ts:201-218`:** tes tersebut memiliki `2` rep kerja @ `120 dtk` (dengan `warmup` 300 dtk & `cooldown` 300 dtk). Jangan naikkan syarat jumlah rep menjadi `MIN_INTERVAL_REPS = 3` tanpa memperbarui keputusan produk/tes; cukup pisahkan lewat durasi rep & dominasi blok easy.
  4. Biarkan pelabelan rinci `'easy_strides'` tetap ditangani di `src/engine/analytics/sessionPatterns.ts` (`resolveSessionPattern` & `extractEasyStridesBreakdown`), sehingga `WorkoutType` tetap `'easy'`.

---

## 4. Peta Kesiapan Tren Mingguan / Mode Puasa

- **Status saat ini:** Hasil pencarian `\b(puasa|fasting|ramadan|ramadhan|sahur)\b` di `src/` = **`0` kecocokan (`NO_MATCHES`)**. Belum ada tipe, flag, ambang, maupun copy mode puasa.
- **Komponen eksisting yang dapat dipakai ulang:**
  - `buildProgressionChartData` (`src/engine/analytics/progressionStats.ts:675-803`) sudah memiliki `startOfWeekMondayMs` (`:675-682`) dan bucket mingguan (`isWeeklyBucket`, `sessionCount`), tetapi baru aktif bila `filtered.length > 14`.
  - `compareProgress(workouts, now, 7)` (`src/engine/analytics/progressSummary.ts:344-462`) sudah mendukung jendela 7 hari vs 7 hari sebelumnya.
  - `extractActiveRunMetrics` (`progressionStats.ts:257-445`) dan `compareWithPrevious` (`sessionPatterns.ts:950-1178`) siap menerima konteks tambahan.

### Peta Tipe Input, Fungsi, dan File yang Perlu Disentuh
1. **`src/engine/types.ts` (di-re-export `src/analytics/types.ts`)** — Tambah field **opsional (`?`)** untuk kompatibilitas penuh backup lama (mis. `laju-backup-15des-hrr195-59.json`):
   - `fastingPeriods?: Array<{ startIso: IsoDate; endIso: IsoDate; label?: string }>` pada `UserProfile`, dan/atau `sessionContext?: 'fasting' | 'heat' | 'recovery'` opsional pada `Workout` / `WorkoutEdit`.
2. **`src/engine/thresholds.ts`** — Tambah ambang terpusat mode puasa (toleransi penurunan pace easy / EF kecil & kenaikan HR ringan saat dehidrasi/glikogen rendah), sekaligus pusatkan `ACWR_HIGH_RISK = 1.5`.
3. **`src/engine/analytics/progressionStats.ts`** —
   - Tambah builder ringkasan tren mingguan eksplisit (minggu berjalan vs minggu lalu / rata-rata 4 minggu, penanda minggu parsial, guard `(now - firstRunDate) / DAY_MS` untuk riwayat kosong/nol).
   - Di `computeDevelopmentStatus30d` (`:469-673`), terima parameter opsional konteks puasa agar perlambatan pace ringan saat puasa tidak langsung memicu `'Butuh Pemulihan'`/`regresi` palsu (guard overload `ewmaAcwr` + `ewmaChronic >= 30` tetap wajib aktif).
4. **`src/engine/analytics/analyticsNarrative.ts`** — Perluas `AnalyticsNarrativeInput` (`:20-25`) dengan field opsional konteks puasa & tren mingguan agar headline/sorotan `watch` menyorot konsistensi & kontrol HR/RPE tanpa menyalahkan pace lebih lambat.
5. **`src/engine/analytics/progressSummary.ts`** — Di `compareProgress` (`:344-462`) dan `evaluateCycleProgression` (`:177-280`), beri opsi toleransi puasa agar minggu puasa tidak otomatis memicu `'consolidate'` hanya akibat `efDeltaPct < -2%`.
6. **`src/engine/analytics/sessionPatterns.ts`** — Di `compareWithPrevious` (`:950-1178`), beri penanda netral bila hanya salah satu sesi yang dibandingkan terjadi pada periode puasa.
7. **`src/components/Analitik.tsx` & `src/components/ProgressionChartsCard.tsx`** — Tambah ringkasan/label tren mingguan dan indikator ringkas mode puasa bila aktif, serta sambungan toggle/rentang tanggal di halaman Profil.

---

## 5. Celah Unit Test & Baseline Tes

### Hasil Baseline Tes
- **Perintah:**
  ```bash
  node --experimental-strip-types --test src/analytics/progressSummary.test.ts src/analytics/progressionStats.test.ts src/engine/analytics/analyticsNarrative.test.ts src/parsers/detectActivityCategory.test.ts
  ```
- **Status:** **LULUS — `43` tes / `8` suite / `43` pass / `0` fail (`1614.89 ms`)**
  - `src/analytics/progressSummary.test.ts` — `11` pass / `0` fail
  - `src/analytics/progressionStats.test.ts` — `13` pass / `0` fail (`extractActiveRunMetrics` 3, `computeDevelopmentStatus30d` 3, `buildProgressionChartData` 1, `computeHeadToHeadComparison` 1, `computeSub40Projection` 2, `computeActiveTargetProjection` 3)
  - `src/engine/analytics/analyticsNarrative.test.ts` — `14` pass / `0` fail *(seluruh 8 celah dari audit sebelumnya sudah tertutup)*
  - `src/parsers/detectActivityCategory.test.ts` — `5` pass / `0` fail

### Celah Unit Test yang Perlu Ditambahkan
1. **`src/parsers/detectActivityCategory.test.ts`**
   - Sesi **`Easy + Strides`** (1 blok Easy 25–40 mnt + 4–6×15–20 dtk strides + jeda 45–60 dtk) → harus tetap `'easy'`, bukan `'interval'`.
   - Sesi **Billat 30-30** (`~10×30 dtk/30 dtk`) → harus tetap terdeteksi `'interval'`.
   - Kasus batas `MIN_WORK_BOUT_SEC = 20`, `intervalLaps` tanpa `paceSec`, dan `avgRecoverPace < avgWorkPace * 1.15`.
2. **`src/analytics/progressionStats.test.ts`**
   - Array kosong `[]`, sesi masa depan (`date > now`), serta nilai `0`/`NaN` untuk `computeDevelopmentStatus30d`, `buildProgressionChartData`, dan `computeHeadToHeadComparison`.
   - Kasus `ewmaChronic < CHRONIC_BASELINE_MIN_TRIMP (30)` dengan `ewmaAcwr > 1.30` pada `computeDevelopmentStatus30d`.
   - Kasus `runsCurrent14Count === 0 && runsPrev14Count > 0` dan `runsPrev14Count === 0` pada `computeDevelopmentStatus30d`.
   - `computeHeadToHeadComparison` saat tidak ada sesi pembanding (`available: false`), fallback 28–35 hari, serta `easy` vs `easy_strides`.
   - `buildProgressionChartData` untuk `> 14` minggu (`slice(-14)`) dan minggu berjalan parsial.
   - `computeActiveTargetProjection` untuk `basisDateMs` terisi vs `null` serta jarak `HM`/`FM`/`custom`.
3. **`src/analytics/progressSummary.test.ts`**
   - Dampak `avgPaceSecPerKm: 0` terhadap `easyAvgPaceSec` dan `easyPaceDeltaSec` (saat ini baru `bestPaceSec` yang diuji).
   - Sesi pendek `< DRIFT_MIN_WORK_SEC (20 mnt)` dan run-walk terhadap `avgDriftPct`.
   - Guard input ekstrem `distanceKm: 0` / `durationSec: 0` / `NaN`.
   - Boundary `evaluateCycleProgression` untuk `compliancePct: null`, `efDeltaPct: null`, serta `ewmaChronic` `29.9` vs `30.0`.
4. **`src/engine/analytics/analyticsNarrative.test.ts`**
   - `now: Number.NaN`, pembeda ACWR `1.3001` vs `1.305` (batas pembulatan), dan `hrDelta = 4` (batas peringatan dini `watch`).
5. **Di luar 4 file tes inti (catatan silang):**
   - Pastikan `src/components/statistikHelpers.test.ts` menguji bug bobot lap parsial (`lapDur = lap.paceSec`) pada `calc8020IntensitySplit` dan kasus float kecil (`-0.4`) pada `buildH2HSummary` di `src/components/Analitik.tsx`.
