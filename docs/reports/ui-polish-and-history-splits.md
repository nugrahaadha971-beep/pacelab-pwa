# Laporan Perbaikan Visual, Keterbacaan, Copy & Split Riwayat LAJU

Tanggal: 2026-12-23
Status: **Selesai** — 0 perubahan pada `src/engine/`, `src/db/database.ts`, rumus perhitungan, `sessionPatternOverride`, maupun logika `decouple-program-pace-hr-from-target`.

## 1. Peta File yang Diubah / Dibuat
- `src/components/ui.tsx` — Tipe `subtitle` pada `ScreenHeader` diubah dari `string` ke `ReactNode`.
- `src/components/Beranda.tsx` — Pembungkusan header `7 hari`, `font-mono` hanya untuk angka, disiplin warna limau, ukuran teks minimum `text-xs`, dan penyesuaian copy Bahasa Indonesia (`Mode Lomba`, `Patokan HR (detak jantung)`, `Pisahkan sesi cepat`). Label `ACWR di hari sesi` / `ACWR 7 hari` serta `endZone`/`endZoneLabel` tetap utuh.
- `src/components/HrZoneCard.tsx` — Toggle `% HRR` / `% HRmaks` diubah ke outline limau tipis, label minimum `text-xs`, dan deskripsi Zona 2 tidak lagi dipotong (`truncate` dihapus) serta memakai sans-serif biasa.
- `src/components/TrainingPlan.tsx` — Menghapus `truncate` pada label jenis sesi, judul sesi, dan baris beban/HR; menaikkan `text-[10px]`/`text-[11px]` ke `text-xs`; `font-sans` untuk teks deskriptif dan warna hijau lembut `emerald-300` untuk indikator non-CTA.
- `src/components/AdherenceProgressBar.tsx` — Menghapus `truncate` pada label minggu/fase dan menaikkan `text-[10px]` serta kontras label `Istirahat` ke `text-xs text-zinc-300`.
- `src/components/Program.tsx` — Menghapus `truncate` pada judul ringkasan program aktif dan banner laporan program selesai; badge target dinetralkan tanpa limau berlebihan.
- `src/components/FlexibleProgramBuilderPanel.tsx` — Menghapus ikon dekoratif `<Sparkles />` (beserta import tidak terpakai); menyeragamkan seluruh gaya chip terpilih (preset, tujuan, durasi, hari/minggu, fokus utama, fokus pendamping, dan `Tanpa Pendamping`) ke outline limau tipis `border-[#C8F52E]/70 bg-[#C8F52E]/12 text-[#C8F52E]`.
- `src/components/CustomProgramModal.tsx` — `Quality 80:20` diganti menjadi `Sesi Kualitas (80:20)`.
- `src/components/RacePacingPhasesAndSplits.tsx` — Memetakan tampilan `Hold Back` dari engine menjadi `Tahan Ritme` di lapisan UI tanpa menyentuh `src/engine/`.
- `src/components/Analitik.tsx` — Disiplin limau (metrik positif, dot konsistensi, progres bar, dan delta head-to-head pindah ke `emerald-400`/`emerald-300`/putih), gradien biru→limau diganti warna solid (`bg-emerald-400` / `bg-sky-400`), badge `peluang` dan badge `head-to-head` diratakan menjadi teks metadata biasa (maks. 1 badge/kartu), serta ukuran & kontras teks kecil dinaikkan ke `text-xs`. Catatan keterbatasan data impor lama dan saran EF tetap dipertahankan.
- `src/components/TargetLomba.tsx` — Menghapus neon glow `shadow-[0_0_20px_rgba(198,255,0,0.18)]`, meratakan blok nested `sport-subcard` (`Modal dari Riwayat` & `Hambatan Utama`) menjadi layout divider datar, menurunkan tumpukan pill (`EWMA ACWR` dan `TARGET AKTIF` menjadi teks metadata biasa), menghilangkan duplikasi angka prediksi pada tombol bintang (diganti `Pakai Prediksi` dengan `title` waktu prediksi), mengubah `Estimasi Run-Walk` → `Prediksi 5K (lari–jalan)`, mengubah `Hari H` → `Hari Lomba` / `lomba`, mengubah tab aktif menjadi outline limau tipis, menghapus helper `acwrPillClass` yang tidak lagi terpakai, dan menaikkan teks kecil ke `text-xs`.
- `src/components/statistikHelpers.ts` — Menyamakan desimal judul otomatis `walk` ke `.toFixed(2).replace(/\.00$/, '')` (menjaga `w.note` manual tetap utuh) serta menambahkan fungsi murni `buildHistoryMiniPaceStrip(workout, maxVisible = 6)`.
- `src/components/Riwayat.tsx` — Menghapus spark-bars warna dan konstanta `SPARK_COLOR`, mengganti baris bawah kartu dengan mini pace strip netral (Opsi B), menghapus `truncate` pada judul & `cmpHeadline`, memindahkan metrik positif/pace dari limau ke `emerald-400`/putih, dan menaikkan label kecil ke `text-xs` (termasuk di detail modal tanpa mengubah struktur/data split lengkap).
- `src/components/statistikHelpers.test.ts` — Menambahkan tes unit untuk `buildHistoryMiniPaceStrip` (0, 1, 3 km penuh, campuran parsial, interval, >6 split) dan konsistensi desimal judul `walk`.
- `docs/reports/ui-polish-and-history-splits.md` — Laporan ini.

## 2. Ringkasan Sebelum → Sesudah (Temuan 1–12 & Tahap 4)

| Item | Sebelum | Sesudah |
| --- | --- | --- |
| **Temuan 1 (Tumpukan pill)** | Pill bertumpuk (`EWMA ACWR`, `TARGET AKTIF`, `% peluang`, tipe head-to-head) | Maks. 1 badge utama per kartu; metadata sekunder tampil sebagai teks biasa / baris tipis |
| **Temuan 2 (Nested card Target)** | Kotak `sport-subcard` ber-border di dalam kartu Evaluasi | Layout datar dipisahkan garis tipis (`border-t` / `md:divide-x`) |
| **Temuan 3 (Disiplin limau)** | Limau dipakai pada EF, pace, dot konsistensi, tab solid, judul hero, dan status selesai | Solid limau hanya untuk CTA utama; outline limau tipis untuk tab/toggle/chip aktif; status positif memakai `emerald-300/400` atau putih bersih |
| **Temuan 4 (Chip Program)** | Fokus utama solid limau, fokus pendamping biru, `Tanpa Pendamping` border putih | Seragam: `border-[#C8F52E]/70 bg-[#C8F52E]/12 text-[#C8F52E]` |
| **Temuan 5 (Efek dekoratif)** | Neon glow tombol simpan Target, `<Sparkles />` di preset fleksibel, gradien biru→limau | Shadow neon & `<Sparkles />` dihapus; progres bar solid (`bg-sky-400` / `bg-emerald-400`) |
| **Temuan 6 (Duplikasi angka Target)** | Waktu prediksi tampil ganda di kartu Kemampuan Saat Ini dan tombol preset bintang | Tombol preset bintang menampilkan label **`Pakai Prediksi`** (tanpa menduplikasi angka jam) |
| **Temuan 7 (Teks terpotong)** | `truncate` pada daftar Jadwal, Riwayat, `HrZoneCard`, `AdherenceProgressBar`, dan header Program | `truncate` diganti `break-words` agar terbaca utuh |
| **Temuan 8 (`font-mono` non-angka)** | `Belum diatur`, `Isi HR di Profil`, dan deskripsi Zona 2 memakai `font-mono` | `font-mono` hanya untuk angka (pace, waktu, HR, jarak, %); teks memakai sans-serif |
| **Temuan 9 (Label kecil & kontras)** | Label `text-[9px]` / `text-[10px]` / `text-[11px]` dan `text-zinc-500` di latar gelap | Minimum `text-xs` (12px) dan kontras ditingkatkan (`text-zinc-300` / `text-zinc-400`) |
| **Temuan 10 (`7 / hari` patah baris)** | Subjudul `Hari Ini` bisa memecah `7 / hari` di samping tombol `Impor .FIT` | `7 hari` dibungkus `whitespace-nowrap`, kontainer header memakai `flex-wrap` + `min-w-0 flex-1` |
| **Temuan 11 (Bahasa campuran)** | `HR-First`, `Speed terpisah`, `Quality 80:20`, `Hold Back`, `Hari H` | `Patokan HR (detak jantung)`, `Pisahkan sesi cepat`, `Sesi Kualitas (80:20)`, `Tahan Ritme`, `Mode Lomba` / `Hari Lomba` |
| **Temuan 12 (`Estimasi Run-Walk`)** | Label `Estimasi Run-Walk` | Diperjelas menjadi **`Prediksi 5K (lari–jalan)`** (tanggal basis tetap tampil bila tersedia) |
| **Tahap 4 — Spark-bars Riwayat** | Batang warna horizontal `SPARK_COLOR` di bagian bawah setiap kartu | Dihapus total (termasuk `SPARK_COLOR`), diganti **mini pace strip netral (Opsi B)** |
| **Tahap 4 — Desimal judul otomatis** | `walk` memakai `.toFixed(1)` (`Jalan Kaki 0.8 km`) sementara metrik `.toFixed(2)` (`0.77 km`) | Disamakan dengan `.toFixed(2).replace(/\.00$/, '')` (`Jalan Kaki 0.77 km`); `w.note` manual tidak diubah |

## 3. Contoh Output Mini Pace Strip (`buildHistoryMiniPaceStrip`)

- **0 split (`laps: []`):** `visible: false` — strip & batang disembunyikan total. Link `Detail split >` hanya muncul bila ada data detail tambahan (mis. `hrZonePct`, `intervalLaps`, `avgCadence`, `elevationGain`, atau catatan).
- **1 split (`1000 m`):** `visible: false` — strip disembunyikan total (tidak ada bar hijau polos); `Detail split >` tampil karena `w.laps.length > 0`.
- **3 split full km (`1000 m × 3`):**
  `KM1 7:30 · KM2 7:20 · KM3 7:10`
- **Campuran full km + ekor parsial (`1000 m, 1000 m, 400 m partial`):**
  `KM1 7:30 · KM2 7:20 · S3 7:40`
- **Sesi interval / non-1 km (`400 m × 3`):**
  `S1 5:00 · S2 5:05 · S3 4:58`
- **Lebih dari 6 split (contoh 8 split full km):**
  `KM1 7:00 · KM2 7:02 · KM3 7:04 · KM4 7:06 · KM5 7:08 · KM6 7:10 · +2 split`

Semua angka pace memakai `font-mono font-semibold tabular-nums` dengan warna netral abu terang/putih dan container `flex-wrap` agar tidak memotong di layar sempit.

## 4. Pengecekan Manual di Perangkat Mobile/Tablet
Item berikut sudah diterapkan di level kelas Tailwind/JSX, tetapi tetap disarankan diverifikasi langsung pada viewport HP (`360–390 px`) dan Samsung Galaxy Tab S10 FE:
1. Kontras aktual WCAG AA dan ketajaman ukuran huruf `12px` (`text-xs`) pada kecerahan layar luar ruang.
2. Pembungkusan baris header `Hari Ini` + tombol `Impor .FIT` (pastikan `7 hari` tetap satu baris dan tombol tidak bertumpuk).
3. Pembungkusan baris mini pace strip pada kartu Riwayat dengan 6 split + `+N split` di lebar `360 px` agar tidak muncul overflow horizontal.
4. Keselarasan tinggi dan jarak tap target `>= 44px` pada tombol chip `FlexibleProgramBuilderPanel` dan kartu `TargetLomba`.
5. Pastikan seluruh kartu Riwayat tidak lagi menampilkan batang warna split, namun modal **Detail split** lengkap tetap utuh ketika diketuk.

## 5. Status Verifikasi
- `grep SPARK_COLOR src/` → `NO_SPARK_COLOR` (0 sisa spark-bar warna).
- `npm run typecheck` (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`) → **PASS**.
- `npm test` → **PASS** (**607 / 607 lulus**, 50 suite, 0 gagal).
- `npm run build` (`tsc --noEmit && vite build`) → **PASS**.
- `compile_applet` & `lint_applet` → **PASS**.
