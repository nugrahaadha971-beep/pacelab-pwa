# PACELAB (`pacelab-pwa`) — UI Kesiapan Sleep Score & AI Jadwal Harian

Dokumen ini berisi spesifikasi desain dan **prompt siap tempel** untuk menyederhanakan tab **Program / Jadwal**, menghapus tombol kondisi manual (*Normal*, *Habis Shift Malam*, *Cuaca Panas/Lembap*), menambahkan kolom input **`Sleep Score` (0–100)** dari Garmin Forerunner 165, serta mengaktifkan **AI Jadwal Harian** (`✨ Jadwal Hari Ini`) dan **AI Jadwal Mingguan** (`✨ Susun Minggu`).

---

## 1. Perintah Utama untuk Google AI Studio / Claude Code

Salin seluruh blok di bawah ini dan tempelkan ke **Google AI Studio**:

```markdown
Tugas: Sederhanakan UI/UX tab **Program / Jadwal** (`src/components/TrainingPlan.tsx`, `src/plans/scheduleStore.ts`, dan `src/analytics/aiCoach.ts`) pada aplikasi `pacelab-pwa` dengan mengganti menu kondisi manual menjadi input **Sleep Score** dan menambahkan fitur **AI Buat Jadwal Harian**:

1. **Hapus Menu Kondisi Manual (`src/components/TrainingPlan.tsx`):**
   - Hapus tombol kondisi manual (`Normal`, `Habis Shift Malam`, `Cuaca Panas/Lembap`) dan tombol `Atur Hari` dari tampilan utama tab **Program / Jadwal**.

2. **Tambahkan Kartu Kesiapan `Sleep Score` (1 Baris Super Simpel):**
   - Tambahkan 1 kartu ringkas 1-baris di atas tombol aksi AI berisi:
     - Label **`Sleep Score`** + input angka (`min=1`, `max=100`, default `78`).
     - Simpan riwayat `sleepScores: Record<string, number>` (berdasarkan tanggal `YYYY-MM-DD`) di `scheduleStore.ts` (`localStorage`) agar tiap tanggal menyimpan skor tidurnya sendiri.
     - Lencana status kesiapan otomatis di sebelah kanan input:
       - `80–100`: **Prima** (hijau — siap latihan intensitas tinggi / VO2 Max / Norwegian 4×4)
       - `60–79`: **Cukup** (kuning — volume/intensitas sedang, dominan Zona 2–3 Karvonen)
       - `< 60`: **Pemulihan** (merah/amber — wajib turunkan beban menjadi Easy Recovery Z1–Z2 25–30 menit atau Rest Day)

3. **Tambahkan AI Jadwal Harian & Mingguan (`src/analytics/aiCoach.ts` & `TrainingPlan.tsx`):**
   - Buat fungsi `generateDailyAiWorkout(ctx)` dan perbarui `generateWeeklyAiSchedule(ctx)` agar membaca `sleepScore` tanggal aktif, zona detak jantung **Karvonen (`% HRR`)** dari profil (`maxHr`, `restingHr`), status beban ACWR, dan riwayat aktivitas `.FIT` terakhir:
     - Jika `sleepScore < 60`, AI otomatis menurunkan sesi berat hari itu menjadi sesi pemulihan ringan (Zona 1–2 `% HRR`) atau menyarankan istirahat aktif.
     - Jika `sleepScore >= 80` dan tidak ada sesi berat dalam 48 jam terakhir, AI boleh menjadwalkan sesi pendorong VO2 Max (mis. interval Zona 4–5 `% HRR`) atau Long Run terukur.
   - Tampilkan **3 tombol aksi bersih** di bawah kartu `Sleep Score`:
     1. **`✨ Jadwal Hari Ini`**: Menghasilkan/menyesuaikan 1 sesi latihan khusus untuk tanggal yang sedang dipilih di *Week Strip* (default hari ini) dan langsung menyimpannya ke `scheduleStore`.
     2. **`✨ Susun Minggu`**: Menghasilkan jadwal 1 minggu ke depan dengan mempertimbangkan `sleepScore` terkini dan pola lari 3×/minggu.
     3. **`+ Tambah`**: Membuka modal input manual sesi latihan (`WorkoutBuilderModal`).
   - Pastikan pemanggilan Gemini API menggunakan client-side key (`pacelab_gemini_api_key` di `localStorage`) dengan urutan model stabil (`gemini-2.5-flash` -> `gemini-2.5-flash-lite`) agar berjalan mulus di GitHub Pages maupun lokal, serta sediakan *rule-based fallback* lokal jika pengguna sedang offline.

4. **Integritas Data & Scroll:**
   - Pertahankan flag `initializedByUser` / `clearedByUser` pada `scheduleStore.ts` sehingga menghapus sesi atau menekan **Kosongkan Hari** bersifat permanen dan tidak ter-reset ke jadwal default.
   - Pastikan layout tetap memakai *native document scroll* (`pb-24`) tanpa `overflow-hidden` yang mengunci layar HP.

5. **Verifikasi:**
   - Jalankan `npm run typecheck && npm test && npm run build` dan pastikan 0 error.
```

---

## 2. Logika Adaptasi `Sleep Score` ke Jadwal Latihan

| Rentang `Sleep Score` | Status Kesiapan | Penyesuaian Otomatis oleh AI (`% HRR` Karvonen) |
| :--- | :--- | :--- |
| **80 – 100** | **Prima** | Sesi berjalan 100% sesuai target progresi (termasuk *Norwegian 4×4* di Zona 4–5 atau *Long Run* Zona 2). |
| **60 – 79** | **Cukup** | Durasi/volume dipangkas ±15%, interval berat diubah menjadi *Tempo/Fartlek* ringan di Zona 3 (`154–168 bpm`). |
| **1 – 59** | **Pemulihan** | Sesi intensitas tinggi dibatalkan otomatis; diganti **Easy Recovery 25–30 menit** di Zona 1–2 (`127–150 bpm`) atau **Rest Day**. |

---

## 3. Tata Letak UI Tab Program / Jadwal (Target Akhir)

```text
┌──────────────────────────────────────────────┐
│ Target: 5K · 31 Jan 2027 (H-64)       [Ubah] │  ← 1 Baris Tipis
├──────────────────────────────────────────────┤
│  ‹         23 Nov – 29 Nov 2026           ›  │
│ [Sen] [Sel] [Rab] [Kam] [Jum] [Sab*] [Min]   │  ← Week Strip + Kosongkan Hari
├──────────────────────────────────────────────┤
│ 😴 Sleep Score   [  78  ] /100   [ Cukup ]   │  ← 1 Baris Input Kesiapan
├──────────────────────────────────────────────┤
│ [ ✨ Jadwal Hari Ini ]  [ ✨ Susun Minggu ]  │  ← 2 Tombol AI
│ [           + Tambah Sesi Manual          ]  │  ← 1 Tombol Manual
├──────────────────────────────────────────────┤
│ Sab, 28 Nov 2026 · Interval                  │
│ Norwegian 4×4 · 40 mnt · Z5 (181–195 bpm)  › │  ← Kartu Sesi Ringkas
└──────────────────────────────────────────────┘
```