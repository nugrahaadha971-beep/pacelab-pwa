# Laporan: Pelepasan Kalkulasi Pace & HR Program Latihan dari Target Lomba (`decouple-program-pace-hr-from-target`)

Tanggal: 23 Desember 2026
Status: **Selesai & Terverifikasi** (`595/595` tes lulus, `49` suite, `tsc --noEmit && vite build` lulus, `compile_applet` & `lint_applet` lulus)

---

## 1. Prinsip & Tujuan
- **Pace latihan** dan **HR latihan** pada generator program, template jadwal, serta tampilan sesi berikutnya **tidak lagi diturunkan dari `userProfile.targetTimeSec` / target pace lomba**.
- **`targetTimeSec`** kini hanya digunakan sebagai **tujuan akhir lomba**:
  - Tab **Target** (progres, proyeksi, perbandingan waktu lomba aktual vs target).
  - Hari lomba eksplisit (`sessionType: 'race'` / `kind: 'race'`).
  - Spesifikasi simulasi/checkpoint berbasis Riegel (`checkpoint_tt`, `dress_rehearsal`) pada mode `target_race`.
  - Laporan akhir program (`programReport.ts`) dan evaluasi hasil lomba (`raceDay.ts`, `raceCheckpoints.ts`).

---

## 2. Sumber Data Baru untuk Program Latihan
1. **Target HR Latihan:** Murni dari fisiologi pengguna (`restingHr`, `maxHr`, `hrMethod` / Karvonen HRR via `getDisplayZoneBpm`).
2. **Estimasi Pace Latihan:**
   - Menggunakan fungsi murni `resolveZoneHistoryPace(workouts, zones, maxHr, restingHr, now)` di `src/engine/planner/programBuilder.ts`.
   - Jendela waktu: **60 hari terakhir** (`SIXTY_DAYS_MS`), minimum **2 sampel** valid (`MIN_HISTORY_SAMPLES = 2`).
   - Memeriksa distribusi `hrZonePct` (dengan toleransi `Z1 + Z2 >= 65%` & `Z2 >= 35%` untuk Easy Z2) lalu `avgHr` terhadap batas zona `getDisplayZoneBpm`.
   - Memprioritaskan `intervalLaps` work laps (`durationSec >= 20`, `paceSec` valid di `[180, 900]`) untuk sesi **Z4/Z5** (`Tempo`, `VO2max`, `Race Pace`).
   - Nilai output dihitung sebagai median pace aktual pada zona terkait (`buildRangeAround` dengan rentang kecil per jenis sesi dan penyesuaian panas `heatAdjusted` bila aktif).
   - Jika riwayat aktual tidak mencukupi: **`targetPaceMinSecPerKm: null`**, **`targetPaceMaxSecPerKm: null`**, dan panduan beralih ke **HR + RPE** (mis. `"Sesuai HR Z2 / RPE 3–4 (pace mengikuti kondisi)"`).
3. **Sesi Berbasis Durasi Tanpa Pace Aktual:**
   - Tidak mengarang `distanceKm` dari fallback `390 dtk/km` atau `easyPace`.
   - `durationMin` menjadi acuan utama dan `distanceKm` dipertahankan `null` bila pace target belum tersedia.

---

## 3. Lokasi Sebelumnya yang Direferensikan & Perubahan Kode

### Produksi (9 file)
| File | Temuan Sebelumnya | Perubahan |
| :--- | :--- | :--- |
| `src/engine/planner/programBuilder.ts` | `resolveTargetPaces` menurunkan pace latihan dari `profile.targetTimeSec` (termasuk Riegel `vo2max`, `tempo`, `easy`, `long`, `recovery`); `syncDayWithBlocks` mengisi `distanceKm` dengan fallback `390 dtk/km`. | Menambah & mengekspor `resolveZoneHistoryPace`. Memisahkan `hrBounds` (`maxHr`/`restingHr`) sebelum `resolveTargetPaces`. Seluruh pace latihan (`recovery`, `easy`, `long`, `tempo`, `vo2`, `racePaceTraining`) hanya berasal dari riwayat zona HR 60 hari atau `null`. `profile.targetTimeSec` tetap dibatasi hanya untuk `raceDistKm`/`raceTimeSec`/`racePaceSecPerKm` (hari lomba & `buildAutoCheckpointSpecs`). `PACE_SOURCE_LABEL.history` menjadi `'Riwayat aktual zona HR'`. `syncDayWithBlocks` menyetel `distanceKm: null` bila pace belum ada. Memperbarui `buildQualityDay`, `buildEasyOrLightDay`, dan `buildLongRunDay` agar duration-primary dan menampilkan panduan HR + RPE bahasa Indonesia. |
| `src/engine/planner/customProgramTypes.ts` | `makeDefaultActiveDay` memuat pace hardcoded untuk tiap jenis sesi latihan dan jarak default non-race. | Mengubah `targetPaceMinSecPerKm: null`, `targetPaceMaxSecPerKm: null` pada seluruh tipe sesi dan `distanceKm: null` pada seluruh default non-race (`race` mempertahankan `distanceKm: 5.0`). |
| `src/engine/planner/customProgramModel.ts` | `customProgramToPlanSessions` selalu mengambil `blocksSummary.distanceKm` (fallback `390 dtk/km`). | Hanya mengadopsi `blocksSummary.distanceKm` jika `pace != null`; bila tidak, mempertahankan `day.distanceKm` eksplisit (`> 0`) atau `null`. |
| `src/engine/planner/templates/preset8020Templates.ts` | Konstanta hardcoded `BEG_LOW_PACE`, `BEG_HIGH_PACE`, `INT_LOW_PACE`, `INT_HIGH_PACE`, `ADV_LOW_PACE`, `ADV_HIGH_PACE` dan rentang pace hardcoded di tagline. | Menghapus seluruh konstanta pace hardcoded, mengubah tipe `paceRangeLowSecPerKm`/`paceRangeHighSecPerKm` menjadi `readonly [number, number] | null` bernilai `null`, menghapus parameter `pace` dari helper `day(...)`, dan mengganti teks pace pada tagline dengan `"pace mengikuti HR"`. |
| `src/engine/planner/templates/beginner8020Template.ts` | Literal pace hardcoded (`660/750`, `555/630`, `660/720`, `435/495`, `690/750`, `540/615`) di langkah interval. | Mengubah tipe `WorkoutIntervalStep.targetPace*SecPerKm` menjadi `number | null` dan menyetel seluruh literal pace langkah ke `null`. |
| `src/engine/planner/templates/scheduleTemplates.ts` | `beginnerDayPrimaryTargets` mengasumsikan target pace step selalu angka. | Mengembalikan `pace: null` jika `targetPaceMinSecPerKm` atau `targetPaceMaxSecPerKm` bernilai `null`. |
| `src/components/ScheduleSessionModal.tsx` | `displayDistanceKm` memakai `blockSummary.distanceKm` meski `session.pace` kosong (menarik fallback `390 dtk/km`). | Menambahkan guard `hasSessionPace` agar `blockSummary.distanceKm` hanya dipakai ketika `session.pace` tersedia; selain itu tetap `session.distanceKm`. |
| `src/components/TrainingPlan.tsx` | `goalPaceFor(s)` memakai `weekPace(currentPaceSecPerKm, targetPace, ...)`; `loadOf(s)` mengarang `km` dari `easyPace`; `targetHrDisplay` fallback ke `easyPace + delta` / non-race `gp`. | `goalPaceFor(s)` hanya mengembalikan `targetPace` untuk `s.kind === 'race'`, selainnya `null`. `loadOf(s)` mengembalikan `km: null` bila `distanceKm == null && pace == null`. Menghapus fallback `easyPace + delta` dan non-race `gp`. |
| `src/components/nextSession.ts` | Menggunakan `weekPace` dan fallback `easyPace`/`targetPace` (`safeDivide(targetTimeSec, targetKm, 360)`) untuk sesi non-race. | Menghapus impor `weekPace` serta fallback non-race; `fmtKm(targetPace)` hanya untuk `s.kind === 'race'`. Untuk `easy`/`long` tanpa `s.pace`, menggunakan `resolveZoneHistoryPace(workouts, [2], maxHr, restHr, now)` (mengembalikan `null` jika riwayat Z2 60 hari tidak cukup). |

### Audit Sisa Referensi `targetTimeSec` & `390` yang Dipertahankan Secara Sengaja
- `src/engine/planner/programBuilder.ts:620-644,1154-1162`: hanya untuk hari lomba (`race`) & Riegel checkpoint (`checkpoint_tt`, `dress_rehearsal`).
- `src/engine/planner/programReport.ts`, `src/engine/planner/raceDay.ts`, `src/engine/planner/raceCheckpoints.ts`, `src/engine/planner/customProgramModel.ts` (field metadata opsional `targetTimeSec`): evaluasi tujuan/hasil lomba.
- `src/components/TrainingPlan.tsx:110,349`: hanya untuk label target lomba & hari `kind === 'race'`.
- `src/components/nextSession.ts:177,223`: hanya digunakan bila `s.kind === 'race'`.
- `src/engine/planner/workoutTypes.ts:128` (`summarizeWorkout` parameter default eksplisit): tetap untuk kompatibilitas pemanggil yang memberi pace eksplisit; `syncDayWithBlocks`, `customProgramToPlanSessions`, dan `ScheduleSessionModal` menjaga agar hasil tidak dipakai ketika sesi tidak memiliki pace target.
- `src/engine/planner/sleepAdaptation.ts:848`: konversi estimasi internal durasi langkah berbasis jarak saat adaptasi tidur.
- `src/engine/planner/customProgramModel.ts:593` (`paceForEstimate`): hanya dipakai internal untuk mengkalkulasi durasi estimasi bila `day.durationMin == null`, **tidak** lagi dipakai mengisi `distanceKm` saat `pace == null`.

### Tes Unit (5 file)
| File | Perubahan |
| :--- | :--- |
| `src/plans/programBuilder.test.ts` | Menambah 3 tes regresi wajib: (1) invariansi `targetTimeSec` (`2700` → `1800` → `1500`) untuk pace, HR, `durationMin`, `distanceKm` sesi latihan non-race/non-checkpoint, baik dengan riwayat maupun riwayat kosong (`targetPace* = null`, `distanceKm = null`, HR valid HRR); (2) riwayat 60 hari zona HR (Easy Z2 mengambil median aktual Z2 = 600 dtk/km → `[576, 624]`, mengabaikan lari Z4 dan lari >60 hari); (3) verifikasi `makeDefaultActiveDay`, `PRESET_8020_TIERS`, dan `BEGINNER_80_20_TEMPLATE` tanpa pace latihan hardcoded serta `customProgramToPlanSessions` mempertahankan `distanceKm: null`. |
| `src/plans/sessionGuidance.test.ts` | Memperbarui tes `vo2max` agar memastikan pace `null` tanpa riwayat Z4/Z5 meski `targetTimeSec: 3600`, dan mengikuti median `intervalLaps` aktual saat tersedia (tidak berubah saat `targetTimeSec` diubah ke `2100`). Memperbarui tes `estimatedDistanceKm` agar memeriksa `s.distanceKm === null` bila `s.pace` kosong. Menghapus impor tak terpakai `projectRiegelTimeSec`. |
| `src/plans/programProgressionEngine.test.ts` | Memverifikasi `beginner_80_20` diawali dengan pace `null`, lalu menyuntikkan pace eksplisit `[560, 620]` pada fixture tes agar pengujian `shiftDayPace(-8)` tetap terverifikasi. |
| `src/components/nextSession.test.ts` | Memperbarui ekspektasi agar `paceText === null` saat riwayat `workouts` kosong, sementara target HR tetap `[128, 148]`. |
| `src/plans/customProgramStore.test.ts` | Memperbarui asersi `tue.distanceKm` menjadi `null` untuk sesi interval impor berbasis durasi tanpa target pace (`distanceKm: null` di input). |

---

## 4. Verifikasi & Kompatibilitas
- **Tes Unit (`npm test`):** **595 lulus / 0 gagal** (49 suite, Node 22 `--experimental-strip-types`, durasi ~9,5 detik).
- **Typecheck & Build (`npm run build`):** `tsc --noEmit && vite build` **lulus** (0 error). Chunk utama `dist/assets/index-DvmFycfA.js` 1.422,24 kB (gzip 322,53 kB), PWA precache 34 entri (3.901,01 KiB).
- **Compile & Lint:** `compile_applet` dan `lint_applet` **lulus**.
- **Pure Boundary `src/engine/`:** Bersih (tidak ada impor dari `components`, `hooks`, `db`, `storage`, `plans`, React, `window`, atau `localStorage`).
- **Migrasi Dexie / Backup:** Tidak ada perubahan skema `src/db/database.ts`, `workloadV2.ts`, maupun `sessionPatternOverride`. Backup lama tetap kompatibel 100%; field pace bernilai `null` memang sudah opsional dan didukung oleh normalizer.
