# Audit Read-Only: Fitur "Bandingkan sesi" (Tab Statistik → Analitik)

> Audit bersifat **read-only**; tidak ada file kode aplikasi yang diubah.

## 1. Path File Komponen UI & Helper Terkait

| Peran | Path & Simbol Kunci |
| --- | --- |
| Pembungkus tab **Statistik** | `src/components/Statistik.tsx` (memasang `<Analitik />` saat `subTab === 'analitik'`, baris `98–107`). |
| Komponen UI kartu **Bandingkan sesi** | `src/components/Analitik.tsx` (`Analitik`, baris `202–1044`; akordeon B baris `791–965`). |
| Pembuat teks ringkasan `"Lebih lambat X dtk/km dengan HR Y bpm lebih rendah."` | `src/components/Analitik.tsx` → `buildH2HSummary(headToHead)` (baris `133–155`). Membaca `paceSecDelta` & `hrBpmDelta` via `parseHeadToHeadDeltas` lalu membandingkan terhadap ambang `H2H_PACE_*` dan `H2H_HR_*`. |
| Pemformatan baris tabel UI | `src/components/Analitik.tsx` → `formatH2HRow(row)` (baris `76–131`): menghapus suffix satuan (` /km`, ` bpm`, ` spm`, ` km`) dan membuang panjang langkah (`· ... m`) pada baris `cadence_step`. |
| Formatter angka Indonesia & pace/tanggal | `src/components/Analitik.tsx` → `dec(n, digits = 2)` (`n.toFixed(digits).replace('.', ',')`, baris `43`); `src/engine/analytics/progressionStats.ts` → `fmtShortWeekdayDate(ts)` (baris `251–254`), `fmtShortDate(ts)` (baris `246–249`), `TYPE_LABEL_ID` (baris `217–224`), `formatRunTitle(w)` (baris `268–275`), dan inline `.toFixed(...).replace('.', ',')`; `src/engine/format.ts` → `fmtPace(sec)` (`M:SS`, baris `3–7`); `src/engine/analytics/analyticsNarrative.ts` → `fmtDec(n, digits = 1)` (baris `48–50`). |
| Mesin perbandingan & ekstraksi metrik | `src/engine/analytics/progressionStats.ts` → `computeHeadToHeadComparison` (baris `867–1155`), `extractActiveRunMetrics` (baris `306–491`), `computeEfFromPaceHr` (baris `277–284`), `weightedField` (baris `286–300`), `isValidRunWorkout` (baris `237–244`). |
| Resolusi pola & pencocokan jadwal | `src/engine/analytics/sessionPatterns.ts` → `matchPlanForWorkout` (baris `330`), `resolveSessionPattern` (baris `385–421`), `findPreviousSamePatternWorkout` (baris `927`), `PATTERN_PROFILES`. |
| Helper EF & narasi | `src/engine/analytics/workloadBase.ts` → `resolvePositiveEf` (baris `107–118`), `efficiencyFactor` (baris `88–104`); `src/engine/analytics/analyticsNarrative.ts` → `parseHeadToHeadDeltas` (baris `92–107`), `extractH2HDeltaPhrases` (baris `115–206`), `buildAnalyticsNarrative` (memakai `headToHead.distanceWarning`). |

## 2. Sumber, Rumus Perhitungan, Label `Interval`, & Pemrosesan Sesi

### Mengapa header kolom tertulis `Interval`?
- Header kolom pertama tabel merender `{headToHead.workoutTypeLabel}` (`src/components/Analitik.tsx`, baris `883`).
- `workoutTypeLabel` berasal dari `labelFor(w, pattern)` di `src/engine/analytics/progressionStats.ts` (baris `925–928`):
  ```ts
  pattern === 'easy_strides'
    ? PATTERN_PROFILES.easy_strides.label
    : (TYPE_LABEL_ID[w.workoutType] ?? PATTERN_PROFILES[pattern].label);
  ```
- Saat sesi terbaru (`latest`) bertipe `workoutType === 'interval'` (dan bukan `easy_strides`), `TYPE_LABEL_ID['interval']` menghasilkan teks `'Interval'` (baris `220`).

### Pemrosesan sesi: seluruh sesi vs segmen aktif/lap (`extractActiveRunMetrics`, baris `306–491`)
Urutan prioritas ekstraksi (satu sesi dievaluasi secara berjenjang; fallback ke seluruh sesi bila prioritas di atas tidak memenuhi syarat):
1. **Lap kerja interval (`w.intervalLaps`, `length >= 2`)**: filter lap dengan `0 < paceSec < ACTIVE_RUN_PACE_MAX_SEC` (`630` dtk/km = `10:30 /km`), `distanceKm > 0`, `durationSec > 0`. Dipakai jika `(workDur >= 0.5 * totalLapDur || hasContrast)` dengan `hasContrast = maxPace >= minPace * 1.28`, dan `(workLaps.length < intervalLaps.length || workoutType === 'interval')`. Menghitung:
   - `paceSecPerKm = workDur / workDist`
   - `avgHr` = rata-rata tertimbang durasi (`0 < val < 240`), fallback `w.runAvgHr ?? avgHr`
   - `cadenceSpm` = rata-rata tertimbang durasi (`0 < val < 260`), fallback `w.runAvgCadence ?? cadenceSpm`
   - `ef = (60_000 / paceSecPerKm) / avgHr`
   - `usedActivePhase = true`
2. **Segmen lari aktif hasil parser (`runPaceSecPerKm`, `runAvgHr`, `runAvgCadence`, `runAvgStepLengthM`, `runEfficiencyFactor`, `runSec`)**: dipakai bila prioritas 1 tidak aktif dan minimal satu bidang fase lari tersedia (`runPaceSecPerKm` disaring `< 630` dtk/km). `ef` memakai `w.runEfficiencyFactor` jika `> 0`, jika tidak `computeEfFromPaceHr(paceSecPerKm, avgHr) ?? ef`.
3. **Filter lap per-km (`w.laps`)**: jika prioritas 1–2 tidak aktif, ambil lap `0 < paceSec < 630` dtk/km bila memenuhi syarat mayoritas durasi aktif (`>= 50%`) atau kontras pace (`>= 1.28×`). `usedActivePhase = activeLaps.length < w.laps.length`.
4. **Seluruh sesi (fallback)**: `avgPaceSecPerKm` (atau `durationSec / distanceKm`), `w.avgHr`, `w.avgCadence`, `resolvePositiveEf(w)`.

### Rumus tiap baris tabel (`computeHeadToHeadComparison`, baris `1022–1140`)

| Baris (`row.id` → label UI) | Sumber Nilai & Rumus | Catatan Tone / Ambang & Edge Case |
| --- | --- | --- |
| `pace` → `Pace /km` | `mLat.paceSecPerKm` vs `mBase.paceSecPerKm`; `delta = Math.round(mLat - mBase)` (dtk/km). Tampilan `fmtPace(sec)`. | `good` jika `<= -2`, `bad` jika `>= +4`, selain itu `neutral`. `0` ditampilkan `'Sama'`. |
| `hr` → `HR (bpm)` | `mLat.avgHr` vs `mBase.avgHr`; `delta = Math.round(mLat - mBase)` (bpm). | `good` jika `<= -2`, `bad` jika `>= +4`, selain itu `neutral`. Jika salah satu `null`, delta `'–'` & `neutral`. |
| `ef` → `Efisiensi` | `mLat.ef` vs `mBase.ef`; `ef = (60_000 / paceSecPerKm) / avgHr` (m/mnt ÷ bpm). `delta = Math.round(((mLat - mBase) / mBase) * 1000) / 10` (%). | `good` jika `>= +1.5%`, `bad` jika `<= -2%`, selain itu `neutral`. Jika `mBase.ef` `null` atau `<= 0`, delta `'–'`. |
| `cadence_step` → `Kadens` | `mLat.cadenceSpm` vs `mBase.cadenceSpm`; `delta = Math.round(mLat - mBase)` (spm). | `good` jika `>= +2`, `bad` jika `<= -4`, selain itu `neutral`. Engine menyertakan panjang langkah (`· X,XX m`), tetapi `formatH2HRow` memotongnya untuk tabel UI. |
| `distance` → `Jarak (km)` | **Langsung dari `latest.distanceKm` vs `baseline.distanceKm` (seluruh sesi, BUKAN `activeDistanceKm`)**; `delta = Math.round((latest - base) * 100) / 100`. | Selalu `neutral`. Jika `Math.abs(latest - base) / base > 0.1`, menghasilkan `distanceWarning`. Edge case: pada sesi interval/run-walk, 4 baris atas dapat berasal dari segmen kerja (`activeDistanceKm`), sementara baris `Jarak (km)` memakai total jarak sesi. |

**Catatan edge case tambahan:**
- Filter `isValidRunWorkout` membuang `workoutType === 'walk'`, tanggal masa depan (`> now`), atau jarak/durasi `<= 0`.
- Tidak ada pemfilteran `isUnscheduled` di `computeHeadToHeadComparison`, jadi lari bebas tetap dapat muncul sebagai `latest`, `baseline`, maupun di `options`.
- Pembanding `workoutCompareId(w)` memakai `w.id != null ? String(w.id) : String(w.date)`; potensi bentrok hanya jika dua sesi tanpa `id` memiliki timestamp `date` identik.
- `distDiffRatio` dibagi `baseline.distanceKm` (asimetris saat menukar `latestId` dan `baselineId` di sekitar batas 10%).
- `buildH2HSummary` hanya menyertakan perubahan signifikan pada `pace` dan `hr`; bila hanya `ef`, `cadence`, atau `distance` berubah, ringkasan atas tabel bernilai `null`.

## 3. Tipe / Interface Data Sesi yang Tersedia

- **`Workout`** (`src/engine/types.ts`, baris `47–90`):
  - Identitas & jenis: `id?: number`, `date: number`, `source: 'fit' | 'gpx' | 'manual'`, `workoutType: 'easy' | 'tempo' | 'interval' | 'long_run' | 'race' | 'walk'`. **Tidak ada field `type` atau `label`** (yang ada `workoutType`, serta `note?: string` dan `sessionPatternOverride?: SessionPattern | null`).
  - Utama: `distanceKm: number`, `durationSec: number`, `avgPaceSecPerKm: number`, `avgHr: number | null`, `maxHr: number | null`, `avgCadence: number | null`, `elevationGain: number | null`, `rpe: number | null`, `trimp?: number | null`, `efficiencyFactor?: number | null`, `laps: LapSplit[]`.
  - Fase aktif/interval: `runSec?`, `walkSec?`, `runPaceSecPerKm?: number | null`, `walkCount?`, `runAvgCadence?: number | null`, `runAvgStepLengthM?: number | null`, `runAvgHr?: number | null`, `runEfficiencyFactor?: number | null`, `walkPaceSecPerKm?: number | null`, `walkAvgHr?: number | null`, `walkAvgCadence?: number | null`, `walkAvgStepLengthM?: number | null`, `intervalLaps?: IntervalLap[]`.
  - Tautan & status program: `linkedScheduleId?: string | null`, `isUnscheduled?: boolean`, `sessionPatternOverride?: SessionPattern | null`, `parserVersion?: number`.
- **`IntervalLap`** (`src/engine/types.ts`, baris `34–45`): `lap: number`, `stepType?: 'warmup' | 'run' | 'recover' | 'cooldown' | 'lap'`, `durationSec: number`, `distanceKm: number`, `paceSec: number | null`, `avgHr: number | null`, `maxHr?: number | null`, `avgCadence?: number | null`, `avgStepLengthM?: number | null`, `calories?: number | null`.
- **Tipe H2H** (`src/engine/analytics/progressionStats.ts`, baris `125–160`): `HeadToHeadMetricRow`, `HeadToHeadOption` (`{ id, date, dateLabel, distanceKm, title }`), `HeadToHeadSelection` (`{ latestId?, baselineId? }`), `HeadToHeadComparison` (`available`, `workoutTypeLabel`, `latestDateLabel`, `baselineDateLabel`, `daysBetween`, `latestTitle`, `baselineTitle`, `usedActivePhaseLatest`, `usedActivePhaseBaseline`, `rows`, `options?`, `latestId?`, `baselineId?`, `distanceWarning?`).

> Catatan: `HeadToHeadOption` dan `HeadToHeadComparison` belum membawa `rpe`, `isUnscheduled`, maupun flag/jumlah `intervalLaps` ke komponen tabel; keduanya hanya bisa dilihat jika menelusuri array `workouts` asli lewat `id`.

## 4. Struktur JSX, State, & Gaya Status yang Sudah Dipakai di Repo

### State lokal (`src/components/Analitik.tsx`, baris `213–239`)
- `compareOpen` (`boolean`, default `false`) — buka/tutup akordeon dengan transisi CSS grid `grid-rows-[1fr]` / `grid-rows-[0fr]`.
- `selectedLatestId` (`string | null`, default `null`) dan `selectedBaselineId` (`string | null`, default `null`).
- `headToHead` dihitung ulang lewat `useMemo` dengan memanggil `computeHeadToHeadComparison(workouts, now, plannedSessions, { latestId?, baselineId? })`.
- `compareOptions = headToHead.options ?? []` (maks. 20 sesi pola sama, terbaru dulu).

### Susunan JSX kartu (`src/components/Analitik.tsx`, baris `791–965`)
1. Tombol header akordeon (`bg-surface rounded-[16px] min-h-[48px]`) berisi judul `"Bandingkan sesi"` + rentang tanggal atau `"Belum tersedia"` + ikon `ChevronDown`/`ChevronRight`.
2. Panel isi (`#analitik-compare-panel`, `rounded-2xl bg-surface p-4 flex flex-col gap-3`):
   - **Dropdown pemilih sesi** (`grid grid-cols-2 gap-2.5`, hanya tampil bila `compareOptions.length >= 2`): `<select aria-label="Sesi terbaru">` dan `<select aria-label="Dibanding dengan">` (dengan opsi kosong `"Otomatis (2–4 mgg)"`, memfilter agar tidak memilih ID yang sama dengan `latest`). Saat `selectedLatestId === selectedBaselineId`, baseline otomatis di-reset ke `null`.
   - **Ringkasan teks** (`h2hSummary`, bila non-null).
   - **Catatan peringatan jarak** (`<p role="note">` dengan `border-amber-400/30 bg-amber-400/10 text-amber-200`, bila `headToHead.distanceWarning` ada).
   - **Tabel 4 kolom** (`border-collapse text-sm`): header `[workoutTypeLabel | baselineDateLabel | latestDateLabel | Selisih]`, baris dari `headToHead.rows` dengan pemisah `border-t border-white/[0.08]`, angka `font-mono tabular-nums`, string non-numerik `font-sans`.
   - **Posisi bawah tabel**: **kosong** (tidak ada footer, catatan metode aktif/seluruh sesi, tombol aksi, maupun lencana RPE/Lari Bebas di bawah `</table>`).
   - **Empty state**: paragraf `text-xs text-zinc-400` bila `!headToHead.available`.

### Konvensi warna & status yang sudah dipakai di repo (`Analitik.tsx` & `Riwayat.tsx`)
- **Selisih metrik tabel H2H (`Analitik.tsx`, baris `900–905`)**: `good` → `text-emerald-300`, `bad` → `text-rose-400`, `neutral` → `text-zinc-400`.
- **Highlight narasi (`highlightMeta`, `Analitik.tsx`, baris `157–187`)**: `good` → `text-emerald-300` (`TrendingUp`), campuran (`Sebagian membaik`) → `text-amber-300`, `watch` → `text-amber-400` (`AlertTriangle`), `next` → `text-sky-300` (`ArrowRight`).
- **Status ACWR (`Analitik.tsx`, baris `292–326`)**: `Risiko tinggi` → `text-rose-400`, `Waspada` → `text-amber-400`, `Ringan` → `text-sky-300`, `Aman` → `text-emerald-300`, `Belum cukup data` → `text-zinc-400`.
- **Badge peringatan & chip di repo**: peringatan amber memakai `rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-200` (sudah dipakai `distanceWarning`); chip tipe sesi di `Riwayat.tsx` memakai `rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-xs font-semibold text-zinc-200`, dan badge `Lari Bebas` memakai `rounded-md border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-xs font-semibold text-accent`.
