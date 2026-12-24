# Perbaikan Error TypeScript Strict di `src/plans/sleepScheduleAdaptation.test.ts`

**Tanggal:** 23 Desember 2026  
**Penyebab Kegagalan CI (`build-apk.yml`):** Perintah `npm run typecheck` memeriksa `tsconfig.test.json` (dengan `strict: true` / `strictNullChecks: true`), sehingga muncul **11 error** strict null/undefined di `src/plans/sleepScheduleAdaptation.test.ts` (termasuk baris `3417` selain 10 lokasi yang disebutkan).  
**Pendekatan:** Narrowing eksplisit memakai `node:assert/strict` (`assert.ok(...)`) sesuai konvensi test file ini, tanpa mengubah `tsconfig.json`/`tsconfig.test.json` dan tanpa fallback dummy (`?? ''` / `?? 0`).

---

## 1. Ringkasan Perbaikan (`src/plans/sleepScheduleAdaptation.test.ts`)

| Lokasi (Awal) | Error TypeScript | Perbaikan |
| --- | --- | --- |
| Baris `180` (`warmup.durationValue`) | `TS18048`: possibly `undefined` | `assert.ok(warmup && warmup.type === 'step'); assert.ok(warmup.durationValue !== undefined, ...);` sebelum perbandingan `>= 300`. |
| Baris `3083`, `3084` (`sumBlocksSec`) | `TS2532`: Object possibly `undefined` | Cek `durationType !== 'time'`, lalu `assert.ok(b.durationValue !== undefined, ...)` dan `assert.ok(st.durationValue !== undefined, ...)` sebelum penjumlahan. |
| Baris `3093` (`sumWarmCoolSec`) | `TS18048`: possibly `undefined` | `assert.ok(b.durationValue !== undefined, ...)` sebelum penjumlahan `acc + b.durationValue`. |
| Baris `3295` (`wu.durationValue`) | `TS18048`: possibly `undefined` | `assert.ok(wu && wu.type === 'step'); assert.ok(wu.durationValue !== undefined, ...);` sebelum perbandingan `>= 300`. |
| Baris `3390`, `3391`, `3403`, `3404`, `3416`, `3417` (`*.reason`) | `TS2345`: `string \| null` tidak cocok dengan `string` | Menambahkan `assert.ok(<result>.reason !== null, ...)` sebelum setiap grup `assert.match(...)` pada `lightWithShortSleep`, `normalOverrideWithShortSleep`, dan `restWithShortSleep`. |

---

## 2. Daftar File yang Diubah / Dibuat

- `src/plans/sleepScheduleAdaptation.test.ts` (diubah)
- `docs/reports/fix-sleep-adaptation-ts-errors.md` (dibuat)

---

## 3. Hasil Verifikasi

- `npx tsc --noEmit`: **PASS** (0 error)
- `npx tsc -p tsconfig.test.json --noEmit`: **PASS** (0 error)
- `npm test`: **PASS** — **617 / 617 lulus**, **51 suite**, 0 gagal
- `npm run build`: **PASS** — Vite production build & PWA v0.20.5 (`dist/sw.js`) berhasil dibuat
- `compile_applet` & `lint_applet`: dijalankan paralel di akhir turn
