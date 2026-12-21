# Investigasi Bug (Read-Only): Program Latihan Hilang Saat Target Disesuaikan (`laju-pwa`)

**Mode:** READ-ONLY — tidak ada file kode yang diubah atau build yang dijalankan.

## Jawaban 3 Pertanyaan Wajib

1. **Kategori bug:** Berdasarkan analisis statis, **tidak ada kode yang menghapus `db.customPrograms`, `localStorage['laju_custom_programs_v1']`, `localStorage['laju_active_custom_program_v1']`, maupun `customSessions`**. Indikasi kuat mengarah ke **data tetap utuh tetapi tersembunyi oleh kondisi render/kalkulasi** — atau *(hipotesis)* terfilter saat `normalizeScheduleState` menulis ulang `laju_schedule_v1`. Penyebab pasti saat runtime **belum 100% terbukti secara statis** (lihat bagian 5).
2. **Apakah `UserProfile.targetRaceDate` berubah/terhapus dari Simulator?** **Tidak.** `src/components/TargetLomba.tsx:459` secara eksplisit mempertahankan `latest.targetRaceDate` dari Dexie (`mergeProfileTarget` di `src/db/profileUpdates.ts:69-72` hanya mengubah ke `0` jika nilainya di Dexie sejak awal `0`/`undefined`/`NaN`).
3. **Berlaku di mana?** Jalur `recalculateCheckpointPredictions` → `saveScheduleState` → `reload()` → `syncMissedScheduleInStore` **identik di `TargetLomba.tsx` maupun `TargetRaceModal.tsx`**. Bedanya: **`src/components/TargetRaceModal.tsx:136`** menulis `trimmedDate ? parseRaceDateInput(trimmedDate) : 0` (bisa mereset tanggal jika input dikosongkan), sedangkan **`src/components/TargetLomba.tsx:459`** mempertahankan `latest.targetRaceDate`.

---

## 1. Akar Masalah (Temuan Statis & Hipotesis)

Tidak ditemukan penghapusan langsung pada alur simpan target. Ada **dua kondisi kode terverifikasi** yang dapat menyembunyikan sesi dan **satu jalur normalisasi** (hipotesis runtime) yang dapat memangkas item tidak valid:

- **Terverifikasi — Sesi `customSessions` tidak tampil bila `raceIso` sudah lewat & `customOnly !== true`** (`src/plans/schedule.ts:279-280,473` & `src/components/TrainingPlan.tsx:114,141-142`):
  ```ts
  // src/plans/schedule.ts:280
  if (daysRemaining < 0) return { weeks: [], daysRemaining, weeksRemaining: 0, baseWeeks: 0, totalWeeks: 0 };
  // src/plans/schedule.ts:473
  if (state.customSessions && state.customSessions.length > 0 && weeks.length > 0) {
  ```
  Karena `src/components/TrainingPlan.tsx:142` memakai `const flat = plan ? flattenPlan(plan) : standaloneSessions;`, saat `plan` non-null dengan `weeks: []`, `flat` menjadi `[]` tanpa fallback ke `standaloneSessions`.

- **Terverifikasi — Kartu checkpoint sengaja disembunyikan** bila kosong dan belum melewati tanggal lomba (`src/components/TargetLomba.tsx:1243`):
  ```tsx
  {(checkpoints.length > 0 || raceResultView.state !== 'pending') && (
  ```

- **Hipotesis — Pemangkasan diam-diam oleh `normalizeScheduleState`** (`src/plans/scheduleStore.ts:86-90`, `src/plans/scheduleMutations.ts:201-209,391-393,465-472`):
  Setiap `saveScheduleState()` memanggil `normalizeScheduleState()`, yang:
  - membuang elemen `customSessions` jika `id`/`name` kosong, `kind` tidak termasuk `['recovery','long','speed','race','rest']`, atau `date` bukan ISO valid;
  - membuang `raceCheckpoints` jika `workoutId == null` dan `sessionId` tidak ada di `customSessions`.

---

## 2. Alur Eksekusi (`Simpan sebagai Target Aktif`)

1. Klik **Simpan sebagai Target Aktif** (`src/components/TargetLomba.tsx:1077-1085`) → `handleSaveToProfile()` (`src/components/TargetLomba.tsx:443-479`).
2. Baca `latest = (await db.userProfile.get('default')) ?? profile` (`:455`) → `mergeProfileTarget` menjaga `latest.targetRaceDate` & `latest.weeklyTargetKm` (`:456-462`).
3. Tulis profil ke Dexie: `await db.userProfile.put(updatedProfile)` (`:464`).
4. Baca `curSchedule = loadScheduleState()` (`:465`) → `recalculateCheckpointPredictions(curSchedule, strategy.distanceKm, workouts)` (`src/plans/raceCheckpoints.ts:471-512`; hanya mengubah `raceCheckpoints` bila ada perubahan, dan mengembalikan referensi sama bila `checkpoints.length === 0`).
5. Bila berubah (`recalc !== curSchedule`), panggil `saveScheduleState(recalc)` (`:467`) → menjalankan `normalizeScheduleState` lalu menimpa `localStorage['laju_schedule_v1']` (`src/plans/scheduleStore.ts:86-92`).
6. Panggil `onSaved()` (`:471`) → `src/App.tsx:91-106` (`reload()`) membaca ulang `userProfile` & `workouts`, menjalankan `syncMissedScheduleInStore(p, w, todayStr())` (`:99`), lalu menaikkan `scheduleVersion` (`:100`).
7. Di `src/components/Program.tsx:184-187`, perubahan `profile`/`scheduleVersion` memicu `syncMissedScheduleInStore(...)` lagi dan `setSt(synced.state)` (bila `changed`, menulis ulang `laju_schedule_v1` termasuk `customSessions` yang dimap dengan `nextMeta` di `src/plans/scheduleAdherence.ts:399-404`).

---

## 3. Status Data

|Status|Field / Penyimpanan|Keterangan|
|---|---|---|
|Berubah|`userProfile.targetDistance`, `customDistanceKm`, `targetTimeSec`|Ditulis ulang dari Simulator (`TargetLomba.tsx:456-464`)|
|Berubah (bersyarat)|`laju_schedule_v1.raceCheckpoints[*].predictedTargetSec`|Hanya jika ada checkpoint `continuous` yang berubah|
|Berubah (bersyarat)|`laju_schedule_v1.sessionMeta` & metadata `customSessions`|Hanya jika `syncScheduleStateMissed` mendeteksi perubahan status `'missed'`/`'completed'`|
|Tetap aman|`db.customPrograms`, `laju_custom_programs_v1`, `laju_active_custom_program_v1`|Tidak ada panggilan hapus/reset pada jalur simpan target|
|Tetap aman|`userProfile.targetRaceDate` (khusus Simulator)|Dipertahankan dari `latest.targetRaceDate` (`TargetLomba.tsx:459`)|
|Tetap aman|`ScheduleState.programTitle`, `customOnly`, `days`, `done`, `deletedIds`, `raceResult`|Tidak dihapus oleh `recalculateCheckpointPredictions` maupun `normalizeScheduleState`|

Panggilan `customPrograms.clear`/`delete` hanya ditemukan di `src/plans/customProgramStore.ts:130` (hapus program manual) dan `src/db/database.ts:319,480,548` (import replace / reset DB).

---

## 4. Rencana Perbaikan Minimal *(TIDAK DITERAPKAN)*

1. Jika gejala terjadi saat `targetRaceDate` berada di masa lalu: di `src/components/TrainingPlan.tsx:142` dan `src/plans/schedule.ts:473`, tetap tampilkan `customSessions` meskipun `basePlan.weeks.length === 0`.
2. Di `src/components/Program.tsx` / `normalizeStoredSession`, tambahkan logging dev bila ada item `customSessions` atau `raceCheckpoints` yang terbuang saat normalisasi agar tidak hilang diam-diam.
3. Setelah penyebab runtime dikonfirmasi dari nilai DevTools pada bagian 5, perbaiki titik spesifik yang benar-benar berubah (jangan patch sebelum terbukti).

---

## 5. Nilai DevTools yang Perlu Dicek (untuk Pembuktian Pasti)

Jalankan **sebelum dan sesudah** klik **Simpan sebagai Target Aktif** di Console browser:

```js
JSON.parse(localStorage.getItem('laju_schedule_v1')) // cek customSessions, customOnly, clearedByUser, deletedIds, raceCheckpoints
localStorage.getItem('laju_active_custom_program_v1')
JSON.parse(localStorage.getItem('laju_custom_programs_v1'))?.length
```

Di **Application → IndexedDB → `laju`**:
- cek `userProfile['default'].targetRaceDate` (apakah `0` atau tanggal lampau);
- cek jumlah baris pada tabel `customPrograms`.
