# Minor Polish: Manifest `#0C0C0E` & Hapus Teks Berulang H2H Campuran — LAJU / pacelab-pwa

Patch minimal (*targeted diff only*) tanpa mengubah logika kalkulasi maupun skema Dexie/backup.

---

## 1. Diff per File

### `public/manifest.webmanifest` (baris 11–12)
```diff
-  "background_color": "#09090B",
-  "theme_color": "#09090B",
+  "background_color": "#0C0C0E",
+  "theme_color": "#0C0C0E",
```
*(Pengecekan `vite.config.ts:81`: `VitePWA` memakai `manifest: false` dan merujuk langsung ke `public/manifest.webmanifest`, tanpa properti `theme_color`/`background_color` terpisah di `vite.config.ts`.)*

### `src/engine/analytics/analyticsNarrative.ts` (baris 380–387)
```diff
       if (h2hBadItems.length > 0) {
-        const badShortNames = h2hBadItems.map((item) => item.shortName);
         highlights.push({
           kind: 'good',
           label: 'Sebagian membaik',
-          text: `Head-to-head ${h2hTypeLabel} sebagian membaik: ${joinId(goodPhrases)}, namun ${joinId(badShortNames)} memburuk.`,
+          text: `Head-to-head ${h2hTypeLabel} sebagian membaik: ${joinId(goodPhrases)}.`,
         });
       } else {
```

### `src/engine/analytics/analyticsNarrative.test.ts` (baris 880–883)
```diff
     assert.match(good.text, /kadens naik \+2 spm/i);
-    assert.match(good.text, /pace.*HR.*EF/i);
+    assert.doesNotMatch(good.text, /namun .* memburuk/i);
```

---

## 2. Hasil Verifikasi

Perintah: `npx tsc --noEmit && npm test && npm run build` (+ `compile_applet` & `lint_applet`)

- **`tsc --noEmit`**: **PASS** (0 error)
- **`npm test`**: **PASS** — `661` tests, `54` suites, `0` fail, `0` skipped, `0` cancelled, `0` todo, durasi `14189.847512 ms`
- **`npm run build`**: **PASS** — `2312 modules transformed`, selesai dalam `11.22s`
  - CSS bundle: `dist/assets/index-CT9ZLfzX.css` (`83.05 kB │ gzip: 14.44 kB`)
  - JS entry: `dist/assets/index-WEqN3PFk.js` (`1,491.93 kB │ gzip: 341.27 kB`)
  - PWA: `mode generateSW`, precache `35 entries (3343.47 KiB)`, `dist/sw.js` & `dist/workbox-f0c192c2.js`
- **`compile_applet`**: **PASS** (`Build succeeded - the applet is compiled`)
- **`lint_applet`**: **PASS** (`$ tsc --noEmit`, tanpa error)
