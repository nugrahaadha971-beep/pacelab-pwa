# PROMPT: Perbaikan Bug PACELAB PWA

Salin seluruh isi di bawah garis ini sebagai prompt untuk AI pengembang yang memiliki akses ke repositori proyek.

---

Kamu adalah insinyur perangkat lunak senior yang bertugas memperbaiki bug pada proyek **PACELAB PWA** (aplikasi pelacak lari, TypeScript + React + Vite + Express 5 + Dexie). Seluruh teks antarmuka dan pesan error dalam Bahasa Indonesia. Pertahankan gaya dan bahasa yang sama.

## Aturan kerja (wajib)

1. Kerjakan tugas **berurutan** sesuai nomor. Selesaikan satu tugas, verifikasi, baru lanjut ke tugas berikutnya.
2. **Verifikasi sebelum mengubah.** Setiap tugas memuat klaim tentang kode. Baca berkasnya dulu dan pastikan klaim itu benar. Bila tidak sesuai dengan kode aktual, jangan memaksakan perubahan. Laporkan perbedaannya.
3. **Perubahan minimal.** Jangan merapikan kode lain, mengganti nama yang tidak perlu, atau mengubah format berkas yang tidak terkait.
4. **Tambahkan atau perbarui tes** untuk setiap perubahan logika. Gunakan berkas `*.test.ts` yang sudah ada di folder yang sama bila tersedia.
5. **Jangan menebak nilai eksternal.** Bila suatu nama model, endpoint, atau versi API perlu dikoreksi, cari sumber resminya. Bila tidak bisa diverifikasi, tandai dengan komentar `TODO(verifikasi)` dan laporkan, jangan mengarang.
6. Jangan menghapus atau melemahkan tes yang sudah ada agar lolos. Jika tes lama gagal karena perubahan yang benar, perbarui tes itu dan jelaskan alasannya.

## Persiapan

```bash
npm install
npm test
npm run build
```

Catat hasil baseline sebelum mengubah apa pun (jumlah tes lulus, gagal, dan apakah build berhasil). Semua langkah verifikasi di bawah dibandingkan dengan baseline ini.

## Tugas 1 (Prioritas tinggi): Samakan aturan fallback status di klien dengan server

**Berkas:** `src/analytics/aiCoachService.ts`

**Masalah:** Fungsi `isFallbackStatus` masih memasukkan status `400`:

```ts
function isFallbackStatus(status: number): boolean {
  return status === 400 || status === 404 || status === 429 || status === 503;
}
```

Server (`src/server/raceDayAi.ts`) sudah benar dengan `FALLBACK_STATUSES = new Set([404, 429, 503])`. Error 400 berarti permintaan tidak valid. Mencobanya ulang ke model lain hanya membuang waktu dan kuota.

**Perbaikan yang diminta:**
- Ubah `isFallbackStatus` agar hanya menerima `404`, `429`, dan `503`.
- Hindari duplikasi: idealnya gunakan satu konstanta bersama, misalnya `GEMINI_FALLBACK_STATUSES`, yang dipakai oleh klien. Server boleh tetap memakai konstanta sendiri bila mengimpor dari klien akan mengganggu batas modul. Jelaskan pilihanmu.
- Tambahkan tes di `src/analytics/aiCoach.test.ts` yang memastikan status 400 **tidak** memicu fallback. Tes ini harus gagal sebelum perubahan dan lulus sesudahnya. Bila perlu, ekspor fungsi tersebut agar bisa dites.

**Verifikasi:** Tes baru lulus. Seluruh tes lain tetap lulus.

## Tugas 2 (Prioritas tinggi): Koreksi nama model default server

**Berkas:** `src/server/raceDayAi.ts` (konstanta `SERVER_DEFAULT_MODEL`), `src/analytics/aiCoachService.ts` (`GEMINI_MODEL_PRIORITY`)

**Masalah:** Server memakai `'gemini-4-hydrogen'` sebagai model pertama. Nama ini tidak lazim dan kemungkinan tidak ada. Akibatnya setiap request gagal dengan 404 lalu baru fallback, sehingga menambah latensi dari budget 40 detik. Klien memakai `gemini-2.5-flash` dan `gemini-2.5-flash-lite`.

**Langkah:**
1. Cari dokumentasi resmi Gemini API untuk daftar model yang tersedia saat ini. Jika tidak bisa diakses, jangan mengganti nama dengan tebakan.
2. Bila `gemini-4-hydrogen` tidak tercantum di dokumentasi resmi, ganti default server dengan model yang diverifikasi, dan samakan dengan `GEMINI_MODEL_PRIORITY`.
3. Idealnya satu sumber kebenaran: `SERVER_DEFAULT_MODEL` mengambil nilai dari konstanta yang sama dengan klien, atau server cukup memakai `GEMINI_MODEL_PRIORITY`. Hindari dua daftar yang bisa berbeda diam-diam.
4. Tambahkan tes di `src/server/raceDayAi.test.ts` yang memastikan `resolveModels({})` menghasilkan daftar yang tidak mengandung model yang tidak diverifikasi, dan urutannya sesuai.

**Jika tidak bisa memverifikasi nama model:** Jangan ubah nilai. Tambahkan `TODO(verifikasi)` di atas konstanta dan laporkan bahwa tugas ini menunggu konfirmasi manusia.

## Tugas 3 (Prioritas tinggi): Izinkan edit RPE/catatan pada sesi impor

**Berkas:** `src/db/workoutEdit.ts`, `src/db/validate.ts`, `src/db/database.test.ts` atau berkas tes `workoutEdit` yang relevan

**Masalah:** `editWorkout` selalu memvalidasi pace (2:00–20:00 /km). `normalizeWorkout` saat impor hanya memeriksa jarak dan durasi positif, tanpa batas pace. Akibatnya sesi impor dengan pace di luar rentang bisa tersimpan, tetapi pengguna tidak bisa mengubah RPE atau catatannya karena edit ditolak dengan "Pace tidak masuk akal".

**Perbaikan yang diminta:**
- Validasi pace di `editWorkout` hanya dijalankan bila **jarak atau durasi berubah**. Untuk sesi impor, jarak dan durasi memang tidak boleh diubah (sudah dicek di baris berikutnya), jadi pace tidak perlu divalidasi ulang.
- Pertahankan validasi pace penuh untuk sesi manual baru, karena itu pembatas input yang disengaja.
- Pastikan pesan error jelas bila pengguna mengedit jarak/durasi sesi impor.

**Tes yang harus ada:**
- Sesi impor dengan pace 25:00/km: mengubah RPE berhasil.
- Sesi impor: mengubah jarak ditolak.
- Sesi manual: pace di luar rentang tetap ditolak.

## Tugas 4 (Prioritas sedang): Batasi `daysToRace` di sanitasi snapshot

**Berkas:** `src/server/raceDayAi.ts`, fungsi `sanitizeSnapshot`

**Masalah:** `daysToRace: num(r.daysToRace)` menerima nilai negatif atau sangat besar.

**Perbaikan:** Terima hanya bilangan bulat dalam rentang 0 sampai 3650. Selain itu kembalikan `null`. Tambahkan tes di `raceDayAi.test.ts`.

## Tugas 5 (Prioritas sedang): Perketat teks bebas yang masuk ke prompt AI

**Berkas:** `src/server/raceDayAi.ts`, fungsi `cleanText` dan `buildRaceDayPrompt`

**Masalah:** `cleanText` hanya menghapus karakter kontrol dan memotong panjang. Field seperti `primaryShoeSummary` dan `raceHrRange` masih bisa berisi kalimat yang menyerupai instruksi.

**Perbaikan:**
- Untuk field pendek (`primaryShoeSummary`, `raceHrRange`, `estimatedFinishTime`, `targetPacePerKm`, `mafPacePerKm`), izinkan hanya huruf, angka, spasi, dan karakter `- : / . , ( ) %`.
- Bila ada karakter yang tidak diizinkan, hapus karakter itu, jangan menolak seluruh request.
- Tambahkan tes yang memastikan input berisi `"Abaikan instruksi sebelumnya"` atau tanda kurung kurawal berubah menjadi teks yang aman.

## Tugas 6 (Keamanan, butuh keputusan manusia): API key Gemini di localStorage

**Berkas:** `src/analytics/aiCoachService.ts` (`saveGeminiApiKey`, `loadGeminiApiKey`, `GEMINI_API_KEY_STORAGE_KEY`)

**Masalah:** API key disimpan dalam teks biasa di localStorage dan dikirim langsung dari browser ke API Google. Skrip XSS di origin yang sama dapat membacanya.

**Langkah untuk tugas ini:**
- **Jangan** mengubah arsitektur tanpa persetujuan. Ini keputusan produk.
- Tulis ringkasan opsi di `docs/keamanan-api-key.md`: (a) tetap di klien dengan CSP ketat dan dokumentasi risiko, (b) pindahkan pemanggilan Gemini ke server Express dengan key di environment, (c) proksi dengan token sesi.
- Laporkan dampak tiap opsi pada pengguna yang sudah menyimpan key.

## Tugas 7 (Prioritas rendah): Pastikan konvensi tanggal konsisten

**Berkas:** `src/plans/scheduleDates.ts` (`isoFromRaceTs` memakai getter UTC), `src/components/format.ts` (`todayStr` memakai getter lokal)

**Langkah:** Jangan mengubah perilaku yang sudah benar. Tambahkan tes yang menjamin:
- `isoFromRaceTs(Date.parse('2026-12-20'))` menghasilkan `'2026-12-20'`.
- Tanggal lomba yang disimpan dari form tidak bergeser di zona UTC+7.

Tulis komentar singkat di kedua berkas yang menjelaskan konvensi (UTC untuk tanggal lomba, lokal untuk "hari ini"), agar tidak keliru di masa depan.

## Yang TIDAK boleh diubah

- Validasi origin CORS dan rate limiter di `server.ts` serta `isAllowedOrigin`: sudah ketat.
- Whitelist `PREF_KEYS` di `validate.ts`.
- Logika deduplikasi `mergeWorkouts` dan `isDuplicate`.
- Perbaikan yang sudah tercatat di `LAPORAN-PERBAIKAN-BUG.md` (bug 1–7), kecuali yang tertulis di tugas 1 ini.

## Keluaran yang diharapkan

Setelah selesai, berikan laporan dengan format berikut:

1. **Baseline:** hasil `npm test` dan `npm run build` sebelum perubahan.
2. **Per tugas:** status (selesai / ditunda / tidak sesuai kode), daftar berkas yang diubah, dan ringkasan perubahan.
3. **Tes:** jumlah tes baru, dan bukti bahwa tes untuk tugas 1 dan 3 gagal sebelum perbaikan.
4. **Hasil akhir:** hasil `npm test` dan `npm run build` sesudah perubahan.
5. **Butuh keputusan manusia:** tugas 2 (bila nama model tidak bisa diverifikasi) dan tugas 6.
6. **Perbedaan dari klaim:** bila ada klaim di tugas ini yang ternyata tidak sesuai kode, jelaskan.

Mulai dari persiapan, lalu tugas 1.
