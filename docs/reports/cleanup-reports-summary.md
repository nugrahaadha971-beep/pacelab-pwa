# Ringkasan Pembersihan Laporan `docs/reports/`

## 1. Daftar File Dihapus

| File | Alasan Dihapus |
| --- | --- |
| `docs/reports/audit-build-analytics-narrative.md` | Digantikan oleh `audit-analitik-menyeluruh.md` yang sudah merangkum dan memperbarui seluruh 14 temuan baseline. |
| `docs/reports/patch-build-analytics-narrative.md` | Sudah selesai dan temuan lanjutannya ditangani di `patch-analitik-batch-1.md` atau dibawa ke Batch 2. |
| `docs/reports/audit-engine-terpadu.md` | Audit refactor engine lama yang seluruh rangkaiannya sudah selesai dan terverifikasi. |
| `docs/reports/refactor-fase-1-2-report.md` | Laporan fase refactor engine lama yang sudah selesai dan digantikan kondisi kode aktif. |
| `docs/reports/refactor-fase-3-4-report.md` | Laporan fase refactor engine lama yang sudah selesai dan digantikan laporan fase berikutnya. |
| `docs/reports/refactor-fase-5-6-report.md` | Laporan fase refactor engine lama yang sudah selesai dan ditutup. |
| `docs/reports/cleanup-ringan-report.md` | Laporan cleanup ringan pasca-refactor yang sudah selesai sepenuhnya. |
| `docs/reports/cek-5-tes-core-report.md` | Laporan verifikasi tes core lama pasca-cleanup yang sudah selesai dan terlampaui suite tes terbaru. |
| `docs/reports/audit-parser-presisi-analitik.md` | Digantikan oleh rangkaian final parser presisi v3 di `perbaikan-presisi-batch-3-report.md`. |
| `docs/reports/perbaikan-presisi-batch-1-report.md` | Batch awal parser presisi yang sudah diselesaikan dan dilanjutkan hingga `perbaikan-presisi-batch-3-report.md`. |
| `docs/reports/perbaikan-presisi-batch-2-report.md` | Batch lanjutan parser presisi yang sudah difinalisasi di `perbaikan-presisi-batch-3-report.md`. |
| `docs/reports/upgrade-evaluasi-mesin-laju.md` | Digantikan oleh `master-evaluasi-mesin-laju-dedup.md`. |
| `docs/reports/decouple-program-pace-hr-from-target.md` | Laporan perubahan fitur lama yang sudah selesai dan masuk ke kode aktif. |
| `docs/reports/fix-acwr-projection-label.md` | Micro-fix label ACWR lama yang sudah selesai dan terverifikasi. |
| `docs/reports/fix-kamus-modal-zindex.md` | Micro-fix z-index modal Kamus yang sudah selesai dan terverifikasi. |
| `docs/reports/fix-sleep-adaptation-ts-errors.md` | Micro-fix error TypeScript lama yang sudah selesai dan terverifikasi. |
| `docs/reports/garmin-summary-est-pace-all-workouts.md` | Laporan penyesuaian parser/fitur lama yang sudah selesai masuk ke kode aktif. |
| `docs/reports/implement-session-modal-mockup.md` | Laporan implementasi UI modal sesi lama yang sudah selesai. |
| `docs/reports/rekalibrasi-ux-guard-fix.md` | Micro-fix UX guard rekalibrasi lama yang sudah selesai. |
| `docs/reports/target-lomba-ui-update.md` | Laporan pembaruan UI Target Lomba lama yang sudah tergantikan oleh cleanup terbaru. |
| `docs/reports/ui-cleanup-target-lomba.md` | Cleanup UI Target Lomba selesai (`636/636` tes, build & lint lulus) tanpa TODO kode terbuka; hanya memuat daftar cek visual mobile umum. |
| `docs/reports/ui-polish-and-history-splits.md` | Laporan polesan UI dan split Riwayat lama yang sudah selesai. |
| `docs/reports/universal-workout-adaptation-fix.md` | Laporan perbaikan adaptasi workout lama yang sudah selesai. |
| `docs/reports/walkthrough.md` | Ringkasan walkthrough lama yang sudah kedaluwarsa dan bukan acuan aktif. |

## 2. Daftar File Disimpan

| File | Alasan Disimpan |
| --- | --- |
| `docs/reports/audit-analitik-menyeluruh.md` | Wajib dipertahankan; audit menyeluruh modul Analitik terbaru & aktif (dirujuk oleh `patch-analitik-batch-1.md`). |
| `docs/reports/patch-analitik-batch-1.md` | Wajib dipertahankan; ringkasan patch Analitik Batch 1 terbaru yang masih memiliki TODO Batch 2 & verifikasi UI manual. |
| `docs/reports/audit-patch-schedule-riwayat-sync.md` | Wajib dipertahankan; audit & patch sinkronisasi Jadwal–Riwayat–Beranda dengan TODO opsional pengujian E2E Android/Samsung Internet. |
| `docs/reports/master-evaluasi-mesin-laju-dedup.md` | Menggantikan `upgrade-evaluasi-mesin-laju.md` dan masih menyimpan TODO verifikasi manual UI mobile serta catatan tindak lanjut `ActivityInsightsCard`. |
| `docs/reports/perbaikan-presisi-batch-3-report.md` | Laporan final parser presisi v3 (menggantikan audit dan Batch 1–2 sebelumnya) dengan 3 poin validasi/lanjutan opsional yang masih terbuka. |

## 3. Jumlah File

- **Sebelum pembersihan:** `29` file `.md`
- **Dihapus:** `24` file `.md`
- **Disimpan (file lama):** `5` file `.md`
- **Ditambahkan (ringkasan ini):** `1` file (`cleanup-reports-summary.md`)
- **Total setelah pembersihan:** `6` file `.md`

## 4. Catatan Referensi

- Pemeriksaan referensi di luar `docs/reports/` (`README.md`, `docs/internal/`, `src/`, dan file konfigurasi proyek) menunjukkan **0 referensi** ke file di `docs/reports/`.
- Satu referensi silang internal tersisa pada file yang disimpan: `docs/reports/audit-analitik-menyeluruh.md` baris 12 masih menyebut `docs/reports/audit-build-analytics-narrative.md` sebagai konteks tabel baseline historis 14 temuan. File `audit-analitik-menyeluruh.md` sengaja tidak diubah agar tetap sesuai batas tugas.
- Tidak ada file di luar folder `docs/reports/` yang disentuh atau diubah.
