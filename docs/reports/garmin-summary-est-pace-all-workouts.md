# Laporan Implementasi: `Est. Pace` & Daftar Mini Siap-Input Garmin Seragam (`ScheduleSessionModal` & Builder)

## 1. Ringkasan Perubahan
- **Single source of truth `Est. Pace` berjenjang** di `src/engine/planner/programBuilder.ts` (`resolveEstimatedZonePaces` + `EST_PACE_DERIVATION`), tanpa pernah menurunkan pace latihan dari `userProfile.targetTimeSec`.
- **Fallback blok Garmin & daftar mini siap-input seragam** di `src/engine/planner/sessionModalGuide.ts` (`buildFallbackGarminBlocks`, `buildGarminMiniList`) sehingga semua 6 jenis sesi (`recovery`, `easy`, `long`, `tempo`, `vo2max`, `race`) selalu memiliki ringkasan fase siap salin ke Garmin Connect meski `structuredSteps` kosong.
- **Pelabelan konsisten `Est. Pace`** pada Hero card "Fokus Utama" (beserta catatan sumber jujur), daftar mini di atas bar warna Garmin, dan kotak detail di bawah bar warna. Khusus **`Race Day` (`kind === 'race'`)**, label **`Target Pace Lomba`** / **`Target Pace`** tetap dipertahankan.
- **Sinkronisasi tampilan `nextSession.ts`** agar Beranda dan `ScheduleSessionModal` menampilkan estimasi lintas zona yang konsisten (dan tetap `null` bila riwayat kosong).

## 2. Rasio & Offset Fallback `Est. Pace` (`EST_PACE_DERIVATION`)
Prioritas 1 selalu memakai median langsung riwayat 60 hari zona terkait (`resolveZoneHistoryPace`, min. 2 sampel valid; untuk Z4–Z5 mengutamakan `intervalLaps` kerja). Bila zona terkait `< 2` sampel, dipakai turunan fisiologis antar-zona berikut:

| Konstanta | Nilai | Penggunaan |
| --- | --- | --- |
| `recoveryFromEasyRatio` | `1.10` | Recovery Z1 ≈ 10% lebih lambat dari Easy Z2 |
| `recoveryMinOffsetSec` / `recoveryMaxOffsetSec` | `+45` / `+75` dtk/km | Batas offset Recovery Z1 terhadap Easy Z2 |
| `longFromEasyOffsetSec` | `+10` dtk/km | Long Run Z2 lebih santai dari Easy Z2 |
| `tempoFromEasyRatio` | `0.88` | Tempo Z3–Z4 ≈ 12% lebih cepat dari Easy Z2 |
| `vo2FromEasyRatio` | `0.82` | VO2max Z4–Z5 ≈ 18% lebih cepat dari Easy Z2 |
| `vo2FromTempoRatio` | `0.93` | VO2max Z4–Z5 ≈ 7% lebih cepat dari Tempo Z3–Z4 |
| `racePaceFromVo2Ratio` | `1.03` | Slot latihan *race pace* relatif terhadap VO2max |

- **Bucket non-overlap Z3 vs Z4–Z5:** `z3OnlyDirect` dicek untuk `[3]` dan span `[3, 4]` hanya dipakai bila baik Z3 maupun Z4–Z5 belum punya ≥2 sampel, sehingga riwayat Z4 murni tidak bertabrakan dengan Tempo.
- **Kombinasi Z2 + Z4:** bila Z2 dan Z4 sama-sama langsung tersedia tanpa Z3, Tempo dihitung dari titik tengah `(easyMid + vo2Mid) / 2` dengan label sumber **`est. dari riwayat Z2 & Z4`**.
- **Guard monotonik:** menjamin urutan logis `recovery >= long >= easy > tempo > vo2max` dengan label sumber jujur (`riwayat zona 60 hari`, `est. dari riwayat Z2`, `est. dari riwayat Z4`, `est. dari riwayat Z3–Z4`, `est. dari riwayat Z1`, atau `est. dari riwayat Z2 & Z4`).
- **Riwayat kosong:** seluruh entri bernilai `null`; tidak ada `Est. .../km` maupun jarak fiktif.

## 3. Format Daftar Mini Siap-Input Garmin
- **Recovery:** `Utama · [durasi] · Z1 ([bpm]) · Est. [pace]/km`
- **Easy Z2:** `WU [durasi] Z1` → `Utama · [durasi] · Z2 ([bpm]) · Est. [pace]/km`
- **Long Run:** `WU [durasi] Z1` → `Utama · [durasi] · Z2 ([bpm]) · Est. [pace]/km`
- **Tempo:** `WU [durasi] Z2` → `Utama · [durasi] · Z3–Z4 ([bpm]) · Est. [pace]/km` → `CD [durasi] Z1`
- **Repeat (VO2max / Run-Walk):** `WU [durasi] Z2 ([bpm])` → `N× (Kerja [durasi] · Z4 ([bpm]) · Est. [pace]/km / Pulih [durasi] · Z1–Z2)` → `CD [durasi] Z1 ([bpm])`
- **Race Day:** `WU [durasi] Z1–Z2` → `Lomba [jarak] · Target Pace [pace]/km · Target HR ([bpm])`

Ketika `Est. Pace` bernilai `null`, segmen `· Est. .../km` dihilangkan sepenuhnya sehingga hanya menampilkan HR & durasi/RPE.

## 4. File yang Diubah
- `src/engine/planner/programBuilder.ts` — `EST_PACE_DERIVATION`, `EstimatedPaceEntry`, `EstimatedPaceMap`, `resolveEstimatedZonePaces`, refactor `resolveTargetPaces`, dan pemisahan bucket Z3 vs Z4–Z5.
- `src/engine/planner/sessionModalGuide.ts` — label `Est. Pace` + `paceSourceLabel` di Hero (tetap `Target Pace Lomba` untuk `race`), `buildFallbackGarminBlocks`, `buildGarminMiniList`, serta `fallbackEstPaceRange` + `paceLabel` pada `flattenInteractiveGarminBlocks`.
- `src/components/ScheduleSessionModal.tsx` — integrasi `resolveEstimatedZonePaces`, fallback blok Garmin saat `structuredSteps` kosong, daftar mini 1 baris tipis per fase di atas bar warna `#C8F52E`, serta label dinamis `Est. Pace` / `Target Pace` pada panel detail blok.
- `src/components/nextSession.ts` — penggunaan `resolveEstimatedZonePaces` untuk sesi non-race tanpa `s.pace` eksplisit.
- `src/plans/programBuilder.test.ts` — uji `targetTimeSec` (`2700 → 1800 → 1500`), riwayat 1 zona (Z2 saja / Z4 saja), gabungan Z2 + Z4, urutan monotonik, dan riwayat kosong.
- `src/components/sessionModalGuide.test.ts` — uji label `Est. Pace` / `Target Pace Lomba`, fallback blok Garmin & daftar mini seragam untuk 6 jenis sesi dengan & tanpa riwayat.

## 5. Hasil Verifikasi
- `npm test`: **602 lulus / 0 gagal** (49 suite).
- `npm run typecheck`: **Lulus** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`).
- `npm run build`: **Lulus** (Vite + PWA precache 34 entri).
- Skema Dexie (`src/db/database.ts`), `src/engine/analytics/workloadV2.ts`, dan `sessionPatternOverride`: **tidak tersentuh**.
