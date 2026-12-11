# Daftar Bug dan Solusi: PACELAB (Analisis Aktivitas, Tahap 2)

Dokumen ini berdasarkan kode di `pacelab-pwa-dec-3-2026-11-28-08-am.zip`, khususnya `src/analytics/activityInsights.ts` dan `src/components/ActivityInsightsCard.tsx`. Setiap bug dicantumkan dengan bukti, dampak, dan solusi.

Ringkasan prioritas:

| No | Prioritas | Bug | Status |
|---|---|---|---|
| 1 | Tinggi | Ambang kerja absolut (1,85 m/s) membuat interval FIT tidak terdeteksi | Terkonfirmasi |
| 2 | Tinggi | Drift HR dan pacing memakai seluruh waktu bergerak saat interval tidak terdeteksi | Terkonfirmasi |
| 3 | Sedang | Teks ringkasan terlalu pasti (menyebut hidrasi, panas) tanpa melihat keyakinan data | Terkonfirmasi |
| 4 | Sedang | Dokumen ringkasan lama masih menjelaskan API yang sudah diganti | Terkonfirmasi |
| 5 | Sedang | Kartu UI belum pernah dikompilasi (tipe React tidak tersedia di lingkungan pengujian) | Belum diverifikasi |
| 6 | Rendah | Tes database gagal tanpa paket `dexie` | Lingkungan, bukan kode |
| 7 | Rendah | Pace rata-rata di draft dan insights bisa berbeda karena basis yang berbeda | Perlu keputusan |
| 8 | Terbuka | Item tahap 1 yang masih menunggu data nyata (ambang elevasi, kadens GPX, jarak GPS) | Menunggu data |

---

## Bug 1: Ambang kerja absolut membuat interval FIT tidak terdeteksi

**Lokasi:** `activityInsights.ts`, fungsi `detectIntervals`, baris sekitar 355–359.

```ts
let workEnter = Math.max(1.85, anchor + spread * 0.08);
let workExit = Math.max(1.45, anchor - spread * 0.08);
```

**Bukti.** Pada berkas FIT nyata (2,19 km), distribusi kecepatan bergerak adalah p10 = 1,23, p50 = 1,63, p90 = 1,84 m/s. Sebanyak **90,8%** sampel berada di bawah 1,85 m/s. Karena lantai 1,85 m/s, hampir tidak ada bout kerja yang lolos, dan interval tidak terdeteksi (`detected: false`). Padahal pemisahan dua klaster kecepatan (Otsu) sebenarnya menemukan pola yang jelas: rasio pace lebih dari 1,22.

**Dampak.** Pelari yang berlari dengan kecepatan rendah atau pola lari-jalan tidak pernah dikenali. Ini menyebabkan bug 2.

**Solusi.** Hapus lantai absolut dan gunakan ambang relatif terhadap dua klaster yang ditemukan:

```ts
// ganti dua baris di atas dengan ambang relatif terhadap klaster
const workEnter = anchor + spread * 0.08;
const workExit = anchor - spread * 0.08;
```

Jika ada kekhawatiran false positive pada lari stabil, tambahkan syarat terpisah: rasio `bestMuHigh / bestMuLow ≥ 1,22` (sudah ada) dan jumlah pengulangan minimal 3 (sudah ada). Jangan mengandalkan kecepatan absolut.

**Tes yang perlu ditambahkan:**
- Interval lambat: 10 bout kerja 60 dtk @ 1,9 m/s selang-seling istirahat 60 dtk @ 1,2 m/s harus terdeteksi.
- Lari stabil 1,6 m/s selama 30 menit tidak boleh terdeteksi.
- Berkas FIT nyata harus mendeteksi minimal 5 pengulangan. Setelah perbaikan, ini wajib lolos.

---

## Bug 2: Drift HR dan pacing memakai seluruh waktu bergerak saat interval tidak terdeteksi

**Lokasi:** `activityInsights.ts`, baris 931:

```ts
const analysisBasis: AnalysisBasis = intervals.detected ? 'work_only' : 'all_moving';
```

**Bukti.** Pada FIT nyata, hasil saat ini: drift HR 15,7% (tinggi), pace melambat 12,2%, basis `all_moving`. Padahal dari analisis sebelumnya, ada pola jalan berulang di sela-sela lari. Jeda jalan menurunkan kecepatan rata-rata dan menaikkan HR rata-rata di paruh kedua, sehingga angka drift menjadi artefak, bukan kelelahan.

**Dampak.** Kalimat ringkasan "Drift HR tinggi… perhatikan hidrasi, panas" bisa menjadi false alarm bagi pengguna.

**Solusi.** Ada dua lapis perbaikan:

1. **Perbaiki deteksi** (lihat bug 1). Setelah itu FIT akan memakai basis `work_only`.
2. **Jangan memberi label pasti saat basis tidak jelas.** Tambahkan status `uncertain` ke drift dan pacing ketika:
   - distribusi kecepatan bimodal (rasio p75/p25 ≥ 1,25) tetapi interval tidak terdeteksi, atau
   - ada bout jalan (kecepatan < 0,6× median) yang cukup panjang.

```ts
type HrDriftStatus = 'good' | 'moderate' | 'high' | 'uncertain' | 'insufficient';
// jika basis 'all_moving' dan distribusi bimodal, kembalikan 'uncertain'
// dengan teks: "Data mencampur lari dan jalan; drift tidak dapat dinilai andal."
```

Atau, sebagai alternatif, hitung drift hanya dari langkah dengan kecepatan ≥ 0,8× median kecepatan bergerak, untuk menyingkirkan jeda jalan.

**Tes yang perlu ditambahkan:** lari stabil dengan HR naik pelan harus menghasilkan `moderate` atau `high` yang konsisten. Lari yang diselingi jalan 60 dtk harus menghasilkan `uncertain` atau basis `work_only`, tidak boleh `high`.

---

## Bug 3: Teks ringkasan terlalu pasti

**Lokasi:** `activityInsights.ts`, fungsi `buildBadgesAndSummary`, dan `ActivityInsightsCard.tsx`.

**Bukti.** Ringkasan FIT menyebut "Drift HR tinggi (15,7% > 10%): perhatikan hidrasi, panas, atau intensitas awal". Kalimat ini memberi penyebab yang tidak bisa dilihat dari data sensor.

**Dampak.** Pengguna bisa mengambil keputusan kesehatan atau latihan dari kesimpulan yang tidak didukung data.

**Solusi.**
- Hapus daftar penyebab (hidrasi, panas) dari kalimat. Cukup tulis: "Drift HR tinggi (15,7%). Bisa karena kelelahan, panas, atau hidrasi. Perhatikan konteks sesi."
- Jika status `uncertain` (lihat bug 2), kalimat harus menyebut keterbatasan data, bukan label drift.
- Untuk setiap badge, tampilkan tingkat keyakinan kecil (misalnya "data kerja 8 menit") agar pengguna tahu seberapa kuat klaimnya.

---

## Bug 4: Dokumen ringkasan lama tidak sesuai API baru

**Lokasi:** `/mnt/user-data/outputs/ringkasan-perbaikan-dan-tahap2.md`

**Bukti.** Dokumen menjelaskan `chart`, `sentences`, dan `paceSec`. API yang sekarang memakai `chartSeries`, `avgPaceSecPerKm`, `summary`, `badges`, dan `hrDrift`.

**Solusi.** Hapus dokumen lama atau perbarui bagian API-nya. Untuk pengembangan berikutnya, sebaiknya dokumentasi API ditulis langsung di atas interface `ActivityInsights` di kode, supaya tidak tertinggal.

---

## Bug 5: Kartu UI belum pernah dikompilasi

**Lokasi:** `src/components/ActivityInsightsCard.tsx`

**Bukti.** Lingkungan pengujian tidak memiliki `@types/react` dan `recharts`, sehingga `tsc` tidak bisa memeriksa file `.tsx`. Pemeriksaan yang saya lakukan terbatas pada kecocokan nama field dengan interface engine.

**Solusi.**
- Jalankan `npm run typecheck` dan `npm run build` di mesin dengan `node_modules`.
- Tambahkan tes render sederhana (misalnya dengan `@testing-library/react`) untuk memastikan kartu tidak crash saat `chartSeries` kosong, `splits` kosong, atau `hrDrift.status === 'insufficient'`.
- Pastikan kartu menangani nilai `null` untuk `avgGapSecPerKm`, `avgHr`, dan `deviceName`.

---

## Bug 6: Tes database gagal tanpa paket `dexie`

**Lokasi:** `src/db/database.test.ts`

**Bukti.** Di lingkungan tanpa `node_modules`, tes ini gagal karena modul `dexie` tidak ditemukan. Hasil: 294 dari 295 lulus.

**Solusi.** Jalankan `npm install` sebelum `npm test`. Jika tes harus tetap bisa berjalan tanpa dependensi, pindahkan tes database ke bagian yang membutuhkan `npm install`, atau tandai dengan `skip` bila paket tidak tersedia.

---

## Bug 7: Pace rata-rata bisa berbeda antara draft dan insights

**Lokasi:** `toDraft.ts` memakai `activity.movingSec`. `buildActivityInsights` memakai `basis` (kerja saja bila interval terdeteksi) untuk pacing, tetapi `avgPaceSecPerKm` tetap memakai seluruh waktu bergerak.

**Bukti.** Pada FIT, draft menyimpan pace 633 dtk/km (seluruh waktu), sedangkan pace kerja bisa jauh lebih cepat.

**Dampak.** Data yang tersimpan dan ringkasan yang ditampilkan bisa tampak tidak konsisten.

**Solusi.** Ini perlu keputusan produk. Pilihan yang disarankan: draft dan riwayat tetap memakai seluruh waktu bergerak (ini yang paling umum di perangkat), sedangkan kartu analisis menampilkan dua angka dengan label jelas: "Pace keseluruhan" dan "Pace kerja".

---

## Bug 8: Item tahap 1 yang masih menunggu data nyata

Ini bukan bug kode, tetapi belum bisa diselesaikan tanpa data uji:

- **Ambang elevasi 3 m:** perlu GPX dari rute berbukit untuk dibandingkan dengan Garmin Connect.
- **Kadens GPX:** perlu satu aktivitas dari Garmin Connect untuk memastikan satuannya (spm atau per kaki).
- **Akurasi jarak GPS:** target selisih di bawah 1% terhadap Garmin Connect.
- **Tahap 3 (peta):** belum dimulai.

---

## Urutan pengerjaan yang disarankan

1. Perbaiki bug 1 dan tambahkan tesnya. Ini akan memperbaiki FIT secara langsung.
2. Terapkan bug 2 (status `uncertain`) sebagai pengaman.
3. Perbaiki bug 3 sebelum kartu ditampilkan ke pengguna.
4. Jalankan `npm install`, lalu verifikasi bug 5 dan 6.
5. Putuskan bug 7 bersama tim produk.
6. Kumpulkan data untuk bug 8.
