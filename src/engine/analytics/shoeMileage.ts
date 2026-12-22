// Kalkulasi jarak tempuh sepatu murni (tanpa I/O/localStorage).
import { isValidIso, isoFromLocal } from '../dates.ts';
import type { ShoeConfig, ShoeItem, ShoeMileage, ShoeMileageEntry, ShoeStatus, Workout } from '../types.ts';

export const DEFAULT_MAX_KM = 800;

export const DEFAULT_SHOE: ShoeConfig = {
  name: 'Sepatu Utama',
  initialKm: 0,
  maxKm: DEFAULT_MAX_KM,
  startDate: '',
};

const roundKm2 = (n: number): number => Math.round(n * 100) / 100;

function parseKm(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? roundKm2(raw) : null;
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().replace(/,/g, '.');
  if (!normalized || !/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const parsed = parseFloat(normalized);
  return Number.isFinite(parsed) ? roundKm2(parsed) : null;
}

function normalizeItems(raw: ReadonlyArray<ShoeItem>): ShoeItem[] {
  const seen = new Set<string>();
  const items: ShoeItem[] = [];
  for (const r of raw) {
    if (!r || typeof r.id !== 'string' || !r.id.trim() || seen.has(r.id.trim())) continue;
    const id = r.id.trim();
    seen.add(id);
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : DEFAULT_SHOE.name;
    const parsedInitial = parseKm(r.initialKm);
    const parsedMax = parseKm(r.maxKm);
    const retired = r.retired === true;
    items.push({
      id,
      name,
      initialKm: parsedInitial !== null && parsedInitial >= 0 ? parsedInitial : 0,
      maxKm: parsedMax !== null && parsedMax > 0 ? parsedMax : DEFAULT_MAX_KM,
      isDefault: !retired && r.isDefault === true,
      ...(retired ? { retired: true } : {}),
    });
  }
  const active = items.filter((s) => !s.retired);
  if (active.length > 0) {
    const firstDefaultId = active.find((s) => s.isDefault)?.id ?? active[0].id;
    return items.map((s) => ({ ...s, isDefault: !s.retired && s.id === firstDefaultId }));
  }
  return items.map((s) => ({ ...s, isDefault: false }));
}

function toMileage(totalKmRaw: number, maxKmRaw: number): ShoeMileage {
  const maxKm = Number.isFinite(maxKmRaw) && maxKmRaw > 0 ? maxKmRaw : DEFAULT_MAX_KM;
  const totalKm = roundKm2(totalKmRaw);
  const remainingKm = roundKm2(Math.max(0, maxKm - totalKm));
  const rawPct = (totalKm / maxKm) * 100;
  const pct = Math.round(rawPct * 10) / 10;
  const status: ShoeStatus = rawPct >= 95 ? 'replace' : rawPct >= 75 ? 'warn' : 'good';
  return { totalKm, remainingKm, pct, status };
}

export function calcAllShoesMileage(
  workouts: ReadonlyArray<Pick<Workout, 'distanceKm' | 'shoeId'>>,
  shoes: ReadonlyArray<ShoeItem>,
): ShoeMileageEntry[] {
  const active = normalizeItems(shoes).filter((s) => !s.retired);
  return active.map((shoe) => {
    const initialKm = Number.isFinite(shoe.initialKm) && shoe.initialKm >= 0 ? roundKm2(shoe.initialKm) : 0;
    const loggedKm = roundKm2(
      workouts.reduce((sum, w) => {
        if (!Number.isFinite(w.distanceKm) || w.distanceKm <= 0) return sum;
        return w.shoeId === shoe.id ? sum + w.distanceKm : sum;
      }, 0),
    );
    return {
      shoe,
      loggedKm,
      ...toMileage(initialKm + loggedKm, shoe.maxKm),
    };
  });
}

export function calcShoeMileage(
  workouts: ReadonlyArray<Pick<Workout, 'date' | 'distanceKm'>>,
  shoe: ShoeConfig,
): ShoeMileage {
  const startIso = shoe.startDate && isValidIso(shoe.startDate.trim()) ? shoe.startDate.trim() : '';
  const initialKm = Number.isFinite(shoe.initialKm) && shoe.initialKm >= 0 ? shoe.initialKm : 0;
  const maxKm = Number.isFinite(shoe.maxKm) && shoe.maxKm > 0 ? shoe.maxKm : DEFAULT_SHOE.maxKm;

  const loggedKm = workouts.reduce((sum, w) => {
    if (!Number.isFinite(w.distanceKm) || w.distanceKm <= 0) return sum;
    if (startIso && isoFromLocal(w.date) < startIso) return sum;
    return sum + w.distanceKm;
  }, 0);

  return toMileage(initialKm + loggedKm, maxKm);
}
