# Audit Mendalam Read-Only — `laju-pwa` (Bug Hunt)

Tanggal: 2026-12-21 | Mode: READ-ONLY (tidak ada perubahan kode, tes, konfigurasi, maupun data).

## 1. Ringkasan Temuan
Total temuan baru/regresi/celah lanjutan: **13**.

|Severity|Jumlah|Kategori|Jumlah|
|---|---:|---|---:|
|CRITICAL|0|A — Mutasi Parsial & Kontradiksi Fisiologis|6|
|HIGH|3|B — Toggle/Mode Bocor & State Tidak Sinkron|3|
|MEDIUM|6|C — Modal, Navigasi, Scroll & Mobile (~390 px)|2|
|LOW|4|D — Storage, Error Diam-Diam & Fallback|2|

*Catatan: Simulasi runtime di `/tmp` dijalankan lalu dihapus (`rm -f`).*

## 2. Tabel Bug (Urut Severity)

|ID|Severity|Kategori|file:baris|Kontradiksi / Bug|Reproduksi singkat|Fix minimal|
|---|---|---|---|---|---|---|
|BH-01|HIGH|A|`src/plans/sleepScheduleAdaptation.ts:336-405`|`adjustSessionForSleep` (`sleepCondition: 'kurang'`) melewati konversi sesi berat ber-repeat-block (`vo2max`, `tempo`, `race_pace`, `easy_strides`, `cadence`); hanya memotong rep & HR −5 bpm tanpa mengubah `sessionPattern`, `pace`, `targetRpe`, `targetCadenceSpm`, `step.rpeRange`, `step.ignoreHr`, `formCues`, `executionTips`, atau `note` lama. Baris `:379-382` memanggil `summarizeWorkout` tanpa midpoint pace (default `390` s/km) & memprioritaskan `cutDurationMin`/`cutDistanceKm` sehingga terjadi drift (`tempo`: kartu 2.6 km/27 m vs blok 3.0 km/31 m; `race_pace`: kartu 2.0 km/22 m vs blok 1.8 km/20 m).|Jalankan `adjustSessionForSleep` dengan `'kurang'` pada sesi `vo2max`/`tempo`/`race_pace`/`easy_strides`/`cadence` ber-repeat-block.|Konversi atau selaraskan ulang metadata panduan, `pace`, `targetRpe`, `cadence`, `ignoreHr`, & `note`; kirim pace midpoint ke `summarizeWorkout` dan utamakan hasil blok.|
|BH-02|HIGH|A|`src/plans/customProgramBlocks.ts:36-44`|`resolveCustomDayHrZone` langsung mengembalikan `2` untuk `sessionType === 'long_run'` sebelum memeriksa `day.hrZone`, sehingga `Gladi Resik 5K (Simulasi Race)` (`programBuilder.ts:1416,1425`, `hrZone: 4`) turun diam-diam ke Z2 (`141–154 bpm`).|Bangun program `target_race` 5K dan inspeksi `hr` hasil blok `Gladi Resik 5K`.|Periksa `day.hrZone` valid (1–5) sebelum fallback `long_run` → Z2.|
|BH-03|HIGH|B|`src/components/ScheduleSessionModal.tsx:619-623`|Impor batch `.FIT`/`.GPX` (`toSave.length > 1`) hanya meneruskan `toSave[0]` ke `markSessionCompleted` → `matchWorkoutToCheckpoints` / `matchWorkoutToFinalRace`; file `toSave[1..n]` masuk `bulkAdd` tanpa pencocokan checkpoint/lomba.|Impor ≥2 file `.FIT`/`.GPX` sekaligus dari modal jadwal dengan salah satu file ke-2 cocok checkpoint.|Loop semua `keys` hasil `bulkAdd` dan jalankan matching seperti `QuickLog.tsx:353-356`.|
|BH-04|MEDIUM|A|`src/plans/sleepScheduleAdaptation.ts:205-237`|Mode `sleepCondition: 'pendek'` mematok `z1DistanceKm = 1.9` dan `pace: [660, 750]` untuk 20 mnt → drift kartu `1.9 km` vs hasil blok `1.7 km`.|Jalankan `adjustSessionForSleep` dengan `'pendek'` pada sesi ≥20 mnt.|Hitung `distanceKm` akhir dari `summarizeWorkout(z1Blocks, maxHr, restHr, 705)` atau sesuaikan pace.|
|BH-05|MEDIUM|A|`src/plans/sleepScheduleAdaptation.ts:1446-1494`|`buildSessionVariant` (`mode === 'light'`) pada sesi `cadence` mengubah `sessionPattern` ke `'easy'`, namun tetap menyisakan repeat block `cadence` (`3×2m`).|Jalankan `buildSessionVariant` `mode: 'light'` pada sesi berpola `cadence`.|Konversi repeat block `cadence` menjadi blok `easy` kontinu saat `mode === 'light'`.|
|BH-06|MEDIUM|A|`src/plans/programBuilder.ts:1088-1093,1433`|`dress_rehearsal` menulis `"~45 menit / 5,1 km"` di `notes`, sedangkan `syncDayWithBlocks` menimpa `distanceKm` menjadi `4.5` (`45 mnt @ 594 s/km`).|Bangun program `target_race` 5K dan bandingkan `distanceKm` vs teks `notes` Gladi Resik.|Bentuk teks `notes` setelah `syncDayWithBlocks` memakai `distanceKm` hasil sinkronisasi.|
|BH-07|MEDIUM|B/D|`src/plans/customProgramStore.ts:173,215-248`|`saveCustomProgram:173` menelan error `db.customPrograms.toArray()` (`dexieExisting = []`). `deleteCustomProgram` menghapus dari `localStorage` dulu; jika delete Dexie gagal, reload berikutnya menjalankan `mergeCustomProgramsById` dan membangkitkan kembali program terhapus.|Simulasikan gagal `db.customPrograms.delete(id)` lalu muat ulang `loadCustomPrograms()`.|Catat tombstone/error atau rollback `localStorage` bila delete Dexie gagal dan batalkan penimpaan jika `toArray()` error.|
|BH-08|MEDIUM|C|`src/components/CustomProgramModal.tsx:482,887`; `Riwayat.tsx:771`; `ShareRunModal.tsx:371`; `CatatSheet.tsx:52`; `RaceDayIgnitionModal.tsx:78`; `PWAInstallButton.tsx:49`; `ScheduleSessionModal.tsx:636`|6 modal/sheet belum memakai `createPortal` (rawan terjebak stacking context di bawah bottom nav `z-40` `App.tsx:492`); `CustomProgramModal` memakai `max-h-[92vh]` tanpa `dvh`/`safe-area-inset-bottom`; `ScheduleSessionModal` berada di `z-50` (setara toast `App.tsx:531`).|Buka modal dari parent ber-`transform`/`overflow` atau viewport mobile ~390 px dengan bottom bar & keyboard.|Pindahkan modal ke `createPortal(..., document.body)` + `z-[100]`, gunakan `max-h-[90dvh]` dan `pb-[max(1rem,env(safe-area-inset-bottom))]`.|
|BH-09|MEDIUM|C|`src/components/Riwayat.tsx:979`; `CustomProgramModal.tsx:608`; `ScheduleSessionModal.tsx:1066`; `QuickLog.tsx:440`; `WorkoutBuilderModal.tsx:532`|`<input type="date">` tanpa `[color-scheme:dark]` dan `src/index.css` tidak menetapkan `color-scheme: dark` (ikon kalender gelap/kontras rendah di tema gelap).|Buka salah satu form di browser dark UI mobile.|Tambahkan `[color-scheme:dark]` pada 5 input tanggal atau set global di `src/index.css`.|
|BH-10|LOW|A|`src/plans/programBuilder.ts`; `sleepScheduleAdaptation.ts`|Sesi hasil generator menyimpan endpoint HR mentah `getZoneBpm` yang tumpang tindih 1 bpm (mis. Z1 `127–141`, Z2 `141–154`, Z3 `154–168`, Z4 `168–181`), berbeda dari `getDisplayZoneBpm` non-overlap (terkait `F-03`).|Inspeksi `hr` pada sesi `long`/`tempo`/`race_pace` hasil `generateFlexibleProgram`.|Gunakan `getDisplayZoneBpm` saat menulis rentang HR sesi tersimpan.|
|BH-11|LOW|B|`src/components/QuickLog.tsx:202-208,353-356`|Pada batch impor `.FIT`/`.GPX`, jika >1 file memicu `cpRes.status === 'confirm'`, `setPendingCpConfirm` menimpa kandidat sebelumnya.|Impor 2 file yang sama-sama ambigu terhadap checkpoint.|Ubah `pendingCpConfirm` menjadi antrean array.|
|BH-12|LOW|C/D|`src/components/Program.tsx:945`; `Profil.tsx:295`; `ShareRunModal.tsx:477,486`; `src/plans/programBuilder.ts:1179`|Tersisa 4 `<input type="checkbox">` HTML bawaan (terkait `F-13`) dan fallback tanggal keras `'2026-11-16'` di `programBuilder.ts:1179` (terkait `F-10`).|Buka dialog hapus program/profil/share modal; panggil generator tanpa `todayIso` valid.|Ganti checkbox dengan toggle gelap; ubah fallback ke tanggal lokal hari ini (`Date.now()`).|
|BH-13|LOW|D|`TargetRaceModal.tsx:151`; `ScheduleSessionModal.tsx:378,388,1242`; `QuickLog.tsx:201,211,533`; `TrainingPlan.tsx:203,209`; `TargetLomba.tsx:467`; `scheduleStore.ts:120-444`; `database.ts`|Return value `boolean` `saveScheduleState` diabaikan di semua call site selain `Program.tsx:187-189` (terkait `F-11`). Terdapat blok `catch {}` diam di `database.ts` (16 lokasi) & `scheduleStore.ts:77,451-462`.|Penuhi kuota `localStorage` lalu simpan perubahan jadwal di luar halaman `Program`.|Tangani `false` dengan toast `getLastScheduleSaveError()`; log/teruskan error pada jalur tulis kritis.|

## 3. Cuplikan Kode Temuan `HIGH`

```ts
// BH-01: src/plans/sleepScheduleAdaptation.ts:340-361 (tidak memperbarui pattern/pace/RPE/kadens/ignoreHr/note)
if (original.structuredSteps && original.structuredSteps.length > 0) {
  adjustedBlocks = original.structuredSteps.map((block): WorkoutBlock => {
    if (block.type === 'repeat') {
      const nextCount = reduceRepeatCount(block.count);
      const nextSteps = block.steps.map((sub) => adjustStepHrLower5(sub, maxHr, restHr));
      return { ...block, count: nextCount, steps: nextSteps };
    }
    return adjustStepHrLower5(scaleStepDurationOrDistance(block, 0.8), maxHr, restHr);
  });
}
```
```ts
// BH-02: src/plans/customProgramBlocks.ts:36-44 (long_run mengabaikan day.hrZone)
if (day.sessionType === 'easy_z2' || day.sessionType === 'long_run') {
  return 2;
}
if (day.hrZone != null && day.hrZone >= 1 && day.hrZone <= 5) {
  return day.hrZone;
}
```
```ts
// BH-03: src/components/ScheduleSessionModal.tsx:619-623 (hanya toSave[0] yang dicocokkan)
} else {
  const firstId = await db.workouts.bulkAdd(toSave, { allKeys: true });
  linkedId = String(Array.isArray(firstId) ? firstId[0] : firstId);
}
markSessionCompleted(linkedId, toSave[0].date, toSave[0]);
```

## 4. Cakupan Pembacaan File
- **Dibaca penuh tanpa temuan baru:** `/AUDIT_FINAL_REPORT.md` (baseline).
- **Dibaca penuh dengan temuan:** `src/plans/customProgramStore.ts` (`BH-07`).
- **Dibaca sebagian / grep:** `src/plans/sleepScheduleAdaptation.ts`, `src/plans/programBuilder.ts`, `src/plans/customProgramBlocks.ts`, `src/plans/customProgramModel.ts`, `src/plans/scheduleStore.ts`, `src/plans/hrZones.ts`, `src/plans/workoutTypes.ts`, `src/plans/schedule.ts`, `src/analytics/engineV2Types.ts`, `src/analytics/progressionStats.ts`, `src/analytics/sessionAnalysis.ts`, `src/components/ScheduleSessionModal.tsx`, `src/components/QuickLog.tsx`, `src/components/Program.tsx`, `src/components/CustomProgramModal.tsx`, `src/components/ImportConfirmationModal.tsx`, `src/components/IntervalStepEditor.tsx`, `src/components/Riwayat.tsx`, `src/components/ShareRunModal.tsx`, `src/components/TargetRaceModal.tsx`, `src/db/database.ts`, `src/index.css`.

## 5. Status Baseline `F-01…F-14`
|ID|Status|Bukti `file:baris` / Catatan|
|---|---|---|
|F-01|`SUDAH DIPERBAIKI`|`src/components/ScheduleSessionModal.tsx:379-385` menangani `status === 'confirm'`.|
|F-02|`BERUBAH`|`src/plans/customProgramStore.ts:118-142` sudah merge by `id`+`updatedAt`, namun `:173` & `:215-248` masih rawan split-brain/resurrect (`BH-07`).|
|F-03|`BERUBAH`|`src/plans/hrZones.ts:236-250` & `src/plans/workoutTypes.ts:103,157,196` sudah non-overlap; sesi hasil generator masih raw `getZoneBpm` (`BH-10`).|
|F-04|`BERUBAH`|Konstanta disatukan ke `PREDICTION_RIEGEL_EXPONENT` (`thresholds.ts:81`); union `src/analytics/engineV2Types.ts:138` masih memuat `1.05 \| 1.06 \| 1.07 \| 1.09`.|
|F-05|`SUDAH DIPERBAIKI`|`src/components/TargetRaceModal.tsx:138` (`explicitClearDate`); `src/plans/schedule.ts:484-497`.|
|F-06|`SUDAH DIPERBAIKI`|`src/components/Program.tsx:489-499` membersihkan `customSessions` saat hapus program aktif.|
|F-07|`SUDAH DIPERBAIKI`|`src/components/IntervalStepEditor.tsx:104-110` menampilkan `(jalan aktif/turun HR)`.|
|F-08|`BERUBAH`|`src/plans/programBuilder.ts:1433` sudah memanggil `syncDayWithBlocks`, namun memunculkan drift catatan `5,1 km` vs `4.5 km` & penurunan Z4→Z2 (`BH-02`, `BH-06`).|
|F-09|`SUDAH DIPERBAIKI`|`src/plans/programBuilder.ts:1237-1244,1556-1563` sudah `< 3 -> 0`.|
|F-10|`BERUBAH`|`src/plans/customProgramModel.ts:322` sudah memakai `Date.now()`; fallback `'2026-11-16'` tersisa di `src/plans/programBuilder.ts:1179` (`BH-12`).|
|F-11|`BERUBAH`|`src/plans/scheduleStore.ts:93` mengembalikan `boolean`, namun hanya `src/components/Program.tsx:187-189` yang memeriksa (`BH-13`).|
|F-12|`MASIH ADA`|`src/plans/preset8020Templates.ts`, `src/plans/planSelector.ts:10`, `src/plans/programProgressionEngine.ts:29` masih menyimpan modul preset lama.|
|F-13|`BERUBAH`|Emoji `👟`/`⚡` bersih dari `Analitik.tsx` & `Riwayat.tsx`; 4 `<input type="checkbox">` bawaan tersisa (`BH-12`).|
|F-14|`SUDAH DIPERBAIKI`|`src/plans/sessionGuidance.ts:535` sudah `"mengkalibrasi"`.|
