# Security Summary

**Reviewed Files**: 42
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unrestricted File Size on Backup Import | `src/components/Profil.tsx` | 175–192 | Imported JSON backup files were read directly with `file.text()` without checking file size first, allowing oversized files to exhaust browser memory. | Medium | Fixed | Added `MAX_BACKUP_FILE_BYTES` (20 MB) and `assertBackupFileSize` in `src/db/backupFile.ts` (lines 12–21), called in both `pickImport` and `doImport` before `file.text()`. |
| Out-of-Sync Lockfile & Non-Deterministic CI Installs | `package-lock.json`, `.github/workflows/deploy.yml`, `.github/workflows/build-apk.yml` | — | `package-lock.json` lacked `@capacitor/filesystem` and `@capacitor/share` while `bun.lock` remained alongside CI workflows running `npm install`. | Medium | Fixed | Synced `package-lock.json` via `npm install --package-lock-only`, deleted `bun.lock`, verified `npm ci --dry-run`, and switched both GitHub Actions workflows to `npm ci`. |
| Build Artifact Leakage in Public Assets | `public/assets/aistudio/` | — | Internal audit and mockup files placed under `public/assets/aistudio/` were copied into production `dist/`. | Low | Fixed | Removed `public/assets/aistudio/` so `vite build` produces a clean `dist/` directory free of internal `*aistudio*` artifacts. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Local Preference Allowlist | `src/db/validate.ts` | Only keys explicitly listed in `PREF_KEYS` (within `MAX_PREF_LEN`) are accepted when restoring JSON backups; unknown keys are ignored. |
| Atomic Backup Restore with Rollback | `src/db/database.ts` | Validates the entire backup payload first, captures IndexedDB and `localStorage` snapshots, runs table writes inside a single Dexie transaction, and rolls back if any storage step fails. |
| Production Content Security Policy | `vite.config.ts` | Injects a strict `Content-Security-Policy` meta tag (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`) during production builds and binds the dev server to `localhost` by default. |
| Safe DOM & Offline Architecture | `src/` | Zero usage of `innerHTML`, `eval`, or `dangerouslySetInnerHTML`, zero outbound API calls or server routes, and offline-bundled fonts. |
| Package Advisory Triage | `package.json`, `package-lock.json` | Remaining `npm audit` notices only affect build/dev-time tooling (`@capacitor/cli` v6 transitive `rimraf`/`tar` and dev-server `esbuild`). Upgrading `@capacitor/cli` to v8 is intentionally avoided while Capacitor core/plugins remain on v6. |

## PoC Verification

### Oversized Backup Import Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unbounded File Read on Backup Import |
| Impact | Medium |
| Affected File | `src/components/Profil.tsx:175` |
| Test Scenario | Selecting or importing a `25 MB` JSON backup file (`26,214,400` bytes, exceeding `MAX_BACKUP_FILE_BYTES = 20,971,520`). |

#### How It Was Fixed
Added a pre-read file size check (`assertBackupFileSize`) in `src/db/backupFile.ts` and invoked it in both the file picker handler (`pickImport`) and the confirmation handler (`doImport`) in `src/components/Profil.tsx` before `exportJson()` or `file.text()` executes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | User selects a `25 MB` file in the backup import `<input type="file">` triggering `pickImport` (`src/components/Profil.tsx:170`). | File handle enters handler |
| 2 | `assertBackupFileSize(file)` runs at `src/components/Profil.tsx:176` (`src/db/backupFile.ts:16–21`) and sees `file.size > MAX_BACKUP_FILE_BYTES`. | Throws size-limit error immediately; `pendingImport` stays null |
| 3 | Even if `doImport` (`src/components/Profil.tsx:186`) is invoked directly with an oversized `pendingImport`, `assertBackupFileSize(file)` runs at line 192 before `exportJson()` (line 195) and `await file.text()` (line 202). | **Handled Safely** (no full-file string allocation or parser execution) |

#### Conclusion
**Fix Verified** - Any backup file larger than 20 MB is rejected before `file.text()` reads its contents into browser memory, as covered by `src/db/backupFile.test.ts`.
