# Rincian Perbaikan Tahap 1: Parser FIT dan GPX

Dokumen ini mencatat hal yang masih perlu diperbaiki setelah tahap 1, beserta solusinya. Urutannya dari prioritas tertinggi.

Konteks: parser baru ada di `src/parsers/core/` (`fitDecoder.ts`, `fitActivity.ts`, `gpxActivity.ts`, `activityModel.ts`, `activityParsers.test.ts`). Aplikasi masih memakai parser lama (`src/parsers/fitParser.ts`, `src/parsers/gpxParser.ts`) melalui `QuickLog.tsx`.

---

## Ringkasan prioritas

| No | Prioritas | Masalah | Status |
|---|---|---|---|
| 1 | Tinggi | Aplikasi belum memakai parser baru; bug lama masih aktif | Belum diperbaiki |
| 2 | Tinggi | Parser baru belum menghasilkan `runSec`, `walkSec`, `walkCount`, `splitRatio`, `hrZonePct` | Belum diperbaiki |
| 3 | Tinggi | Ambang elevasi 3 m belum divalidasi dengan rute berbukit | Perlu data uji |
| 4 | Sedang | Heuristik normalisasi kadens GPX belum diverifikasi | Perlu konfirmasi |
| 5 | Sedang | Nama perangkat FIT menampilkan ID produsen (`1 4432`) | Belum diperbaiki |
| 6 | Sedang | Jarak GPX menjumlahkan noise GPS saat berhenti | Belum diperbaiki |
| 7 | Sedang | Parser GPX berbasis regex, rapuh terhadap variasi XML | Belum diperbaiki |
| 8 | Sedang | Cakupan tes decoder FIT belum mencakup field developer, big-endian, dan compressed timestamp | Belum diperbaiki |
| 9 | Rendah | Lap untuk GPX kosong | Belum diperbaiki |
| 10 | Rendah | Pemetaan sport FIT hanya empat jenis | Belum diperbaiki |
| 11 | Rendah | Kode `startedAtMs` di `fitActivity.ts` sulit dibaca | Belum diperbaiki |
| 12 | Rendah | Berkas tes tidak diperiksa tipenya | Belum diperbaiki |
| 13 | Tinggi (nanti) | Peta interaktif belum dibangun | Tahap 3 |

---

## 1. Aplikasi belum memakai parser baru (Tinggi)

**Masalah.** `QuickLog.tsx` masih memanggil `parseFit` dan `parseGpx` dari parser lama. Akibatnya bug yang sudah ditemukan sebelumnya masih aktif di aplikasi: durasi FIT memakai waktu elapsed, elevasi GPX terlalu besar, dan jarak GPX ikut menghitung lompatan antar-segmen.

**Solusi.** Setelah item 2 selesai, ganti isi `parseFit` dan `parseGpx` agar memanggil pipeline baru, lalu konversi hasilnya ke bentuk `Draft` yang dipakai aplikasi:

```ts
// src/parsers/fitParser.ts
import { fitToActivity } from './core/fitActivity.ts';
import { toDraft } from './core/toDraft.ts';
export function parseFit(buf: ArrayBuffer): Draft {
  return toDraft(fitToActivity(buf));
}
```

Jangan hapus parser lama dulu. Simpan sebagai fallback sampai tes aplikasi lulus.

**Verifikasi.** Jalankan `npm test`. Tes lama `fitParser.test.ts` dan `gpxParser.test.ts` mungkin gagal karena perilaku elevasi dan durasi memang berubah. Setiap kegagalan harus diperiksa satu per satu dan diubah hanya jika perubahan itu benar.

---

## 2. Field analisis lari/jalan dan zona HR belum tersedia (Tinggi)

**Masalah.** `SessionAnalysisTab.tsx` (baris 212 sampai 334) dan `hrZoneDistribution.ts` memakai `runSec`, `walkSec`, `walkCount`, `splitRatio`, dan `hrZonePct`. Model `Activity` belum memiliki field tersebut, sehingga tab Analisis akan kosong atau salah tampil setelah item 1.

**Solusi.** Buat modul `src/analytics/activityAnalysis.ts` yang menghitung:

- **Lari dan jalan:** klasifikasi titik sebagai lari bila kecepatan ≥ 1,8 m/s atau kadens ≥ 145 spm, sama dengan logika lama di `gpxParser.ts`. Hasilnya `runSec`, `walkSec`, dan `walkCount` (jumlah jeda jalan lebih dari 10 detik setelah lari).
- **Zona HR:** distribusi waktu per zona 60/70/80/90% HR maks, dihitung hanya dari waktu bergerak. Gunakan `refMaxHr` yang sama dengan logika lama: `max(profileMaxHr, hrMaks)`.
- **Split strategi:** rasio pace paruh kedua terhadap paruh pertama, berdasarkan jarak, bukan waktu.
- **Konversi ke Draft:** fungsi `toDraft(activity)` mengisi semua field di atas.

**Verifikasi.** Tambahkan tes yang membandingkan hasil `toDraft` dengan hasil `analyzeGpxPoints` lama untuk berkas GPX yang sama. Selisih yang diizinkan hanya pada elevasi dan kadens, karena keduanya memang diperbaiki.

---

## 3. Ambang elevasi 3 m belum divalidasi (Tinggi)

**Masalah.** `ELE_THRESHOLD_M = 3` di `gpxActivity.ts` dipilih dari satu berkas datar (Pontianak). Di daerah berbukit, tanjakan bertahap yang kurang dari 3 m per siklus bisa tidak terhitung sama sekali, sehingga elevasi naik justru kurang dari yang sebenarnya.

**Solusi.**
1. Kumpulkan minimal lima berkas GPX dari rute berbukit dan satu rute datar lain.
2. Bandingkan elevasi naik yang dihitung dengan ambang 1 m, 2 m, 3 m, dan 5 m.
3. Bandingkan juga dengan nilai dari perangkat (`total_ascent` di FIT, atau Garmin Connect untuk GPX).
4. Pilih ambang yang paling dekat untuk rute berbukit dan tetap menekan noise di rute datar.
5. Jadikan ambang sebagai parameter, bukan konstanta tetap, dan dokumentasikan di kode.

Jika tidak ada data berbukit, tulis di dokumentasi bahwa nilai 3 m belum tervalidasi untuk rute berbukit.

---

## 4. Heuristik normalisasi kadens GPX belum dikonfirmasi (Sedang)

**Masalah.** `gpxActivity.ts` menganggap kadens GPX per kaki bila median kadens saat bergerak ≥ 1,5 m/s di bawah 120, lalu mengalikannya dengan 2. Ini heuristik. Berkas Anda menghasilkan hasil yang masuk akal (152 spm), tetapi belum ada konfirmasi bahwa Garmin Connect memang menyimpan kadens GPX per kaki.

**Solusi.**
1. Cek satu aktivitas di Garmin Connect yang sama, lalu bandingkan kadens rata-ratanya dengan 152 spm dari GPX.
2. Jika angkanya sama dengan spm total, hapus pengalian dua dan ganti dengan `cadenceUnit: 'spm'` dari metadata.
3. Jika angkanya setengahnya, pertahankan heuristik dan catat sumbernya.

---

## 5. Nama perangkat FIT menampilkan ID produsen (Sedang)

**Masalah.** Pada berkas sampel, `deviceName` menjadi `1 4432`. Itu angka `manufacturer` (1 = Garmin) dan `product` (4432), bukan nama perangkat. Hasilnya tidak bisa dibaca pengguna.

**Solusi.** Tambahkan tabel pemetaan produsen dan produk untuk perangkat Garmin yang umum, misalnya `4432` menjadi nama model yang sesuai. Jika produk tidak dikenal, tampilkan `Garmin (produk 4432)` agar tetap informatif. Simpan tabel di `src/parsers/core/garminProducts.ts`.

---

## 6. Jarak GPX ikut menghitung noise GPS saat berhenti (Sedang)

**Masalah.** `gpxToActivity` menjumlahkan jarak haversine antar semua titik. Saat berhenti di lampu merah atau menunggu, GPS bergeser beberapa meter dan jarak terus bertambah. Pada berkas Anda, jarak 5.450 m mungkin sedikit terlalu besar.

**Solusi.** Terapkan filter sederhana:
- Abaikan langkah jarak jika kecepatan implisit < 0,5 m/s dan jarak per langkah < 2 m.
- Abaikan langkah jika kecepatan implisit > 9 m/s (lonjakan GPS).

Bandingkan total jarak sebelum dan sesudah filter dengan jarak dari Garmin Connect untuk berkas yang sama. Targetnya selisih di bawah 1%.

---

## 7. Parser GPX berbasis regex (Sedang)

**Masalah.** `gpxActivity.ts` memakai regex untuk membaca `<trkpt>`. Regex gagal bila:
- atribut `lat` dan `lon` muncul dalam urutan berbeda pada variasi tertentu (sudah ditangani sebagian, tetapi tidak semua);
- tag memakai CDATA atau entitas XML seperti `&amp;`;
- ada komentar XML di dalam `trkpt`;
- ukuran berkas sangat besar (lebih dari 10 MB), karena regex membaca seluruh string sekaligus.

**Solusi.**
- Untuk berkas biasa dari Garmin, Strava, dan Coros, regex sudah cukup. Tambahkan tes untuk urutan atribut terbalik, komentar, dan CDATA.
- Untuk berkas besar, gunakan parser streaming yang tidak bergantung DOM, misalnya `sax-js` atau tokenizer kecil sendiri. Tambahkan dependensi hanya bila benar-benar diperlukan, karena lingkungan build tidak punya jaringan saat ini.
- Jika aplikasi berjalan di browser, `DOMParser` juga bisa dipakai, tetapi perlu disediakan fallback di Node untuk tes.

---

## 8. Cakupan tes decoder FIT belum lengkap (Sedang)

**Masalah.** Tes saat ini mencakup FIT sintetis dengan field standar, nilai invalid, dan dua berkas nyata. Yang belum diuji:
- field developer (`fieldDescription`, nama dan skala dari aplikasi pihak ketiga);
- arsitektur big-endian (`arch = 1`);
- compressed timestamp header, termasuk saat detik melewati batas 32;
- beberapa definisi pesan dengan local type berbeda dalam satu berkas;
- data dengan field size yang tidak cocok dengan base type.

**Solusi.** Tambahkan tes sintetis untuk masing-masing kasus di `activityParsers.test.ts`. Untuk compressed timestamp, susun pesan dengan offset 0 sampai 31 dan verifikasi urutan waktu naik meskipun melewati kelipatan 32.

---

## 9. Lap GPX kosong (Rendah)

**Masalah.** `gpxToActivity` mengembalikan `laps: []`. Parser lama menghasilkan split per kilometer untuk GPX, dan UI mungkin memakainya.

**Solusi.** Hitung split per kilometer dari titik GPS dengan interpolasi waktu di setiap batas kilometer. Isi `LapSummary` atau gunakan `LapSplit` dari `analytics/types.ts` lewat `toDraft`.

---

## 10. Pemetaan sport FIT terbatas (Rendah)

**Masalah.** `FIT_SPORT` di `fitActivity.ts` hanya memetakan 1, 2, 5, dan 11. Sport lain menjadi `sport${kode}`, dan `sportKindOf` menganggapnya `other`.

**Solusi.** Ambil daftar lengkap dari FIT SDK (tabel `sport`) dan gunakan `sub_sport` untuk membedakan treadmill, trail, dan lainnya. Untuk aplikasi ini cukup pastikan `hiking` (sub_sport 0x0F) dan `walking` masuk kategori jalan kaki.

---

## 11. Kode `startedAtMs` di FIT sulit dibaca (Rendah)

**Masalah.** Ekspresi di `fitActivity.ts` untuk `startedAtMs` bercabang tiga dengan operator `??` dan `!== null` yang sulit diikuti.

**Solusi.** Pisahkan menjadi fungsi kecil:

```ts
function fitStartMs(sess: FitMessage | undefined, firstRec: FitMessage | undefined): number | null {
  const s = num(sess, 2);
  if (s != null) return (s + FIT_EPOCH) * 1000;
  const ts = firstRec?.timestamp;
  return typeof ts === 'number' ? ts * 1000 : null;
}
```

---

## 12. Berkas tes tidak diperiksa tipenya (Rendah)

**Masalah.** Modul produksi lolos `tsc --strict`, tetapi `activityParsers.test.ts` belum. Pemeriksaan gagal karena tipe `node:test` tidak ditemukan di lingkungan saya.

**Solusi.** Jalankan `npm run typecheck` (atau `tsc --noEmit`) di mesin Anda yang punya `node_modules`. Tambahkan `@types/node` di devDependencies bila belum ada.

---

## 13. Peta interaktif (Tinggi, tahap 3)

**Masalah.** Peta belum dibangun. Ada tiga kendala: ukuran bundle (Leaflet sekitar 40 KB gzip), ketergantungan pada tile dari OpenStreetMap yang memerlukan koneksi, dan privasi rute GPS.

**Solusi yang disarankan.**
- Gunakan Leaflet dengan tile OpenStreetMap, dan pasang dependensi di mesin Anda. Pastikan atribusi OSM tampil.
- Tambahkan opsi memotong 200 m pertama dan terakhir sebelum rute dibagikan.
- Muat peta dengan lazy loading agar tidak membebani halaman utama.
- Tulis tes untuk konversi koordinat dan pemotongan rute di Node. Komponen peta diuji manual di browser.

---

## Langkah berikutnya yang disarankan

1. Kerjakan item 2 dan item 1 bersamaan agar aplikasi tidak kehilangan fitur Analisis.
2. Kumpulkan data uji untuk item 3 dan item 4.
3. Kerjakan item 5 sampai 8 sebagai perbaikan kualitas.
4. Item 9 sampai 12 bisa dikerjakan kapan saja.
5. Peta (item 13) dimulai setelah item 1 sampai 4 stabil.
