# Laporan Cek & Pemulihan 5 Tes Inti (`laju-pwa`)

**Tanggal:** 22 Desember 2026  
**Baseline:** `docs/reports/cleanup-ringan-report.md` (**562 lulus / 0 gagal**, 47 suite)  
**Hasil akhir:** **568 lulus / 0 gagal** (49 suite, +6 tes / +2 suite), `typecheck` PASS (0 error)

---

## Status Cakupan 4 Simbol

| Simbol | Status | File Tes Existing | File Tes Ditambahkan | Cakupan Utama & Edge Case |
| --- | --- | --- | --- | --- |
| `vdot` | `ditambahkan` (melengkapi celah) | `src/analytics/predictor.test.ts` (nilai normal `> 45 && < 55`, `0`, `NaN`) | `src/engine/core/physiology.test.ts` | Presisi titik acuan `5K 20:00 ≈ 49,8` (toleransi `< 0,2`), input negatif (`-5000`, `-1200`), `Infinity`, dan `NaN`. |
| `velocityFor` | `ditambahkan` (melengkapi celah) | `src/analytics/predictor.test.ts` (normal `> 200`, `0`, `Infinity`) | `src/engine/core/physiology.test.ts` | Invers persamaan `VO2(velocityFor(50, 0.8)) ≈ 40` (`< 1e-6`), input negatif, `NaN`, dan `Infinity`. |
| `ZONE_FRACTION` | `ditambahkan` (sebelumnya 0 tes) | — | `src/engine/core/physiology.test.ts` | Rentang valid `(0, 1]` dan urutan monotonik `easy < marathon < threshold < interval`. |
| `cardiacDrift` | `ditambahkan` (melengkapi celah) | `src/analytics/workload.test.ts` (pace `0`, durasi `< 1200 dtk`, `walkShare >= 0,15`, HR `0`/`245`, 4 lap valid `!= null`) | `src/engine/analytics/drift.test.ts` | Data kosong / `< 4` lap (`null`), pace & HR stabil (`0%`), dan akurasi decoupling positif HR `120 → 130` (`≈ 7,69%`, toleransi `< 0,1`). |

*Catatan: `src/analytics/analytics.test.ts` dan `src/engine/foundation.test.ts` tidak berisi pengujian langsung untuk keempat simbol di atas. Tidak ada kode produksi yang diubah.*

---

## Hasil Verifikasi

- **`npm run typecheck`:** **PASS (0 error)** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`)
- **`node --experimental-strip-types --test "src/**/*.test.ts"`:** **568 lulus / 0 gagal** (49 suite, 9.278,59 ms)
  - Bertambah **+6 tes** dan **+2 suite** dibanding baseline 562 / 47.
  - Seluruh import relatif di file tes baru memakai ekstensi `.ts` dan `import type` untuk kompatibilitas Node 22.
