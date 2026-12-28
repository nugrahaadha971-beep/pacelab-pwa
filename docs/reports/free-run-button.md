# Laporan Tombol "+ Lari Bebas" di Tab Jadwal LAJU

## Ringkasan Perubahan
- **Tombol aksi (`src/components/TrainingPlan.tsx`)**: memakai tata letak `grid grid-cols-2 gap-3` — kiri `+ Tambah Sesi` (tidak berubah), kanan `+ Lari Bebas` (latar gelap, border halus, teks lime) yang ringkas dan tidak terpotong di lebar `360px`.
- **Form (`src/components/QuickLog.tsx` & `src/components/Program.tsx`)**: menggunakan ulang `QuickLog` dengan prop `mode="free_run"` di dalam `Sheet` (unmount saat tertutup). Mode lari bebas menambahkan input opsional `Avg HR`, `Max HR`, `Kadens`, dan `Catatan`, serta melewati pencocokan checkpoint. Impor `.fit`/`.gpx` tetap memakai parser dan cek duplikat yang ada; alur `Catat` reguler tidak berubah.
- **Data (`src/engine/types.ts`, `src/db/validate.ts`, `src/db/workoutEdit.ts`)**: menambahkan field opsional `isUnscheduled?: boolean`. Lari bebas disimpan dengan `isUnscheduled: true` dan `linkedScheduleId: null` tanpa perubahan skema/indeks Dexie. `normalizeWorkout` dan `mergeWorkoutsDetailed` mempertahankan `isUnscheduled`.
- **Isolasi jadwal (`scheduleAdherence.ts`, `sleepAdaptation.ts`, `TrainingPlan.tsx`, `nextSession.ts`, `Riwayat.tsx`, `Beranda.tsx`)**: sesi `isUnscheduled` tidak pernah menautkan atau menyelesaikan sesi jadwal maupun memengaruhi progres/adherence, tetapi tetap dihitung di volume jarak dan TRIMP/beban.
- **Riwayat (`src/components/Riwayat.tsx`)**: menampilkan lencana `Lari Bebas`, mempertahankan aksi hapus, mengaktifkan edit `Avg HR`, `Max HR`, dan `Kadens` (serta tanggal, jenis, jarak, durasi, RPE, catatan) dengan perhitungan ulang pace/TRIMP lewat `finalizeWorkout`, serta mengunci tautan ke jadwal.

## Daftar File yang Diubah
- `src/engine/types.ts`
- `src/db/validate.ts`
- `src/db/workoutEdit.ts`
- `src/engine/planner/scheduleAdherence.ts`
- `src/engine/planner/sleepAdaptation.ts`
- `src/components/TrainingPlan.tsx`
- `src/components/QuickLog.tsx`
- `src/components/Program.tsx`
- `src/components/Riwayat.tsx`
- `src/components/nextSession.ts`
- `src/components/Beranda.tsx`
- `src/db/validate.test.ts`
- `src/db/database.test.ts`
- `src/plans/freeRun.test.ts` (baru)

## Hasil Pengujian
- `npm run typecheck`: LULUS (`0` error).
- `npm test`: LULUS (`671/671` tes, `55` suite, `0` gagal), termasuk pengujian:
  - `isUnscheduled` bertahan di `normalizeWorkout`, upgrade `mergeWorkoutsDetailed`, dan round-trip ekspor/impor,
  - `editWorkout` memperbarui HR/kadens/catatan, menghitung ulang pace/TRIMP, dan menjaga `isUnscheduled: true` + `linkedScheduleId: null`,
  - lari bebas di hari jadwal tidak mengubah `isTodaySessionDone`, `syncMissedSchedules`, `resolveScheduleItems`, `completedIds`, maupun `calcScheduleAdherence`, tetapi tetap menambah volume & TRIMP,
  - lari normal tanpa `isUnscheduled` tetap menyelesaikan sesi terjadwal.
- `npm run build`: LULUS (`dist/` terbangun tanpa error).

## Belum Diverifikasi Secara Manual
- Pemeriksaan visual langsung tombol `+ Tambah Sesi` dan `+ Lari Bebas` pada viewport nyata `360px` di perangkat seluler.
