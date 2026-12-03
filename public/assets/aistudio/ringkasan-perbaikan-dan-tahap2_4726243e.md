# Ringkasan: Perbaikan Sisa Tahap 1 dan Tahap 2

Berkas yang berubah ada di folder `tahap2/` (tanpa zip), dengan struktur path yang sama seperti proyek. Salin ke proyek Anda dan timpa berkas yang sama.

## 1. Status perbaikan tahap 1

| No | Item | Status | Catatan |
|---|---|---|---|
| 1 | Aplikasi memakai parser baru | Selesai | `parseFit`/`parseGpx` memakai pipeline baru. |
| 2 | Field lari/jalan, zona HR | Selesai | `analytics/activityAnalysis.ts` dan `toDraft`. |
| 3 | Validasi ambang elevasi | Sebagian | Ambang bisa diatur, default 3 m. Validasi di rute berbukit masih butuh data. |
| 4 | Normalisasi kadens GPX | Sebagian | Ada `cadenceUnit`, default tetap heuristik. Perlu cek Garmin Connect. |
| 5 | Nama perangkat FIT | Selesai | `garminProducts.ts`. |
| 6 | Filter noise GPS | Selesai dari sisi kode | Akurasi terhadap Garmin Connect belum dibandingkan. |
| 7 | Parser GPX berbasis regex | Sebagian | Sudah tahan variasi XML. Belum streaming untuk berkas > 10 MB. |
| 8 | Tes decoder FIT | Selesai | Big-endian, field developer, compressed timestamp, ukuran field tidak cocok. |
| 9 | Lap GPX | Selesai | Split per km dengan interpolasi. |
| 10 | Pemetaan sport FIT | Selesai | Sport dan sub-sport SDK, diuji. |
| 11 | `startedAtMs` | Selesai | `fitStartMs`. |
| 12 | Type-check berkas tes | Sebagian | `tsconfig.test.json` ada, belum dijalankan di mesin ini. |
| 13 | Peta interaktif | Belum | Tahap 3. |

**Perbaikan baru pada tahap ini:** `toDraft` sekarang menolak aktivitas tanpa jarak atau waktu bergerak. Sebelumnya pace bisa menjadi `Infinity` bila jalur baru memanggilnya langsung.

## 2. Tahap 2: mesin analisis (`src/analytics/activityInsights.ts`)

Fungsi utama: `buildActivityInsights(activity)`. Hasilnya berisi split per km, pacing, drift HR, deteksi interval, kadens, data grafik, dan kalimat ringkasan dalam Bahasa Indonesia.

**Metode:**
- **GAP (Grade Adjusted Pace)** memakai polinom biaya energi Minetti (2002). Datar = 3,6 J/kg/m. GAP = pace × 3,6 / Cr(kemiringan). Kemiringan dibatasi ±45%.
- **Pacing** membandingkan paruh pertama dan kedua dengan GAP. Label: negatif (paruh kedua ≥ 2% lebih cepat), stabil, atau melambat (≥ 3% lebih lambat).
- **Drift HR (decoupling)** membandingkan EF = kecepatan / HR antara paruh waktu bergerak. Label: baik < 5%, sedang 5–10%, tinggi > 10%. Membutuhkan minimal 10 menit data kerja dengan HR.
- **Deteksi interval** memakai kecepatan yang dihaluskan, histeresis, dan syarat minimal 3 pengulangan dengan bout kerja ≥ 20 detik dan istirahat ≥ 15 detik.
- **Basis analisis:** bila pola kerja-istirahat terdeteksi, pacing, drift HR, dan kadens dihitung dari bagian kerja saja. Split dan total tetap memakai seluruh data.
- **Jeda:** selang waktu lebih dari 30 detik tidak dihitung sebagai waktu bergerak.

**Temuan dari berkas Anda:**
- **FIT (2,19 km):** pola kerja-istirahat terdeteksi, 8 kali, median bout kerja 61 detik. Drift HR tidak bisa dinilai karena bagian kerja hanya sekitar 8 menit.
- **GPX (5,44 km):** strategi negatif (paruh kedua 9,4% lebih cepat dengan GAP). Drift HR baik, bahkan EF membaik 5,7% di paruh kedua. Pola 16 kali bout sekitar 1 menit juga terdeteksi.

Pola interval di GPX sempat salah dibaca sebagai noise. Diagnosis menunjukkan pola itu nyata (bout berulang sekitar 60 detik). Karena itu kalimat ringkasan menyebutnya sebagai "pola berulang yang bisa lari-jalan atau interval", bukan klaim pasti.

## 3. Impor dan tampilan

- `src/parsers/analyzeImport.ts`: `analyzeFitImport(buf)` dan `analyzeGpxImport(xml)` mengembalikan `{ draft, insights }`. Draft yang disimpan tidak berubah, jadi skema database tidak terpengaruh.
- `src/components/ActivityInsightsCard.tsx`: kartu ringkasan dengan badge, kalimat ringkasan, grafik pace dan GAP, grafik HR, dan tabel split. Memakai `recharts` yang sudah ada di proyek.

**Yang belum diverifikasi:** `ActivityInsightsCard.tsx` belum dikompilasi. Lingkungan saya tidak punya `@types/react` dan tidak bisa memasang dependensi. Jalankan `npm run typecheck` dan `npm run dev` di mesin Anda.

## 4. Hasil pengujian

- `npm test` di lingkungan ini: 294 dari 295 lulus.
- Satu kegagalan: `src/db/database.test.ts` karena paket `dexie` belum terpasang di lingkungan saya. Ini bukan bug kode. Jalankan `npm install` lalu `npm test` di mesin Anda.
- Tes baru untuk tahap 2: 23 kasus di `activityInsights.test.ts`, mencakup GAP, split, pacing, decoupling, interval, ringkasan, jeda, dan dua berkas nyata.
- Modul produksi lolos `tsc --strict`.

## 5. Cara mengintegrasikan ke alur impor

```ts
// di QuickLog.tsx atau komponen impor
import { analyzeGpxImport } from '../parsers/analyzeImport';
import ActivityInsightsCard from './ActivityInsightsCard';

const { draft, insights } = analyzeGpxImport(xmlText, profileMaxHr);
// simpan draft seperti biasa, tampilkan <ActivityInsightsCard insights={insights} />
```

Untuk FIT gunakan `analyzeFitImport(buffer, profileMaxHr)`.

## 6. Yang masih perlu Anda kerjakan

1. Pasang dependensi, lalu jalankan `npm test` dan `npm run typecheck`.
2. Hubungkan `analyzeImport` ke `QuickLog.tsx` dan tampilkan kartu ringkasan (langkah di atas).
3. Item 3: kumpulkan GPX dari rute berbukit untuk menguji ambang elevasi.
4. Item 4: bandingkan satu aktivitas di Garmin Connect untuk memastikan kadens.
5. Item 6: bandingkan jarak dengan Garmin Connect (target selisih di bawah 1%).
6. Tahap 3: peta interaktif, setelah impor dan kartu ringkasan stabil.

## 7. Keterbatasan yang perlu diketahui

- Deteksi interval berbasis kecepatan. Lari di jalan dengan lampu lalu lintas bisa menghasilkan pola serupa. Kalimat ringkasan sudah dibuat hati-hati untuk kasus ini.
- GAP memakai tanjakan yang dihaluskan dari elevasi GPS. Ketelitian elevasi GPS terbatas, jadi GAP lebih andal pada rute dengan tanjakan panjang dibanding tanjakan pendek.
- Ambang drift (5% dan 10%) adalah konvensi umum, bukan hasil kalibrasi pada data pengguna.
