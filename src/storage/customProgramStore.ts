// Penyimpanan lokal (Dexie IndexedDB + fallback localStorage) untuk CustomProgram & ekspor/impor JSON.
import { db } from '../db/database.ts';
import {
  normalizeCustomProgram,
  type CustomProgram,
} from '../plans/customProgramModel.ts';

export * from '../plans/customProgramModel.ts';

export const CUSTOM_PROGRAMS_KEY = 'laju_custom_programs_v1';
export const ACTIVE_CUSTOM_PROGRAM_ID_KEY = 'laju_active_custom_program_v1';

let lastProgramStorageError: string | null = null;

/** Mengambil pesan kesalahan penyimpanan program terakhir (null bila berhasil). */
export function getLastProgramStorageError(): string | null {
  return lastProgramStorageError;
}

function getProgramTimestamp(p: CustomProgram): number {
  return p.updatedAt ?? p.createdAt ?? 0;
}

/** Merge program dari Dexie & localStorage berdasarkan `id`, memilih `updatedAt` terbaru. */
export function mergeCustomProgramsById(
  dexieRows: readonly CustomProgram[],
  localRows: readonly CustomProgram[],
): CustomProgram[] {
  const byId = new Map<string, CustomProgram>();
  for (const row of dexieRows) {
    byId.set(row.id, row);
  }
  for (const row of localRows) {
    const prev = byId.get(row.id);
    if (!prev || getProgramTimestamp(row) >= getProgramTimestamp(prev)) {
      byId.set(row.id, row);
    }
  }
  return [...byId.values()].sort((a, b) => getProgramTimestamp(b) - getProgramTimestamp(a));
}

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

function saveCustomProgramsLocal(programs: CustomProgram[]): { ok: boolean; error?: string } {
  try {
    if (typeof localStorage === 'undefined') return { ok: false, error: 'localStorage tidak tersedia.' };
    localStorage.setItem(CUSTOM_PROGRAMS_KEY, JSON.stringify(programs));
    return { ok: true };
  } catch (err) {
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'Penyimpanan lokal penuh atau tidak tersedia.';
    return { ok: false, error: msg };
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

export function setActiveCustomProgramId(id: string | null): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    if (!id || !id.trim()) localStorage.removeItem(ACTIVE_CUSTOM_PROGRAM_ID_KEY);
    else localStorage.setItem(ACTIVE_CUSTOM_PROGRAM_ID_KEY, id.trim());
    return true;
  } catch (err) {
    lastProgramStorageError =
      err instanceof Error && err.message
        ? `Gagal menyimpan ID program aktif: ${err.message}`
        : 'Gagal menyimpan ID program aktif: penyimpanan lokal penuh.';
    return false;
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

    const merged = mergeCustomProgramsById(normalizedDexie, local);
    if (merged.length === 0) return [];

    // Sinkronkan localStorage dengan hasil merge tanpa menimpa data yang lebih baru.
    const localWrite = saveCustomProgramsLocal(merged);
    if (!localWrite.ok) {
      lastProgramStorageError = `Gagal menyinkronkan cache program: ${localWrite.error}`;
    }

    // Kirim balik ke Dexie bila ada program yang hanya ada di localStorage atau lebih baru.
    const dexieById = new Map(normalizedDexie.map((p) => [p.id, p]));
    const needDexiePut = merged.filter((p) => {
      const prev = dexieById.get(p.id);
      return !prev || getProgramTimestamp(p) > getProgramTimestamp(prev);
    });
    if (needDexiePut.length > 0 && typeof db.customPrograms.bulkPut === 'function') {
      try {
        await db.customPrograms.bulkPut(needDexiePut);
      } catch (err) {
        lastProgramStorageError =
          err instanceof Error && err.message
            ? `Gagal menyinkronkan program ke IndexedDB: ${err.message}`
            : 'Gagal menyinkronkan program ke IndexedDB.';
      }
    }
    return merged;
  } catch (err) {
    lastProgramStorageError =
      err instanceof Error && err.message
        ? `Gagal membaca IndexedDB program: ${err.message}`
        : 'Gagal membaca IndexedDB program.';
    return local;
  }
}

export async function saveCustomProgram(program: CustomProgram): Promise<CustomProgram> {
  const now = Date.now();
  const normalized = normalizeCustomProgram({
    ...program,
    createdAt: program.createdAt ?? now,
    updatedAt: Math.max(now, program.updatedAt ?? 0),
  });
  if (!normalized) {
    throw new Error('Data program kustom tidak valid untuk disimpan.');
  }

  lastProgramStorageError = null;
  let dexieExisting: CustomProgram[] = [];
  const dexieReady = canUseDexieTable();
  if (dexieReady) {
    try {
      const rows = await db.customPrograms.toArray();
      dexieExisting = rows
        .map((item) => normalizeCustomProgram(item))
        .filter((p): p is CustomProgram => p !== null);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `Gagal membaca IndexedDB sebelum menyimpan program: ${err.message}`
          : 'Gagal membaca IndexedDB sebelum menyimpan program.';
      lastProgramStorageError = msg;
      throw new Error(msg);
    }
  }

  const mergedExisting = mergeCustomProgramsById(dexieExisting, loadCustomProgramsLocal());
  const nextList = [
    ...mergedExisting.filter((p) => p.id !== normalized.id),
    normalized,
  ].sort((a, b) => getProgramTimestamp(b) - getProgramTimestamp(a));

  const localRes = saveCustomProgramsLocal(nextList);
  let dexieOk = false;
  let dexieError: string | undefined;

  if (dexieReady) {
    try {
      await db.customPrograms.put(normalized);
      dexieOk = true;
    } catch (err) {
      dexieError =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menulis ke IndexedDB.';
    }
  }

  if (!localRes.ok && !dexieOk) {
    const msg = `Gagal menyimpan program: penyimpanan lokal penuh atau tidak tersedia (${localRes.error ?? dexieError ?? 'unknown'}).`;
    lastProgramStorageError = msg;
    throw new Error(msg);
  }

  if (!localRes.ok) {
    lastProgramStorageError = `Program tersimpan di IndexedDB, namun cache lokal penuh (${localRes.error}).`;
  } else if (dexieReady && !dexieOk) {
    lastProgramStorageError = `Program tersimpan di cache lokal, namun gagal menulis IndexedDB (${dexieError}).`;
  }

  return normalized;
}

export async function deleteCustomProgram(id: string): Promise<void> {
  lastProgramStorageError = null;
  const dexieReady = canUseDexieTable();
  let dexieOk = false;

  // BH-07: Hapus dari Dexie lebih dulu agar kegagalan IndexedDB tidak membuat program
  // hilang dari localStorage lalu "hidup kembali" saat loadCustomPrograms() berikutnya.
  if (dexieReady) {
    try {
      await db.customPrograms.delete(id);
      dexieOk = true;
    } catch (err) {
      const dexieError =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menghapus dari IndexedDB.';
      const msg = `Gagal menghapus program dari IndexedDB: ${dexieError}`;
      lastProgramStorageError = msg;
      throw new Error(msg);
    }
  }

  const existing = loadCustomProgramsLocal();
  const localRes = saveCustomProgramsLocal(existing.filter((p) => p.id !== id));
  if (getActiveCustomProgramId() === id) {
    setActiveCustomProgramId(null);
  }

  if (!localRes.ok && !dexieOk) {
    const msg = `Gagal menghapus program: penyimpanan lokal tidak tersedia (${localRes.error ?? 'unknown'}).`;
    lastProgramStorageError = msg;
    throw new Error(msg);
  }
  if (!localRes.ok) {
    lastProgramStorageError = `Gagal memperbarui cache lokal saat menghapus program (${localRes.error}).`;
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
