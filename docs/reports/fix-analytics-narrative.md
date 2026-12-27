# Fix `analyticsNarrative.ts` (H2H Masking, Ambang & Kadens) + Warna Splash APK — LAJU / pacelab-pwa

Patch minimal (*targeted diff only*) tanpa memecah `sleepAdaptation.ts` atau `programBuilder.ts` dan tanpa mengubah skema Dexie/backup.

---

## 1. Ringkasan Perbaikan per Poin (1–6)

| Poin | File:Baris | Perubahan Inti |
| :--- | :--- | :--- |
| **1. Pisahkan metrik buruk H2H dari peringatan lain** | `src/engine/analytics/analyticsNarrative.ts:457-501` | Evaluasi `h2hBadItems` dikeluarkan dari `else if` di belakang `watchParts`. Kini sorotan peringatan agregat (`Perlu dipantau: ...`) dan sorotan penurunan H2H (`Pada head-to-head ...`) ditampilkan **terpisah** sehingga metrik buruk H2H tidak pernah tertutup peringatan lain (mis. ACWR atau penurunan kadens pribadi). |
| **2. Klasifikasi "membaik" vs "sebagian membaik"** | `src/engine/analytics/analyticsNarrative.ts:20-24,373-394,542-546`<br>`src/components/Analitik.tsx:149-174,344` | Menambahkan properti opsional `label?: string` pada `NarrativeHighlight` (dan mempertahankannya saat sanitasi). Label **"Membaik"** hanya dipakai jika `h2hBadItems.length === 0`. Saat campuran (`good` dan `bad` sama-sama ada), `highlights` memakai label **`"Sebagian membaik"`** (warna `text-amber-300` di `Analitik.tsx`), menyatakan secara eksplisit metrik yang memburuk, dan tetap mengeluarkan baris `watch` terpisah berisi ketiga metrik buruk H2H. |
| **3. Samakan ambang batas perubahan** | `src/engine/analytics/progressionStats.ts:38-46,920-995`<br>`src/engine/analytics/analyticsNarrative.ts:5-14,124-199,301-315,429-437`<br>`src/components/Analitik.tsx:17-24,124-141` | Mengekspor konstanta tunggal `H2H_PACE_GOOD_THRESHOLD_SEC = -2`, `H2H_PACE_BAD_THRESHOLD_SEC = 4`, `H2H_HR_GOOD_THRESHOLD_BPM = -2`, `H2H_HR_BAD_THRESHOLD_BPM = 4`, `H2H_EF_GOOD_THRESHOLD_PCT = 1.5`, `H2H_EF_BAD_THRESHOLD_PCT = -2`, `H2H_CADENCE_GOOD_THRESHOLD_SPM = 2`, `H2H_CADENCE_BAD_THRESHOLD_SPM = -4`. Dipakai bersama oleh engine H2H, headline/watch `analyticsNarrative.ts` (sebelumnya `easyPaceDelta > 0` dan `efDelta <= -3`), dan `buildH2HSummary` di `Analitik.tsx`. Selisih pace `1 dtk` dan EF `-1,9%` tidak lagi dilaporkan sebagai masalah/melambat. |
| **4. Ganti target kadens `160–168` hardcoded dengan tren pribadi** | `src/engine/analytics/analyticsNarrative.ts:280-282,405-413,438-448` | Menghapus impor `CADENCE_TARGET_RANGE` dan batas kaku `160–168 spm` dari `analyticsNarrative.ts`. Sinyal positif dan peringatan kadens kini membandingkan `currentSpm` terhadap baseline pribadi `previousSpm` (`deltaSpm >= 3` untuk naik; `deltaSpm <= -4` untuk turun), serta dilewati bila baseline `previousSpm` belum tersedia. *(Konstanta `CADENCE_TARGET_RANGE` & kontrak `targetStatus` di `progressionStats.ts` dipertahankan utuh agar kompatibilitas tes lama `progressionStats.test.ts:234` tidak rusak.)* |
| **5. Tambah field numerik pada `HeadToHeadMetricRow`** | `src/engine/analytics/progressionStats.ts:131-133,925-997`<br>`src/engine/analytics/analyticsNarrative.ts:71-106` | Menambahkan field opsional `latestValue?: number \| null`, `baselineValue?: number \| null`, dan `deltaValue?: number \| null` pada `HeadToHeadMetricRow` dan mengisinya di `computeHeadToHeadComparison`. Menghapus `parseSignedNumber` (regex/string parsing) di `analyticsNarrative.ts`; `parseHeadToHeadDeltas` dan `extractH2HDeltaPhrases` membaca `row.deltaValue` secara langsung. |
| **6. Samakan warna splash APK ke `#0C0C0E`** | `.github/workflows/build-apk.yml:51`<br>`capacitor.config.json:6` | Mengubah `--iconBackgroundColor '#111315' --splashBackgroundColor '#111315'` menjadi **`'#0C0C0E'`** pada workflow build APK, serta menambahkan `"backgroundColor": "#0C0C0E"` pada `capacitor.config.json` agar selaras dengan `<meta name="theme-color" content="#0C0C0E" />` di `index.html`. *(Catatan: tidak ada folder `android/` maupun file `styles.xml`/`colors.xml` yang ter-commit di repo; platform Android dibuat saat CI menjalankan `npx cap add android`.)* |

---

## 2. Contoh Output Narasi Sebelum vs Sesudah

### A. Skenario Campuran (`pace +25 dtk, HR +9 bpm, EF −8,0%, kadens +2 spm`)

- **Sebelum:**
  - Kartu `Membaik` (`kind: 'good'`): `"Head-to-head Easy Run membaik: kadens naik +2 spm."` *(menyesatkan karena tidak menyebut 3 metrik buruk)*
  - Kartu `Perhatikan` (`kind: 'watch'`): *hilang total* jika ada `watchParts` lain (mis. peringatan kadens/ACWR).
- **Sesudah:**
  - Kartu **`Sebagian membaik`** (`kind: 'good', label: 'Sebagian membaik'`): `"Head-to-head Easy Run sebagian membaik: kadens naik +2 spm, namun pace, HR, dan EF memburuk."`
  - Kartu **`Perhatikan`** (`kind: 'watch'` — terpisah, tidak tertutup peringatan agregat lain): `"Pada head-to-head Easy Run, pace lebih lambat +25 dtk/km, HR lebih tinggi +9 bpm, dan EF turun 8,0%."`

### B. Skenario Noise Kecil (`easyPaceDelta = +1 dtk/km`, H2H `pace +1 dtk/km`, `EF −1,9%`)

- **Sebelum:**
  - Headline `Butuh Pemulihan`: `"Tubuh menunjukkan tanda butuh pemulihan: EF turun 1,9%, pace santai melambat +1 dtk/km, dan ..."`
  - `buildH2HSummary` di `Analitik.tsx`: `"Lebih lambat 1 dtk/km."`
- **Sesudah:**
  - `pace +1 dtk/km` **diabaikan** di headline, sorotan `watch`, `extractH2HDeltaPhrases`, maupun `buildH2HSummary` (baru dihitung melambat pada `≥ 4 dtk/km`).
  - `EF −1,9%` **diabaikan** (baru dihitung turun pada `≤ −2,0%`).

---

## 3. Hasil Verifikasi

Perintah: `npx tsc --noEmit && npm test && npm run build` (+ `compile_applet` & `lint_applet`)

- **`tsc --noEmit`**: **PASS** (0 error)
- **`npm test`**: **PASS** — `661` tests, `54` suites, `0` fail, `0` skipped, `0` cancelled, `0` todo, durasi `14077.584249 ms` (+4 tes baru dari baseline 657)
- **`npm run build`**: **PASS** — `2312 modules transformed`, selesai dalam `11.24s`
  - CSS bundle: `dist/assets/index-CT9ZLfzX.css` (`83.05 kB │ gzip: 14.44 kB`)
  - JS entry: `dist/assets/index-FrDoB4Hp.js` (`1,491.99 kB │ gzip: 341.30 kB`)
  - PWA: `mode generateSW`, precache `35 entries (3343.53 KiB)`, `dist/sw.js` & `dist/workbox-f0c192c2.js`
- **`compile_applet`**: **PASS** (`Build succeeded - the applet is compiled`)
- **`lint_applet`**: **PASS** (`$ tsc --noEmit`, tanpa error)

### Daftar Unit Test Baru & yang Diperbarui

1. **`src/engine/analytics/analyticsNarrative.test.ts`**:
   - *(baru)* `H2H campuran (pace +25 dtk, HR +9, EF -8%, kadens +2): berlabel "Sebagian membaik" dan menyebut ketiga metrik buruk`
   - *(baru)* `Metrik buruk H2H tidak pernah tertutup peringatan agregat lain (mis. ACWR / penurunan kadens pribadi)`
   - *(baru)* `Noise kecil (pace +1 dtk, EF -1,9%) diabaikan dan ambang EF <= -2% terdeteksi`
   - *(baru)* `Pelari dengan rata-rata kadens konsisten 154 spm atau tanpa baseline tidak mendapat peringatan kadens palsu`
   - *(diperbarui)* Fixture `makeH2H` & `rows` diberi field `deltaValue` (beserta `latestValue`/`baselineValue`); `hrTriggered` menegaskan `+1 dtk/km` tidak lagi muncul di headline; `parseHeadToHeadDeltas` menegaskan pembacaan numerik murni tanpa parsing teks tampilan.
2. **`src/analytics/progressionStats.test.ts`**:
   - *(diperbarui)* Menambahkan asersi bahwa `computeHeadToHeadComparison` mengisi `deltaValue`, `latestValue`, dan `baselineValue` bertipe numerik pada baris HR & pace.

---

## 4. File yang Berubah

- `src/engine/analytics/progressionStats.ts`
- `src/engine/analytics/analyticsNarrative.ts`
- `src/components/Analitik.tsx`
- `.github/workflows/build-apk.yml`
- `capacitor.config.json`
- `src/engine/analytics/analyticsNarrative.test.ts`
- `src/analytics/progressionStats.test.ts`
- `docs/reports/fix-analytics-narrative.md`
