# Laporan Pembaruan Backup & Migrasi LAJU

## Ringkasan Perubahan
- `exportBackup` (`src/db/database.ts`): menambahkan field `schemaVersion: 3` dengan tetap mempertahankan `version: 3`.
- `parseBackup` (`src/db/validate.ts`): membaca versi dari `schemaVersion`, lalu `version`, dengan nilai bawaan `3` jika keduanya tidak ada. Jika versi lebih baru dari `3` (`SUPPORTED_BACKUP_VERSION`), impor ditolak sebelum data diubah dengan pesan `"Perbarui aplikasi untuk memulihkan cadangan ini"`.
- `importBackup` mode `merge` (`src/db/database.ts`) dan UI `Profil` (`src/components/Profil.tsx`): menampilkan jumlah sesi ditambahkan (`workouts`), diperbarui (`updated`), dan dilewati karena duplikat (`duplicates`). Aturan duplikat tetap `±2 menit` dan `±0,1 km`. Skema dan versi Dexie tidak diubah.

## Daftar File yang Diubah
- `src/db/validate.ts`
- `src/db/database.ts`
- `src/components/Profil.tsx`
- `src/db/validate.test.ts`
- `src/db/database.test.ts`

## Hasil Pengujian
- `npm run typecheck`: LULUS (`0` error).
- `npm test`: LULUS (`671/671` tes, `55` suite, `0` gagal), termasuk pengujian:
  - cadangan v3 tanpa `schemaVersion`,
  - cadangan tanpa `schemaVersion`/`version` (default `3`),
  - penolakan versi lebih baru (`4` dan `5`),
  - penolakan berkas bukan milik LAJU,
  - `exportBackup` menyertakan `schemaVersion: 3` dan `version: 3`,
  - hitungan `merge` (`1` ditambah, `1` diperbarui, `1` duplikat).
- `npm run build`: LULUS (`dist/` terbangun tanpa error).

## Belum Diverifikasi Secara Manual
- Uji pemilihan berkas cadangan `.json` melalui file picker browser/perangkat seluler dan IndexedDB asli.
