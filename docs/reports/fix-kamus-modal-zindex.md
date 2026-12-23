# Perbaikan Modal Kamus Istilah Lari Tertutup Bottom Nav

**Tanggal:** 23 Desember 2026

## Akar Masalah
- `src/App.tsx:394` membungkus `<main>` dalam container `relative z-10`, yang membentuk *stacking context* baru di level `10`.
- `GlossarySheet` sebelumnya dirender langsung di dalam `Statistik.tsx` / `Analitik.tsx` dengan default `z-50`, sehingga tetap terjebak di bawah bottom navigation bar (`z-40` pada `src/App.tsx:533`) dan memotong item terbawah (`Metode MAF`).

## Ringkasan Perubahan
- **File diubah:** `src/components/GlossarySheet.tsx`
  - Merender overlay dan container modal melalui `createPortal(..., document.body)` agar keluar dari *stacking context* parent.
  - Menaikkan `z-index` default dari **`z-50`** → **`z-[100]`** (selaras `TargetRaceModal.tsx`, di atas bottom nav `z-40` dan toast `z-50`, di bawah `ConfirmDialog` `z-[120]`). Pemanggil `SessionAnalysisTab.tsx` yang mengirim `z="z-[70]"` juga kini berada di atas bottom nav `z-40` karena sudah menggunakan portal.
  - Menambahkan padding kanan **`pr-4`** pada baris chip filter horizontal (`overflow-x-auto pb-0.5 pl-1 pr-4`) agar chip terakhir dapat digeser penuh.
  - Menaikkan padding bawah daftar accordion dari `calc(1.25rem + env(safe-area-inset-bottom))` (inline style) menjadi **`pb-[calc(1.5rem+env(safe-area-inset-bottom))]`** (`pb-6` + safe-area inset) agar item terakhir terbaca utuh.
- **Tidak diubah:** data kamus (`src/data/glossary.ts`), skema Dexie, logika analitik, maupun komponen lain.

## Verifikasi
- `npm run build`: **Lulus** (`tsc --noEmit && vite build`).
- `compile_applet` & `lint_applet`: dijalankan sebagai pemeriksaan akhir turn.
