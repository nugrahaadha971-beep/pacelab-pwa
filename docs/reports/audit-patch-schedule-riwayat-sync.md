# Audit & Patch Sinkronisasi Jadwal–Riwayat–Beranda (`laju-pwa`)

## 1. Ringkasan Eksekutif

| Bug | Masalah | Status |
|---|---|---|
| **Bug 1** | Tidak bisa melepas centang "Selesai" setelah upload/taut hasil lari | **Fixed** |
| **Bug 2** | Setelah workout dihapus dari Riwayat, Beranda tetap menampilkan jadwal besok | **Fixed** |
| **Bug 3** | Dari Jadwal, klik "Latihan Hari Ini" / tombol lanjut ke input langsung menyimpan hasil tanpa input user | **Fixed** |

## 2. Root Cause per Bug

### Bug 1: Tidak bisa uncheck "Selesai" setelah upload hasil lari
1. **`src/components/TrainingPlan.tsx` (`line 306`, `line 525`)**: Checkbox `role="checkbox"` diberi `disabled={auto}` dari `autoCompleted(s, workoutDays, todayIso)` sehingga terkunci setiap kali ada workout non-`walk` pada tanggal sesi tersebut.
2. **`src/engine/planner/scheduleMutations.ts` (`toggleDone`, `lines 520–555`)**:
   - Cabang uncheck hanya memeriksa `if (done[id])`, mengabaikan sesi yang ditandai selesai lewat `sessionMeta`/`customSessions`/workout di hari sama.
   - Syarat `!sessionMeta[id]?.completedWorkoutId` (`line 533`) menolak penghapusan `status: 'completed'` bila workout sudah tertaut, dan tidak pernah menghapus `completedWorkoutId`/`completedAt` pada `sessionMeta` maupun `customSessions`.
3. **`src/engine/planner/scheduleAdherence.ts` (`isTodaySessionDone:160`, `resolveScheduleItems:269`, `syncMissedSchedules:310`, `syncScheduleStateMissed:368`) & `src/engine/planner/schedule.ts` (`completedIds:507`)**: Semua fungsi tersebut selalu menandai ulang sesi menjadi `completed` setiap kali ada `linkedScheduleId` atau workout non-`walk` di tanggal yang sama, bahkan menuliskannya kembali ke `localStorage`.

### Bug 2: Setelah data dihapus dari Riwayat, Beranda tetap menampilkan jadwal besok
1. **`src/components/Riwayat.tsx` (`remove`, `lines 276–282`)**: Hanya menjalankan `await db.workouts.delete(w.id)` tanpa membersihkan `done[sessionId]`, `sessionMeta[sessionId]` (`status`, `completedWorkoutId`, `completedAt`), `customSessions`, `raceCheckpoints`, atau `raceResult` di `laju_schedule_v1`.
2. **`src/components/nextSession.ts` (`lines 118–141`, `152–173`) & `src/engine/planner/scheduleAdherence.ts` (`isTodaySessionDone:168–176`)**: `isTodaySessionDone` tetap mengembalikan `true` akibat metadata `completed`/`done`/`completedWorkoutId` yatim (yatim karena workout sudah dihapus dari Dexie), sehingga `nextSession()` melewati sesi hari ini dan menampilkan sesi besok.

### Bug 3: Dari Jadwal, klik sesi / lanjut "Input Hasil & Selesaikan Sesi" langsung menyimpan tanpa input
1. **`src/components/ScheduleSessionModal.tsx` (`lines 1359–1370`)**: Footer modal merender `<PrimaryButton type="button" onClick={() => setTab('input')}>` dan `<PrimaryButton type="submit" form="schedule-session-manual-form">` pada posisi JSX yang sama **tanpa `key`**. Saat React melakukan commit sinkron pada klik `"Input Hasil & Selesaikan Sesi"`, browser memakai ulang node `<button>` yang sama dan mengubah atributnya menjadi `type="submit"` dengan `form="schedule-session-manual-form"` sebelum aksi default klik selesai — sehingga form (yang sudah pre-filled durasi/jarak/HR/RPE=5) langsung tersubmit otomatis ke Dexie dan menandai sesi selesai.

## 3. Patch yang Diterapkan

- **`src/engine/planner/templates/scheduleTemplates.ts`**: Menambah properti opsional `manualUnchecked?: boolean` pada `ScheduleSessionMeta`.
- **`src/engine/planner/scheduleMutations.ts`**:
  - `normalizeSessionMetaEntry`: mempertahankan `manualUnchecked` secara opsional (tetap kompatibel dengan backup lama).
  - `toggleDone(state, id, { preserveStatus, currentlyCompleted })`: saat uncheck, menghapus `done[id]`, membersihkan `status`/`completedWorkoutId`/`completedAt` pada `sessionMeta` & `customSessions`, dan menyetel `manualUnchecked: true`; saat check ulang, membersihkan `manualUnchecked`.
  - Menambah helper murni `unlinkDeletedWorkout(state, deletedWorkoutId, remainingWorkouts)`: mereset sesi terkait (atau memindahkan tautan ke workout lari pengganti yang masih ada dengan `linkedScheduleId` sama) serta membersihkan `raceCheckpoints`/`raceResult` yang merujuk workout terhapus.
- **`src/engine/planner/schedule.ts` & `src/engine/index.ts`**:
  - Re-export `unlinkDeletedWorkout`.
  - `completedIds`: melewati sesi dengan `meta?.manualUnchecked && !state.done[s.id]`.
- **`src/engine/planner/scheduleAdherence.ts`**:
  - `isTodaySessionDone` & `resolveScheduleItems`: menghormati `manualUnchecked` (tidak auto-override ke `completed`).
  - `syncMissedSchedules`: menambah parameter opsional ke-5 `sessionMetaMap = {}` dan melewati auto-complete untuk sesi `manualUnchecked`.
  - `syncScheduleStateMissed`: meneruskan `state.sessionMeta` ke `syncMissedSchedules` dan mencegah persistensi ulang `completed` saat `manualUnchecked`.
  - `completeScheduleSession`: menghapus `manualUnchecked` ketika sesi diselesaikan ulang secara eksplisit.
- **`src/storage/scheduleStore.ts`**: Menambah `unlinkDeletedWorkoutState` dan meneruskan `current.sessionMeta` di `resolveItemsForAdaptation`.
- **`src/components/TrainingPlan.tsx`**: Menghapus `disabled={auto}` (serta import `autoCompleted` yang tidak terpakai), meneruskan `currentlyCompleted: isDone` ke `toggleDone`, dan mengosongkan `linkedScheduleId: null` di Dexie untuk workout yang tertaut saat user melepas centang sesi non-rest.
- **`src/components/Beranda.tsx` & `src/components/Program.tsx`**: Meneruskan `sessionMeta` ke pemanggilan `syncMissedSchedules`.
- **`src/components/Riwayat.tsx`**: Di `remove(w)`, membaca sisa workout dari Dexie dan memanggil `unlinkDeletedWorkoutState(String(w.id), remainingWorkouts)` sebelum `reload()`.
- **`src/components/ScheduleSessionModal.tsx`**:
  - Memberi `key` unik (`panduan-to-input`, `manual-submit`, `import-label`) agar React tidak memakai ulang node tombol saat ganti tab.
  - Memanggil `e.preventDefault()` pada klik tombol transisi Panduan → Input.
  - Menambah `data-action="manual-submit"` dan guard di `handleManualSubmit` (`if (tab !== 'input' || inputMode !== 'manual') return;` serta validasi `submitter`).

## 4. Hasil Verifikasi

- `npx tsc --noEmit` → **PASS (0 error)**
- `npx tsc -p tsconfig.test.json --noEmit` → **PASS (0 error)**
- `npm test` → **PASS (622 / 622 tes, 51 suite, 0 gagal)**
- `npm run build` → **PASS (`tsc --noEmit && vite build` + PWA generated)**
- Tes baru yang ditambahkan:
  - `src/plans/scheduleStore.test.ts`: uncheck sesi hasil unggahan (bertahan lewat reload `localStorage`, check ulang membersihkan `manualUnchecked`), dan `unlinkDeletedWorkoutState` (reset sesi & checkpoint vs pindah ke tautan pengganti).
  - `src/plans/scheduleAdherence.test.ts`: `manualUnchecked` mencegah auto-override pada `completedIds`, `isTodaySessionDone`, `resolveScheduleItems`, `syncMissedSchedules`, dan `syncScheduleStateMissed`, serta terhapus saat `completeScheduleSession`.
  - `src/components/nextSession.test.ts`: setelah workout hari ini dihapus & di-unlink, `nextSession()` kembali mengembalikan sesi hari ini (bukan besok).
  - `src/components/sessionModalGuide.test.ts`: regresi statis memastikan `ScheduleSessionModal.tsx` memisahkan `key` tombol Panduan/submit, memanggil `e.preventDefault()`, serta memvalidasi tab & `submitter`.

## 5. Risiko / Edge Case / TODO

- **Kompatibilitas backup lama:** Field baru `manualUnchecked?: boolean` bersifat opsional dan diabaikan bila tidak ada; backup lama (`linkedScheduleId: null`) tetap terbaca penuh. Tidak ada perubahan skema/versi Dexie.
- **Sesi masa lalu yang di-uncheck:** Jika pengguna melepas centang pada sesi `date < todayIso`, `syncMissedSchedules` akan mengizinkannya kembali ke status `missed` (bukan `completed`). Untuk sesi hari ini/masa depan status kembali ke `upcoming`.
- **Unlink Dexie di `TrainingPlan.tsx`:** `db.workouts.update(w.id, { linkedScheduleId: null })` dijalankan asinkron tanpa menunggu reload penuh `workouts`; status UI tetap akurat seketika karena `manualUnchecked: true` tersimpan di `scheduleState`.
- **TODO opsional:** Pengujian E2E browser/Playwright di perangkat Android/Samsung Internet untuk memastikan alur sentuh klik kartu → Panduan → Input Hasil → Simpan berjalan tanpa auto-submit.
