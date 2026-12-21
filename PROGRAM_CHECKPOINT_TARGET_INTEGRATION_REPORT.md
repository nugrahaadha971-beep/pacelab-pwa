# Laporan Update: Integrasi Program, Checkpoint & Target Lomba (`laju-pwa`)

**Status:** Selesai & terverifikasi  
**Lingkup:** Menghubungkan **Program Latihan**, **Checkpoint (Time Trial / Gladi Resik)**, dan **Target Lomba** (`UserProfile`) dalam satu alur konsisten tanpa entitas `RaceGoal` baru, tanpa status ganda, tanpa rumus Riegel baru, dan tanpa migrasi skema Dexie.

---

## 1. Ringkasan Perubahan (`file:baris`)

| File | Baris | Perubahan |
|---|---|---|
| `src/analytics/racePrediction.ts` | `:189-214` | Mengekspor `getWorkoutWalkShare` (parameter dipersempit ke `Pick<Workout, 'walkSec' \| 'runSec' \| 'durationSec'>`) dan menambahkan `projectRiegelTimeSec(timeSec, fromKm, toKm)` memakai `PREDICTION_RIEGEL_EXPONENT` (`1.09`). |
| `src/plans/scheduleTemplates.ts` | `:116-123, :180-182, :290-294` | Menambahkan tipe `CheckpointRole` (`'checkpoint_tt' \| 'dress_rehearsal'`) serta field opsional `checkpointRole`, `checkpointContinuous`, `checkpointId` pada `PlanSession`, `CustomSessionInput`, dan `buildCustomSessionRecord`. |
| `src/plans/scheduleMutations.ts` | `:18, :30-46, :61-64, :262-360, :398-421, :700-709, :814-828, :860-899` | Menambahkan tipe `RaceCheckpoint` & `RaceResult` ke `ScheduleState`, normalisasi aman pada `normalizeScheduleState` (mempertahankan riwayat jika `workoutId` terisi walau `sessionId` hilang; `raceResult` tidak valid → `undefined`), serta preservasi riwayat checkpoint saat hapus sesi/program. |
| `src/plans/sleepScheduleAdaptation.ts` | `:682` | Menambahkan guard `if (session.checkpointId) return true;` pada `isSessionProtectedFromSleepAdaptation` agar sesi checkpoint terlindungi dari adaptasi tidur. |
| `src/plans/raceCheckpoints.ts` | *(baru)* | Modul murni berisi: pencocokan workout → checkpoint 8 langkah (`matchWorkoutToCheckpoints`), penerapan tautan (`applyCheckpointMatch`), pencocokan lomba utama (`matchWorkoutToFinalRace`), evaluasi tampilan hasil lomba (`evaluateRaceResultDisplay`), hitung ulang proyeksi saat Target berubah (`recalculateCheckpointPredictions`), fallback tanggal efektif (`getCheckpointDisplayDate`), perencanaan & merge auto-link program (`planProgramAutoLink`, `mergeProgramCheckpointsIntoState`), serta opsi putuskan tautan / hapus program (`unlinkProgramCheckpoints`, `removeProgramSessionsAndCheckpoints`). |
| `src/plans/schedule.ts` | `:69, :98-99` | Re-export tipe `CheckpointRole`, `RaceCheckpoint`, dan `RaceResult`. |
| `src/plans/customProgramTypes.ts` | `:4, :36-37` | Menambahkan field opsional `checkpointRole` dan `checkpointContinuous` pada `CustomDaySession` tanpa mengubah antarmuka `CustomProgram`. |
| `src/plans/customProgramModel.ts` | `:5-6, :126-148, :315-318, :334-396` | Meneruskan `checkpointRole`/`checkpointContinuous` saat normalisasi/impor JSON & konversi ke `PlanSession`, serta membuat `raceCheckpoints` + `session.checkpointId` secara otomatis pada `applyCustomProgramToSchedule`. |
| `src/components/TrainingPlan.tsx` | `:386-390` | Menampilkan label ringkas `Checkpoint` / `Gladi Resik` pada kartu sesi yang tertaut. |
| `src/components/Program.tsx` | `:29-40, :149-162, :364-480, :482-532, :684-805, :875-920` | Auto-fill Target saat profil kosong atau dialog konfirmasi konflik (`Pakai Target baru dari program` vs `Pertahankan Target lama`), badge tautan Target pada header program aktif, sinkron geser sesi `kind === 'race'` ke `UserProfile.targetRaceDate` (UTC midnight) lengkap dengan tombol `Urungkan`, serta dialog `Putuskan tautan` vs `Hapus program` (opsi centang hapus tanggal target). |
| `src/components/TargetLomba.tsx` | `:51-57, :461-464, :508-522, :1222-1333` | Menghitung ulang `predictedTargetSec` saat Target aktif disimpan, serta menambahkan kartu ringkas **Checkpoint & Hasil Lomba** yang memisahkan status `"Selesai"` dari `goalMet` (`Target tercapai` / `Belum mencapai target` / selisih detik / `"Belum dicatat"`). |
| `src/components/TargetRaceModal.tsx` | `:22-24, :138-142` | Menghitung ulang `predictedTargetSec` untuk seluruh checkpoint `continuous: true` saat Target disimpan lewat modal. |
| `src/components/QuickLog.tsx` | `:9-17, :171-204, :305-318, :365-374, :462-506` | Menjalankan pencocokan otomatis setelah simpan manual/impor, serta panel konfirmasi inline untuk `continuous: false` (±25%) atau seri tanggal (menahan auto-close sampai pengguna memilih). |
| `src/components/ScheduleSessionModal.tsx` | `:29-34, :218-242, :282, :297, :450` | Menjalankan pencocokan otomatis saat simpan/tautkan workout dari modal sesi jadwal. |
| `src/plans/raceCheckpoints.test.ts` | *(baru)* | 15 unit test (14 skenario spesifikasi + uji fallback GPS & hitung ulang proyeksi saat Target berubah). |

---

## 2. Alur & Aturan Utama

1. **Identifikasi Checkpoint:** Hanya dari field eksplisit `checkpointRole` (`'checkpoint_tt' | 'dress_rehearsal'`), tidak menebak dari nama sesi.
2. **Urutan Pencocokan Workout → Checkpoint (1–8):**
   - Tolak `workoutType === 'walk'`.
   - Tolak jika `elapsedSec` tersedia dan `durationSec > elapsedSec`.
   - Lewati checkpoint yang sudah memiliki `workoutId` (tidak menimpa riwayat).
   - Prioritaskan `workout.linkedScheduleId` (hanya melewati filter tanggal ±1 hari; validasi jarak/walk share tetap berlaku).
   - Filter kandidat tanggal efektif ±1 hari (`isoFromLocal(workout.date)`).
   - `continuous: true`: jarak ±10% dan `getWorkoutWalkShare(w) <= DRIFT_MAX_WALK_SHARE` (`0.15`), lalu isi `predictedTargetSec` via `projectRiegelTimeSec`.
   - `continuous: false`: tidak auto-link dari tanggal+jarak saja; hanya kandidat konfirmasi bila jarak ±25%, dan `predictedTargetSec` tetap `null`.
   - Seri jarak tanggal pada beberapa kandidat → tidak auto-link, kembalikan kandidat untuk konfirmasi pengguna.
3. **Hasil Lomba Utama (`raceResult`):** Hanya menyimpan `{ workoutId, actualTimeSec }`. Status `"Selesai"`, `goalMet` (`actualTimeSec <= targetTimeSec`), selisih detik, dan `"Belum dicatat"` dihitung saat tampil.
4. **Sinkron Dua Arah & Proteksi:**
   - Target tetap tunggal di `UserProfile`.
   - Menggeser sesi checkpoint hanya menggeser tanggal efektif sesi; menggeser sesi `kind === 'race'` memperbarui `UserProfile.targetRaceDate` dengan opsi `Urungkan`.
   - Sesi checkpoint dilindungi dari adaptasi tidur.
5. **Kelola / Hapus Program:** Pengguna memilih eksplisit antara **Putuskan tautan** (menyimpan riwayat checkpoint yang sudah terisi) atau **Hapus program** (Target profil tetap aman kecuali dicentang hapus).

---

## 3. Keputusan Otonom & Kompatibilitas

- **`elapsedSec` kosong (`null`/`undefined`):** Langkah pemeriksaan `durationSec > elapsedSec` dilewati agar log manual/GPX tanpa `elapsedSec` tetap dapat dicocokkan.
- **Fallback `fromKm` GPS:** Jika `workout.distanceKm` bernilai `0`, `NaN`, atau tidak valid saat menghitung `predictedTargetSec`, otomatis memakai `checkpoint.distanceKm`.
- **Seri kandidat tanggal:** Tidak di-auto-link; mengembalikan `status: 'confirm', reason: 'tie'` agar pengguna memilih checkpoint yang benar.
- **Kompatibilitas `normalizeScheduleState`:** Key `raceCheckpoints` tidak ditulis sebagai `[]` ketika kosong (mengikuti pola `customSessions` & `deletedIds`) agar assertion `deepEqual` eksisting di `src/plans/schedule.test.ts:198,205` tetap lulus. Seluruh kode membaca dengan fallback `state.raceCheckpoints ?? []`.
- **Di luar cakupan:** Catatan data program 7 minggu tidak dikerjakan sesuai instruksi.

---

## 4. Hasil Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `node --experimental-strip-types --test "src/**/*.test.ts"` | **511 pass, 0 fail** (41 suite, termasuk 15 test di `src/plans/raceCheckpoints.test.ts`) |
| `npx tsc --noEmit` | **Exit 0** (tanpa error) |
| `npm run build` | **Exit 0** (Vite + PWA `dist/` sukses) |
| `compile_applet` & `lint_applet` | **Sukses** tanpa error TypeScript |
