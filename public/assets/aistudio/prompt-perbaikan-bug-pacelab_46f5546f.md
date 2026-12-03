# Prompt: Analisis dan Perbaikan Bug PACELAB

Salin seluruh isi di bawah ini ke AI coding assistant (Claude Code, Cursor, atau Claude di chat) bersama folder proyek.

---

Saya memiliki proyek PWA bernama PACELAB (aplikasi analitik lari, React + TypeScript + Vite, backend Express di `server.ts`, tes dengan `node:test`). Tolong bantu saya menganalisis, menjelaskan, dan memperbaiki beberapa bug yang sudah saya temukan lewat pembacaan kode. Jawab dalam Bahasa Indonesia.

## Konteks proyek

- Tes dijalankan dengan `node --experimental-strip-types --test <file-file test>`. Node minimal 22.6. Daftar lengkap file tes ada di script `test` pada `package.json`.
- Impor antar-modul memakai ekstensi `.ts` (konvensi repo agar tes bisa jalan langsung dengan Node). Ikuti konvensi ini.
- README memuat "keputusan desain yang terkunci" untuk program MAF (bagian "Keputusan desain MAF (terkunci)"). Jangan mengubah keputusan tersebut. Khususnya: pace perkiraan sesi MAF tidak boleh memakai VDOT.
- Basis data: Dexie/IndexedDB; sebagian state di localStorage.

## Bug yang harus dianalisis

### Bug 1 (paling penting, sudah direproduksi): penalti volume terlalu besar untuk pelari dengan riwayat pendek

- File: `src/analytics/predictor.ts`, fungsi `penaltyPct` (sekitar baris 123–134).
- Masalah: volume mingguan dihitung dengan membagi total jarak 28 hari dengan 4 minggu tetap (`LOAD_WINDOW_DAYS / 7`). Jika riwayat pengguna hanya 14 hari, total jarak dibagi 4 minggu, sehingga volume mingguan terlihat setengah dari nilai sebenarnya dan penalti terlalu besar.
- Bug yang sama sudah diperbaiki di fungsi `acwr` (`src/analytics/workload.ts`) dengan membagi dengan `min(4, historyDays / 7)` dan memakai minimal 14 hari riwayat. Penalti belum memakai pendekatan yang sama.
- Reproduksi: riwayat 14 hari, 3 sesi/minggu @ 10 km (salah satunya long run 10 km), target 21,1K. Hasil saat ini: penalti **11,56%**. Yang benar: **7,56%** (4,00% dari volume + 3,56% dari long run). Jangan langsung mengubah angka konstanta; perbaiki perhitungan basis minggunya.

### Bug 2: durasi FIT memakai waktu berjalan termasuk jeda

- File: `src/parsers/fitParser.ts`, di akhir fungsi `parseFit`: `durationSec = sess[8] / 1000` (total_elapsed_time).
- Menurut spesifikasi FIT, field session 7 adalah `total_timer_time` (waktu bergerak). Parser GPX (`src/parsers/gpxParser.ts`) memakai waktu bergerak, sehingga hasil FIT dan GPX tidak konsisten.
- Dampak: pace rata-rata lebih lambat untuk sesi dengan auto-pause, TRIMP ikut terhitung dari durasi lebih panjang, dan `predictAll` (`predictor.ts`) memakai `durationSec` sebagai dasar Riegel sehingga proyeksi PB ikut bias.
- Perbaikan yang diharapkan: pakai `sess[7]` bila ada, fallback ke `sess[8]`. Pastikan tes FIT yang ada tetap lulus, dan tambahkan tes untuk kasus session dengan timer time lebih kecil dari elapsed time.

### Bug 3: elevasi naik dihitung dari noise GPS

- File: `src/parsers/gpxParser.ts`, baris yang menghitung `elevGain`: setiap kenaikan `ele` kecil langsung dijumlahkan.
- Masalah: noise altitude GPS membuat total elevasi naik terlalu besar.
- Perbaikan yang diusulkan: ambang minimum per perubahan atau smoothing sederhana, dengan nilai ambang dijadikan konstanta bernama dan didokumentasikan sebagai asumsi. Jelaskan trade-off-nya. Tambahkan tes unit dengan data sintetis yang berisi noise.

### Bug 4: jarak antar-segmen GPX ikut terhitung

- File: `src/parsers/gpxParser.ts`, fungsi `parseGpx` memakai `doc.getElementsByTagName('trkpt')` sehingga semua segmen `<trk>` digabung.
- Jarak lompatan antara segmen (setelah jeda perekaman) ikut dijumlahkan ke total distance.
- Periksa apakah lompatan seperti ini bisa dideteksi dari selisih waktu atau jarak, lalu usulkan perbaikan yang aman (misalnya tidak menambahkan jarak antar-segmen).

### Bug 5: pembatas laju bisa direset sepenuhnya

- File: `src/server/raceDayAi.ts`, fungsi `createRateLimiter`: `if (hits.size > maxKeys) hits.clear();`
- Masalah: semua hitungan dihapus sekaligus sehingga seluruh pengguna mendapat kuota baru.
- Perbaikan yang diusulkan: hapus hanya entri yang sudah kedaluwarsa (`reset <= now`), atau pakai pembersihan bertahap. Tambahkan tes.

### Bug 6: error 400 ikut di-fallback ke model lain

- File: `src/server/raceDayAi.ts`, konstanta `FALLBACK_STATUSES = {400, 404, 429, 503}`.
- Masalah: request yang salah format (400) dicoba ulang ke semua model dalam rantai. Sebaiknya 400 tidak di-fallback.
- Periksa juga fungsi `httpStatusOf` yang mengekstrak status dari teks pesan dengan regex, karena angka dalam pesan error yang tidak terkait (misalnya "500 requests") bisa salah terbaca sebagai status HTTP. Usulkan perbaikan yang lebih aman.

### Bug 7: dokumentasi tidak sesuai kode

- README bagian v2.3.1 menyebut batas waktu 30 detik per model dan anggaran total 75 detik. Kode di `server.ts` memakai `REQUEST_TIMEOUT_MS = 40_000` untuk setiap panggilan, tanpa anggaran total. Tentukan perilaku mana yang benar secara desain, lalu sesuaikan kode atau README.
- README menyebut `package-lock.json`, sedangkan repositori hanya memiliki `bun.lock`. Workflow `.github/workflows/deploy.yml` memakai `npm install` bila lockfile tidak ada. Jelaskan dampaknya dan rekomendasikan langkah yang konsisten.

## Yang saya minta

1. Untuk setiap bug: jelaskan penyebab akar masalahnya dengan kutipan kode yang relevan, dampaknya ke pengguna, dan tingkat keparahannya (tinggi / sedang / rendah).
2. Untuk bug 1 dan 2, verifikasi dengan skrip reproduksi atau tes sebelum dan sesudah perbaikan. Tunjukkan output-nya.
3. Berikan perbaikan dalam bentuk diff minimal per file. Jangan mengubah perilaku lain yang tidak terkait.
4. Tambahkan atau perbarui tes di file `*.test.ts` yang sesuai. Jika membuat file tes baru, tambahkan juga ke script `test`.
5. Jalankan seluruh tes dan laporkan hasilnya. Semua tes lama harus tetap lulus (saat ini 240/240).
6. Untuk bug 3 dan 4, jika perbaikan membutuhkan data nyata (berkas GPX/FIT dari perangkat), tandai sebagai asumsi dan jangan mengklaim sudah diverifikasi.
7. Jangan mengubah teks atau keputusan yang ada di bagian "Keputusan desain MAF (terkunci)" di README.
8. Di akhir, buat ringkasan tabel: nomor bug, file yang diubah, tes yang ditambahkan, dan status verifikasi.

Mulai dengan membaca file-file yang disebutkan, lalu jelaskan temuan Anda sebelum mengubah kode.
