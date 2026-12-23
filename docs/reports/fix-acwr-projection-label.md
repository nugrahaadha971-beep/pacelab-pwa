# Laporan Perbaikan Label & Zona Proyeksi ACWR (Temuan Audit 1, 2, 5, 7)

## 1. File yang Diubah
- `src/engine/planner/sleepAdaptation.ts`
- `src/components/Beranda.tsx`
- `src/engine/recovery/readiness.ts`
- `.github/workflows/deploy.yml`
- `src/plans/sleepScheduleAdaptation.test.ts`
- `src/analytics/engineV2.test.ts`

*Tidak ada perubahan pada `src/db/database.ts`, rumus inti `src/engine/analytics/workloadV2.ts`, maupun `sessionPatternOverride`.*

## 2. Perubahan Label & Zona (Sebelum → Sesudah)

| Lokasi | Sebelum | Sesudah |
| --- | --- | --- |
| `projectAcwrForAdaptiveMode` (`sleepAdaptation.ts`) | Belum mengekspos titik evaluasi | Menambahkan field `evaluatedOn: 'target' \| 'end'` (`'target'` jika `input.targetSession` ada dan `targetOffset` dalam jendela simulasi, selain itu `'end'`). Perhitungan `sim`, `projectedAcwr`, dan `endZone` tidak diubah. |
| Label proyeksi (`Beranda.tsx`) | Selalu `"ACWR 7h"` | `"ACWR di hari sesi"` saat `evaluatedOn === 'target'`; `"ACWR 7 hari"` saat `evaluatedOn === 'end'`. |
| Sumber zona & pill (`Beranda.tsx`) | Menghitung ulang via `classifyAcwrWithFloor(acwrProjection7d.projectedAcwr, workloadV2.ewmaChronic)` | Membaca langsung `acwrProjection7d.endZone` dan `acwrProjection7d.endZoneLabel` (konsisten dengan `ewmaChronic` pada hari evaluasi proyeksi). Import `classifyAcwrWithFloor` yang tak terpakai dihapus. |
| `calcDailyReadinessV2` (`readiness.ts`) | Cabang `readinessScorePct < 60 \|\| shouldDowngrade` (`'Perlu Ringankan'`, `'bad'`) dievaluasi sebelum `todaySession?.kind === 'rest'` | Cabang `todaySession?.kind === 'rest'` dipindahkan ke urutan pertama → selalu `'Hari Istirahat'` (`tone: 'good'`), bahkan bila `readinessScorePct < 60`. |
| CI `test` job (`.github/workflows/deploy.yml`) | `npm ci` → `npm test` | `npm ci` → `npm run typecheck` → `npm test` |

## 3. Status Tes & Build
- `npm test`: **605 lulus / 0 gagal** (50 suite)
- `npm run typecheck`: **Lulus** (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`)
- `npm run build`: **Lulus** (Vite + PWA precache 34 entri)
- Tanpa risiko migrasi Dexie atau perubahan skema backup.
