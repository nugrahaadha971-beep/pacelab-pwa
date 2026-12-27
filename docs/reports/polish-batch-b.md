# Polish UI/UX Premium — Batch B (LAJU / pacelab-pwa)

Patch minimal (*targeted diff only*) untuk Batch B: animasi masuk modal/sheet, *press feedback* & transisi akordeon, transisi halus *progress/distribution bar*, *inner top highlight* kartu ringkasan/hero, dan migrasi warna hex mentah ke token tema `tailwind.config.js`.

Cakupan Batch C (pengurangan kepadatan `accent`, skeleton loading `App.tsx`, spinner `Loader2`, penyeragaman `strokeWidth`, dan `rounded-[20px]` → `rounded-2xl`) sengaja **tidak disentuh**.

---

## 1. Ringkasan Perubahan (19 file kode)

| Kategori | File:Baris | Perubahan |
| :--- | :--- | :--- |
| CSS Animation | `src/index.css:191-196,206-210,305-313` | Tambah utilitas `.sheet-backdrop-in` (`180ms ease-out`) dan `.sheet-panel-in` (`220ms cubic-bezier(0.16, 1, 0.3, 1)`), keyframes `sheetBackdropIn` & `sheetPanelIn`, serta daftar `animation: none !important` di `@media (prefers-reduced-motion: reduce)`. |
| Animasi Modal | `src/components/CatatSheet.tsx:53,62` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel dialog. |
| Animasi Modal | `src/components/CustomProgramModal.tsx:483,493` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel dialog. |
| Animasi Modal | `src/components/GlossarySheet.tsx:88,97` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel dialog. |
| Animasi Modal | `src/components/PWAInstallButton.tsx:51,53` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel panduan iOS. |
| Animasi Modal | `src/components/ProgramReportModal.tsx:142,147` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel laporan. |
| Animasi Modal | `src/components/RaceDayIgnitionModal.tsx:81` | Tambah `sheet-backdrop-in` pada backdrop; panel tetap memakai `.ignition-modal-card` (lihat catatan kompromi). |
| Animasi Modal | `src/components/Riwayat.tsx:867,876` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada modal detail aktivitas. |
| Animasi Modal | `src/components/ScheduleSessionModal.tsx:710,719` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel detail sesi. |
| Animasi Modal | `src/components/ShareRunModal.tsx:373,382` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel poster share. |
| Animasi Modal | `src/components/Sheet.tsx:26,37` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel sheet generik. |
| Animasi Modal | `src/components/TargetRaceModal.tsx:166,175` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel target lomba. |
| Animasi Modal | `src/components/WorkoutBuilderModal.tsx:522,531` | Tambah `sheet-backdrop-in` pada backdrop dan `sheet-panel-in` pada panel builder. |
| Press Feedback | `src/components/Program.tsx:967-1616` | Tambah `active:scale-[0.98]` + `duration-150` / `transition-transform duration-150` pada tombol aksi utama, dialog konfirmasi, banner, dan trigger akordeon (`Atur Program`, `Program Lainnya`) beserta `duration-200` pada rotasi chevron. |
| Press Feedback | `src/components/WorkoutBuilderModal.tsx:552-1133` | Tambah `active:scale-[0.98]` + `duration-150` / `transition-transform duration-150` pada tombol hapus, kategori, toggle mode durasi, zona HR, ekspansi builder Garmin, preset, tombol `−`/`+` repeat, tambah langkah/repeat, chip cepat catatan, `Batal`, dan `Simpan`. |
| Press Feedback & Akordeon | `src/components/FlexibleProgramBuilderPanel.tsx:52,193-591` | Tambah `active:scale-[0.98]` + `duration-150` / `transition-transform duration-150` pada switch `DarkToggle`, preset, pilihan tujuan/durasi/hari/fokus, opsi lanjutan, mode taper, dan tombol footer; akordeon `Atur Lanjutan` diberi transisi halus `grid-rows-[0fr]` ↔ `grid-rows-[1fr]` + opacity (`duration-200 ease-out`) dan `duration-200` pada chevron. |
| Press Feedback & Akordeon | `src/components/Analitik.tsx:385,694,709,722,747-884` | Tambah `active:scale-[0.98] duration-150` pada tombol bantuan ACWR, CTA target, dan kedua trigger akordeon (`Grafik tren`, `Bandingkan sesi`); panel `Bandingkan sesi` memakai transisi `grid-rows-[0fr]` ↔ `grid-rows-[1fr]` + opacity (`duration-200 ease-out`); panel `Grafik tren` memakai `.sheet-panel-in` saat dibuka (lihat catatan kompromi). |
| Progress Bar | `src/components/Analitik.tsx:915` | Ubah `transition-all duration-300` → `transition-[width] duration-300 ease-out` pada bar umur sepatu. |
| Progress Bar | `src/components/Riwayat.tsx:1019` | Tambah `transition-[width] duration-300 ease-out` pada bar split per km. |
| Progress Bar | `src/components/SessionAnalysisTab.tsx:665,666,721` | Tambah `transition-[width] duration-300 ease-out` pada bar Lari vs Jalan (2 segmen) dan bar distribusi zona HR (Z1–Z5). |
| Progress Bar | `src/components/ShareRunModal.tsx:583` | Tambah `transition-[width] duration-300 ease-out` pada bar split pratinjau poster. |
| Inner Top Highlight | `src/components/Beranda.tsx:590` | Tambah `shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]` pada kartu hero `Sesi Hari Ini`. |
| Inner Top Highlight | `src/components/Analitik.tsx:340,392,473,660` | Tambah `shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]` pada 4 kartu ringkasan (perkembangan, ACWR, tren mingguan, dan target). |
| Inner Top Highlight | `src/components/Riwayat.tsx:471` | Tambah `shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]` pada `<article>` kartu sesi luar (bukan grid 4 metrik dalam di baris `:508`, lihat catatan kompromi). |
| Token Hex | `src/components/Analitik.tsx:271-941` | Migrasi hex mentah ke token tema: `#161619` → `bg-surface`, `#1E1E22` → `hover:bg-surface-raised`, `#29292E` → `bg-white/[0.08]` / `border-white/[0.08]`, `#3F3F46` → `border-zinc-700`, `#A1A1AA` → `text-zinc-400`, `#F4F4F5` → `text-zinc-100`, `#E4E4E7` → `text-zinc-200`, `#D4D4D8` → `text-zinc-300`, `#0A0A0C` → `text-canvas`. |
| Token Hex | `src/App.tsx:235-538` | Migrasi `#09090B` → `canvas` (`bg-canvas`, `bg-canvas/95`, `bg-canvas/90`, `text-canvas`, `ring-offset-canvas`) dan `#121216` → `inset` (`md:bg-inset/95`, `bg-inset`). |

---

## 2. Catatan Kompromi

1. **`RaceDayIgnitionModal.tsx:81,96`** — Panel sudah memiliki animasi khusus `.ignition-modal-card` (`modalPopIn 0.38s`). Agar animasi *pop-in* dramatis Hari H tidak bertabrakan dengan `sheet-panel-in`, `.sheet-backdrop-in` hanya dipasang pada backdrop dan `.ignition-modal-card` dipertahankan.
2. **`Riwayat.tsx:471` vs `:508`** — Di kode aktual, baris `:508` adalah grid 4 metrik di dalam kartu (`border-t`), bukan elemen kartu luar. *Inner top highlight* dipasang pada `<article>` kartu sesi di baris `:471` agar cahaya tepi atas muncul di pinggir kartu yang benar.
3. **`Analitik.tsx:407` (`#2F6B55`)** — Warna hijau zona aman ACWR dipertahankan karena bersifat semantik khusus grafik beban latihan dan tidak ada padanan token tema di `tailwind.config.js`.
4. **`Analitik.tsx:761` (`#analitik-charts-panel`)** — Panel `Grafik tren` memuat grafik Recharts (`ResponsiveContainer`). Alih-alih tetap di-*mount* dalam `grid-rows-[0fr]` (yang berisiko memicu lebar/tinggi 0 px saat awal render), konten tetap kondisional saat `chartsOpen` aktif dan diberi `.sheet-panel-in` agar muncul mulus tanpa bug ukuran grafik. Panel `Bandingkan sesi` (tabel HTML murni) memakai transisi penuh `grid-rows-[0fr]` ↔ `grid-rows-[1fr]`.
5. **`App.tsx:574-592` (`#171A18`, `#1E2220`, `#111312`)** — Warna toast pembaruan PWA tidak termasuk dalam daftar migrasi `#09090B`/`#121216`, sehingga dibiarkan tetap utuh untuk menjaga diff minimal.
6. **Preservasi hover pada tombol ber-`transition`** — Tombol yang sudah memakai utilitas `transition` diberi `duration-150 active:scale-[0.98]` (bukan `transition-transform`), agar animasi hover warna/border/background tetap berjalan normal bersama efek tekan.
7. **Item di luar Batch B** — `rounded-[20px]`, `strokeWidth`, kepadatan `accent`, skeleton loading `App.tsx`, dan spinner `Loader2` tidak diubah karena dijadwalkan untuk Batch C.

---

## 3. Hasil Verifikasi

Perintah: `npx tsc --noEmit && npm test && npm run build`

- **`tsc --noEmit`**: **PASS** (0 error)
- **`npm test`**: **PASS** — `657` tests, `54` suites, `0` fail, `0` skipped, durasi `13900.47 ms`
- **`npm run build`**: **PASS** — `2312 modules transformed`, selesai dalam `11.11s`
  - CSS bundle: `dist/assets/index-C7b_ygmc.css` (`82.19 kB │ gzip: 14.24 kB`)
  - JS entry: `dist/assets/index-BXXwJUk9.js` (`1,485.19 kB │ gzip: 340.38 kB`)
  - PWA: `mode generateSW`, precache `35 entries (3335.78 KiB)`, `dist/sw.js` & `dist/workbox-f0c192c2.js`
- **Cek sisa hex target** (`Analitik.tsx` & `App.tsx`): **0 match tersisa** (kecuali `#2F6B55` dan hex toast PWA sesuai kompromi).
- **Logika, skema Dexie/backup, dan copy UI**: tidak diubah.

---

## 4. Checklist Verifikasi Manual Mobile (`360px`)

1. **Modal & Sheet (animasi + reduce motion):** Buka dan tutup `Catat Lari`, `Kamus Istilah Lari`, dan detail sesi di `Jadwal` — pastikan backdrop memudar halus (`180ms`) dan panel naik lembut (`220ms`) tanpa glitch atau menutupi area aman bawah.
2. **Akordeon & Press Feedback:** Di tab `Statistik` (`Analitik`) dan panel `Atur Program` (`Jadwal`), ketuk trigger akordeon (`Grafik tren`, `Bandingkan sesi`, `Atur Lanjutan`) dan tombol utama — pastikan ada efek tekan halus (`scale 0.98`), chevron berputar mulus, dan grafik Recharts tetap terukur penuh saat dibuka.
3. **Progress & Distribution Bars:** Periksa bar umur sepatu (`Analitik`), bar Lari vs Jalan & Zona HR (`Detail Aktivitas`), serta bar split di `Riwayat` dan pratinjau `Bagikan Kartu` — pastikan bar tidak terpotong di lebar `360px` dan bertransisi mulus saat data/filter berubah.
4. **Inner Highlight & Kontras Token:** Cek kartu hero `Hari Ini`, 4 kartu ringkasan `Statistik`, dan kartu daftar `Riwayat` — pastikan garis kilau tipis atas terlihat halus (tidak mencolok) dan warna teks/background `canvas`/`inset`/`surface` konsisten di seluruh tab.
