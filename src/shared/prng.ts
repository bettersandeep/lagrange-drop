/** FNV-1a 32-bit string hash. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export type Rng = () => number;

/** Mulberry32: returns floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const range = (rng: Rng, min: number, max: number) => min + (max - min) * rng();
export const int = (rng: Rng, n: number) => Math.floor(rng() * n);
export const pick = <T>(rng: Rng, arr: readonly T[]): T => arr[int(rng, arr.length)]!;

/** UTC day key, e.g. "2026-12-08". */
export const dayKeyOf = (d: Date = new Date()) => d.toISOString().slice(0, 10);

export const EPOCH_DAY = '2026-12-08';
export const dayNumberOf = (dayKey: string) =>
  Math.round((Date.parse(dayKey) - Date.parse(EPOCH_DAY)) / 86_400_000) + 1;

export const seedOf = (dayKey: string) => hashString(`lagrange-drop:${dayKey}`);
