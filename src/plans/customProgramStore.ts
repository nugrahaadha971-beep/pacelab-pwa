// Penyimpanan lokal (Dexie IndexedDB + fallback localStorage) untuk CustomProgram & ekspor/impor JSON.
import { db } from '../db/database.ts';
import {
  normalizeCustomProgram,
  type CustomProgram,
} from './customProgramModel.ts';

export * from './customProgramModel.ts';

export const CUSTOM_PROGRAMS_KEY = 'laju_custom_programs_v1';
export const ACTIVE_CUSTOM_PROGRAM_ID_KEY = 'laju_active_custom_program_v1';

export function loadCustomProgramsLocal(): CustomProgram[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_PROGRAMS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((item) => normalizeCustomProgram(item))
      .filter((p): p is CustomProgram => p !== null);
  } catch {
    return [];
  }
}

function saveCustomProgramsLocal(programs: CustomProgram[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CUSTOM_PROGRAMS_KEY, JSON.stringify(programs));
  } catch {
    /* localStorage tidak tersedia atau penuh */
  }
}

export function getActiveCustomProgramId(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem(ACTIVE_CUSTOM_PROGRAM_ID_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

export function setActiveCustomProgramId(id: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!id || !id.trim()) localStorage.removeItem(ACTIVE_CUSTOM_PROGRAM_ID_KEY);
    else localStorage.setItem(ACTIVE_CUSTOM_PROGRAM_ID_KEY, id.trim());
  } catch {
    /* abaikan */
  }
}

function canUseDexieTable(): boolean {
  try {
    return (
      typeof indexedDB !== 'undefined' &&
      db?.customPrograms != null &&
      typeof db.customPrograms.toArray === 'function'
    );
  } catch {
    return false;
  }
}

export async function loadCustomPrograms(): Promise<CustomProgram[]> {
  const local = loadCustomProgramsLocal();
  if (!canUseDexieTable()) return local;

  try {
    const rows = await db.customPrograms.toArray();
    const normalizedDexie = rows
      .map((item) => normalizeCustomProgram(item))
      .filter((p): p is CustomProgram => p !== null);

    if (normalizedDexie.length > 0) {
      saveCustomProgramsLocal(normalizedDexie);
      return normalizedDexie;
    }
    if (local.length > 0) {
      await db.customPrograms.bulkPut(local);
      return local;
    }
    return [];
  } catch {
    return local;
  }
}

export async function saveCustomProgram(program: CustomProgram): Promise<CustomProgram> {
  const now = Date.now();
  const normalized = normalizeCustomProgram({
    ...program,
    createdAt: program.createdAt ?? now,
    updatedAt: now,
  });
  if (!normalized) {
    throw new Error('Data program kustom tidak valid untuk disimpan.');
  }

  const existing = loadCustomProgramsLocal();
  const nextList = [
    ...existing.filter((p) => p.id !== normalized.id),
    normalized,
  ].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  saveCustomProgramsLocal(nextList);

  if (canUseDexieTable()) {
    try {
      await db.customPrograms.put(normalized);
    } catch {
      /* fallback localStorage sudah tersimpan */
    }
  }
  return normalized;
}

export async function deleteCustomProgram(id: string): Promise<void> {
  const existing = loadCustomProgramsLocal();
  saveCustomProgramsLocal(existing.filter((p) => p.id !== id));
  if (getActiveCustomProgramId() === id) {
    setActiveCustomProgramId(null);
  }

  if (canUseDexieTable()) {
    try {
      await db.customPrograms.delete(id);
    } catch {
      /* abaikan */
    }
  }
}

export async function getActiveCustomProgram(): Promise<CustomProgram | null> {
  const list = await loadCustomPrograms();
  if (list.length === 0) return null;
  const activeId = getActiveCustomProgramId();
  if (activeId) {
    const byId = list.find((p) => p.id === activeId);
    if (byId) return byId;
  }
  return list.find((p) => p.status === 'active') ?? null;
}
