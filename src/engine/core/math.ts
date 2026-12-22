// Helper aritmetika & waktu murni bersama untuk seluruh grup di src/engine/.
export const DAY_MS = 86_400_000;

export const safeDivide = (num: number, den: number, fallback = 0): number => {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return fallback;
  const q = num / den;
  return Number.isFinite(q) ? q : fallback;
};
