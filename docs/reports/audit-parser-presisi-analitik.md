# Audit Presisi Parser & Engine Analitik (`laju-pwa`) — READ-ONLY

**Tanggal:** 2026-12-22  
**Cakupan:** `src/parsers/`, `src/db/validate.ts`, `src/engine/thresholds.ts`, `src/engine/core/`, `src/engine/analytics/`  
**Profil acuan:** Garmin Forerunner 165 (`product_id: 4432` / `4433`), sesi interval (Billat 30-30 & strides ~15 dtk), lari lambat / run-walk target 5K ~45:00 (`9:00/km`), `HRR 195/59`.  
**Mode:** READ-ONLY — tidak ada file kode/tes yang diubah; baseline tes tetap **568 lulus / 0 gagal (49 suite)**.

---

## 1. Ringkasan Eksekutif

- **Tidak ditemukan bug P0 yang menyebabkan `NaN` / `Infinity` atau korupsi skema total pada alur FIT/GPX standar**, namun ditemukan **2 temuan P0** terkait integritas/batas input & kontrak tipe yang berdampak nyata pada akurasi beban/validasi:
  1. `validate.ts`: `mergeWorkoutsDetailed` menghilangkan `sessionPatternOverride` saat upgrade `parserVersion`, dan `normalizeWorkout` tidak membatasi nilai ekstrem/negatif pada `hrZonePct`, `avgCadence`, `rpe`, `trimp`, `efficiencyFactor`, serta panjang array `laps`/`intervalLaps`.
  2. `fitActivity.ts` & `gpxActivity.ts`: salah klasifikasi satuan kadens (`< 120 → ×2`) pada sesi jalan kaki / run-walk lambat (`105–119 spm`) sehingga berubah menjadi sprint palsu (`216 spm`) atau dibuang (`null`).
- **Temuan P1 paling berdampak secara angka** (terverifikasi lewat eksekusi Node 22):
  - **Bias HRR/Zone-Weighted vs Banister TRIMP:** `ZONE_TRIMP_WEIGHTS` + `rpeFactor` menghasilkan `281,3` vs Banister `168,8` (**+66,6%**) pada sesi Z5 45 menit (RPE 9); sementara `banisterTrimp` rata-rata `avgHr` meremehkan sesi interval 30 menit sebesar **−13,2%** (15 mnt @ 185 + 15 mnt @ 135) akibat ketimpangan Jensen.
  - **Selisih batas zona HR `154 bpm` & `181 bpm`** antara `buildHrZoneTable(195, 59, 'hrr')` (`Z2: 141–153`, `Z4: 168–180`) dan `classifyHrZoneIndex` (`154 bpm → Z2`, `181 bpm → Z4`).
  - **Semantik `fadePct` & `hrRecoveryBpm` interval:** `fadePct` memakai `(slowest - fastest) / fastest` (tidak membedakan negative fade vs positive fade), dan `hrRecoveryBpm` memakai `avgHr` lap istirahat (meremehkan laju pemulihan HR hingga ~50% pada Billat 30-30).
  - **Tiga ambang kecepatan lari berbeda** (`RUN_MIN_SPEED_MS = 1,8 m/s` = `9:16/km`, `PREDICTION_ACTIVE_PACE_MAX_SEC = 600` = `10:00/km`, `ACTIVE_RUN_PACE_MAX_SEC = 630` = `10:30/km`) plus `RUN_WALK_MIN_PACE_SEC = 570` (`9:30/km`) yang membuat run-walk 5K `45:00` (`9:00/km`) luput dari label run-walk.
- **Kesiapan Tahap 2 (`toDraft.ts`):** secara arsitektur **sudah siap** menghitung (a) per-second Banister TRIMP, (b) sliding-window best efforts (`400m`, `1K`, `1.6K`, `3K`, `5K`), dan (c) flag kualitas data **tanpa menyimpan raw `points`** ke Dexie. Hanya perlu menambahkan parameter `sex` ke `ActivityHrOptions`.

---

## 2. Daftar Temuan Berdasarkan Prioritas

### Prioritas P0 — Kritis / Salah Hitung & Integritas Data

| File:baris | Status | Masalah | Dampak angka (contoh kasus) | Rekomendasi perbaikan ringkas | Risiko perubahan |
|---|---|---|---|---|---|
| `src/parsers/core/fitActivity.ts:175-188`<br>`src/parsers/core/gpxActivity.ts:249-265` | **bug/bias nyata** | `detectFitCadenceUnit` & deteksi kadens GPX menggandakan (`×2`) bila `sessAvgCad < 120` atau `median < 120`. | Pada jalan kaki / run-walk lambat dengan SPM asli: `115 spm × 2 = 230` (`> 225` → dibuang ke `null`); `108 spm × 2 = 216 spm` (tercatat sebagai sprint palsu). | Gunakan metadata `sportKind` (`walking` tidak digandakan bila `raw >= 85`), cek rasio `speedMs / (cad/60)` (langkah wajar `0,45–1,8 m`) sebelum memutuskan `×2`, dan beri prioritas metadata Garmin FR165 (`rpm_per_foot` untuk `sport=running`). | Sedang (perlu uji regresi pada FIT/GPX lari & jalan kaki). |
| `src/db/validate.ts:49-63,69-98,114-131` | **bug/bias nyata** | `normalizeWorkout` tidak membatasi: (a) panjang array `laps`/`intervalLaps`, (b) `avgCadence` pada `laps`/`intervalLaps`/`workout` (`MAX_VALID_CADENCE_SPM`), (c) `hrZonePct` (`<= 100` & total ≈ 100), (d) batas atas/bawah `rpe`, `trimp`, `efficiencyFactor`, `elevationGain`, (e) panjang `note`, (f) `runSec`/`walkSec <= durationSec`. | JSON backup korup/manual dengan `hrZonePct: [500, 500, 0, 0, 0]`, `avgCadence: -50`, `rpe: 100`, atau `trimp: -20` lolos masuk Dexie dan merusak TRIMP/EF/UI. | Tambahkan cap aman opsional (mis. `laps <= 500`, `note <= 5000`, `hrZonePct` normalisasi/tolak bila `sum > 105` atau elemen `> 100`, `rpe` 1–10, `trimp >= 0`, `avgCadence` via `sanitizeCadenceOrNull`). Tetap pertahankan kompatibilitas backup lama (`laju-backup-15des-hrr195-59.json`). | Rendah (validasi defensif saja). |
| `src/db/validate.ts:373-384` | **bug/bias nyata** | `mergeWorkoutsDetailed` mempertahankan `id`, `linkedScheduleId`, `rpe`, `note`, `shoeId` saat upgrade `parserVersion`, tetapi **menghilangkan `sessionPatternOverride`**. | Saat re-impor file FIT dengan `parserVersion` lebih tinggi, override manual pola sesi (mis. `easy_strides` atau `interval`) milik pengguna hilang diam-diam. | Tambahkan `...(prev.sessionPatternOverride !== undefined ? { sessionPatternOverride: prev.sessionPatternOverride } : {})` pada objek `merged`. | Rendah. |
| `src/engine/analytics/sessionPatterns.ts:657-660` | **bug/bias nyata** | `fadePct` interval dihitung sebagai `(slowestWorkPaceSec - fastestWorkPaceSec) / fastestWorkPaceSec`, bukan arah kronologis (awal→akhir atau paruh 1→paruh 2). | Sesi interval dengan *negative fade* (Rep 1 = `6:40/km` → Rep 6 = `5:50/km`) tetap dilaporkan `fadePct = +14,3%` (seolah-olah kelelahan/melambat). | Ubah ke `(lastHalfAvgPace - firstHalfAvgPace) / firstHalfAvgPace` (atau pertahankan `spreadPct` terpisah dari `fadePct` bertanda). | Sedang (label & tes komparasi interval perlu disesuaikan). |

---

### Prioritas P1 — Bias Signifikan

| File:baris | Status | Masalah | Dampak angka (contoh kasus) | Rekomendasi perbaikan ringkas | Risiko perubahan |
|---|---|---|---|---|---|
| `src/engine/core/hrZones.ts:89-96,245-246`<br>`src/engine/analytics/workloadTypes.ts:285-290` | **bug/bias nyata** | Diskrepansi pembulatan batas zona HR pada profil `HRR 195/59`: `buildHrZoneTable` menghasilkan `Z2: 141–153`, `Z4: 168–180` (karena `next.min - 1`), sedangkan `classifyHrZoneIndex` memakai `< 0,7` / `< 0,9` float. | `154 bpm` (`69,85% HRR`) masuk **Z3** di tabel UI tetapi **Z2** di TRIMP/EF engine; `181 bpm` (`89,71% HRR`) masuk **Z5** di UI tetapi **Z4** di engine. | Satukan logika batas integer non-overlapping (`hrRange`) atau pakai `buildHrZoneTable` sebagai sumber tunggal klasifikasi indeks zona agar UI dan engine 100% identik. | Sedang (mengubah distribusi zona ±1 bpm di batas). |
| `src/engine/analytics/workloadTypes.ts:22-28`<br>`src/engine/analytics/workloadV2.ts:262-295` | **aproksimasi yang disengaja** *(bias tinggi di Z4–Z5)* | `ZONE_TRIMP_WEIGHTS = [1.0, 1.5, 2.3, 3.5, 5.0]` dikalikan `rpeFactor` (`0,8 + 0,05×RPE`), jauh lebih curam daripada kurva Banister pada intensitas tinggi. | Sesi 45 mnt (`HRR 195/59`, pria):<br>• Z1 `134 bpm` (RPE 3): Banister `45,8` vs ZW `42,8` (**−6,6%**)<br>• Z2 `148 bpm` (RPE 4): Banister `66,2` vs ZW `67,5` (**+2,0%**)<br>• Z3 `161 bpm` (RPE 6): Banister `91,2` vs ZW `113,8` (**+24,8%**)<br>• Z4 `175 bpm` (RPE 8): Banister `126,3` vs ZW `189,0` (**+49,6%**)<br>• Z5 `188 bpm` (RPE 9): Banister `168,8` vs ZW `281,3` (**+66,6%**). | Dokumentasikan bahwa ZW TRIMP tidak sebanding langsung dengan angka Banister di Z3–Z5, atau pada Tahap 2 beralih ke per-second Banister TRIMP terkalibrasi. | Rendah (dokumentasi) / Tinggi (jika rumus ACWR diubah). |
| `src/engine/analytics/workloadBase.ts:37-61` | **aproksimasi yang disengaja** *(bias Jensen)* | `banisterTrimp` berbasis satu nilai `avgHr` meremehkan beban sesi fluktuatif (interval / run-walk) karena sifat konveks fungsi `e^{b·dhr}`. | • Interval 30 mnt (`15m@185 + 15m@135`, rata-rata `160`): `avgHr` = `59,3` vs eksak terpisah = `68,4` (**−13,2%**).<br>• Mixed 45 mnt (50% Z1 `134` + 50% Z5 `188`): `avgHr` = `91,2` vs eksak = `107,3` (**−15,0%**).<br>• Run-walk 45 mnt (`30m@156 + 15m@126`): `avgHr` = `62,9` vs eksak = `66,0` (**−4,7%**). | Terapkan integrasi Banister per detik (`Σ Δt·dhr·a·e^{b·dhr}`) di `toDraft.ts` (Tahap 2) bila `points` memiliki HR valid ≥ 80%. | Sedang (perlu kalibrasi baseline historis ACWR). |
| `src/engine/analytics/workloadBase.ts:37-61` | **bug/bias nyata** *(sensitivitas profil)* | Bias estimasi `hrMax`/`hrRest` saat pengguna belum mengkalibrasi HR maks aktual. | Bila HR maks asli `180/60` tetapi profil masih default `195/59`, `banisterTrimp` 45 mnt meremehkan beban sebesar **−21,1% (Z1)**, **−23,3% (Z2)**, **−25,3% (Z3)**, **−27,3% (Z4)**, **−14,1% (Z5)**. | Tampilkan peringatan kalibrasi bila `profile.maxHr === DEFAULT_MAX_HR` & tidak ada rekor HR puncak terbaru. | Rendah. |
| `src/engine/analytics/workloadV2.ts:373,578,697` | **bug/bias nyata** *(kontrak tipe)* | `Pick<UserProfile, 'age' \| 'restingHr' \| 'maxHr' \| 'hrMethod'>` pada `calcWorkloadMetricsV2`, `projectEwmaAcwr7Days`, dan `computeWeeklyPlannedRampPct` menghilangkan `'sex'`. | Pemanggil yang menyusun objek profil ketat sesuai signature TS membuat pelari perempuan diam-diam memakai `sexFactor = 1,0` (selisih **+6,0% s.d. +17,1%** terhadap Banister wanita). | Tambahkan `'sex'` ke `Pick<UserProfile, ...>` pada ketiga fungsi tersebut (runtime sudah mendukungnya via `resolveHrBoundsV2`). | Rendah. |
| `src/engine/analytics/workloadV2.ts:72-91,784-797` | **aproksimasi yang disengaja** *(efek tebing)* | `classifyAcwrWithFloor` dan `evaluateDualGuardAcwr` memakai batas keras di `ewmaChronic = 30` (`CHRONIC_BASELINE_MIN_TRIMP`). | Pada `acwr = 1,6` (ramp `10%`): `chronic = 29,9` → `'sweet_spot' / 'Membangun Fondasi'` (`isRealOverload: false`); naik `0,1` ke `chronic = 30,0` → langsung lompat ke `'high_fatigue' / 'Risiko Tinggi (> 1,5)'` (`isRealOverload: true`). | Tambah zona transisi lembut (`25–35`) atau tampilkan catatan bahwa baseline masih mendekati ambang 30 agar perubahan 0,1 TRIMP tidak memicu alarm mendadak. | Rendah–Sedang. |
| `src/engine/analytics/workloadV2.ts:763` | **bug/bias nyata** *(konstanta)* | `MIN_WEEKLY_TRIMP_BASELINE = CHRONIC_BASELINE_MIN_TRIMP * 4 = 120`. Karena `ewmaChronic` adalah rata-rata **harian**, baseline 1 minggu seharusnya `30 * 7 = 210` (bukan `120` = `17,1/hari`). | Pelari pemula dengan `chronic = 20/hari` (`140/minggu`) memakai denominator `140` alih-alih `210`, sehingga kenaikan volume tampak **1,5× lebih curam**. | Konfirmasi apakah `* 4` memang disengaja untuk pelari volume rendah; bila bukan, ubah ke `* 7` (atau beri komentar alasan jelas). | Sedang (mengubah `weeklyRampPct` pemula). |
| `src/engine/analytics/sessionPatterns.ts:678-685` | **bug/bias nyata** | `extractIntervalBreakdown` menghitung `hrRecoveryBpm = wHr - rLap.avgHr` (selisih puncak ke **rata-rata** lap istirahat, bukan HR akhir lap istirahat). | Pada Billat 30-30 (`work maxHr = 182`, istirahat 30 dtk turun linear `182 → 162`, `avgHr = 172`): dilaporkan turun `10 bpm` (`20 bpm/mnt`), padahal penurunan aktual `20 bpm` (`40 bpm/mnt`) — **bias ~50%**. | Jika `points` tersedia saat parsing Tahap 2, simpan `hrEnd` di `IntervalLap` (opsional, mundur-kompatibel) untuk perhitungan HRR yang akurat. | Rendah (opsional field baru). |
| `src/parsers/core/fitActivity.ts:281-283,313-338` | **bug/bias nyata** | Perhitungan `avgHr` per-km lap FIT tidak berbobot `dt` (berbeda dari `cadWeightSum`/`stepWeightSum` & GPX) dan **tidak mengecualikan titik saat `isPause === true`**. | Berhenti di lampu merah 30 dtk dengan HR turun `150 → 105 bpm` ikut menarik turun `lap.avgHr` km tersebut, memicu bias `cardiacDrift`. | Tambahkan `if (!isPause && dt > 0)` dan pembobotan `hrWeightSum += hr * dt` pada akumulator lap FIT. | Rendah. |
| `src/parsers/core/fitActivity.ts:427-430,472,495-519` | **bug/bias nyata** | (1) `lapPts` inklusif di kedua ujung (`>= lapStartMs && <= lapEndMs`) menghitung ganda titik batas antar lap; (2) `durationSec` dibulatkan ke detik bulat (`±0,5 dtk`); (3) `wktStepIndex != null` tanpa `rawIntensity` selalu jatuh ke `'run'` (termasuk rest). | Pada strides ~15 dtk (`100 m`), pembulatan `±0,5 dtk` (`14,5 vs 15,5 dtk`) menggeser pace ±3,3% (`2:25 → 2:35/km`). Pada run-walk dengan manual lap, `hasPaceContrast` (`1,28×`) bisa salah melabeli lap jalan sebagai `'recover'` interval. | Gunakan `>= lapStartMs && < lapEndMs` (kecuali lap terakhir), simpan presisi 0,1 dtk untuk durasi internal `paceSec`, dan jangan paksa `stepType = 'run'` bila `rawIntensity === undefined`. | Rendah–Sedang. |
| `src/parsers/core/sensorSanitize.ts:36-66,94-126` | **bug/bias nyata** | Filter tetangga `supportedByPrev \|\| supportedByNext` meloloskan lonjakan optik **≥ 2 detik berurutan** (plateau *cadence-lock*) dan tidak punya filter *dropout* bawah (mis. turun mendadak ke `70 bpm`). | Deret `[140, 142, 185, 185, 141]` (`|185 - 185| <= 10`) **lolos penuh**; dropout `[150, 148, 72, 70, 150]` juga lolos karena `>= 35 bpm` dan menarik turun `avgHr` & `runAvgHr`. | Gunakan filter median bergeser 5–7 detik (toleransi lonjakan/dropout terhadap median lokal) + deteksi *cadence-lock* (ketika `|hr - cadSpm| <= 5` selama lonjakan HR mendadak > 15 bpm). | Sedang (perlu uji data HR interval asli agar lonjakan sah tidak terpotong). |
| `src/parsers/core/gpxActivity.ts:331-338,354-381,489` | **bug/bias nyata** | (1) `hrSum`/`cadSum` sesi GPX tidak berbobot `dt` dan memasukkan titik *pause*/gap/spike sehingga `session.avgHr` bisa berbeda dari rata-rata `laps.avgHr`; (2) `isPauseGap` (`dt > 30 && stepSpeed < 0,5`) tetap menambahkan `stepD` ke total `distM` tetapi dibuang dari lap; (3) hanya membaca `<trk>` pertama. | Pada perekaman *smart recording* atau sesi berhenti lama, `distanceM` sesi melampaui jumlah `laps.distM` dan `avgHr` sesi bias ke bawah. | Bobot `hrSum`/`cadSum` sesi dengan `dt` hanya saat `isMoving`, samakan perlakuan `stepD` saat pause antara sesi & lap, dan iterasi semua blok `<trk>`. | Sedang. |
| `src/parsers/detectActivityCategory.ts:26` & `src/engine/thresholds.ts:57-60,84,90` | **bug/bias nyata** *(bias pace lambat)* | `RUN_WALK_MIN_PACE_SEC = 570` (`9:30/km`), sedangkan ada 3 batas lari berbeda: `RUN_MIN_SPEED_MS = 1,8` (`9:16/km`), `PREDICTION_ACTIVE_PACE_MAX_SEC = 600` (`10:00/km`), `ACTIVE_RUN_PACE_MAX_SEC = 630` (`10:30/km`). | Run-walk 5K `45:00` (`9:00/km` = `540 s/km`, mis. 3 mnt lari @ `7:30` + 1 mnt jalan @ `13:30`, `walkRatio = 25%`) **gagal** terklasifikasi `run_walk`. Lari kontinu `9:24/km` (`1,77 m/s`) tanpa data kadens jatuh ke `walkSec`. | Turunkan syarat `isRunWalk` agar cukup memakai `walkRatio >= 0,20` (dengan pace `>= 8:00/km`), dan selaraskan dokumentasi/nilai ketiga ambang pace lari lambat. | Sedang (memengaruhi kategori sesi lama saat re-evaluasi). |
| `src/engine/analytics/activityAnalysis.ts:168,299-319,343-347` | **bug/bias nyata** | (1) `analyzeActivity` menaikkan `refMaxHr = Math.max(cleanProfileMax, hrMax ?? 0)` (bila `profileMaxHr` kosong jatuh ke hardcode `190`), sehingga 1 lonjakan sensor `210` bpm menggeser seluruh zona HR; (2) bila `b.distM` null, `d = 0` sementara `runSec += dt` tetap bertambah. | Pada pelari HR maks `175`, fallback `190` menggeser Z2 naik **+9 bpm**; lonjakan `210` dari `195` menggeser Z2 naik **+10 bpm** dan memalsukan distribusi `hrZonePct`. | Jangan menimpa `profileMaxHr` yang valid dengan `hrMax` satu sesi (gunakan `detectPeakHr` hanya bila profil kosong); tahan `runSec` bila `b.distM` hilang. | Rendah–Sedang. |
| `src/engine/analytics/activityInsights.ts:136-152,205` & `activityInsightsMetrics.ts:86-96,176-184,302-311` | **bug/bias nyata** | (1) Smoothing kecepatan boxcar `±4 dtk` (~9 dtk) mengaburkan batas **strides 15 dtk** & **Billat 30-30**; (2) `buildSplits` memakai elevasi mentah ambang `2 m` (berbeda dari `gpxActivity` `3 m` dan GAP `±45 m`); (3) `detectMixedRunWalk` menandai `mixedRunWalk = true` hanya dari **15 dtk** lambat; (4) `analyzeHrDrift` mode `work_only` tidak memakai GAP. | 1x berhenti lampu merah 15 dtk di easy run 45 mnt membuat pacing & HR drift menjadi `'uncertain'`; rute berbukit naik-turun menampilkan drift negatif palsu di mode `work_only`. | Gunakan smoothing `±1–2 dtk` khusus saat mendeteksi interval pendek; satukan elevasi ter-smooth di `buildSplits`; naikkan ambang `mixedRunWalk` (mis. ≥ 5% durasi atau ≥ 60 dtk); terapkan `gapFactor` pada `ef1`/`ef2` di `work_only`. | Sedang (uji ulang `activityInsights.test.ts`). |

---

### Prioritas P2 — Peningkatan Presisi & Pengerasan (Hardening)

| File:baris | Status | Masalah | Dampak angka (contoh kasus) | Rekomendasi perbaikan ringkas | Risiko perubahan |
|---|---|---|---|---|---|
| `src/parsers/core/fitDecoder.ts:121-125,163-220` | **bug/bias nyata** *(hardening)* | (1) Array FIT (mis. `time_in_zone`) hanya mengambil **elemen pertama** (membuang Z2..Z5); (2) tidak ada guard `pos <= end` di loop definisi/field serta CRC-16 footer dilewati; (3) baris `195` `continue` tanpa `pos += f.size` jika `f.num === 253` hadir dalam pesan *compressed timestamp*. | File FIT korup berpotensi melempar `RangeError` tidak ramah; data `time_in_zone` dari Garmin FR165 tidak bisa dibaca utuh. | Tambah helper `readFieldArray` khusus `time_in_zone` / pesan zona, tambah cek `if (pos + ... > end) throw`, dan verifikasi `pos += f.size` pada kasus compressed timestamp. | Rendah. |
| `src/parsers/core/fitActivity.ts:118-126` | **bug/bias nyata** *(batas satuan)* | `normalizeStepLengthM` memakai ambang tumpang tindih: `raw >= 3000 → /10000` (`0,30–3,00 m`) vs `raw >= 300 → /1000` (`0,30–3,00 m`). | Pada nilai batas dekat `3000` (`0,30 m` vs `3,00 m`), tidak ada masalah praktis untuk lari (`0,6–1,8 m`), tetapi langkah sangat pendek `0,29 m` (`2900` di skala `0,1 mm`) jatuh ke cabang `/1000` → ditolak (`> 2,8 m`). | Cek skala berdasarkan nama/global message (FIT SDK `record[85]` = `0,1 mm` → selalu `/10000`) daripada menebak dari rentang angka. | Rendah. |
| `src/parsers/core/fitActivity.ts:289-302` | **aproksimasi yang disengaja** | Tidak ada smoothing elevasi atau deteksi lonjakan posisi GPS pada titik `record` FIT (hanya `speedMs` yang disanitasi). | Jika sinyal GPS melompat atau baro sedikit berisik, `ele` mentah pada grafik/split ikut bergerigi. | Pertahankan baro Garmin `session[22]` untuk `elevationGainM` sesi; tambah smoothing elevasi ringan untuk derivasi GAP/split. | Rendah. |
| `src/parsers/core/toDraft.ts:56` | **bug/bias nyata** *(konsistensi)* | `avgCadence: activity.avgCadenceSpm` tidak melewati validasi `MAX_VALID_CADENCE_SPM` seperti halnya `maxCadence` (`:35-43`). | Bila `activity` sintetis/GPX membawa `avgCadenceSpm = 240`, nilai lolos ke draft. | Bungkus dengan helper `cleanCadence(activity.avgCadenceSpm)`. | Rendah. |
| `src/engine/analytics/workloadV2.ts:383-396,408-425` | **aproksimasi yang disengaja** | `totalTrimp7d`/`totalTrimp28d` memakai jendela `w.date > now - 7*DAY_MS`, sedangkan `ewmaSeries` memakai hari kalender lokal (`isoFromLocal`), dan `historyDays` memakai `Math.floor((now - firstDate)/DAY_MS) + 1`. | Selisih ±1 hari bisa muncul di dekat tengah malam (sesi malam kemarin vs pagi hari ini). | Pertahankan bila konsisten dengan UX; untuk tes deterministik gunakan waktu tengah hari lokal (`12:00`). | Rendah. |
| `src/engine/analytics/workloadV2.ts:282-292` | **aproksimasi yang disengaja** | `sexFactor` wanita memakai `avgDhr` titik tengah zona `ZONE_DHR_MID = [0.55..0.95]`. | Untuk 1 zona murni galat sangat kecil (**0,00%–0,11%**); untuk sesi campuran ekstrem 50% Z1 + 50% Z5 galat mencapai **+2,80%** (`F/M = 1,1140` vs eksak `1,0837`). | Cukup baik untuk agregat zona; hilang otomatis bila memakai per-second Banister TRIMP (Tahap 2). | Rendah. |
| `src/engine/analytics/activityInsightsMetrics.ts:31-41` | **bug/bias nyata** | Fallback `buildSplits` saat `segments.length === 0` meng-hardcode `distanceM: 1000` (mengabaikan `l.distM` dan `l.isPartial`). | Lap penutup parsial `0,35 km` tampil seolah `1,00 km` pada insight fallback. | Gunakan `l.distM ?? 1000` dan `isPartial: l.isPartial`. | Rendah. |
| `src/engine/core/hrBounds.ts` / `hrZones.ts:63-67` | **bug/bias nyata** *(fallback)* | `resolveHrBoundsV2` memanggil `resolveMaxHr` (`Math.max` mentah), bukan `detectPeakHr` (`hrZones.ts:257-265`) yang menolak lonjakan tunggal > 5 bpm. | Bila `profile.maxHr` kosong/0, satu sesi dengan lonjakan optik `223 bpm` langsung menjadi `maxHr` global seluruh engine. | Ganti fallback workout di `resolveHrBoundsV2` ke `detectPeakHr(workouts)`. | Rendah. |
| `src/engine/thresholds.ts:22` | **catatan konfigurasi** | `DEFAULT_RESTING_HR = 58` (profil aktif acuan pengguna adalah `HRR 195/59`). | Selisih `1 bpm` HR rest menggeser batas Z1–Z5 paling banyak `0–1 bpm` bila profil kosong. | Tidak perlu diubah selama profil pengguna tersimpan eksplisit (`59`); catat saja sebagai fallback default. | Tidak ada. |
| `src/engine/analytics/activityAnalysis.ts:167` | **aproksimasi yang disengaja** | Carry-forward `cad = b.cadSpm ?? a.cadSpm` bisa meneruskan kadens lari terakhir ke 1 detik pertama segmen jalan. | Bias sangat kecil (`≤ 1–2 dtk` per transisi lari→jalan). | Dapat diabaikan atau batasi carry-forward hanya jika `dt <= 3 dtk`. | Rendah. |

---

## 3. Verifikasi Hal yang Sudah Tepat & Aproksimasi yang Disengaja (Uji Numerik)

### Sudah Tepat
- **`src/parsers/core/fitDecoder.ts:154-161`**: formula *compressed timestamp rollover* (`lastTs - low + off + (off < low ? 32 : 0)`) sesuai spesifikasi Garmin FIT SDK.
- **`src/parsers/core/garminProducts.ts:47-48`**: pemetaan `4432: 'Garmin Forerunner 165'` dan `4433: 'Garmin Forerunner 165 Music'` akurat.
- **`src/engine/core/riegel.ts:15-37`**: satu sumber kebenaran `PREDICTION_RIEGEL_EXPONENT = 1.09` tanpa rumus duplikat.
- **`src/engine/core/racePrediction.ts:796`**: `weatherFactor = 1.03` untuk `humid_hot` bekerja tepat searah (5K `45:00` → `2781 dtk` = **`46:21`**, **+1:21** / +3% lebih lambat).
- **`src/engine/core/driftMath.ts:27-70` & `src/engine/analytics/drift.ts:11-17`**:
  - Lap ganjil 5 lap (split `2 vs 3`): **4,51%** (tertimbang `distM` dengan benar).
  - Drift negatif (`150,148 → 144,142 bpm`): **−4,20%** (bertanda negatif benar).
  - Batas `walkShare`: `0,149` → **3,38%**; `0,150` → **`null`** (sesuai `>= DRIFT_MAX_WALK_SHARE`).
  - `3 lap penuh + 1 parsial 300m`: fallback memakai `allValid` berbobot `distM` → **4,03%** (tidak bias seolah lap 4 = 1 km).
  - `steadyDrift` pada sesi `tempo`: mengembalikan **`null`**.
- **`src/engine/analytics/activityInsightsTypes.ts:9` & `activityInsights.ts:205`**: `MIN_WORK_BOUT_SEC = 20` sengaja menekan tebakan strides ~15 dtk berbasis GPS saja (sesuai *sensor guardrail*).
- **`src/engine/analytics/activityInsightsMetrics.ts:169,207`**: `isControlledRunWalk` membedakan dengan baik antara run-walk 5K `45:00` (rasio kerja/istirahat `~1,73`, kerja `< 3,0 m/s`) dari interval VO2max (`workSpeed >= 3,0`, rasio `>= 2,3`, selisih HR `> 25 bpm`).
- **`src/engine/core/racePrediction.ts:699-727`**: fallback run-walk untuk 5K `45:00` (25% jalan) berjalan mulus dan menurunkan `confidence` ke `'rendah'` (`est: '45:00'`, `usedRw: true`).

### Evaluasi Numerik Khusus Pace Lambat (5K ~40:00–50:00)
1. **VDOT & `velocityFor` (Daniels):** rumus tetap stabil secara matematis tanpa singularitas di pace lambat (`v = 83–125 m/mnt`):
   - `5K 20:00` (`4:00/km`, `v=250`): `VO2 = 47,46`, `pct = 95,30%`, `VDOT = 49,81` | Easy `5:21`, T `4:22`, I `3:56`
   - `5K 40:00` (`8:00/km`, `v=125`): `VO2 = 19,81`, `pct = 91,38%`, `VDOT = 21,68` | Easy `10:08`, T `8:25`, I `7:37`
   - `5K 45:00` (`9:00/km`, `v=111,1`): `VO2 = 16,93`, `pct = 90,66%`, `VDOT = 18,68` | Easy `11:15`, T `9:24`, I `8:31`
   - `5K 50:00` (`10:00/km`, `v=100`): `VO2 = 14,67`, `pct = 90,00%`, `VDOT = 16,29` | Easy `12:21`, T `10:23`, I `9:26`
   - **Catatan aproksimasi yang disengaja:** persamaan Daniels dikalibrasi untuk pelari terlatih (`VDOT ~30–85`). Pada `VDOT < 22`, `velocityFor` menghasilkan pace Easy `11:15–12:21/km` (mendekati jalan cepat) — valid sebagai referensi zona relatif, namun eksekusi fisik tetap wajib memprioritaskan HR (`HR-first`) atau run-walk.
2. **Sensitivitas Riegel (`1,06` vs `1,09`) di sekitar 5K ~45:00:**
   - `1,6K 13:00 → 5K`: `1,06 = 43:30`, `1,09 = 45:01` (**+91 dtk / +3,49%** lebih konservatif — cocok untuk pemula).
   - `3K 25:45 → 5K`: `1,06 = 44:15`, `1,09 = 44:56` (**+41 dtk / +1,54%**).
   - `10K 95:00 → 5K`: `1,06 = 45:34`, `1,09 = 44:38` (**−56 dtk / −2,05%**).
   - `5K 45:00 → HM`: `1,06 = 207:01`, `1,09 = 216:09` (**+9:08 / +4,41%**).
   - Penalti `21.1K` pada volume `15 km/mgg` tanpa `long_run`: **+19,0%**.
3. **`calcWeeklyVolumeKm28` (batas bawah 14 hari disengaja):**
   - 1 sesi `5 km` hari ini → `2,50 km/mgg` (denominator dikunci minimal 2 minggu agar tidak meledak menjadi `35 km/mgg`).
   - 3 sesi `5 km` tersebar 28 hari → `3,75 km/mgg`.
4. **`evaluateGapProbability`:**
   - Estimasi `45:00` vs target `40:00`: `diffSec = +300`, `fasterThanRealisticPct = 11,11%`, `prob = 30%`, `high_risk`.
   - Estimasi `45:00` vs target `45:00`: `diffSec = 0`, `prob = 85%`, `realistic`.

---

## 4. Field `.FIT` Garmin Forerunner 165 yang Saat Ini Dibuang

| Pesan / Field FIT | Isi Data | Dampak Akurasi bila Dipakai |
|---|---|---|
| `record[53]` (`fractional_cadence`, scale `128`) | Pecahan kadens per kaki | Tanpa ini, FR165 mengkuantisasi `82`/`83 rpm` menjadi `164`/`166 spm` (hilang resolusi ±1–2 spm). |
| `record[13]` (`temperature`, °C) | Suhu lingkungan sekitar jam | Menggantikan asumsi biner `weatherFactor = 1,03` dengan deteksi beban panas aktual. |
| `session[24]` & `session[25]` | `total_training_effect` (aerobik & anaerobik, scale `10`) | Cross-check kualitas beban & validasi klasifikasi sesi interval/tempo. |
| `msg 216` (`time_in_zone`) & `session[65..67]` | Waktu di tiap zona HR langsung dari jam | Membandingkan `hrZonePct` jam vs `hrZonePct` profil aktif (termasuk efek *drop-out* / array di `fitDecoder.ts`). |
| `msg 21` (`event`, timer start/stop) | Timestamp berhenti/mulai auto-pause pasti | Menghapus ketergantungan pada heuristik gap `dt > 10s && speed < 0,5 m/s`. |
| `session[14]`/`[15]`/`[110]` (`avg_speed`, `max_speed`, `enhanced_avg_speed`) | Kecepatan sesi terkalibrasi FR165 | Memvalidasi `movingSec` vs `distanceM` dan pace puncak strides. |
| `record[83]`, `[84]`, `[87]`/`[134]`, `[108]`/`[139]` | *Vertical oscillation*, *ground contact time*, *balance*, *power* | *Running dynamics* opsional untuk evaluasi ekonomi lari / kelelahan long run. |

---

## 5. Rancangan Tahap 2 (Tanpa Kode) — Kesiapan `toDraft.ts` & Field Minimal `Workout`

**Kesiapan `toDraft.ts` (`src/parsers/core/toDraft.ts:18-82`):**  
`toDraft` sudah menerima objek `Activity` lengkap berisi `activity.points` (`tMs`, `distM`, `hr`, `speedMs`, `cadSpm`, `seg`) serta `profileMaxHr`/`hrOpts` (`restingHr`, `hrMethod`).  
- **Celah kecil:** `ActivityHrOptions` belum menyertakan `sex?: Sex`, yang wajib ditambahkan agar per-second Banister TRIMP memakai konstanta wanita (`0,86 / 1,67`) vs pria (`0,64 / 1,92`).
- **Keamanan ruang penyimpanan:** seluruh kalkulasi di bawah dijalankan **sekali saat impor** di memori; **tidak ada array `points` mentah yang disimpan ke Dexie**.

### Field Opsional Minimal pada `Workout` (Kompatibel Mundur)
```ts
// (a) Per-second Banister TRIMP dari activity.points (menghilangkan bias Jensen interval/run-walk)
trimpBanisterSec?: number | null;
trimpMethod?: 'banister_sec' | 'banister_avg' | 'zone_weighted' | 'rpe';

// (b) Sliding-window best efforts (detik terbaik untuk tiap jarak baku dari distM & tMs monoton)
bestEffortsSec?: Partial<Record<'400m' | '1K' | '1.6K' | '3K' | '5K', number>>;

// (c) Flag kualitas data sensor & GPS
dataQuality?: {
  hrDropoutPct?: number;         // % detik bergerak tanpa HR valid
  hrSpikeCorrectedCount?: number;// jumlah lonjakan/dropout HR yang disaring
  cadenceLockSuspected?: boolean;// true bila |hr - cad| <= 5 pada lonjakan HR mendadak
  gpsSpikeCount?: number;        // jumlah langkah > MAX_VALID_SPEED_MS
  pauseCount?: number;           // jumlah jeda/auto-pause
  cadenceUnitSource?: 'meta' | 'heuristic';
  usedFractionalCadence?: boolean;
};

// Opsional tambahan untuk akurasi HRR interval (Billat 30-30):
// pada IntervalLap: hrEnd?: number | null;
```
- Semua field bersifat **opsional** (`?`), sehingga backup JSON lama (`laju-backup-15des-hrr195-59.json`) tetap lulus `normalizeWorkout` tanpa migrasi Dexie.
- Catatan guard `bestEffortsSec`: hanya dihitung pada segmen dengan `seg` sama (tidak melompati jeda pause), `dt > 0`, dan kecepatan puncak `<= MAX_VALID_SPEED_MS`.

---

## 6. Celah Tes Regresi

1. **`src/engine/core/physiology.test.ts`** (saat ini hanya 3 tes dasar):
   - Belum mengunci **nilai referensi eksak** `ZONE_FRACTION` (`0.665`, `0.795`, `0.855`, `0.975`).
   - Belum menguji `velocityFor` pada **batas fraksi** (`fraction = 0`, `> 1`, serta pace lambat `VDOT 16–22` untuk 5K 40–50 menit).
   - Belum menguji `calcWeeklyVolumeKm28` (riwayat 1 hari dikunci 14 hari, walk dikecualikan, daftar kosong, jarak `0`/negatif).
   - Belum menguji `penaltyPct` untuk `21.1K` / `42.2K` dan jarak kustom `> 12K`.
2. **`src/engine/analytics/drift.test.ts`** (saat ini hanya 3 tes dasar):
   - Belum menguji **drift negatif** (mis. `150 → 142 bpm` → `≈ -4,20%`).
   - Belum menguji **jumlah lap ganjil** (mis. 5 lap atau 7 lap, split `Math.floor(n / 2)`).
   - Belum menguji **`steadyDrift`** (`easy`/`long_run` dihitung; `tempo`/`interval`/`race`/`walk` → `null`).
   - Belum menguji **batas tepat `walkShare = 0,149` vs `0,150`** serta **3 lap penuh + 1 lap parsial 300 m**.
3. **Edge case run-walk 5K ~45:00 & parser FR165 (disarankan suite terpisah saat perbaikan nanti):**
   - `detectFitCadenceUnit` & GPX kadens pada SPM asli lambat `108` dan `115 spm`.
   - `detectActivityCategory` untuk run-walk 5K `45:00` (`9:00/km`, `walkRatio = 25%`).
   - `sensorSanitize` untuk lonjakan HR 2 detik berurutan (`[140, 142, 185, 185, 141]`) dan dropout bawah (`[150, 72, 70, 150]`).
   - `buildHrZoneTable(195, 59, 'hrr')` vs `classifyHrZoneIndex` pada batas `140/141`, `153/154`, `167/168`, `180/181`.
   - `extractIntervalBreakdown` untuk *negative fade* dan akurasi HR recovery Billat 30-30.
   - `mergeWorkoutsDetailed` mempertahankan `sessionPatternOverride`.
   - `normalizeWorkout` menolak `hrZonePct > 100`, `rpe > 10`, `trimp < 0`, `avgCadence < 0`.

---

## 7. Status Integritas Repo

- **Mode READ-ONLY dipatuhi:** tidak ada file kode, tes, konfigurasi, atau skema DB yang diedit, ditambah, atau dihapus.
- Satu-satunya file baru yang dibuat adalah `docs/reports/audit-parser-presisi-analitik.md`.
