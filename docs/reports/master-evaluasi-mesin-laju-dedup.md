# Laporan Master Patch: Narasi Mengalir `EVALUASI MESIN LAJU` & Dedup Detail Aktivitas

## 1. Ringkasan Perubahan (Sebelum vs Sesudah)

- **Sebelum:**
  - `EVALUASI MESIN LAJU` di atas akordeon menampilkan ringkasan singkat + suffix `Ringkasan metrik: ...` serta baris terpisah `analysis.comparison.headline` (`vs ...`) yang mengulang angka pembanding.
  - Saat akordeon `Analisis lengkap & metrik lanjutan` dibuka, `SessionDetailView` menampilkan daftar **6 poin teks** (`Detak Jantung`, `Pace & Split`, `Kadens & Langkah`, `Efisiensi (EF)`, `Beban & Drift`, `Kalori & Sepatu`) yang tumpang tindih dengan narasi di atas dan grid 6 kartu angka di bawah.
  - Kartu checklist di bawah grid (`item.checks`) ikut mengulang angka HR, Pace fase lari, dan EF.
  - `ActivityInsightsCard.tsx` belum memiliki opsi untuk menyembunyikan ubin metrik duplikat (`Jarak`, `Gerak`, `Pace`, `HR Rata`, `Kadens`).

- **Sesudah:**
  - **Atas akordeon (`EVALUASI MESIN LAJU`):** strictly **1 paragraf narasi mengalir** (maks. 3–4 kalimat, tanpa bullet/baris baru, tanpa baris `vs ...` terpisah) + badge pola sesi (`Easy Z2`, dll.).
    - Contoh narasi final (Easy Z2 lengkap):
      > *"Sesi Easy Z2 Anda sudah benar: detak jantung rata-rata 149 bpm menjaga beban tetap aerobik dan mendukung pemulihan. Meski begitu, detak jantung sempat melonjak hingga 179 bpm (+25 bpm di atas batas 154 bpm), kemungkinan dipicu drift aerobik, akselerasi akhir, atau lonjakan singkat sensor. Pace rata-rata tercatat 7:10 /km (7:02 /km saat fase lari) dengan strategi Positive Split +21 dtk/km di paruh akhir, serta efisiensi aerobik (EF) 0,95 (EF lari 0,97, +4,4% vs sesi terakhir (16 Nov)). Beban latihan tergolong sedang (TRIMP 58), elevasi +28 m, dan kadens 170 spm (langkah 0,85 m)."*
  - **Di dalam akordeon (`Analisis lengkap & metrik lanjutan`):** default tetap tertutup. Saat dibuka, **blok daftar 6 poin teks dihapus total**, menyisakan badge status target + pola + info zona Karvonen secara ringkas, lalu langsung ke grid 6 kartu angka dan bar `Lari vs Jalan`.
  - **Checklist insight bawah (`SessionDetailView`):** saat `hideExecutiveSummary` aktif, menyaring keluar kartu yang mengulang grid atas (`hr` checks, `pacing` duplikat seperti `Pace fase lari`, dan `Efisiensi aerobik (EF)`), sementara mempertahankan insight unik: `Cardiac drift belum tersedia`, `Durasi sesuai jadwal program` (dan pembanding durasi jadwal lainnya), serta catatan kaki `Fokus pola ...`.
  - **`ActivityInsightsCard.tsx`:** ditambahkan prop opsional `hideRedundantMetrics?: boolean` (default `false`, tidak mengubah penggunaan di `QuickLog.tsx`). Saat `true`, menyembunyikan tile `Jarak`, `Gerak`, `Pace keseluruhan`, `Pace kerja`, `HR Rata`, dan `Kadens` sambil mempertahankan `Drift HR`, `GAP Rata-rata`, grafik, dan tabel split.

## 2. File Berubah & Diff Utama

- **`src/engine/analytics/sessionAnalysis.ts`**
  - Mengganti suffix shorthand `Ringkasan metrik:` dengan builder paragraf mengalir 1–4 kalimat yang menggabungkan status target + HR & penjelasan lonjakan puncak HR (diredam pada `easy_strides`), pace/split (selaras dengan `computeWeightedHalfSplit` & catatan lap parsial), EF dengan `efRefLabel` tegas (`vs sesi terakhir (tgl)` vs `vs rata-rata Easy Z2 (28 hari)`), serta TRIMP (`ringan`/`sedang`/`berat`), drift/elevasi, dan kadens/langkah dengan guard `null`/`undefined`/`NaN`/`–` tanpa tanda baca menggantung.
  - Menghapus deklarasi ganda `const hasValidAvgPace` di blok `narrativeItems`.
- **`src/components/Riwayat.tsx`**
  - Menghapus baris `<p>{analysis.comparison.headline}</p>` di bawah `analysis.summary` pada blok `EVALUASI MESIN LAJU`.
- **`src/components/SessionAnalysisTab.tsx`**
  - Menghapus daftar 6 poin `detailNarratives` dan duplikasi `comparison.headline` di banner atas `SessionDetailView`.
  - Menambahkan `filteredChecks` saat `hideExecutiveSummary` bernilai `true` untuk menyaring kartu `Detak jantung...`, `Pace fase lari...`, dan `Efisiensi aerobik (EF)...` sembari mempertahankan `Cardiac drift belum tersedia`, `Durasi sesuai jadwal program`, dan footnote `Fokus pola ...`.
- **`src/components/ActivityInsightsCard.tsx`**
  - Menambahkan prop opsional `hideRedundantMetrics?: boolean` (default `false`) yang menyembunyikan ubin metrik duplikat bila diaktifkan.
- **`src/analytics/sessionAnalysis.test.ts`**
  - Memperluas 3 tes utama untuk memvalidasi format 1 paragraf (`<= 4` kalimat, tanpa `\n`/`•`, tanpa tanda baca menggantung), cakupan penuh metrik + `vs sesi terakhir (tgl)`, konsistensi split parsial `0,45 km`, dan keamanan `null`/`undefined`/`NaN`/`–`.

## 3. Hasil Verifikasi

- **Tes terfokus (`node --experimental-strip-types --test src/analytics/sessionAnalysis.test.ts`):** PASS (`20/20`, termasuk 3 tes validasi narasi mengalir, split parsial `0,45 km`, dan data parsial/`null`/`NaN`).
- **Full suite (`npm test`):** PASS (`639/639` tes, `52` suite, `0` gagal).
- **Build & TypeScript (`npm run build` / `tsc --noEmit` + `vite build`):** PASS (`dist/sw.js` & bundle PWA sukses terbentuk).
- **Catatan migrasi:** tidak ada perubahan skema Dexie maupun format backup JSON.

## 4. Risiko / Edge Case / TODO (Cek Manual di Mobile)

1. **Panjang paragraf di layar sempit (≤ 390px):** pastikan paragraf 4 kalimat pada sesi Easy Z2 lengkap tetap nyaman dipindai di modal detail `Riwayat`.
2. **Sesi `easy_strides` & `interval`:** verifikasi bahwa `easy_strides` tidak memicu kalimat lonjakan HR Z2 dan `interval` tidak menampilkan frasa split positif/negatif yang membingungkan.
3. **Sesi `interval` / `race_test` tanpa `efDiffPct`:** cek bahwa penghapusan baris `analysis.comparison.headline` di `Riwayat.tsx` tidak menyembunyikan info perbandingan yang diinginkan; bila diperlukan di masa depan, metrik perbandingan interval/race bisa ditenun ke kalimat 2.
4. **`ActivityInsightsCard`:** saat ini hanya dipakai di `QuickLog.tsx` (pratinjau impor). Prop `hideRedundantMetrics` sudah siap pakai jika komponen tersebut suatu saat dipasang di bawah `SessionAnalysisTab`.
