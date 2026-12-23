# Laporan Cleanup Ringan (`laju-pwa`)

**Tanggal:** 22 Desember 2026  
**Baseline:** `docs/reports/refactor-fase-5-6-report.md` (**577 lulus / 0 gagal**, 47 suite; `index-DdC91_M2.js` **2.318,92 kB** / gzip **579,88 kB**; PWA precache **30 entri / 3.906,36 KiB**)  
**Hasil akhir:** **562 lulus / 0 gagal** (47 suite), `typecheck` 0 error, `build` sukses (2.309 modul, 10,63 dtk; chunk utama `index-Diq98CuL.js` **1.413,76 kB** / gzip **319,34 kB**; PWA precache **34 entri / 3.892,55 KiB**)

---

## 1. Perubahan `.gitignore` & Status `git ls-files dev-dist`

- `.gitignore` (baris 1–10 sebelumnya belum memuat `dev-dist/`) diperbarui dengan menambahkan 1 entri `dev-dist/` pada baris 11 (tanpa duplikat dan tanpa menyentuh `docs/reports/` atau `docs/internal/`).
- Hasil `git ls-files dev-dist`:
  ```text
  fatal: not a git repository (or any of the parent directories): .git
  ```
  Repositori `.git` tidak tersedia di lingkungan container ini sehingga status tracking tidak dapat diverifikasi secara otomatis — jika di GitHub/local repo `dev-dist/` masih ter-track, jalankan `git rm -r --cached dev-dist` secara manual di perangkat Anda.

---

## 2. Penghapusan `coachEngine.ts` & `coach.test.ts`

### Hasil `grep -rn "coachEngine\|coachAdvice" src/` (Sebelum)
Hanya merujuk 2 file target (tanpa pemanggil di UI, `src/engine/`, maupun tes lain):
- `src/analytics/coachEngine.ts:31` (`export function coachAdvice(...)`)
- `src/analytics/coach.test.ts:5,32,37,43,47,57,61,65,73,74,81,87,88,89,90`

### Aksi & Catatan Tes
- Menghapus `src/analytics/coachEngine.ts` dan `src/analytics/coach.test.ts`.
- `coach.test.ts` berisi **15 `test()` tingkat atas** (0 `describe` suite): **10 tes** untuk `coachAdvice` dan **5 tes** untuk `vdot`, `velocityFor`, `ZONE_FRACTION`, dan `cardiacDrift` (sehingga jumlah tes berkurang tepat 15 dari 577 → 562, jumlah suite tetap 47).

### Hasil `grep -rn "coachEngine\|coachAdvice" src/` (Sesudah)
**0 referensi tersisa.**

---

## 3. Konfigurasi `manualChunks` di `vite.config.ts` & Dampak Precache PWA

Berdasarkan dependency aktual di `package.json` (`react`, `react-dom`, `dexie`, `lucide-react`, `recharts`) — tanpa memecah internal `src/engine/` dan tanpa `lazy import` di `src/components/`:

```ts
build: {
  rollupOptions: {
    output: {
      manualChunks(id) {
        if (!id.includes('node_modules')) return;
        if (/\/node_modules\/(react|react-dom)\//.test(id)) {
          return 'vendor-react';
        }
        if (id.includes('/node_modules/dexie/')) {
          return 'vendor-dexie';
        }
        if (id.includes('/node_modules/lucide-react/')) {
          return 'vendor-icons';
        }
        if (id.includes('/node_modules/recharts/')) {
          return 'vendor-charts';
        }
      },
    },
  },
},
```

### Dampak pada `vite-plugin-pwa` / Workbox
- `workbox.globPatterns` sudah mencakup `**/*.{js,css,html,png,svg,json,webmanifest,woff2}` (`maximumFileSizeToCacheInBytes: 4 * 1024 * 1024`, `cleanupOutdatedCaches: true`).
- Verifikasi langsung pada `dist/sw.js` memastikan **seluruh chunk `.js` hasil pemecahan tercakup di precache**:
  - `vendor-icons` → `PRECACHED`
  - `vendor-dexie` → `PRECACHED`
  - `vendor-react` → `PRECACHED`
  - `vendor-charts` → `PRECACHED`
  - `index-Diq98CuL` → `PRECACHED`
- Tidak ada warning *circular chunk* dari Rollup.

---

## 4. Perbandingan Ukuran Bundle & Status Verifikasi

### Perbandingan Bundle Utama & Chunk JS
| Chunk | Sebelum (`kB` / gzip) | Sesudah (`kB` / gzip) | Keterangan |
| --- | --- | --- | --- |
| `index-*.js` (kode aplikasi) | **2.318,92 kB** / 579,88 kB | **1.413,76 kB** / 319,34 kB | **-905,16 kB (-39,0%)** / gzip **-260,54 kB (-44,9%)** |
| `vendor-charts-*.js` | — | 434,21 kB / 117,66 kB | `< 500 kB` (Recharts) |
| `vendor-react-*.js` | — | 327,34 kB / 99,40 kB | `< 500 kB` (React & ReactDOM) |
| `vendor-dexie-*.js` | — | 99,62 kB / 32,58 kB | `< 500 kB` (Dexie) |
| `vendor-icons-*.js` | — | 29,10 kB / 5,74 kB | `< 500 kB` (Lucide Icons) |
| `web-*.js` (Capacitor) | 8,62 kB / 2,94 kB | 8,76 kB / 3,01 kB | Dinamis |
| `workbox-window.prod.es5-*.js` | 5,71 kB / 2,34 kB | 5,71 kB / 2,34 kB | PWA helper |
| `backupNative-*.js` | 0,62 kB / 0,40 kB | 0,76 kB / 0,47 kB | Dinamis |
| `web-*.js` (plugin kecil) | 0,36 kB / 0,25 kB | 0,50 kB / 0,32 kB | Dinamis |

- **Total PWA precache:** **30 entri / 3.906,36 KiB** → **34 entri / 3.892,55 KiB** (+4 entri chunk vendor, -13,81 KiB).
- **Warning Vite > 500 kB:** **Masih ada 1 chunk** (`dist/assets/index-Diq98CuL.js` **1.413,76 kB** / gzip 319,34 kB) karena seluruh kode aplikasi dan komponen masih tergabung dalam 1 entry chunk (tidak menggunakan *lazy import* di `src/components/` sesuai batasan turn ini).

### Status Verifikasi
- `npm run typecheck`: **PASS (0 error)**
- `node --experimental-strip-types --test "src/**/*.test.ts"`: **562 lulus / 0 gagal** (47 suite, 8.957,86 ms; berkurang tepat 15 tes dari `coach.test.ts`)
- `npm run build`: **PASS** (2.309 modul, 10,63 dtk; 0 circular chunk warning)
- Tidak ada file di luar cakupan (`src/engine/`, `src/components/`, `src/hooks/`, `src/db/`, 51 shim, `README.md`, `.github/`, `docs/internal/`) yang diubah.
