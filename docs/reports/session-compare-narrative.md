# Laporan Implementasi: Narasi & Kesimpulan Perbandingan ("Bandingkan sesi")

## Ringkasan Perubahan
- **`src/engine/analytics/analyticsNarrative.ts`**: menambahkan tipe `H2HConclusionStatus`, `H2HConclusionMeta`, `H2HConclusion`, serta fungsi murni deterministik `buildH2HConclusion(headToHead, meta?)` (100% rule-based tanpa AI/API eksternal). Memakai ulang `parseHeadToHeadDeltas`, `getH2HRow`, `getNumericDelta`, `fmtDec`, `joinId`, `sanitizeText`, dan konstanta ambang `H2H_*` yang sudah ada.
- **`src/components/Analitik.tsx`**: mencocokkan `headToHead.latestId` dan `headToHead.baselineId` ke array `workouts` (`w.id != null ? String(w.id) : String(w.date)`), menghitung `h2hConclusion` dengan `useMemo` (otomatis diperbarui saat dropdown `Sesi terbaru` / `Dibanding dengan` berubah), dan merender blok **Kesimpulan** di bawah `</table>` dalam `#analitik-compare-panel` hanya saat `headToHead.available`. Menggunakan gaya repo (`rounded-xl border p-3 text-xs leading-relaxed`) dan ikon Lucide yang sudah diimpor.

## Tabel Aturan & Threshold Final

| Kategori / Kondisi | Aturan | Hasil |
| --- | --- | --- |
| Tidak tersedia | `!headToHead.available` | `data_kurang` (`Data belum cukup`) |
| Delta EF tersedia (`berkembang`) | `efPct >= 1,5%`, ATAU `(paceSec <= -2 && hrBpm <= 0)`, ATAU `(paceSec <= 0 && hrBpm <= -2)` | `berkembang` (`Berkembang`) · `border-emerald-400/25 bg-emerald-400/10 text-emerald-300` |
| Delta EF tersedia (`menurun`) | `efPct <= -2,0%`, ATAU `(paceSec >= 4 && hrBpm >= 0)`, ATAU `(paceSec >= 0 && hrBpm >= 4)` | `menurun` (`Menurun`) · `border-rose-400/25 bg-rose-400/10 text-rose-400` |
| Delta EF tersedia (`stabil`) | Selain kondisi di atas (termasuk pace melambat + HR turun proporsional, atau EF di antara `-2%` s.d. `+1,5%`) | `stabil` (`Stabil`) · `border-amber-400/25 bg-amber-400/10 text-amber-300` |
| Fallback tanpa EF/HR | `paceSec <= -2` → `berkembang`; `>= 4` → `menurun`; lainnya → `stabil`, dengan frasa `"tanpa data HR"` | Sesuai status fallback |
| Pace juga kosong | `efPct == null && paceSec == null` | `data_kurang` (`Data belum cukup`) · `border-white/[0.08] bg-white/[0.04] text-zinc-300` |
| Kalimat ke-2 narasi | `|Δkadens| >= 5 spm` dan/atau `|Δjarak| >= 0,1 km` | Tambahan `"Selain itu, ..."` (tanpa menyebut panjang langkah atau menyalin `h2hSummary`) |
| Catatan fase aktif | `usedActivePhaseLatest !== usedActivePhaseBaseline` | Pengingat satu sesi aktif/interval vs rata-rata seluruh sesi |
| Catatan fase kerja sama-sama aktif | `usedActivePhaseLatest && usedActivePhaseBaseline` | Keterangan Pace/HR/EF/Kadens fase kerja/aktif vs Jarak total sesi |
| Catatan beda intensitas | `|ΔHR| >= 10 bpm` | Catatan perbedaan intensitas/upaya + selisih bpm |
| Catatan RPE | `latestRpe` & `baselineRpe` tersedia dan `|selisih| >= 2` | Perbandingan RPE (`baseline menjadi latest`) |
| Catatan Lari Bebas | `latestIsUnscheduled` / `baselineIsUnscheduled` | Penanda sesi `Lari Bebas` |
| Catatan jarak >10% | `Boolean(headToHead.distanceWarning)` | Singgung singkat selisih jarak > 10% tanpa mengulang teks peringatan amber di atas tabel |

## Daftar File yang Diubah
- `src/engine/analytics/analyticsNarrative.ts`
- `src/components/Analitik.tsx`
- (Tidak mengubah `src/engine/analytics/progressionStats.ts`, `src/components/Statistik.tsx`, maupun komponen di luar kartu Bandingkan sesi.)

## Hasil Pengujian
- **4 kasus uji langsung `buildH2HConclusion` (via `node --experimental-strip-types`)**: LULUS semua:
  1. `Sen, 28 Des` vs `Sel, 22 Des` (`7:54/152/0,83/156/3,33` vs `7:14/166/0,83/169/3,16`, EF `+0,1%`) → `Stabil`, narasi menyebut `kadens turun 13 spm` & `jarak lebih panjang 0,17 km`, `contextNotes` memuat perbedaan fase kerja/aktif dan selisih HR `14 bpm`.
  2. EF `+2,6%` (`>= +1,5%`) → `Berkembang`.
  3. EF `-4,5%` (`<= -2%`) → `Menurun`.
  4. Salah satu sesi tanpa HR (`–`) → `Berkembang` (fallback pace) dengan frasa `"tanpa data HR"`, plus catatan campuran segmen aktif, beda RPE (`4 menjadi 6`), dan penanda `Lari Bebas`.
- `npm run typecheck`: LULUS (`0` error).
- `npm test`: LULUS (`671/671` tes, `55` suite, `0` gagal).
- `npm run build`: LULUS (`dist/` terbangun dalam `11.03s`).
