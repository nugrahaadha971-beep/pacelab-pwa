// Helper format murni untuk pace dan durasi tampilan (tanpa DOM/I/O).

export function fmtPace(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const x = Math.max(0, Math.round(sec));
  return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
}

/** "5:45 /km" untuk satu pace. */
export const fmtKm = (secPerKm: number): string => `${fmtPace(secPerKm)} /km`;

/** Rentang pace santai, mis. "8:46–9:16 /km". */
export function fmtRangeKm(centerSecPerKm: number, spread = 15): string {
  return `${fmtPace(centerSecPerKm - spread)}–${fmtPace(centerSecPerKm + spread)} /km`;
}
