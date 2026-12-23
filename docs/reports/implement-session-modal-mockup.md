# Laporan: Implementasi UI & Panduan Sesi `ScheduleSessionModal` Sesuai Mockup Interaktif

Tanggal: 23 Desember 2026
Status: **Selesai & Terverifikasi** (`599/599` tes lulus, `49` suite, `typecheck` & `build` lulus, `compile_applet` & `lint_applet` lulus)

---

## 1. Ringkasan File yang Diubah / Dibuat
| File | Jenis Perubahan |
| :--- | :--- |
| `src/engine/planner/sessionModalGuide.ts` | **Baru (murni tanpa UI/DB):** helper pemetaan kategori sesi (`resolveSessionModalCategory`), spesifikasi Hero "Fokus Utama" (`buildSessionHeroSpec`), panduan spesifik kategori `Fokus Teknik` & `Tips Eksekusi` (`buildSessionGuidancePack`, maks. 3 poin/kartu), ringkasan 1 baris blok Garmin (`buildGarminBlockSummaryLine`), ekspansi segmen blok Garmin interaktif (`flattenInteractiveGarminBlocks`, `pickDefaultGarminSegmentId`), serta deskripsi skala RPE 1–10 (`describeRpe`). |
| `src/components/ScheduleSessionModal.tsx` | **Diperbarui:** palet gelap LAJU (`#0D0E0C`, `#171916`, `#262A24`, `#C8F52E`), header ringkas (tanggal, badge, judul, `Durasi` + `Jarak` hanya jika nyata), kartu Hero "Fokus Utama" (1 metrik primer + 2 pendukung), penghapusan blok pil `Target Terukur`, grafik bar warna Garmin interaktif dengan ringkasan 1 baris `WU · Kerja · CD` + panel detail tap/fokus, `Fokus Teknik` (maks. 3 poin) & `Tips Eksekusi` (maks. 3 kartu) spesifik per kategori, accordion `<details>` `Aturan Jadwal` tertutup default, slider **RPE 1–10** dengan label deskriptif di tab `Input Hasil`, overlay `z-[100]`, scroll `overflow-y-auto flex-1 min-h-0 pb-6`, dan `env(safe-area-inset-bottom)`. |
| `src/components/ImportConfirmationModal.tsx` | **Diperbarui (minimal):** menambah prop opsional `z?: string` (default `'z-[60]'`) agar konfirmasi impor dirender di `z-[110]` saat dibuka dari dalam `ScheduleSessionModal` (`z-[100]`). |
| `src/components/sessionModalGuide.test.ts` | **Baru:** verifikasi pemetaan hero & konten unik semua kategori (`recovery`, `easy`, `long`, `tempo`, `vo2max`, `race`), perilaku saat pace `null` tanpa placeholder pace/jarak semu, blok Garmin interaktif + catatan *"Abaikan HR di rep 1"* untuk `VO2max`, label RPE 1–10, penghapusan `Target Terukur`, accordion `Aturan Jadwal` tertutup default, palet warna, `z-[100]`, safe-area, slider RPE, dan CTA. |
| `src/plans/sessionGuidance.test.ts` | **Perbaikan fixture tipe:** menyesuaikan objek `intervalLaps` dengan tipe `IntervalLap` asli (`lap`, `stepType: 'run'`, `distanceKm`) agar `npm run typecheck` (`tsconfig.test.json`) lulus bersih. |

---

## 2. Pemetaan Prioritas Hero "Fokus Utama" & Panduan per Jenis Sesi
Seluruh nilai HR & pace tetap mematuhi `decouple-program-pace-hr-from-target`:
- **HR:** murni dari fisiologi pengguna (`getDisplayZoneBpm` berbasis `restingHr`/`maxHr`).
- **Pace latihan:** hanya dari riwayat zona HR 60 hari (`next.paceText`); jika `null`, **tidak** menampilkan placeholder pace kosong (`—`, `0:00`, `/km`) maupun jarak semu.
- **Target pace lomba (`targetTimeSec`):** hanya dipakai pada `kind === 'race'`.

| Kategori | Metrik Primer Hero | 2 Metrik Pendukung | Fokus Teknik & Tips Eksekusi (≤3 masing-masing) |
| :--- | :--- | :--- | :--- |
| `recovery` | **HR Z1** (fallback `RPE 2–3` jika `ignoreHr`) | Durasi · Usaha (`RPE 2–3`) | Langkah pendek/ringan, pemulihan aktif, utamakan HR rendah, fleksibel ganti istirahat penuh. |
| `easy` | **HR Z2** (`getDisplayZoneBpm(2)`) | Pace riwayat (jika ada; jika `null`: `Ikuti HR Z2`) · Usaha (`RPE 3–4`) | Langkah rileks di bawah pinggul, napas ngobrol, atur kecepatan mengikuti HR Z2 & kondisi. |
| `long` | **Durasi + HR Z2** | Pace riwayat (jika ada; jika `null`: `Ikuti HR Z2`) · Usaha (`RPE 4–5`) | Ekonomis & tegak, hidrasi rutin (≥40 mnt), cegah lonjakan HR di akhir sesi. |
| `tempo` | **HR Z3–Z4 · Pace** (jika pace ada) / **Target HR Z3–Z4** (jika `null`) | HR Z3–Z4 atau Durasi · Usaha (`RPE 7`) | Ritme *comfortably hard*, hindari start terlalu kencang, kontrol napas & pemulihan aktif antar blok. |
| `vo2max` / `interval` | **Pace Kerja** (jika ada) / **RPE 8–9** (jika `null`) | HR Z4–Z5 (`Abaikan di rep 1`) · Kadens (label `estimasi awal` bila estimasi) | Dorongan cepat ritmis, rep 1 terkontrol, **catatan "Abaikan HR di rep 1"** pada bar kerja pertama, jeda rasio 1:1. |
| `race` | **Target Pace Lomba** (boleh dari `targetTimeSec` khusus `race`) | Target HR · Strategi Split (`Even / Negative`) | Start konservatif, jaga postur di tengah jarak, akselerasi di 20% akhir, hidrasi pos lomba. |
| `rest` | **Istirahat** | Mobilitas ringan · `RPE 1` | Tidur & hidrasi, peregangan ringan, pemulihan total tanpa beban lari. |

---

## 3. Hasil Verifikasi
- **`npm test`:** **599 lulus / 0 gagal** (49 suite, Node 22 `--experimental-strip-types`).
- **`npm run typecheck` (`tsc --noEmit && tsc -p tsconfig.test.json --noEmit`):** **lulus** (0 error).
- **`npm run build` (`tsc --noEmit && vite build`):** **lulus** (chunk utama `1.426,58 kB` / gzip `324,88 kB`; PWA precache 34 entri / `3.906,77 KiB`).
- **Pure boundary `src/engine/planner/sessionModalGuide.ts`:** bersih (tanpa React/`window`/`localStorage`/`db`/`plans`).
- **Skema Dexie / `workloadV2.ts` / `sessionPatternOverride`:** tidak diubah.
