# Audit Final Read-Only — `laju-pwa`

Tanggal: 2026-12-21 | Mode: READ-ONLY (tidak ada perubahan kode, tes, konfigurasi, maupun data).

## 1. Ringkasan Status Rilis
**Status: `AMAN DENGAN CATATAN`** — Seluruh 528/528 unit test, `tsc --noEmit`, dan `vite build` lulus tanpa error serta tidak ada temuan `CRITICAL`, namun terdapat 2 temuan `HIGH` (konfirmasi tautan checkpoint di `ScheduleSessionModal` dan potensi *split-brain*/silent error di `customProgramStore`) plus beberapa temuan `MEDIUM`/`LOW` yang perlu dibereskan sebelum rilis penuh.

## 2. Tabel Temuan (Urut Severity)
|ID|Severity|Kategori|file:baris|Masalah|Dampak|Fix minimal|
|---|---|---|---|---|---|---|
|F-01|HIGH|B4|`src/components/ScheduleSessionModal.tsx:350-354`|`matchWorkoutToCheckpoints` hanya menangani `cpRes.status === 'matched'`; kasus `'confirm'` (`non_continuous` ±25% & `tie`) diabaikan.|Sesi checkpoint non-kontinu/seri yang dicatat lewat modal jadwal tidak memunculkan prompt konfirmasi (hanya `QuickLog.tsx:184-202,516` yang punya panel konfirmasi).|Tambahkan state & modal konfirmasi kandidat (`non_continuous`/`tie`) di `ScheduleSessionModal.tsx` serupa `QuickLog.tsx`.|
|F-02|HIGH|C4/C5|`src/plans/customProgramStore.ts:79-85,104-118,121-135`|`saveCustomProgram`/`deleteCustomProgram` menelan error Dexie & `localStorage` (`catch {}`), lalu `loadCustomPrograms` menimpa penuh `localStorage` bila Dexie berisi baris.|Program baru bisa hilang atau program terhapus muncul kembali saat reload (*split-brain* bila salah satu storage gagal).|Merge by `id`+`updatedAt` atau propagate error saat simpan/hapus Dexie & `localStorage` gagal.|
|F-03|MEDIUM|A3|`src/plans/hrZones.ts:89-104,236-248`; `src/plans/workoutTypes.ts:103,157,196`; `src/components/WorkoutBuilderModal.tsx:665`; `src/components/IntervalStepEditor.tsx:513`|`calcHrZonePresetRange` dan `getZoneBpm` menghasilkan batas zona tumpang tindih karena `Math.round` (mis. HRR 195/59 → Z1 `127–141`, Z2 `141–154`). `getDisplayZoneBpm` belum dipakai di tabel profil, `formatTarget`, dan picker builder.|Label batas zona antar Z1–Z5 bertumpuk 1 bpm di sebagian tampilan.|Gunakan `getDisplayZoneBpm` (atau terapkan pemangkasan `-1 bpm` pada batas atas tampilan di `buildHrZoneTable`, `formatTarget`, dan picker).|
|F-04|MEDIUM|A1|`src/analytics/predictor.ts:15`; `src/analytics/engineV2Types.ts:138`; `src/plans/sessionGuidance.ts:518,550`|`predictor.ts` mendefinisikan ulang `const RIEGEL_EXP = 1.09`; union `engineV2Types.ts` masih `1.05 \| 1.06 \| 1.07`; `sessionGuidance.ts` memakai fallback literal `?? 1.09`.|Risiko divergensi eksponen di masa depan (nilai runtime saat ini sudah sama `1.09`).|Impor `PREDICTION_RIEGEL_EXPONENT` dari `racePrediction.ts` dan perbarui tipe union di `engineV2Types.ts`.|
|F-05|MEDIUM|B6|`src/components/TargetRaceModal.tsx:136`; `src/plans/schedule.ts:280,473`|`TargetRaceModal` mereset `targetRaceDate` ke `0` bila input tanggal dikosongkan (berbeda dari `TargetLomba.tsx:459`). Jika state lama tanpa `customOnly: true` memiliki `targetRaceDate` lampau, `buildPlan` mengembalikan `weeks: []` sehingga `customSessions` terlewati.|Pengguna dapat tak sengaja menghapus tanggal lomba dari modal atau sesi custom lama tidak tampil bila `customOnly` tidak disetel.|Pertahankan tanggal lama atau minta konfirmasi saat dikosongkan; jadikan fallback `customSessions` aktif bila `weeks.length === 0`.|
|F-06|MEDIUM|B7|`src/components/Program.tsx:477-487`|`handleDeleteCustomProgram` untuk program aktif tanpa `raceCheckpoints` menghapus program dari daftar tanpa memanggil `removeProgramSessionsAndCheckpoints`.|Sesi `customSessions` milik program yang sudah dihapus tetap tersisa sebagai sesi yatim di kalender.|Panggil `removeProgramSessionsAndCheckpoints` berdasarkan prefix ID sesi program sebelum menghapus program aktif.|
|F-07|LOW|A3|`src/plans/hrZones.ts:201-205`; `src/components/IntervalStepEditor.tsx:104-110`|Label blok `Recover` menulis `Z1–Z2 · <bpm>` / `< restCap bpm` tanpa penjelasan singkat langsung di label (catatan ada di field `note`).|Dapat membingungkan pengguna yang hanya membaca badge target HR blok pemulihan.|Tambahkan keterangan singkat `(jalan aktif/turun HR)` pada label blok `Recover`.|
|F-08|LOW|A4|`src/plans/programBuilder.ts:1308-1327`|Sesi `checkpoint_tt` dan `dress_rehearsal` memakai `spec.durationMin`/`spec.distanceKm` langsung tanpa `syncDayWithBlocks`.|Potensi selisih kecil durasi/jarak bila blok WU/CD ditambahkan belakangan.|Panggil `syncDayWithBlocks` atau dokumentasikan pengecualian khusus TT inti.|
|F-09|LOW|B2|`src/plans/programBuilder.ts:1132-1139`|Cabang ternary `totalWeeks >= 3 ? 1 : 1` selalu menghasilkan `taperWeeks = 1` bahkan untuk program 1–2 minggu.|Program sangat pendek (1–2 mgg) langsung menjadi minggu taper.|Ubah cabang `< 3` menjadi `0` atau hapus cabang mati.|
|F-10|LOW|C1|`src/plans/customProgramModel.ts:322`|Fallback `startDate` keras `'2026-11-16'` saat `startDate` program rusak/kosong.|Tanggal default usang bila ada data program impor tanpa `startDate`.|Gunakan tanggal hari ini (`todayIso`) atau parameter opsional sebagai fallback.|
|F-11|LOW|C5|`src/plans/scheduleStore.ts:91`; `src/plans/customProgramStore.ts:32`|Error `localStorage.setItem` (mis. kuota penuh) diabaikan diam-diam tanpa feedback UI.|Perubahan jadwal/program bisa tidak tersimpan tanpa disadari pengguna.|Kembalikan status/error atau tampilkan toast peringatan penyimpanan penuh.|
|F-12|LOW|D1|`src/plans/preset8020Templates.ts:69-420`; `src/plans/planSelector.ts:9,27`; `src/plans/programProgressionEngine.ts:28,308,460`; `src/components/SessionAnalysisTab.tsx:38`|Konstanta & label preset `Pemula/Menengah/Lanjut 80:20` masih tersisa di modul internal (sudah bersih dari UI `Program.tsx`). `Lv.1`/`Level 1` hanya muncul untuk badge pencapaian.|Meninggalkan kode preset lama yang berpotensi membingungkan saat pemeliharaan.|Pertahankan hanya jika masih dipakai untuk kompatibilitas riwayat; bersihkan export tak terpakai di `planSelector.ts`.|
|F-13|LOW|D3|`src/components/Analitik.tsx:650,684`; `src/components/Riwayat.tsx:916`; `src/components/Program.tsx:919`; `src/components/Profil.tsx:293`; `src/components/ShareRunModal.tsx:477,486`|Tersisa emoji dekoratif (`👟`, `⚡`) dan `<input type="checkbox">` HTML bawaan (bukan toggle gelap kustom).|Inkonsistensi minor visual terhadap pedoman anti-slop dark theme.|Ganti emoji dengan ikon Lucide dan checkbox dengan komponen `DarkToggle` di dialog/form.|
|F-14|LOW|A2|`src/plans/sessionGuidance.ts:535`|Typo teks UI `"memkalibrasi"`.|Kesalahan ejaan minor pada tips Checkpoint TT.|Ubah menjadi `"mengkalibrasi"`.|

Cuplikan kode untuk temuan `HIGH`:
```ts
// F-01: src/components/ScheduleSessionModal.tsx:350-354
const cpRes = matchWorkoutToCheckpoints(next, withLink, targetKm);
if (cpRes.status === 'matched') {
  next = cpRes.state;
  saveScheduleState(next);
} // status === 'confirm' (non_continuous / tie) tidak ditangani
```
```ts
// F-02: src/plans/customProgramStore.ts:79-85
if (normalizedDexie.length > 0) {
  saveCustomProgramsLocal(normalizedDexie); // menimpa local tanpa merge
  return normalizedDexie;
}
```

## 3. Checklist Status A–D
- **A1 (Satu rumus prediksi Riegel):** `FAIL` — Nilai semua `1.09` (tidak ada rumus runtime `1.06`), tetapi ada duplikasi konstanta `RIEGEL_EXP` (`predictor.ts:15`), fallback literal `1.09` (`sessionGuidance.ts:518,550`), dan tipe usang `1.05 | 1.06 | 1.07` (`engineV2Types.ts:138`).
- **A2 (Koreksi panas tunggal & arah benar):** `PASS` — `racePrediction.ts:629` memakai `1.03` (`estimatedSec = base5kSec * weatherFactor`, lebih lambat 3%); `programBuilder.ts:49` memakai `HEAT_ADJUSTMENT_FACTOR = 1.03`; UI `TargetLomba.tsx:580,1072` & `FlexibleProgramBuilderPanel.tsx:440` konsisten `Panas (+3%)`.
- **A3 (Zona HR non-tumpang tindih & Recover):** `FAIL` — `getDisplayZoneBpm` sudah mencegah overlap, tetapi `calcHrZonePresetRange`, `buildHrZoneTable`, `formatTarget`, dan picker builder masih memakai batas `Math.round` tumpang tindih; label blok `Recover` belum menampilkan keterangan singkat langsung di badge.
- **A4 (Sinkronisasi pace, durasi & jarak sesi):** `PASS` (catatan LOW F-08) — `summarizeWorkout` (`workoutTypes.ts:136-153`) menghitung jarak/durasi dari `paceRange` midpoint tiap blok dan dipakai `syncDayWithBlocks` untuk `easy`, `vo2max`, `tempo`, `long_run`; pengecualian pada `checkpoint_tt`/`dress_rehearsal`.
- **A5 (Pengali intensitas & Target Aktif):** `PASS` — `resolveTargetPaces` (`programBuilder.ts:507-534`) membaca `UserProfile` aktif, `vo2max` memakai `0.88–0.92×` pace 5K ekuivalen via `projectRiegelTimeSec`.
- **A6 (Kadens & `strides`):** `PASS` — `calcBaseCadenceSpm` memfilter `150–200 spm`, mengabaikan `walk`/`0`/`NaN`/`walkShare > 0.15`, fallback `162 spm` saat `< 3` sampel; blok `strides` menyetel `ignoreHr: true`.
- **A7 (Ketahanan metrik analitik lain):** `PASS` — `workload.ts` memakai `safeDivide`, memfilter `workoutType !== 'walk'`, dan `calcWeeklyVolumeKm28` memakai `(now - firstDate) / DAY_MS + 1` dengan guard riwayat kosong/minimum 14 hari.
- **A8 (Evaluasi `raceResult`):** `PASS` — `normalizeRaceResult` (`scheduleMutations.ts:366-376`) hanya menyimpan `{ workoutId, actualTimeSec }`; status `"Selesai"`, `goalMet`, selisih detik, dan `"Belum dicatat"` dihitung di `evaluateRaceResultDisplay` (`raceCheckpoints.ts:422-445`).
- **B1 (Indeks hari konsisten):** `PASS` — Konvensi `0=Minggu..6=Sabtu`, default `[2, 5, 6]`, dan `DEFAULT_REST_DAYS = [1, 4]` konsisten di `customProgramTypes.ts`, `customProgramModel.ts`, dan `programBuilder.ts`.
- **B2 (Kombinasi 2 fokus & Taper):** `PASS` (catatan LOW F-09) — `resolveWeeklyFocusAllocation` (`programBuilder.ts:348-445`) memaksa `Utama === Pendamping` → `'none'`, rotasi default `alternate_2_1` mencegah 2 speed/minggu di 3 hari inti, dan `isTaper` menurunkan `speedPrimary` ke sharpening `'race_pace'`.
- **B3 (Pencocokan Workout → Checkpoint 8 langkah):** `PASS` — `raceCheckpoints.ts:189-345` menolak `walk`, mengecek `durationSec <= elapsedSec` bila tersedia, tidak menimpa `workoutId`, `linkedScheduleId` hanya melewati filter ±1 hari, `continuous: true` (±10%, `walkShare <= 0.15`, fallback `fromKm = cp.distanceKm`), `continuous: false` (±25%, `predictedTargetSec = null`), dan `tie` mengembalikan `status: 'confirm', reason: 'tie'`.
- **B4 (Celah UI konfirmasi tautan):** `FAIL` — `ScheduleSessionModal.tsx:350-354` membuang `status: 'confirm'` (`non_continuous` & `tie`) secara diam-diam; hanya `QuickLog.tsx` yang menampilkan konfirmasi.
- **B5 (Zona waktu & `targetRaceDate`):** `PASS` — `parseRaceDateInput` (`profileUpdates.ts:84-88`) memakai `Date.UTC`, seluruh tampilan memakai `isoFromRaceTs`, dan pencocokan workout memakai `isoFromLocal(workout.date)`.
- **B6 (Risiko reset tanggal & bug program hilang):** `FAIL` — `TargetLomba.tsx:459` aman menjaga `latest.targetRaceDate`, namun `TargetRaceModal.tsx:136` mereset ke `0` bila input kosong dan `schedule.ts:280,473` melewatkan `customSessions` bila `customOnly` tidak aktif saat `targetRaceDate` lampau. (`syncMissedScheduleInStore` & `nextMeta` di `scheduleAdherence.ts:399-404` aman melakukan merge tanpa menghapus `customSessions`.)
- **B7 (Proteksi & manajemen program):** `FAIL` — `isSessionProtectedFromSleepAdaptation` (`sleepScheduleAdaptation.ts:682`) melindungi `checkpointId`, `regenerateRemainingProgramWeeks` menjaga sesi `completed`/lampau/checkpoint ber-`workoutId`, `"Putuskan tautan"` menjaga riwayat, `"Hapus program"` menjaga `targetRaceDate` kecuali dicentang, dan Simpan Target tidak menimpa `ScheduleState` bila prediksi tidak berubah; namun hapus program aktif tanpa checkpoint meninggalkan sesi yatim (F-06).
- **C1 (Audit pemangkasan diam-diam round-trip):** `PASS` (catatan LOW F-10) — `normalizeScheduleState`, `normalizeCustomProgram` (`validate.ts:316-319`), `extractSessionGuidanceFields`, dan `normalizeSingleStep` mempertahankan `generatorConfig`, `customOnly`, `checkpoint*`, `raceCheckpoints`, `raceResult`, `sessionPattern`, `targetCadenceSpm`, `targetRpe`, `primaryMetric`, `ignoreHr`, `formCues`, `executionTips`, dan field step baru.
- **C2 (Kompatibilitas mundur):** `PASS` — Key opsional hanya ditulis saat terdefinisi; tes `schedule.test.ts:198,205` (`deepEqual`) lulus.
- **C3 (Batas arsitektur):** `PASS` — Tidak ada entitas `RaceGoal`, tidak ada backend/API key AI, tidak ada migrasi Dexie liar.
- **C4 (Konsistensi storage & fail-safe import):** `FAIL` — `importBackup` (`database.ts:345-538`) memvalidasi di memori dengan snapshot rollback (fail-safe), tetapi `customProgramStore.ts` berpotensi *split-brain* antara `db.customPrograms` & `laju_custom_programs_v1` (F-02).
- **C5 (Error handling storage):** `FAIL` — `saveScheduleState` (`scheduleStore.ts:91`) dan `customProgramStore.ts:32,114` menelan error tulis tanpa feedback pengguna (F-11).
- **D1 (Dead code & preset lama):** `PASS` (catatan LOW F-12) — 3 preset 80:20 sudah bersih dari UI `Program.tsx`; `Lv.1`/`Level 1` hanya milik sistem badge pencapaian.
- **D2 (Grep personifikasi):** `PASS` — 0 hasil di UI/generator/template (`Garmin Forerunner` hanya di tabel ID hardware `src/parsers/core/garminProducts.ts`; kata `shift` hanya nama variabel/fungsi internal).
- **D3 (Anti-slop UI ~390 px):** `FAIL` (minor LOW F-13) — `tabular-nums` luas (282 pemakaian), 0 duplikasi `Program Aktif`/`Tersimpan`, namun ada emoji dekoratif (`Analitik.tsx`, `Riwayat.tsx`) dan checkbox HTML bawaan. Pemeriksaan visual nyata di viewport 390 px: `PERLU CEK MANUAL`.
- **D4 (PWA & runtime safety):** `PASS` — `vite.config.ts` memakai `VitePWA` (`registerType: 'prompt'`, `workbox`), `public/manifest.webmanifest` lengkap, 0 `console.error`, 0 `any` di `src/`. Pengujian mode offline runtime pada perangkat/browser nyata: `PERLU CEK MANUAL`.

## 4. Hasil Tes, TypeScript & Build
- `node --experimental-strip-types --test "src/**/*.test.ts"`: **PASS** (`528` tes, `41` suite, `528` pass, `0` fail, `0` skipped).
- `npx tsc --noEmit`: **PASS** (`TSC_OK`, 0 error).
- `npm run build`: **PASS** (`vite build` selesai `10.96s`, PWA precache `30` entries / `3789.93 KiB`; peringatan standar chunk > 500 kB).

**Gap unit test yang belum ada:**
1. Alur konfirmasi `ScheduleSessionModal` untuk `matchWorkoutToCheckpoints` status `'confirm'` (`non_continuous` ±25% dan `tie`).
2. `customProgramStore` ketika penulisan Dexie gagal sementara `localStorage` berhasil (skenario *split-brain* / kuota penuh).
3. Tes integrasi UI/handler "Simpan sebagai Target Aktif" di `TargetLomba` yang memastikan program aktif & `targetRaceDate` tidak terhapus dan `saveScheduleState` tidak dipanggil bila prediksi tak berubah.
4. Tes `buildPlan`/`applyScheduleState` untuk `customSessions` saat `targetRaceDate` bernilai `0` atau lampau tanpa flag `customOnly`.
5. Tes sinkronisasi `distanceKm`/`durationMin` khusus sesi `checkpoint_tt` dan `dress_rehearsal`.
*(Sudah tercakup: round-trip `generatorConfig` di `programBuilder.test.ts:223`, `focus_block` `customOnly: true` di `programBuilder.test.ts:287`, sinkron `distance/duration` blok di `sessionGuidance.test.ts:240`.)*

## 5. Urutan Perbaikan Disarankan
1. **F-01 (HIGH):** Tambahkan UI konfirmasi kandidat checkpoint (`non_continuous` & `tie`) di `ScheduleSessionModal.tsx`.
2. **F-02 & F-11 (HIGH/LOW):** Perbaiki sinkronisasi Dexie vs `localStorage` di `customProgramStore.ts` (merge by `id`+`updatedAt` dan laporkan error kuota penuh di `scheduleStore.ts`/`customProgramStore.ts`).
3. **F-05 (MEDIUM):** Guard `targetRaceDate` kosong di `TargetRaceModal.tsx:136` dan fallback `customSessions` saat `weeks.length === 0`.
4. **F-06 (MEDIUM):** Bersihkan `customSessions` yatim saat menghapus program aktif tanpa `raceCheckpoints` di `Program.tsx:477-487`.
5. **F-03 (MEDIUM):** Terapkan batas zona non-tumpang tindih (`getDisplayZoneBpm`) di `buildHrZoneTable`, `formatTarget`, dan picker builder.
6. **F-04 (MEDIUM):** Satukan seluruh referensi eksponen ke `PREDICTION_RIEGEL_EXPONENT` dan perbarui union di `engineV2Types.ts:138`.
7. **F-07–F-14 (LOW):** Rapikan keterangan blok `Recover`, ternary `taperWeeks`, typo `"memkalibrasi"`, emoji/checkbox UI, serta tambah unit test untuk gap di atas.
