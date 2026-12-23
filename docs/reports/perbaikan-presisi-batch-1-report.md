# Laporan Perbaikan Presisi Batch 1 (`laju-pwa`)

**Tanggal:** 2026-12-22  
**Baseline sebelum perbaikan:** 568 lulus / 0 gagal (49 suite)  
**Hasil pasca perbaikan:** **580 lulus / 0 gagal (49 suite)**, `typecheck` 0 error, `vite build` PASS.  
**Referensi:** `docs/reports/audit-parser-presisi-analitik.md`

---

## 1. Tabel File Diubah

| File | Ringkasan Perubahan |
|---|---|
| `src/db/validate.ts` | `mergeWorkoutsDetailed` mempertahankan `sessionPatternOverride` saat upgrade `parserVersion`. `normalizeWorkout` menambah cap defensif tanpa menghapus sesi: `laps`/`intervalLaps` ≤ 500, `note` ≤ 5000 karakter, `avgCadence` (`workout`, `laps`, `intervalLaps`) via `sanitizeCadenceOrNull`, `hrZonePct` menolak elemen `< 0` / `> 100` atau total `> 105`, `rpe` `1..10`, `trimp >= 0`, `efficiencyFactor >= 0`, `elevationGain >= 0`, serta `runSec`/`walkSec <= durationSec`. |
| `src/engine/analytics/workloadV2.ts` | Menambahkan `'sex'` ke `Pick<UserProfile, ...>` pada `calcWorkloadMetricsV2`, `projectEwmaAcwr7Days`, dan `computeWeeklyPlannedRampPct`. Menambahkan dokumentasi batas keras `CHRONIC_BASELINE_MIN_TRIMP = 30` pada `classifyAcwrWithFloor` (tanpa mengubah klasifikasi inti). |
| `src/engine/analytics/workloadTypes.ts` | Menyatukan `classifyHrZoneIndex` agar memakai batas integer `buildHrZoneTable(maxHr, restingHr, hrMethod)` secara langsung (100% identik antara tabel UI dan engine). Mengganti fallback `resolveMaxHr` di `resolveHrBoundsV2` dengan `detectPeakHr(workouts)`. |
| `src/engine/core/hrBounds.ts` | Mengganti fallback `resolveMaxHr` di `resolveHrBounds` dengan `detectPeakHr(workouts)` agar lonjakan optik tunggal `> 5 bpm` ditolak; `resolveMaxHr` tetap diekspor untuk kompatibilitas mundur. |
| `src/engine/analytics/activityAnalysis.ts` | Tidak lagi menimpa `profileMaxHr` valid dengan `hrMax` 1 sesi; mengganti fallback hardcode `190` ke `DEFAULT_MAX_HR` (`195`); menahan penambahan `runSec` bila `a.distM` atau `b.distM` bernilai `null`. |
| `src/engine/analytics/sessionPatterns.ts` | Mengubah `fadePct` interval menjadi kronologis bertanda `(lastHalfAvgPace - firstHalfAvgPace) / firstHalfAvgPace × 100` (simetris pada jumlah rep ganjil, negatif = makin cepat). Menyimpan `spreadPct` terpisah untuk rentang `(slowest - fastest) / fastest`. |
| `src/engine/analytics/sessionAnalysis.ts` | Menyesuaikan teks hasil interval bila `fadePct < 0` agar menampilkan `"Negative fade X%"` / `"lebih cepat X%"` alih-alih `"melambat -X%"`. |
| `src/parsers/core/toDraft.ts` | Menambahkan helper `cleanCadence` (`MAX_VALID_CADENCE_SPM`) dan menerapkannya pada `avgCadence` agar konsisten dengan `maxCadence`. |
| `src/parsers/core/fitDecoder.ts` | Menambahkan bounds guard (`pos + ... > end`) pada header definisi, daftar field, dev fields, dan pembacaan payload agar file FIT korup melempar error ramah, bukan `RangeError`. |
| `src/engine/core/physiology.test.ts` | Menambah tes nilai eksak `ZONE_FRACTION`, `velocityFor` (`0`, `> 1`, VDOT `16–22`), `calcWeeklyVolumeKm28`, dan `penaltyPct` (`21.1K`, `42.2K`, `> 12K`). |
| `src/engine/analytics/drift.test.ts` | Menambah tes drift negatif, 5 lap ganjil, 3 lap penuh + 1 parsial 300 m, batas `walkShare` `0.149` vs `0.150`, dan gating `steadyDrift`. |
| `src/db/validate.test.ts` | Menambah tes preservasi `sessionPatternOverride` di `mergeWorkoutsDetailed` dan cap defensif `normalizeWorkout`. |
| `src/analytics/engineV2.test.ts` | Menambah tes paritas batas `buildHrZoneTable` vs `classifyHrZoneIndex` (`HRR 195/59`: `140/141`, `153/154`, `167/168`, `180/181`), penolakan lonjakan optik `223 bpm` di `resolveHrBoundsV2`, dan `sex: 'female'` di `calcWorkloadMetricsV2`. |
| `src/analytics/sessionPatterns.test.ts` | Menegaskan `spreadPct` pada tes interval existing dan menambah tes *negative fade* (`-10%`, `spreadPct: 11.1%`, 3 rep ganjil) + verifikasi copy `"Negative fade"`. |
| `src/analytics/activityInsights.test.ts` | Menambah tes sanitasi `toDraft` untuk `avgCadenceSpm = 240 → null` dan `172.4 → 172`. |
| `src/parsers/fitParser.test.ts` | Menambah tes error ramah pada berkas FIT terpotong. |

**Di luar cakupan (tidak disentuh):** `fitActivity.ts`, `gpxActivity.ts`, `sensorSanitize.ts`, `detectActivityCategory.ts`, `activityInsights*.ts`, `ZONE_TRIMP_WEIGHTS`, `src/db/database.ts`, UI `src/components/`.

---

## 2. Koreksi Audit & Perubahan Ekspektasi Tes Lama

- **Tidak ada ekspektasi tes lama yang gagal atau diubah perilakunya.** Seluruh 568 tes sebelumnya tetap lulus 100% (12 tes baru ditambahkan → total **580 tes**).
- **Catatan koreksi temuan `fitDecoder.ts:195` (Compressed Timestamp):**
  - Dalam audit sebelumnya diasumsikan `if (compressedTs !== undefined && f.num === 253) continue;` tanpa `pos += f.size` adalah bug.
  - Verifikasi terhadap `src/parsers/core/activityParsers.test.ts:138-172` dan `src/parsers/fitParser.test.ts:16-22` membuktikan perilaku awal **sudah sesuai protokol Garmin FIT**: pada *Compressed Timestamp Data Message* (`header & 0x80`), field `253` dikodekan pada 5-bit offset di byte header dan **tidak dikirim di payload**.
  - Kode dikembalikan agar `continue` tetap terjadi **sebelum** pengecekan `if (pos + f.size > end)` dan tanpa menggeser `pos`, disertai komentar penjelasan.
- **Catatan `spreadPct` pada `sessionPatterns.ts`:** `fadePct` tetap bernilai `4.4` pada tes 2-rep existing (`225 → 235`), sedangkan untuk 3+ rep kini memakai paruh pertama vs paruh terakhir kronologis bertanda (dan `spreadPct` mempertahankan metrik `(slowest - fastest) / fastest`).

---

## 3. Temuan Asal-Usul `MIN_WEEKLY_TRIMP_BASELINE = CHRONIC_BASELINE_MIN_TRIMP * 4` & Tebing `chronic = 30`

- Pencarian di seluruh `src/` dan `docs/` menunjukkan `MIN_WEEKLY_TRIMP_BASELINE = CHRONIC_BASELINE_MIN_TRIMP * 4` (`120` TRIMP/minggu) hanya didefinisikan di `src/engine/analytics/workloadV2.ts:763`, tanpa komentar sejarah maupun tes yang mengunci angka `120` secara eksplisit (`sleepScheduleAdaptation.test.ts` menguji `evaluateDualGuardAcwr` dengan nilai `weeklyRampPct` injeksi langsung).
- Faktor `* 4` kemungkinan dipilih sebagai denominator lantai konservatif bagi pelari pemula bervolume rendah (≈ 4 hari aktif/minggu × 30 TRIMP), bukan `7 × 30 = 210`. Sesuai instruksi Batch 1, konstanta ini **tidak diubah dulu** agar tidak menggeser `weeklyRampPct` pelari pemula tanpa kalibrasi ulang.
- Tebing `ewmaChronic = 30` (`CHRONIC_BASELINE_MIN_TRIMP`) dipertahankan dan didokumentasikan eksplisit pada JSDoc `classifyAcwrWithFloor` di `src/engine/analytics/workloadV2.ts`.

---

## 4. Hasil Verifikasi

### A. Pure Boundary Check (`src/engine/`)
Perintah:
```bash
grep -rnE "localStorage|window\.|src/storage|src/db|src/components|src/hooks|\.\./storage|\.\./db|\.\./components|\.\./hooks|\.\./plans|from 'react'" src/engine/ --exclude='*.test.ts'
```
Hasil: **0 hit kode/import** (4 hit hanya teks komentar dokumentasi di `shoeMileage.ts:1`, `index.ts:2`, `index.ts:338`, `types.ts:2`).

### B. Typecheck, Test Suite & Build
- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit` — 0 error).
- `node --experimental-strip-types --test "src/**/*.test.ts"`: **PASS** (**580 pass / 0 fail / 49 suite**, durasi `9,25 s`).
- `npm run build`: **PASS** (`vite build` + `PWA v0.20.5`, precache 34 entri / `3893.69 KiB`, `index-D09gY9H3.js` `1,414.92 kB` / gzip `319.75 kB`).

### C. Migrasi Dexie / Backup
- **Tidak ada perubahan skema/versi Dexie.**
- Fixture backup lama (mis. `linkedScheduleId: null`, tanpa `sessionPatternOverride`) tetap diterima normal oleh `normalizeWorkout` dan `parseBackup`.
