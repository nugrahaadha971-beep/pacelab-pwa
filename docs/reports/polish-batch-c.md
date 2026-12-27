# Polish UI/UX Premium — Batch C (LAJU / pacelab-pwa)

Patch minimal (*targeted diff only*) untuk Batch C yang menutup seluruh rangkaian polish premium (melanjutkan `docs/reports/polish-batch-a.md` dan `docs/reports/polish-batch-b.md`): pengurangan kepadatan aksen `#C6F432` (`accent`), *skeleton loading* awal & spinner async `Loader2`, penyeragaman `strokeWidth` ikon Lucide & radius kartu `rounded-2xl`, serta perapihan grid sempit di lebar `360px`.

---

## 1. Ringkasan Perubahan (14 file kode)

| Kategori | File:Baris | Perubahan |
| :--- | :--- | :--- |
| Kepadatan Aksen | `src/components/TargetLomba.tsx:141-142,616-617,773-775,982,1142,1164,1194,1228,1306,1316,1343,1370,1408,1440,1491` | Redam badge keputusan `terjangkau`, label/ikon `TARGET AKTIF`, tombol `Atur Tanggal Lomba`, ikon `SlidersHorizontal`, chip preset waktu & radio `Sejuk`, notifikasi tersimpan, metadata `Fokus Latihan`, status `goalMet`, serta proyeksi checkpoint ke `emerald-300` / `border-white/25–35 bg-white/[0.12] text-white` / `text-zinc-300`. Aksen `bg-accent`/`text-accent` dipertahankan untuk badge `5K` hero (`:644`), chip jarak aktif (`:1040`), CTA utama `Simpan sebagai Target Aktif` (`:1242`), dan sub-tab aktif (`:1267,1281`). |
| Kepadatan Aksen | `src/components/FlexibleProgramBuilderPanel.tsx:196,219,230,247,272,305,333,349,397,408,420,443,522,598` | Redam 12 gaya chip terpilih sekunder ke `border-white/35 bg-white/[0.12] text-white`, readout volume pratinjau ke `text-emerald-300`, dan hover border tombol sekunder footer ke `hover:border-white/25`. Aksen `bg-accent` dipertahankan untuk switch `DarkToggle` (`:63`) dan CTA utama `Terapkan Program` (`:587`). |
| Kepadatan Aksen | `src/components/RacePacingStrategyCard.tsx:369,375,389,408,436,491,545,573,598,623,689,729,762,796,880,906,931` | Redam `probColor`, `diffColor`, dan `savedNotice` ke `text-emerald-300`; netralkan ikon `Calculator` (`strokeWidth={1.75}`), radio `Sejuk`, tombol `Reset`/`Reset Profil`, tautan `Ubah HR`/`Tutup HR`, border default input waktu, chip `timePresets` aktif (`border-white/35 bg-white/[0.14] text-white`), readout `Pace Target`, dan pill pace. Aksen `bg-accent` dipertahankan untuk CTA utama `Terapkan ke Target Aktif` (`:680`). |
| Skeleton Loading | `src/App.tsx:251-291` | Ganti teks polos `Memuat data latihan…` dengan skeleton `animate-pulse` ber-`role="status" aria-label="Memuat data latihan"` (header + 3 kartu `bg-surface`/`bg-inset` mengikuti siluet tab **Hari Ini**) beserta teks fallback `sr-only`. |
| Spinner Async | `src/components/ProgramReportModal.tsx:3,498` | Impor `Loader2` dan tampilkan `<Loader2 size={14} strokeWidth={2.2} className="animate-spin" aria-hidden />` saat `applying`. |
| Spinner Async | `src/components/ScheduleSessionModal.tsx:10,1387,1403` | Impor `Loader2`; tampilkan spinner saat `saving` (dibungkus `inline-flex items-center justify-center gap-1.5` di tombol simpan manual) dan ganti ikon `Upload` dengan `Loader2` saat `parsingFiles`. |
| Spinner Async | `src/components/ShareRunModal.tsx:6,636,650` | Impor `Loader2`; ganti `Download` dengan `Loader2` saat `busyMode === 'download'` dan `Share2` dengan `Loader2` saat `busyMode === 'share'`. |
| Ikon `strokeWidth` | `src/components/PWAInstallButton.tsx:24,41` | Seragamkan `Download` dari `2.5`/`2.3` → `2.2`. |
| Ikon `strokeWidth` | `src/components/Program.tsx:1537` | Seragamkan `Check` dari `2.5` → `2.2`. |
| Ikon `strokeWidth` | `src/components/RaceDayView.tsx:363,396,465,570,789,804` | Seragamkan `Flag`, `Upload`, `Check`, dan `Trophy` dari `2.6`/`2.4`/`3` → `2.2`. |
| Ikon `strokeWidth` | `src/components/TargetLomba.tsx:617,775,982,1244` | Seragamkan `Target`/`Calendar`/`SlidersHorizontal` ke `1.75` dan `Save` dari `2.4` → `2.2`. |
| Ikon `strokeWidth` | `src/components/TrainingPlan.tsx:557` | Seragamkan `Check` dari `3` → `2.2`. |
| Ikon & Radius | `src/components/Analitik.tsx:340,387,392,473,640,660,753,755,784,786,800` | Konversi 6 `rounded-[20px]` → `rounded-2xl`; seragamkan `HelpCircle` (`1.9` → `1.75`) dan chevron akordeon (`2` → `1.75`). Ikon status di `:154,160,166` sudah `2.2` sehingga tidak perlu diubah. |
| Grid Sempit (`360px`) | `src/components/Riwayat.tsx:508-534` | Tambah `min-w-0`, padding horizontal responsif (`pr-1.5`/`px-1.5`/`pl-1.5 sm:*`), `truncate`, dan skala teks `text-[13px] sm:text-sm` (`km` `text-[11px] sm:text-xs`) pada metrik `grid-cols-4`. |
| Grid Sempit (`360px`) | `src/components/Analitik.tsx:474-573` | Ubah grid 3 kolom **Tren Mingguan** menjadi `grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))]` dengan `min-w-0`, `gap-1.5 sm:gap-2`, `truncate`, dan `text-xs sm:text-[13px]`. |
| Grid Sempit (`360px`) | `src/components/SessionAnalysisTab.tsx:728-735` | Rapatkan kartu distribusi zona HR `grid-cols-5` ke `gap-1 sm:gap-1.5`, `min-w-0`, `px-0.5 sm:px-1`, dan `truncate` pada teks persentase. |

---

## 2. Catatan Kompromi

1. **Penahanan `accent` yang disengaja:** `bg-accent` / `text-accent` dipertahankan pada 1 CTA utama per layar/panel (`Simpan sebagai Target Aktif`, `Terapkan Program`, `Terapkan ke Target Aktif`), badge hero `5K` di `TargetLomba.tsx:644`, chip jarak aktif (`:1040`), sub-tab aktif (`:1267,1281`), serta switch `DarkToggle` (`FlexibleProgramBuilderPanel.tsx:63`). Fokus input (`focus:border-accent` & `focus-visible:ring-accent`) juga dipertahankan untuk aksesibilitas navigasi keyboard.
2. **`Analitik.tsx:154,160,166`:** Ikon `TrendingUp`, `AlertTriangle`, dan `ArrowRight` sudah memakai `strokeWidth={2.2}` sehingga tidak disentuh; seluruh `strokeWidth` target di 6 file telah seragam di `1.75` atau `2.2` (ikon `Plus` di `TrainingPlan.tsx:276` masih `2.25` di luar cakupan baris target).
3. **`ScheduleSessionModal.tsx:1387`:** `Loader2` dibungkus `inline-flex items-center justify-center gap-1.5` di dalam komponen tombol utama agar spinner dan label tetap sejajar di tengah tanpa mengubah struktur komponen tombol bersama.
4. **Cakupan murni visual:** Tidak ada perubahan pada logika perhitungan, skema Dexie/backup, copy UI, maupun animasi Batch B.

---

## 3. Hasil Verifikasi

Perintah: `npx tsc --noEmit && npm test && npm run build`

- **`tsc --noEmit`**: **PASS** (0 error)
- **`npm test`**: **PASS** — `657` tests, `54` suites, `0` fail, `0` skipped, `0` cancelled, `0` todo, durasi `14113.0147 ms`
- **`npm run build`**: **PASS** — `2312 modules transformed`, selesai dalam `11.18s`
  - CSS bundle: `dist/assets/index-CT9ZLfzX.css` (`83.05 kB │ gzip: 14.44 kB`)
  - JS entry: `dist/assets/index-B0_ZjYVy.js` (`1,490.97 kB │ gzip: 341.04 kB`)
  - PWA: `mode generateSW`, precache `35 entries (3342.53 KiB)`, `dist/sw.js` & `dist/workbox-f0c192c2.js`
- **`compile_applet`**: **PASS** (`Build succeeded - the applet is compiled`)
- **`lint_applet`**: **PASS** (`$ tsc --noEmit`, tanpa error)
- **Cek sisa `rounded-[20px]` di `src/components/Analitik.tsx`**: **0 match tersisa**

---

## 4. Checklist Cek Manual Mobile (`360px`)

1. **Skeleton Loading Awal:** Muat ulang aplikasi secara dingin (throttle jaringan/CPU ringan) — pastikan 3 kartu skeleton `animate-pulse` tampil rapi mengikuti siluet **Hari Ini** tanpa pergeseran tata letak berarti saat data masuk.
2. **Hierarki Aksen Tenang:** Buka **Target Lomba**, **Atur Program** (`FlexibleProgramBuilderPanel`), dan kalkulator strategi pacing — pastikan hanya CTA utama, badge `5K`, tab aktif, dan toggle aktif yang menonjol dengan limau `#C6F432`, sedangkan chip/status sekunder tampil kalem.
3. **Grid Sempit `360px`:** Periksa kartu daftar **Riwayat** (`grid-cols-4`), kartu **Tren Mingguan** di **Statistik** (3 kolom + label), dan distribusi zona HR di **Detail Aktivitas** (`grid-cols-5`) — pastikan tidak ada angka terpotong janggal, tumpang tindih, atau scroll horizontal.
4. **Spinner Async Modal:** Picu aksi simpan/terapkan di `ProgramReportModal`, simpan manual & impor file di `ScheduleSessionModal`, serta unduh/bagikan poster di `ShareRunModal` — pastikan ikon `Loader2` berputar sejajar tanpa menggeser lebar tombol.
