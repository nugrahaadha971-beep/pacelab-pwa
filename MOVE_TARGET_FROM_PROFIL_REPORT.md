# MOVE_TARGET_FROM_PROFIL_REPORT — Pemindahan Pengaturan Target dari Profil ke Target

## 1. Ringkasan Arsitektur & Keamanan Data

Skema IndexedDB/Dexie (`db.userProfile`), tipe `UserProfile`, serta format cadangan JSON **tidak diubah**. Seluruh komponen (`Analitik`, `Program`, `TargetLomba`, `Beranda`, `nextSession`, dll.) tetap membaca satu record `userProfile` (`id: 'default'`).

Dua helper murni baru di `src/db/profileUpdates.ts` menjamin isolasi penuh saat menyimpan:
- `mergeProfilePhysiology(existing, patch)`: hanya memperbarui `age`, `restingHr`, `maxHr`, `hrMethod`, `sex` — **tidak pernah** menimpa atau mengosongkan `targetDistance`, `customDistanceKm`, `targetRaceDate`, `targetTimeSec`, maupun `weeklyTargetKm`.
- `mergeProfileTarget(existing, patch)`: hanya memperbarui field target (`targetDistance`, `customDistanceKm`, `targetRaceDate`, `targetTimeSec`, `weeklyTargetKm`) — **tidak pernah** mengubah data fisiologis Profil.

## 2. Daftar Perubahan (`file:baris`)

|File|Baris|Perubahan|
|---|---|---|
|`src/db/profileUpdates.ts`|`1-106`|Helper baru: `mergeProfilePhysiology`, `mergeProfileTarget`, `parseRaceDateInput`/`formatRaceDateInput` (UTC tengah malam, aman WIB), serta `parseTargetTimeInput`/`formatTargetTimeInput` (`MM:SS` & `HH:MM:SS`).|
|`src/components/Profil.tsx`|`8-40`, `99-143`, `288-330`|Menghapus 4 input target (`Jarak Target`, `Tanggal Lomba`, `Target Waktu`, `Target Mingguan (km)`), menghapus `.toISOString().slice(0, 10)`, menghapus state/validasi/impor tak terpakai, dan mengamankan `save()` dengan `db.userProfile.get('default')` + `mergeProfilePhysiology`. Mempertahankan Tanaka, `Usia`, `Resting HR`, `Max HR`, `hrMethod`, `Jenis kelamin`, `Simpan profil`, dan `HrZoneCard`.|
|`src/components/TargetRaceModal.tsx`|`14-23`, `49-56`, `78-137`, `244-251`|Memakai `mergeProfileTarget` (membaca record terbaru dari DB), `parseRaceDateInput`/`formatRaceDateInput`, dan `parseTargetTimeInput`/`formatTargetTimeInput`.|
|`src/components/TargetLomba.tsx`|`50-60`, `197`, `443-465`, `508-538`, `596-625`, `816`, `1021`, `1178-1184`|Menambahkan tombol **`Ubah Target`** pada kartu `Target yang Ditempuh` serta mengarahkan badge tanggal lomba `H-xx` langsung membuka `<TargetRaceModal />` (editor satu pintu untuk 4 field target). `handleSaveToProfile` kini memakai `mergeProfileTarget`.|
|`src/components/Analitik.tsx`|`424`|Memperbarui subjudul fallback target menjadi `"Sinkron dengan jarak dan waktu target aktif Anda"`.|
|`src/components/RacePacingStrategyCard.tsx`|`691`|Memperbarui tombol simulator menjadi `"Terapkan ke Target Aktif"`.|
|`src/db/profileUpdates.test.ts`|`1-138`|Unit test baru: guard simpan Profil tidak menghapus 4 field target, guard simpan Target tidak mengubah data fisiologis (dan membersihkan `customDistanceKm` saat kembali ke jarak standar), round-trip tanggal aman zona waktu, parser `MM:SS` & `HH:MM:SS` + penolakan input invalid, serta kompatibilitas backup JSON lama (`pacelab`).|

## 3. Teks & Tautan yang Diperbarui

|Lokasi|Sebelum|Sesudah|
|---|---|---|
|`Profil.tsx` subtitle|`Data fisiologis, target lomba & preferensi`|`Data fisiologis & preferensi`|
|`Profil.tsx` judul kartu|`1. Data Diri & Target Lomba`|`1. Data Diri & Detak Jantung`|
|`Profil.tsx` pesan simpan|`Profil & target diperbarui.`|`Profil diperbarui.`|
|`TargetLomba.tsx` badge tanggal|`onNavigate('profil')` (`Ubah tanggal lomba di Profil`)|Membuka `<TargetRaceModal />` (`Ubah target & tanggal lomba`)|
|`TargetLomba.tsx` badge status|`Target Aktif Profil`|`Target Aktif`|
|`TargetLomba.tsx` tombol reset|`Reset ke Profil`|`Reset ke Target Aktif`|
|`TargetLomba.tsx` tombol simpan simulator|`Simpan Target Ini ke Profil`|`Simpan sebagai Target Aktif`|
|`TargetLomba.tsx` notice/error simpan|`Target profil disimpan` / `ke profil lokal`|`Target aktif disimpan` / `target aktif`|
|`TargetRaceModal.tsx` helper & placeholder|`00:50:00` (`jam:menit:detik`)|`49:00 atau 1:20:00` (`MM:SS atau HH:MM:SS`)|
|`Analitik.tsx` subjudul fallback|`dari profil Anda`|`aktif Anda`|
|`RacePacingStrategyCard.tsx` tombol|`Terapkan ke Profil`|`Terapkan ke Target Aktif`|

## 4. Hasil Verifikasi

|Perintah|Hasil|
|---|---|
|`npx tsc --noEmit`|PASS (exit 0)|
|`npm test`|PASS — **496/496** tes lulus (`41` suites, `0` fail)|
|`npm run build`|PASS — `tsc --noEmit && vite build` selesai dalam `11.19s` (PWA precache `30 entries`)|
