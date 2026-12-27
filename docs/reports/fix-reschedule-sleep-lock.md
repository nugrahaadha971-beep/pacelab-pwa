# Fix: Pemisahan Status Reschedule vs Content Lock (Adaptasi Tidur) & Hapus Pesan Dobel

## 1. Akar Masalah
1. **Reschedule ikut mengunci adaptasi tidur:**
   - Di `src/components/Program.tsx` (`handleSaveBuilder`), cabang edit sesi memanggil `upsertEditedSession(..., { ..., manualLocked: true })` **tanpa syarat** — meskipun pengguna hanya mengubah tanggal (mis. Sabtu → Minggu) tanpa menyentuh isi latihan.
   - Di `src/components/WorkoutBuilderModal.tsx`, payload `onSave` belum membedakan perubahan tanggal saja vs perubahan isi latihan.
   - Di `src/engine/planner/sleepAdaptation.ts` (`isSessionProtectedFromSleepAdaptation`, `isSessionBlockedFromRevert`, `inspectAdaptiveSleepContext`, `applyAdaptiveSleepSchedule`), guard hanya membaca `manualLocked === true`.
2. **Pesan dobel di kartu Hari Ini (`src/components/Beranda.tsx`):**
   - Baris 1 (abu-abu, `text-zinc-400`): `reasonText` pada panel adaptasi tidur (`Beranda.tsx:788`) menampilkan `'Sesi ini dikunci/diedit manual sehingga tidak diubah otomatis.'` saat `blockedReason === 'manual_locked'`.
   - Baris 2 (lime/hijau, `text-accent`): `handleSelectSleep` (`Beranda.tsx:313–315`) ikut mengisi `setDowngradeNotice(res.reason)` saat `res.blockedByGuard === 'manual_locked'`, sehingga `'Sesi ini sudah dikunci/diedit manual sehingga tidak diubah otomatis.'` (dari `sleepAdaptation.ts:2719`) muncul bertumpuk di bawahnya.

## 2. Diff Utama per File

### `src/engine/types.ts` & `src/engine/planner/templates/scheduleTemplates.ts`
- Menambahkan field opsional `originalDate?: IsoDate` dan `contentLocked?: boolean` pada `PlanSession`, `ScheduleSessionMeta`, dan `CustomSessionInput`.
- Menambahkan `status?: ScheduleStatus` dan `rescheduledFromDate?: IsoDate` opsional pada `CustomSessionInput` serta meneruskannya di `buildCustomSessionRecord` (termasuk `contentLocked: false` eksplisit).

### `src/engine/dates.ts`
- Mengekspor `WEEKDAY_LONG` agar `Beranda.tsx` memakai sumber tunggal untuk label `Digeser dari {Hari}`.

### `src/engine/planner/scheduleMutations.ts`
- Menambahkan helper murni `isSessionContentLocked(session)`:
  ```ts
  export function isSessionContentLocked(
    session: Pick<PlanSession, 'contentLocked' | 'manualLocked'>,
  ): boolean {
    if (session.contentLocked === false) return false;
    return session.contentLocked === true || session.manualLocked === true;
  }
  ```
  - Backup lama tanpa `contentLocked` tetap kompatibel (`manualLocked: true` → terkunci; selain itu → `false`).
  - `contentLocked: false` eksplisit selalu menang agar tombol **Buka kunci** tetap membuka backup lama yang membawa `manualLocked: true`.
- Menambahkan `unlockSessionContent(state, sessionId)` (mendukung sesi kustom maupun sesi bawaan via `sessionMeta`).
- Memperbarui `normalizeSessionMetaEntry` untuk membaca & memvalidasi `originalDate` dan `contentLocked`.
- Memperbarui `updateCustomSession`:
  - Memisahkan lock eksplisit (`contentLocked: true` / legacy `manualLocked: true`) vs unlock eksplisit (`contentLocked: false` / legacy `manualLocked: false`) vs preservasi status.
  - Saat tanggal berpindah, menyimpan `originalDate` paling awal dan menyelaraskan `rescheduledFromDate` & `status: 'rescheduled'` (menghapus keduanya bila kembali ke `originalDate`; tidak pernah menimpa `status: 'completed'`).
  - Tidak menyalakan `contentLocked`/`manualLocked` saat hanya tanggal berubah.

### `src/engine/planner/sleepAdaptation.ts`
- Mengganti 4 pengecekan `manualLocked` menjadi `isSessionContentLocked(...)` (`:654`, `:1908`, `:2541`, `:2711`).

### `src/engine/planner/schedule.ts`, `src/engine/index.ts`, & `src/storage/scheduleStore.ts`
- Mengekspor `isSessionContentLocked` dan `unlockSessionContent`.
- Menambahkan wrapper `unlockSessionContentState(current, sessionId)` di `scheduleStore.ts`.

### `src/components/workoutBuilderUtils.ts` & `src/components/WorkoutBuilderModal.tsx`
- Menambahkan `contentModified?: boolean` pada `WorkoutBuilderSavePayload`.
- Menyimpan snapshot kunci konten awal saat modal edit dibuka (`summarizeWorkout` pipeline identik dengan saat simpan), sehingga geser tanggal saja selalu mengirim `contentModified: false`.

### `src/components/Program.tsx` & `src/components/TrainingPlan.tsx`
- Di `Program.tsx` (`handleSaveBuilder`):
  - Jika `!contentModified && !dateChanged`: tutup modal tanpa mengunci/menulis ulang sesi.
  - Jika `!contentModified && dateChanged` (**reschedule saja**): simpan `originalDate`/`rescheduledFromDate`, pertahankan seluruh field isi latihan asli, **jangan** menyalakan `contentLocked`/`manualLocked` (biarkan `false` bila sebelumnya tidak terkunci), dan jangan menimpa konten hari pada `activeProgram`.
  - Jika `contentModified`: set `contentLocked: true` dan `manualLocked: true`.
- Mengganti guard `manualLocked` di `Program.tsx:340,342` dan `TrainingPlan.tsx:483` ke `isSessionContentLocked(...)`.

### `src/components/Beranda.tsx`
- **Hapus pesan dobel:** di `handleSelectSleep`, `setDowngradeNotice(res.reason)` tidak lagi dipanggil untuk `res.blockedByGuard === 'manual_locked'` (hanya `'completed_or_workout'`).
- **Keterangan netral saat digeser:** jika `originalDate ?? rescheduledFromDate` terisi (berbeda dari `s.date`) dan `!isSessionContentLocked(s)`, tampilkan teks netral `Digeser dari {Hari}` (`text-[11px] font-medium text-zinc-400`).
- **1 baris pesan + `Buka kunci`:** saat `adaptiveContext.blockedReason === 'manual_locked'`, tampilkan 1 baris pesan kunci beserta tombol ringan **`Buka kunci`** (`min-h-[44px]`) yang memanggil `unlockSessionContentState` dan langsung menerapkan adaptasi tidur bila pilihan tidur saat ini `Kurang` / `Pendek`.

### `src/plans/sleepScheduleAdaptation.test.ts`
- Menambahkan suite `Pemisahan status reschedule (originalDate) vs contentLocked`:
  1. Sesi yang hanya di-reschedule (`originalDate` terisi, `contentLocked: false`) tetap lulus backup round-trip dan otomatis beradaptasi saat tidur `short` (`Pendek (<5 jam)`).
  2. Sesi dengan `contentLocked: true` (serta kompatibilitas backup lama `manualLocked: true`) tertahan hingga `unlockSessionContent` dipanggil, lalu langsung beradaptasi.

## 3. Hasil Verifikasi
- `npx tsc --noEmit`: **PASS** (`0` error)
- `npm test`: **PASS** (`657/657` tes, `54` suite, `0` fail — `+2` tes baru)
- `npm run build`: **PASS** (`vite build` `17.12s`, PWA precache `35 entries / 3330.70 KiB`)

## 4. Catatan Migrasi & Cek Manual Mobile (`360px`)
- **Migrasi Dexie/Backup:** Tidak ada perubahan skema Dexie. Field `originalDate` dan `contentLocked` bersifat opsional; backup lama (termasuk `linkedScheduleId: null` dan `manualLocked: true`) tetap terbaca aman.
- **Langkah cek manual di HP:**
  1. Buka tab **Jadwal**, ketuk edit pada sesi hari **Sabtu**, ubah **hanya tanggal** ke **Minggu**, lalu tekan **Simpan** (tanpa mengubah durasi/jarak/judul/catatan).
  2. Buka tab **Hari Ini** → pastikan muncul keterangan netral kecil `Digeser dari Sabtu` (bukan pesan kunci).
  3. Pilih kondisi tidur **`Pendek (<5 jam)`** → pastikan sesi langsung disesuaikan otomatis (durasi/mode berubah menjadi Ringan/Rest) dan tidak ada pesan dobel.
  4. Uji skenario kunci manual: ubah durasi/jarak suatu sesi lalu **Simpan** → di kartu **Hari Ini**, pastikan hanya muncul **1 baris** pesan kunci + tombol **`Buka kunci`**.
  5. Tekan **`Buka kunci`** saat tidur **`Pendek (<5 jam)`** terpilih → pastikan kunci terbuka dan adaptasi tidur langsung diterapkan.
