# Polish UI/UX Premium — Batch A (Quick Win)

> Cakupan: hanya **Batch A** dari `docs/reports/audit-premium-ui-ux.md` (label grafik `11px`, hapus double `pb-28`, area sentuh `>= 44px`, copy kecil, dan tautan `Atur di Profil`). Animasi modal, migrasi hex, *inner highlight*, dan pengurangan aksen **tidak** disentuh (masuk Batch B & C).

## 1. Ringkasan Perubahan per Kategori

| Kategori | File:Baris | Perubahan |
|---|---|---|
| **Grafik `11px`** | `src/components/ActivityInsightsCard.tsx:291,301,347,356` | Menaikkan 4 label `<XAxis>`/`<YAxis>` dari `fontSize={10}` ke `fontSize={11}` dan melebarkan sumbu Y pace dari `42` ke `46` px. |
| **Grafik `11px`** | `src/components/SessionAnalysisTab.tsx:799,811` | Menaikkan 2 label `<YAxis>` (pace & HR) dari `fontSize={10}` ke `fontSize={11}` dan melebarkan sumbu Y HR dari `32` ke `36` px. |
| **Padding Mobile** | `src/App.tsx:430` | Menghapus `pb-28` ganda di `<main>`, memusatkan ruang bawah hanya lewat `pb-nav-safe md:pb-12`. |
| **Padding Mobile** | `src/components/Beranda.tsx:526` | Menghapus `pb-28 md:pb-6` redundan pada container root. |
| **Padding Mobile** | `src/components/Statistik.tsx:40` | Menghapus `pb-28` redundan pada container root. |
| **Touch Target `44px`** | `src/components/SessionAnalysisTab.tsx:758` | Memperbesar toggle `● Kadens` ke `inline-flex min-h-[44px] items-center px-3`. |
| **Touch Target `44px`** | `src/components/TargetRaceModal.tsx:188` | Memperbesar tombol tutup modal `h-10 w-10` → `h-11 w-11`. |
| **Touch Target `44px`** | `src/components/PWAInstallButton.tsx:59` | Memperbesar tombol tutup panduan iOS `h-8 w-8` → `h-11 w-11 shrink-0`. |
| **Touch Target `44px`** | `src/components/Program.tsx:1457,1499,1503` | Memperbesar tombol tutup toast `h-7 w-7` → `h-11 w-11` dan tombol `Urungkan` / `Tutup` `min-h-[34px]` → `min-h-[44px]`. |
| **Touch Target `44px`** | `src/components/IntervalStepEditor.tsx:314,329,345,355,369` | Menaikkan tinggi tombol drag, toggle langkah, naik/turun, dan hapus ke `44px` (`h-11`/`min-h-[44px]`) dengan lebar responsif (`w-8`/`w-9` di `360px`, `sm:w-11` di layar lebar). |
| **Touch Target `44px`** | `src/components/WorkoutBuilderModal.tsx:636,648,819,831,847,866,878,890,991` | Menaikkan tinggi toggle durasi/jarak, drag repeat, tombol `−`/`+` (`h-11 w-11`), tombol naik/turun (`h-11 w-10 sm:w-11`), `Hapus Blok`, dan chip catatan cepat ke `>= 44px`. |
| **Copy** | `src/components/Riwayat.tsx:998` | Mengganti `Avg {pace}` → `Rata-rata {pace}` pada garis referensi split. |
| **Copy** | `src/components/SessionAnalysisTab.tsx:751` | Mengganti `Avg {pace}/km` → `Rata-rata {pace}/km`. |
| **Copy** | `src/components/ShareRunModal.tsx:341,636,646` | Mengganti `Share Sheet` → `Bagikan`, toast → `'Kartu poster berhasil dibagikan!'`, serta `...` → `…` (`Menyimpan…`, `Membuka…`). |
| **Copy** | `src/components/ProgramReportModal.tsx:498`, `ImportConfirmationModal.tsx:150`, `QuickLog.tsx:473`, `ScheduleSessionModal.tsx:1384,1395` | Menyeragamkan elipsis ASCII `...` → elipsis tipografis `…` pada seluruh indikator loading tombol. |
| **Empty State Action** | `src/App.tsx:492`, `src/components/Statistik.tsx:20,30,103`, `src/components/Analitik.tsx:191,200,930` | Menghubungkan prop opsional `onNavigateToProfil` dan mengubah `Atur di Profil` menjadi tombol interaktif `min-h-[44px]` saat pengguna belum mendaftarkan sepatu. |

## 2. Catatan Kompromi
- **Lebar tombol compact di dalam modal (`360px`):** pada `IntervalStepEditor.tsx` dan `WorkoutBuilderModal.tsx`, seluruh tombol memenuhi **tinggi `44px`**, namun lebar ikon drag/urutkan/hapus sengaja memakai `w-8`/`w-9`/`w-10` pada viewport `< 640px` (`sm:w-11` di tablet/desktop) agar label langkah (`Warm Up · Ubah`) dan baris `Repeat 4×` tidak terpotong atau meluap ke samping pada layar `360px`.
- **Test eksisting:** Tidak ada string yang di-assert unit test yang terganggu; tidak ada perubahan skema Dexie maupun backup JSON.
- **Label `Avg` lain di luar cakupan Batch A:** `statistikHelpers.ts` (4 baris label grafik internal) sengaja tidak disentuh agar diff tetap minimal sesuai target file Batch A.

## 3. Hasil Verifikasi
- `npx tsc --noEmit`: **PASS** (`0` error)
- `npm test`: **PASS** (`657/657` tes, `54` suite, `0` fail)
- `npm run build`: **PASS** (`vite build` `15.64s`, CSS `81.59 kB` / gzip `14.12 kB`, PWA precache `35 entries / 3331.19 KiB`)

## 4. Catatan Cek Manual Mobile (`360px`)
1. **Statistik → Riwayat → Detail Sesi:** pastikan sumbu Y/X grafik Pace/GAP & HR (`11px`) terbaca jelas tanpa terpotong, tombol toggle `● Kadens` nyaman ditekan (`44px`), dan badge garis rata-rata split bertuliskan `Rata-rata ...` tanpa menumpuk.
2. **Hari Ini & Statistik:** gulir sampai paling bawah dan pastikan ruang di atas bottom navigation pas (tidak lagi berlebih ~224px).
3. **Analitik (sepatu kosong):** pastikan tautan `Atur di Profil` bisa ditekan dan langsung membuka tab **Profil**.
4. **Jadwal → Tambah/Edit Sesi (WorkoutBuilderModal):** buka blok Interval/Repeat dan mode compact pada lebar `360px`, pastikan tombol `−`/`+`, drag, urutkan, `Hapus Blok`, dan chip catatan tidak meluap horizontal serta nyaman disentuh.
