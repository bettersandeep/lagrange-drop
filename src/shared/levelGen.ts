import { DEBRIS_RADIUS, HZ, LAUNCH_ALTITUDE, ROT_STEPS, dir, normalizeSpin, partsCost, sanitizeDebrisPos, simulate } from './physics';
import { dayNumberOf, int, mulberry32, pick, range, seedOf, type Rng } from './prng';
import type { BiomeId, Circle, Debris, DebrisVariant, Level, Part, PartKind, Vec2 } from './types';

export interface Biome {
  id: BiomeId;
  name: string;
  /** Hex colors for the client scene. */
  colors: { planet: number; accent: number; ocean: number; clouds: number; atmosphere: number; sky: number };
  planetRadius: [number, number];
  mu: [number, number];
  asteroids: number;
  bounds: number;
}

export const BIOMES: readonly Biome[] = [
  {
    id: 'meadow',
    name: 'Mossy Meadow',
    colors: { planet: 0x7cc47f, accent: 0xf6e7a1, ocean: 0x3f7fbf, clouds: 0xffffff, atmosphere: 0xb8f2c8, sky: 0x1b2440 },
    planetRadius: [2.6, 3.2],
    mu: [260, 320],
    asteroids: 3,
    bounds: 22,
  },
  {
    id: 'glacier',
    name: 'Glacier Pearl',
    colors: { planet: 0xbfe3f5, accent: 0x7fb6e0, ocean: 0x4a78b0, clouds: 0xf4fbff, atmosphere: 0xd6f0ff, sky: 0x17213a },
    planetRadius: [2.4, 3.0],
    mu: [220, 280],
    asteroids: 4,
    bounds: 21,
  },
  {
    id: 'coral',
    name: 'Coral Lagoon',
    colors: { planet: 0x4fb3bf, accent: 0xff8e7a, ocean: 0x1f6f99, clouds: 0xfff3ea, atmosphere: 0x9fe7ef, sky: 0x13253a },
    planetRadius: [2.8, 3.4],
    mu: [280, 340],
    asteroids: 4,
    bounds: 23,
  },
  {
    id: 'ember',
    name: 'Ember Hearth',
    colors: { planet: 0xe07a4f, accent: 0xffc46b, ocean: 0x5a2630, clouds: 0xffe2c4, atmosphere: 0xffb38a, sky: 0x2a1a2e },
    planetRadius: [3.0, 3.6],
    mu: [320, 380],
    asteroids: 5,
    bounds: 22,
  },
  {
    id: 'candy',
    name: 'Candy Dunes',
    colors: { planet: 0xf2a7c9, accent: 0xa8e6cf, ocean: 0xa77ad6, clouds: 0xfff0f7, atmosphere: 0xffd1e8, sky: 0x24193a },
    planetRadius: [2.5, 3.1],
    mu: [240, 300],
    asteroids: 3,
    bounds: 21,
  },
];

const STARTER_USERS = [
  'CozyComet', 'NebulaNana', 'OrbitOtter', 'RocketRaccoon42', 'SnooPilot', 'TeaOnTitan',
  'MoonMuffin', 'PlanetPotter', 'AstroAcorn', 'GalaxyGnome', 'StardustSloth', 'CraterCrab',
] as const;

/** Aerospace livery colors for debris accents. */
export const DEBRIS_LIVERIES = [
  '#ff6b35', '#f7c548', '#2ec4b6', '#3a86ff', '#ff006e', '#8338ec',
  '#06d6a0', '#ef476f', '#ffd166', '#118ab2', '#e63946', '#a8dadc',
] as const;

/** Deterministic debris look for a username, so a player's wreck looks the same everywhere. */
export function debrisLivery(user: string): { variant: DebrisVariant; accent: string } {
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < user.length; i++) h = Math.imul(h ^ user.charCodeAt(i), 16777619);
  h >>>= 0;
  return { variant: (h % 4) as DebrisVariant, accent: DEBRIS_LIVERIES[(h >>> 2) % DEBRIS_LIVERIES.length]! };
}

export const STARTER_DEBRIS_COUNT = 12;
const DEFAULT_BUDGET = 100;
const MAX_TIME = 20;
const MAX_ATTEMPTS = 200;
/** High-orbit station radius range, well outside any unassisted launch arc. */
const STATION_R_MIN = 10.5;
const STATION_R_MAX = 13.5;
/** The reference build must deliver at zero spin and a hair either side of it. */
const REFERENCE_SPINS = [0, 0.001, normalizeSpin(-0.001)];
/** Planet spins checked for a 0-part direct shot: every 15 degrees. */
export const EXPLOIT_SPINS = Array.from({ length: 24 }, (_, k) => (k * Math.PI) / 12);
/** An empty build must stay at least this far inside the station's near edge at every checked spin. */
const UNASSISTED_MARGIN = 1;

/**
 * True if no planet spin lets an empty build reach the station. The free arc must not deliver at
 * any of the 24 checked spins, and must stay clear of the station's orbit, which also covers the
 * spins between them.
 */
export function unassistedSafe(level: Level): boolean {
  const reach = Math.sqrt(dist2(level.station)) - level.station.radius - UNASSISTED_MARGIN;
  return EXPLOIT_SPINS.every((launchSpin) => {
    const r = simulate(level, [], { launchSpin });
    if (r.outcome === 'delivered') return false;
    for (let i = 0; 2 * i < r.path.length; i++) if (dist2(pathAt(r.path, i)) > reach * reach) return false;
    return true;
  });
}

export interface GeneratedLevel {
  level: Level;
  /** Known-good parts that deliver the rocket. Server-side only; never send to clients. */
  reference: Part[];
  attempts: number;
}

export const biomeOf = (id: BiomeId) => BIOMES.find((b) => b.id === id)!;

/** Biomes rotate daily so consecutive days always look different. */
export function generateDailyLevel(dayKey: string): GeneratedLevel {
  const dayNumber = dayNumberOf(dayKey);
  const biome = BIOMES[(((dayNumber - 1) % BIOMES.length) + BIOMES.length) % BIOMES.length]!;
  return generateLevel(seedOf(dayKey), { dayKey, dayNumber, biome });
}

const pathAt = (path: number[], i: number): Vec2 => ({ x: path[2 * i]!, z: path[2 * i + 1]! });

/** Minimum distance from point to the first `steps` samples of a path. */
function pathClearance(path: number[], steps: number, p: Vec2): number {
  let best = Infinity;
  for (let i = 0; i <= steps && 2 * i < path.length; i++) {
    const dx = path[2 * i]! - p.x;
    const dz = path[2 * i + 1]! - p.z;
    best = Math.min(best, dx * dx + dz * dz);
  }
  return Math.sqrt(best);
}

/** Squared distance from the planet center. */
const dist2 = (p: Vec2) => p.x * p.x + p.z * p.z;
const dist = (a: Vec2, b: Vec2) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z));

/** Uniform point in an annulus via rejection sampling (no trig, keeps output engine-independent). */
function pointInAnnulus(rng: Rng, rMin: number, rMax: number): Vec2 {
  for (;;) {
    const p = { x: range(rng, -rMax, rMax), z: range(rng, -rMax, rMax) };
    const r = Math.sqrt(p.x * p.x + p.z * p.z);
    if (r >= rMin && r <= rMax) return p;
  }
}

/** Rotation steps whose direction is within 15..60 degrees of `v` (a real but natural turn). */
function turnSteps(v: Vec2): number[] {
  const len = Math.sqrt(v.x * v.x + v.z * v.z);
  const out: number[] = [];
  for (let r = 0; r < ROT_STEPS; r++) {
    const d = dir(r);
    const c = (d.x * v.x + d.z * v.z) / len;
    if (c >= 0.5 && c < 0.97) out.push(r);
  }
  return out;
}

/**
 * Builds a layout backwards from a known solution: fly the rocket with reference parts, put the
 * station where it ends up, then scatter hazards clear of that path. A final simulation confirms
 * the reference delivers and an empty build does not.
 */
export function generateLevel(
  seed: number,
  meta: { dayKey: string; dayNumber: number; biome: Biome },
): GeneratedLevel {
  const rng = mulberry32(seed);
  const { biome } = meta;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const planetR = range(rng, ...biome.planetRadius);
    const mu = range(rng, ...biome.mu);
    // Launch pad on the equator. The rocket lifts off vertically and its gravity turn pitches it
    // onto a prograde heading (counter-clockwise, +6 steps = tangent) 15-30 degrees above the horizon.
    // The ascent burn already gains altitude, so burnout speed is 0.68-0.78 of circular speed at the
    // pad: apoapsis stays near 2x the pad radius, far inside the high-orbit station.
    const theta = int(rng, ROT_STEPS);
    const launchR = planetR + LAUNCH_ALTITUDE;
    const ld = dir(theta);
    const heading = (theta + 4 + int(rng, 2)) % ROT_STEPS;
    const speed = Math.sqrt(mu / launchR) * range(rng, 0.68, 0.78);

    const level: Level = {
      id: meta.dayKey,
      dayKey: meta.dayKey,
      dayNumber: meta.dayNumber,
      seed,
      biome: biome.id,
      planet: { radius: planetR, mu },
      launch: { x: ld.x * launchR, z: ld.z * launchR, rot: heading, speed },
      station: { x: 1e6, z: 1e6, radius: 0.9 }, // placed below
      asteroids: [],
      debris: [],
      budget: DEFAULT_BUDGET,
      par: 0,
      bounds: biome.bounds,
      maxTime: MAX_TIME,
    };

    // 1. Boost ring on the free-flight path, turning the rocket 15-60 degrees.
    const free = simulate(level, []);
    const i1 = Math.round(range(rng, 0.6, 1.6) * HZ);
    if (free.steps <= i1 + 1) continue;
    const p1 = pathAt(free.path, i1);
    const prev = pathAt(free.path, i1 - 1);
    const turns = turnSteps({ x: p1.x - prev.x, z: p1.z - prev.z });
    if (turns.length === 0) continue;
    const reference: Part[] = [{ id: 'ref-ring', kind: 'ring', x: p1.x, z: p1.z, rot: pick(rng, turns) }];

    // 2. Optional second part near the boosted path for variety.
    if (rng() < 0.6) {
      const boosted = simulate(level, reference);
      const i = i1 + Math.round(range(rng, 0.6, 1.2) * HZ);
      if (boosted.steps > i + 1) {
        const p = pathAt(boosted.path, i);
        const q = pathAt(boosted.path, i - 1);
        const kind = pick<PartKind>(rng, ['buoy', 'sail', 'repulsor']);
        const len = dist(p, q);
        const nx = -(p.z - q.z) / len;
        const nz = (p.x - q.x) / len;
        const off = kind === 'sail' ? 0 : range(rng, 1.4, 2.4) * (rng() < 0.5 ? 1 : -1);
        const turns2 = turnSteps({ x: q.x - p.x, z: q.z - p.z }); // sail normal faces the rocket
        reference.push({
          id: `ref-${kind}`,
          kind,
          x: p.x + nx * off,
          z: p.z + nz * off,
          rot: turns2.length ? pick(rng, turns2) : 0,
        });
      }
    }

    // 3. Station in high orbit, where the reference flight first climbs past a random radius.
    const ref = simulate(level, reference);
    if (!ref.events.some((e) => e.type === 'ring')) continue;
    const stationR = range(rng, STATION_R_MIN, STATION_R_MAX);
    let i2 = i1 + HZ;
    while (i2 <= ref.steps && dist2(pathAt(ref.path, i2)) < stationR * stationR) i2++;
    if (i2 > ref.steps) continue;
    const st = pathAt(ref.path, i2);
    if (dist2(st) > STATION_R_MAX * STATION_R_MAX) continue; // fast step overshot the high-orbit band
    level.station = { ...st, radius: 0.9 };

    // 4. Hazards and starter debris, kept clear of the reference path, launch, and station.
    const scatter = (count: number, radiusOf: () => number, clearance: number, debris = false): Circle[] => {
      const out: Circle[] = [];
      for (let tries = 0; out.length < count && tries < count * 60; tries++) {
        const radius = radiusOf();
        const p = pointInAnnulus(rng, planetR + 1.5, biome.bounds - 1.5);
        if (debris) {
          // Only accept points the sanitizer leaves as they are, so starter debris is never pushed.
          const safe = sanitizeDebrisPos(level, p.x, p.z);
          if (!safe || safe.x !== p.x || safe.z !== p.z) continue;
        }
        const pad = radius + clearance;
        if (pathClearance(ref.path, i2, p) < pad) continue;
        if (dist(p, level.launch) < pad + 0.5 || dist(p, level.station) < pad + 0.5) continue;
        if ([...level.asteroids, ...out].some((o) => dist(o, p) < o.radius + radius + 0.6)) continue;
        out.push({ ...p, radius });
      }
      return out;
    };
    level.asteroids = scatter(biome.asteroids, () => range(rng, 0.45, 0.85), 1.0);
    const sats = scatter(STARTER_DEBRIS_COUNT, () => DEBRIS_RADIUS, 0.8, true);
    if (level.asteroids.length < biome.asteroids || sats.length < STARTER_DEBRIS_COUNT) continue;
    level.debris = sats.map(
      (s, i): Debris => ({ id: `starter-${i}`, x: s.x, z: s.z, user: STARTER_USERS[i]!, ...debrisLivery(STARTER_USERS[i]!) }),
    );

    // 5. Solvability sanity check. Asteroids pull the rocket, so this re-flight (with them in
    // place) is what proves the reference still delivers.
    if (REFERENCE_SPINS.some((launchSpin) => simulate(level, reference, { launchSpin }).outcome !== 'delivered')) continue;
    if (!unassistedSafe(level)) continue;

    level.par = partsCost(reference);
    return { level, reference, attempts: attempt };
  }
  throw new Error(`levelGen: no solvable layout for seed ${seed}`);
}
