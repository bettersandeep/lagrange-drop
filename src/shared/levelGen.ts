import { DEBRIS_RADIUS, HZ, LAUNCH_ALTITUDE, ROT_STEPS, dir, normalizeSpin, partsCost, sanitizeDebrisPos, simulate } from './physics';
import { dayNumberOf, int, mulberry32, pick, range, seedOf, type Rng } from './prng';
import type { BiomeId, Circle, DailyBonus, Debris, DebrisVariant, Level, LevelAnomaly, LevelTheme, Part, PartKind, Vec2 } from './types';

export interface Biome {
  id: BiomeId;
  name: string;
  /** Hex colors for the client scene. */
  colors: { planet: number; accent: number; ocean: number; clouds: number; atmosphere: number; sky: number };
  planetRadius: [number, number];
  mu: [number, number];
  bounds: number;
}

export const BIOMES: readonly Biome[] = [
  {
    id: 'meadow',
    name: 'Earth',
    colors: { planet: 0x7cc47f, accent: 0xf6e7a1, ocean: 0x3f7fbf, clouds: 0xffffff, atmosphere: 0xb8f2c8, sky: 0x1b2440 },
    planetRadius: [2.6, 3.2],
    mu: [260, 320],
    bounds: 22,
  },
  {
    id: 'glacier',
    name: 'Europa',
    colors: { planet: 0xbfe3f5, accent: 0x7fb6e0, ocean: 0x4a78b0, clouds: 0xf4fbff, atmosphere: 0xd6f0ff, sky: 0x17213a },
    planetRadius: [2.4, 3.0],
    mu: [220, 280],
    bounds: 21,
  },
  {
    id: 'coral',
    name: 'Kepler-22b',
    colors: { planet: 0x4fb3bf, accent: 0xff8e7a, ocean: 0x1f6f99, clouds: 0xfff3ea, atmosphere: 0x9fe7ef, sky: 0x13253a },
    planetRadius: [2.8, 3.4],
    mu: [280, 340],
    bounds: 23,
  },
  {
    id: 'ember',
    name: 'Io',
    colors: { planet: 0xe07a4f, accent: 0xffc46b, ocean: 0x5a2630, clouds: 0xffe2c4, atmosphere: 0xffb38a, sky: 0x2a1a2e },
    planetRadius: [3.0, 3.6],
    mu: [320, 380],
    bounds: 22,
  },
  {
    id: 'candy',
    name: 'Enceladus',
    colors: { planet: 0xf2a7c9, accent: 0xa8e6cf, ocean: 0xa77ad6, clouds: 0xfff0f7, atmosphere: 0xffd1e8, sky: 0x24193a },
    planetRadius: [2.5, 3.1],
    mu: [240, 300],
    bounds: 21,
  },
];

/** Historic derelict space probes for seeded wrecks (clearly distinct from real Redditors). */
const PROBE_NAMES = [
  'Vanguard 1',
  'Aryabhata',
  'Sputnik 1',
  'Mariner 4',
  'Pioneer 10',
  'Luna 2',
  'Chandrayaan-1',
  'Cassini',
  'Rosetta',
  'Philae',
  'Galileo',
  'Ulysses',
];

export interface DayPlan {
  theme: LevelTheme;
  bonus: DailyBonus;
  anomaly?: LevelAnomaly;
  budget: number;
  /** Inclusive asteroid count range. */
  asteroids: [number, number];
  bannedParts: PartKind[];
  /** Reference builds in placement order; each attempt picks one. */
  builds: PartKind[][];
}

/** Weekly difficulty curve, indexed by UTC day of week (0 = Sun .. 6 = Sat). */
export const WEEK: readonly DayPlan[] = [
  {
    theme: { id: 'tight-budget', label: 'Tight Budget', note: 'Four rocks and a thin wallet. Every dollar counts.', difficulty: 'Deep Space' },
    bonus: { id: 'frugal-sun', label: 'Frugal Architect', points: 100 },
    budget: 75,
    asteroids: [4, 4],
    bannedParts: [],
    builds: [['ring', 'sail'], ['ring', 'nebula'], ['ring', 'buoy']],
  },
  {
    theme: { id: 'open-orbit', label: 'Open Orbit', note: 'All hardware online. One clean part can do it.', difficulty: 'Cadet' },
    bonus: { id: 'one-part-mon', label: 'One-Part Ace', points: 100 },
    budget: 100,
    asteroids: [1, 2],
    bannedParts: [],
    builds: [['ring']],
  },
  {
    theme: { id: 'solar-corridor', label: 'Solar Corridor', note: 'Pulsars offline. Ride the gates and the sails.', difficulty: 'Cadet' },
    bonus: { id: 'one-part-tue', label: 'Precision Pilot', points: 100 },
    budget: 95,
    asteroids: [2, 2],
    bannedParts: ['repulsor'],
    builds: [['ring'], ['ring', 'sail']],
  },
  {
    theme: { id: 'gravity-slingshot', label: 'Gravity Slingshot', note: 'Ion Gates offline. Bend your orbit with gravity and sails.', difficulty: 'Director' },
    bonus: { id: 'swift-wed', label: 'Gravity Dancer', points: 100 },
    budget: 85,
    asteroids: [3, 3],
    bannedParts: ['ring'],
    builds: [['buoy', 'sail'], ['sail', 'buoy'], ['repulsor', 'buoy']],
  },
  {
    theme: { id: 'asteroid-gauntlet', label: 'Asteroid Gauntlet', note: 'Heavy rocks pull hard. Thread the gauntlet.', difficulty: 'Director' },
    bonus: { id: 'express-thu', label: 'Express Transfer', points: 100 },
    budget: 85,
    asteroids: [3, 4],
    bannedParts: [],
    builds: [['ring'], ['ring', 'sail'], ['ring', 'nebula']],
  },
  {
    theme: { id: 'high-energy-capture', label: 'High-Energy Capture', note: 'Moonlets offline. Boost hard, then brake or push into the dock.', difficulty: 'Anomaly' },
    bonus: { id: 'capture-fri', label: 'Speed Capture', points: 100 },
    budget: 80,
    asteroids: [3, 3],
    bannedParts: ['buoy'],
    builds: [['ring', 'nebula'], ['ring', 'repulsor']],
  },
  {
    theme: { id: 'sail-and-pulsar', label: 'Sail & Pulsar', note: 'Ion Gates, Moonlets & Aerobrakes offline. Sails and pulsars only.', difficulty: 'Anomaly' },
    bonus: { id: 'minimal-sat', label: 'Minimalist', points: 100 },
    budget: 80,
    asteroids: [3, 3],
    bannedParts: ['ring', 'buoy', 'nebula'],
    builds: [['repulsor'], ['sail'], ['repulsor', 'sail']],
  },
];

/** Deterministic seeded anomaly so every week has fresh physics combinations (zero repeat monotony). */
function seededAnomaly(seed: number, dayNumber: number): LevelAnomaly | undefined {
  // Day 1 (Cadet intro) stays clean so new players learn pure gravity first; subsequent days rotate anomalies.
  if (dayNumber <= 1) return undefined;
  const rng = mulberry32(seed ^ 0x7f4a7c15);
  const roll = int(rng, 4);
  if (roll === 0) return undefined; // ~25% pure gravity days for contrast
  if (roll === 1) {
    const step = int(rng, ROT_STEPS);
    const d = dir(step);
    const mag = 0.42;
    return {
      kind: 'solar-wind',
      label: 'Solar Wind',
      note: `Steady solar wind drifts craft along ${String(step * 15).padStart(3, '0')}°.`,
      x: Number((d.x * mag).toFixed(3)),
      z: Number((d.z * mag).toFixed(3)),
    };
  }
  if (roll === 2) {
    return { kind: 'eclipse', label: 'Eclipse Shadow', note: 'Preview fades inside the planet shadow. Fly by instinct.' };
  }
  return { kind: 'gravity-inversion', label: 'Inversion Ring', note: 'An outer violet band pushes craft gently outward.', x: 10.5, z: 13.5 };
}

/** UTC day of week for a `YYYY-MM-DD` key. */
export const weekdayOf = (dayKey: string) => new Date(dayKey).getUTCDay();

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
const MAX_TIME = 20;
const MAX_ATTEMPTS = 400;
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
  const seed = seedOf(dayKey);
  const biome = BIOMES[(((dayNumber - 1) % BIOMES.length) + BIOMES.length) % BIOMES.length]!;
  const basePlan = WEEK[weekdayOf(dayKey)]!;
  const anomaly = seededAnomaly(seed, dayNumber);
  const plan: DayPlan = anomaly ? { ...basePlan, anomaly } : basePlan;
  const gen = generateLevel(seed, { dayKey, dayNumber, biome }, plan);
  gen.level.theme = plan.theme;
  gen.level.bannedParts = [...plan.bannedParts];
  // Guarantee every daily bonus is 100% achievable by calibrating against the proven reference run.
  const refRun = simulate(gen.level, gen.reference);
  const refTime = Number((refRun.time + 0.6).toFixed(1));
  const mode = dayNumber % 3;
  if (mode === 0) {
    gen.level.bonus = { id: `${plan.bonus.id}-${dayNumber}`, label: `${plan.bonus.label} (<= $${gen.level.par}M)`, points: 100, maxCost: gen.level.par };
  } else if (mode === 1) {
    gen.level.bonus = {
      id: `${plan.bonus.id}-${dayNumber}`,
      label: `${plan.bonus.label} (<= ${gen.reference.length} ${gen.reference.length === 1 ? 'part' : 'parts'})`,
      points: 100,
      maxParts: gen.reference.length,
    };
  } else {
    gen.level.bonus = { id: `${plan.bonus.id}-${dayNumber}`, label: `${plan.bonus.label} (<= ${refTime}s)`, points: 100, maxTime: refTime };
  }
  return gen;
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

/** Places one reference part at sample `i` of the current reference path. */
function placePart(rng: Rng, kind: PartKind, path: number[], i: number): Part | null {
  const p = pathAt(path, i);
  const q = pathAt(path, i - 1);
  const v = { x: p.x - q.x, z: p.z - q.z };
  const id = `ref-${kind}`;
  if (kind === 'ring' || kind === 'sail') {
    // A gate faces along the new heading; a sail's normal faces back toward the rocket.
    const turns = turnSteps(kind === 'ring' ? v : { x: -v.x, z: -v.z });
    return turns.length ? { id, kind, x: p.x, z: p.z, rot: pick(rng, turns) } : null;
  }
  if (kind === 'nebula') return { id, kind, x: p.x, z: p.z, rot: 0 };
  // Fields sit beside the path.
  const len = Math.sqrt(v.x * v.x + v.z * v.z);
  const off = range(rng, 1.4, 2.4) * (rng() < 0.5 ? 1 : -1);
  return { id, kind, x: p.x - (v.z / len) * off, z: p.z + (v.x / len) * off, rot: 0 };
}

/**
 * Builds a layout backwards from a known solution: fly the rocket with reference parts, put the
 * station where it ends up, then scatter hazards clear of that path. A final simulation confirms
 * the reference delivers, needs every one of its parts, and an empty build does not deliver.
 * `plan` defaults to Monday's open plan (used by the UGC editor's fresh layouts).
 */
export function generateLevel(
  seed: number,
  meta: { dayKey: string; dayNumber: number; biome: Biome },
  plan: DayPlan = WEEK[1]!,
): GeneratedLevel {
  const rng = mulberry32(seed);
  const { biome } = meta;
  // The level's featured build gets the first half of the attempts, then any allowed build may win.
  // Some builds (e.g. ring+nebula) rarely prove every part necessary, so this keeps them in rotation.
  if (plan.builds.some((b) => b.some((k) => plan.bannedParts.includes(k)))) throw new Error('levelGen: plan builds a banned part');
  const featured = pick(rng, plan.builds);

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
      budget: plan.budget,
      par: 0,
      bounds: biome.bounds,
      maxTime: MAX_TIME,
      ...(plan.anomaly ? { anomaly: plan.anomaly } : {}),
    };

    // 1. Reference parts, each placed on the path flown with the parts before it.
    const build = attempt <= MAX_ATTEMPTS / 2 ? featured : pick(rng, plan.builds);
    const reference: Part[] = [];
    let i1 = 0;
    for (const kind of build) {
      const path = simulate(level, reference);
      const i = i1 + Math.round((i1 ? range(rng, 0.6, 1.4) : range(rng, 0.6, 2.4)) * HZ);
      if (path.steps <= i + 1) break;
      const part = placePart(rng, kind, path.path, i);
      if (!part) break;
      reference.push(part);
      i1 = i;
    }
    if (reference.length < build.length) continue;

    // 2. Station in high orbit, where the reference flight first climbs past a random radius.
    const ref = simulate(level, reference);
    const stationR = range(rng, STATION_R_MIN, STATION_R_MAX);
    let i2 = i1 + 1;
    while (i2 <= ref.steps && dist2(pathAt(ref.path, i2)) < stationR * stationR) i2++;
    if (i2 > ref.steps) continue;
    const st = pathAt(ref.path, i2);
    if (dist2(st) > STATION_R_MAX * STATION_R_MAX) continue; // fast step overshot the high-orbit band
    level.station = { ...st, radius: 0.9 };

    // 3. Hazards and starter debris, kept clear of the reference path, launch, and station.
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
    const rocks = plan.asteroids[0] + int(rng, plan.asteroids[1] - plan.asteroids[0] + 1);
    level.asteroids = scatter(rocks, () => range(rng, 0.45, 0.85), 1.0);
    const sats = scatter(STARTER_DEBRIS_COUNT, () => DEBRIS_RADIUS, 0.8, true);
    if (level.asteroids.length < rocks || sats.length < STARTER_DEBRIS_COUNT) continue;
    level.debris = sats.map(
      (s, i): Debris => ({ id: `starter-${i}`, x: s.x, z: s.z, user: PROBE_NAMES[i]!, isStarter: true, ...debrisLivery(PROBE_NAMES[i]!) }),
    );

    // 4. Solvability sanity check. Asteroids pull the rocket, so this re-flight (with them in
    // place) is what proves the reference still delivers.
    if (REFERENCE_SPINS.some((launchSpin) => simulate(level, reference, { launchSpin }).outcome !== 'delivered')) continue;
    // Every reference part must matter, so the par build really uses the day's hardware.
    if (reference.some((_, j) => simulate(level, reference.filter((__, k) => k !== j)).outcome === 'delivered')) continue;
    if (!unassistedSafe(level)) continue;

    level.par = partsCost(reference);
    return { level, reference, attempts: attempt };
  }
  throw new Error(`levelGen: no solvable layout for seed ${seed}`);
}
