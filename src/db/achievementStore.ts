import {
  evaluateAchievementsFromData,
  mergeAchievementRecords,
  type AchievementId,
  type AchievementRecord,
  type AchievementStatus,
} from '../analytics/achievements.ts';
import type { UserProfile, Workout } from '../analytics/types.ts';
import { db } from './database.ts';
import { normalizeAchievements } from './validate.ts';

export const ACHIEVEMENTS_KEY = 'laju_achievements_v1';

export function loadAchievementsLocal(): AchievementRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(ACHIEVEMENTS_KEY);
    if (!raw) return [];
    return normalizeAchievements(JSON.parse(raw)) ?? [];
  } catch {
    return [];
  }
}

export function saveAchievementsLocal(records: ReadonlyArray<AchievementRecord>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ACHIEVEMENTS_KEY, JSON.stringify(records));
  } catch {
    /* penyimpanan lokal penuh / tidak tersedia */
  }
}

export async function loadAchievements(): Promise<AchievementRecord[]> {
  const local = loadAchievementsLocal();
  let dexieRows: AchievementRecord[] = [];
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.toArray === 'function') {
      dexieRows = normalizeAchievements(await db.achievements.toArray()) ?? [];
    }
  } catch {
    /* fallback ke localStorage */
  }

  return mergeAchievementRecords(local, dexieRows);
}

export async function saveAchievements(records: ReadonlyArray<AchievementRecord>): Promise<void> {
  const list = [...records];
  saveAchievementsLocal(list);
  try {
    if (typeof indexedDB !== 'undefined' && db.achievements && typeof db.achievements.bulkPut === 'function') {
      await db.achievements.clear();
      if (list.length > 0) {
        await db.achievements.bulkPut(list);
      }
    }
  } catch {
    /* abaikan bila IndexedDB tidak tersedia */
  }
}

export async function markAchievementsNotified(ids: ReadonlyArray<AchievementId>): Promise<AchievementRecord[]> {
  if (ids.length === 0) return loadAchievements();
  const idSet = new Set<AchievementId>(ids);
  const existing = await loadAchievements();
  const next = existing.map((rec) =>
    idSet.has(rec.id) ? { ...rec, notifiedLevel: rec.level } : rec,
  );
  await saveAchievements(next);
  return next;
}

function recordsChanged(
  prev: ReadonlyArray<AchievementRecord>,
  next: ReadonlyArray<AchievementRecord>,
): boolean {
  if (prev.length !== next.length) return true;
  const prevMap = new Map(prev.map((r) => [r.id, r]));
  for (const r of next) {
    const p = prevMap.get(r.id);
    if (!p || p.level !== r.level || p.notifiedLevel !== r.notifiedLevel) return true;
  }
  return false;
}

export async function evaluateAchievements(opts?: {
  workouts?: ReadonlyArray<Workout>;
  profile?: UserProfile | null;
  now?: number;
}): Promise<{
  statuses: AchievementStatus[];
  records: AchievementRecord[];
  newlyUnlocked: AchievementStatus[];
  totalLevelsUnlocked: number;
  maxLevelsTotal: number;
}> {
  const now = opts?.now ?? Date.now();
  const workouts = opts?.workouts ?? (await db.workouts.toArray());
  const profile = opts?.profile !== undefined ? opts.profile : ((await db.userProfile.get('default')) ?? null);
  const existing = await loadAchievements();

  const result = evaluateAchievementsFromData({
    workouts,
    profile,
    existing,
    now,
  });

  if (recordsChanged(existing, result.records)) {
    await saveAchievements(result.records);
  }

  return result;
}
