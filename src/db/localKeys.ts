import { SCHEDULE_KEY, PLAN_MODE_KEY, MAF_ADJ_KEY } from '../plans/scheduleStore.ts';
import { SHOES_KEY, SHOE_KEY } from '../plans/shoeStore.ts';
import { K5_KEY } from '../plans/k5Store.ts';
import { RACE_DAY_CHECKLIST_PREFIX, RACE_DAY_WELCOMED_PREFIX } from '../plans/raceDay.ts';
import { DAILY_SLEEP_STORAGE_KEY } from '../analytics/engineV2Types.ts';
import { BACKUP_KEY } from './backupReminder.ts';

/** Semua kunci localStorage milik LAJU. Dihapus oleh "Hapus semua data lokal". */
export const ALL_LOCAL_KEYS: readonly string[] = [
  SCHEDULE_KEY,
  SHOES_KEY,
  SHOE_KEY,
  PLAN_MODE_KEY,
  MAF_ADJ_KEY,
  K5_KEY,
  BACKUP_KEY,
  DAILY_SLEEP_STORAGE_KEY,
  'laju_custom_programs_v1',
  'laju_active_custom_program_v1',
  'laju_achievements_v1',
];

/** Pemetaan kunci lama PACELAB ke kunci baru LAJU untuk migrasi otomatis tanpa kehilangan data. */
export const LEGACY_LOCAL_KEY_MAP: ReadonlyArray<readonly [legacyKey: string, nextKey: string]> = [
  ['pacelab.schedule', SCHEDULE_KEY],
  ['pacelab_shoes', SHOES_KEY],
  ['pacelab_shoe', SHOE_KEY],
  ['pacelab.planMode', PLAN_MODE_KEY],
  ['pacelab.mafAdj', MAF_ADJ_KEY],
  ['pacelab.k5', K5_KEY],
  ['pacelab.lastBackup', BACKUP_KEY],
];

/** Memigrasikan seluruh kunci localStorage lama PACELAB ke kunci LAJU secara idempoten (1 kali). */
export function migrateLegacyLocalStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): number {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!target) return 0;

  let migrated = 0;
  for (const [legacyKey, nextKey] of LEGACY_LOCAL_KEY_MAP) {
    try {
      if (target.getItem(nextKey) !== null) continue;
      const legacyVal = target.getItem(legacyKey);
      if (legacyVal !== null) {
        target.setItem(nextKey, legacyVal);
        migrated += 1;
      }
    } catch {
      /* penyimpanan tidak tersedia atau penuh: abaikan */
    }
  }
  return migrated;
}

/** Menghapus seluruh kunci LAJU (termasuk kunci lama PACELAB) dari Storage, mengembalikan jumlah yang gagal dihapus. */
export function wipeLocalKeys(
  storage: Pick<Storage, 'removeItem'> & Partial<Pick<Storage, 'length' | 'key'>>,
): number {
  let failed = 0;
  const keysToRemove = new Set<string>([
    ...ALL_LOCAL_KEYS,
    ...LEGACY_LOCAL_KEY_MAP.map(([legacyKey]) => legacyKey),
    'laju_sleep_score_v1',
    'laju_db_migrated_v1',
    'laju_schema_version',
  ]);
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    const dynamicKeys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      try {
        const keyName = storage.key(i);
        if (typeof keyName === 'string') dynamicKeys.push(keyName);
      } catch {
        /* abaikan bila akses key gagal */
      }
    }
    for (const keyName of dynamicKeys) {
      if (
        keyName.startsWith(RACE_DAY_CHECKLIST_PREFIX) ||
        keyName.startsWith(RACE_DAY_WELCOMED_PREFIX)
      ) {
        keysToRemove.add(keyName);
      }
    }
  }
  for (const k of keysToRemove) {
    try {
      storage.removeItem(k);
    } catch {
      failed += 1;
    }
  }
  return failed;
}
