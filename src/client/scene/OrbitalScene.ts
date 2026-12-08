import * as THREE from 'three';
import {
  FIELD_RADIUS,
  HZ,
  LAUNCH_ALTITUDE,
  NEBULA_RADIUS,
  asteroidMu,
  isDebrisCleared,
  RING_HALF_WIDTH,
  SAIL_HALF_LENGTH,
  normalizeSpin,
  partsCost,
  planetSoi,
  previewTrajectory,
  simulate,
  snapLaunch,
} from '../../shared/physics';
import { biomeOf, debrisLivery } from '../../shared/levelGen';
import { mulberry32, range } from '../../shared/prng';
import {
  PART_COSTS,
  type BiomeId,
  type Debris,
  type DebrisVariant,
  type Level,
  type Part,
  type PartKind,
  type SimEventType,
  type SimResult,
} from '../../shared/types';
import * as sfx from '../audio/synth';

// ---------------------------------------------------------------------------------------------
// Public types

export interface RocketEvent {
  type: SimEventType | 'buoy' | 'repulsor';
  x: number;
  z: number;
  /** Part id or debris id. */
  ref?: string;
}

/** Tooltip payload for any hovered scene object: debris, parts, rocket, station, asteroids, planet. */
export interface SceneHover {
  /** Pixel coordinates relative to the scene container's top-left corner. */
  x: number;
  y: number;
  title: string;
  subtitle: string;
  /** Short glyph shown in the round badge when there is no avatar. */
  badge: string;
  avatarUrl?: string;
  accent?: string;
  /** Debris only: the crashing player, or the probe name for seeded wrecks. */
  user?: string;
  variantLabel?: string;
  /** Seeded probe wreck, not a Redditor. */
  isStarter?: boolean;
}

export type DebrisHover = SceneHover;

const DEBRIS_LABELS = ['Snapped Solar Wing', 'Cracked Capsule', 'Twisted Dish Antenna', 'Spent Booster Stage'];

/** Real-life names for scene objects, picked deterministically per level seed or part id. */
const PLANET_NAMES: Record<BiomeId, [string, string]> = {
  meadow: ['Earth', 'Home Planet'],
  glacier: ['Europa', 'Icy Ocean World'],
  coral: ['Kepler-22b', 'Ocean Super-Earth'],
  ember: ['Io', 'Volcanic World'],
  candy: ['Enceladus', 'Cryo-Plume World'],
};
const STATION_NAMES = ['Lunar Gateway', 'ISS-Lagrange', 'Tiangong Relay', 'Gateway L1'];
const ASTEROID_NAMES = ['101955 Bennu', '99942 Apophis', '16 Psyche', '433 Eros', '25143 Itokawa', '162173 Ryugu', '4 Vesta', '1 Ceres'];
const PART_NAMES: Record<PartKind, { names: string[]; subtitle: string; badge: string }> = {
  ring: { names: ['Hall-Effect Gate', 'NEXT-C Ion Gate', 'VASIMR Gate'], subtitle: 'Ion Gate · Boost', badge: 'G' },
  buoy: { names: ['Phobos', 'Deimos', 'Dimorphos', 'Dactyl', 'Hyperion'], subtitle: 'Moonlet · Gravity Pull', badge: 'M' },
  sail: { names: ['IKAROS Sail', 'LightSail 2', 'ACS3 Solar Sail'], subtitle: 'Solar Sail · Reflect', badge: 'S' },
  repulsor: { names: ['PSR B1919+21', 'Vela Pulsar', 'Crab Pulsar', 'PSR J0437'], subtitle: 'Pulsar · Repulse', badge: 'P' },
  nebula: { names: ['Helix Dust Cloud', 'Orion Veil', 'Carina Plume'], subtitle: 'Aerobrake · Drag', badge: 'N' },
};
const fnv = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const hexOf = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export interface OrbitalSceneCallbacks {
  onPartsChange?: (parts: Part[]) => void;
  onRocketEvent?: (e: RocketEvent) => void;
  onSimEnd?: (result: SimResult) => void;
  onHoverDebris?: (hover: SceneHover | null) => void;
  onSelectPart?: (part: Part | null) => void;
  /** UGC mode only: fired after the player drags the launch pad, station, or an asteroid. */
  onLevelEdit?: (level: Level) => void;
  /** Live mission timer & velocity during flight (null when not flying). */
  onTelemetry?: (t: { time: number; speed: number } | null) => void;
  /** Fired when a tap to place a part is blocked (so the HUD can show a brief reason). */
  onBlockedPlace?: (reason: string) => void;
  /** Fired for cinematic flight callouts like asteroid near-misses or booster separation. */
  onFlightCallout?: (text: string) => void;
}

// ---------------------------------------------------------------------------------------------
// Helpers

const UP = new THREE.Vector3(0, 1, 0);
const PLANE = new THREE.Plane(UP, 0);
const STEP_RAD = Math.PI / 12;
/** Yaw that turns local +X toward the physics direction of rotation step `rot` (step 6 = +Z). */
const yawOf = (rot: number) => -rot * STEP_RAD;
const yawOfVec = (x: number, z: number) => Math.atan2(-z, x);
const damp = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const stepOf = (rad: number) => ((Math.round(rad / STEP_RAD) % 24) + 24) % 24;
/** Only rings and sails have a heading the physics cares about. */
const isAimable = (k: PartKind) => k === 'ring' || k === 'sail';

/** Safe mobile haptic pulse (no-op on desktop or unsupported webviews). */
const haptic = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Ignore in sandboxed webviews.
  }
};

/** Position-keyed hash, so duplicated vertices of non-indexed geometry get identical jitter. */
function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(Math.round(x * 1000) * 12.9898 + Math.round(y * 1000) * 78.233 + Math.round(z * 1000) * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

type Field = (x: number, y: number, z: number) => number;

/**
 * Smooth deterministic 3D field, roughly in [-1, 1] on the unit sphere: rotated sine octaves.
 * Per-octave rotation terms are precomputed, so per-pixel texture loops stay fast.
 */
function fbmField(seed: number, octaves: number): Field {
  const k = new Float64Array(octaves * 6);
  for (let o = 0; o < octaves; o++) {
    const s = seed * 0.37 + o * 2.17;
    k.set([Math.cos(s), Math.sin(s * 1.3), Math.cos(s * 0.7), Math.sin(s), s, s * 1.7], o * 6);
  }
  return (x, y, z) => {
    let sum = 0;
    let amp = 1;
    let freq = 1.7;
    let total = 0;
    for (let i = 0; i < k.length; i += 6) {
      const a = x * k[i]! + y * k[i + 1]! + z * 0.6;
      const b = y * k[i + 2]! - z * k[i + 3]! + x * 0.4;
      sum += amp * Math.sin(freq * a + k[i + 4]!) * Math.cos(freq * b + k[i + 5]!);
      total += amp;
      amp *= 0.5;
      freq *= 2.1;
    }
    return (sum / total) * 1.8;
  };
}

function fbm(n: THREE.Vector3, seed: number, octaves: number): number {
  return fbmField(seed, octaves)(n.x, n.y, n.z);
}

interface Crater {
  c: THREE.Vector3;
  size: number;
  depth: number;
}

function makeCraters(seed: number, count: number, size: [number, number], depth: [number, number]): Crater[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, () => {
    const c = new THREE.Vector3();
    do c.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
    while (c.lengthSq() > 1 || c.lengthSq() < 0.01);
    return { c: c.normalize(), size: range(rng, ...size), depth: range(rng, ...depth) };
  });
}

/** Bowl plus raised rim, as a fraction of the radius. Negative inside a crater. */
function craterAt(n: THREE.Vector3, craters: readonly Crater[]): number {
  let d = 0;
  for (const { c, size, depth } of craters) {
    const t = n.distanceTo(c) / size;
    if (t > 2) continue;
    const bowl = t < 1 ? -((1 - t * t) ** 2) : 0;
    const rim = 0.25 * Math.exp(-(((t - 1) / 0.25) ** 2));
    d += depth * (bowl + rim);
  }
  return d;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Terrain-field threshold for the ocean surface. */
const SEA = -0.08;

interface PlanetSample {
  /** Elevation above the sea threshold. Negative = water depth. */
  e: number;
  /** 0..1 ridge-crest strength in the highlands. */
  mountain: number;
  /** 0..1 river-canyon strength, 1 on the riverbed. */
  valley: number;
  /** Crater profile: negative in the bowl, positive on the rim. */
  crater: number;
  /** 0..1 polar ice coverage. */
  cap: number;
  /** Optional 0..1 arid/desert tint (used on real Earth for Sahara, Arabia, Outback, etc.). */
  desert?: number;
}

type PlanetSampler = (n: THREE.Vector3) => PlanetSample;

/** Simplified real-world Earth continent polygons in [lonDeg, latDeg] for accurate low-poly globe geography. */
const EARTH_POLYGONS: readonly (readonly [number, number][])[] = [
  // North & Central America (incl. Gulf Coast / Houston / Florida)
  [[-166, 65], [-140, 70], [-95, 70], [-65, 60], [-55, 50], [-67, 44], [-76, 35], [-81, 25], [-84, 30], [-90, 29], [-97, 26], [-97, 19], [-88, 21], [-83, 10], [-78, 8], [-86, 12], [-105, 20], [-115, 32], [-124, 42], [-132, 55], [-152, 60]],
  // Greenland
  [[-52, 60], [-42, 60], [-20, 70], [-18, 81], [-45, 83], [-68, 77], [-55, 68]],
  // South America
  [[-78, 9], [-68, 11], [-50, 2], [-35, -6], [-39, -15], [-42, -23], [-54, -35], [-66, -42], [-68, -54], [-74, -52], [-72, -35], [-71, -18], [-81, -5]],
  // Europe
  [[-9, 37], [3, 42], [10, 44], [16, 40], [23, 38], [28, 41], [40, 46], [58, 52], [60, 68], [32, 70], [18, 69], [5, 60], [10, 54], [2, 51], [-5, 48], [-9, 43]],
  // UK & Ireland
  [[-10, 51], [-1, 50], [1, 53], [-3, 58], [-8, 55]],
  // Africa
  [[-17, 15], [-10, 32], [10, 37], [32, 31], [35, 22], [43, 12], [51, 12], [41, -2], [40, -15], [33, -26], [20, -35], [15, -26], [12, -12], [9, 4], [-5, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [47, -25], [50, -14], [48, -12], [44, -20]],
  // Arabia, India & Asia
  [[35, 31], [42, 37], [52, 37], [60, 40], [60, 68], [95, 74], [140, 72], [170, 66], [160, 56], [142, 54], [135, 44], [129, 35], [121, 31], [116, 22], [108, 18], [108, 11], [103, 2], [99, 14], [91, 22], [86, 20], [80, 8], [77, 8], [73, 19], [68, 24], [58, 25], [55, 22], [59, 21], [52, 16], [44, 13], [36, 25]],
  // Sri Lanka
  [[79.5, 9.5], [81.8, 7.5], [80.5, 5.9], [79.5, 7.5]],
  // Sumatra / Java
  [[95, 5], [105, -6], [115, -8], [114, -9], [104, -7], [96, 1]],
  // Borneo
  [[109, 1], [117, 6], [118, 1], [115, -3], [110, -3]],
  // Japan
  [[130, 31], [136, 34], [141, 38], [145, 44], [141, 44], [137, 37], [131, 34]],
  // Australia
  [[114, -22], [124, -15], [136, -12], [142, -11], [153, -27], [150, -37], [140, -38], [130, -32], [115, -34], [113, -26]],
  // New Zealand
  [[167, -46], [173, -41], [178, -37], [174, -35], [171, -42], [166, -45]],
];

/** Point-in-polygon test in (lon, lat) degrees. */
function inPoly(lon: number, lat: number, poly: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Smooth elliptical climate lobe in (lon, lat) degrees. */
const geoBlob = (lon: number, lat: number, cx: number, cy: number, rx: number, ry: number): number => {
  const dx = (lon - cx) / rx;
  const dy = (lat - cy) / ry;
  return Math.exp(-(dx * dx + dy * dy));
};

/** Real-world Earth sampler with accurate continent positions, deserts, mountain belts, and polar caps. */
function earthSampler(): PlanetSampler {
  const detail = fbmField(42, 3);
  return (n) => {
    const lat = Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)) * (180 / Math.PI);
    const lon = Math.atan2(n.x, n.z) * (180 / Math.PI);
    const antarctica = lat < -68 + 3.5 * Math.sin(lon * 0.06) + 2.5 * Math.cos(lon * 0.11);
    let land = antarctica;
    if (!land) {
      for (let i = 0; i < EARTH_POLYGONS.length; i++) {
        if (inPoly(lon, lat, EARTH_POLYGONS[i]!)) {
          land = true;
          break;
        }
      }
    }
    const relief = detail(n.x * 2.1, n.y * 2.1, n.z * 2.1);
    const himalayas = geoBlob(lon, lat, 85, 31, 16, 7);
    const andes = geoBlob(lon, lat, -70, -20, 5, 22);
    const rockies = geoBlob(lon, lat, -110, 44, 8, 14);
    const mountain = land ? Math.min(1, himalayas * 0.9 + andes * 0.7 + rockies * 0.55) : 0;
    const desert = land
      ? Math.min(
          1,
          geoBlob(lon, lat, 12, 23, 24, 10) * 1.15 + // Sahara
            geoBlob(lon, lat, 46, 23, 13, 9) * 1.15 + // Arabia
            geoBlob(lon, lat, 78, 41, 24, 9) * 0.95 + // Central Asia / Gobi
            geoBlob(lon, lat, 131, -25, 13, 7) * 1.05 + // Australian Outback
            geoBlob(lon, lat, -109, 31, 9, 7) * 0.75, // SW North America
        )
      : 0;
    const cap = smooth(69, 77, Math.abs(lat) + relief * 3.5);
    const e = land ? 0.18 + Math.max(0, relief) * 0.22 + mountain * 0.25 : -0.25;
    return { e, mountain, valley: 0, crater: 0, cap, desert };
  };
}

function planetSampler(seed: number, biome?: BiomeId): PlanetSampler {
  if (biome === 'meadow') return earthSampler();
  const s = seed % 9973;
  const terrain = fbmField(s, 5);
  const ridges = fbmField(s + 31, 4);
  const valleys = fbmField(s + 83, 3);
  const iceEdge = fbmField(s + 57, 3);
  const craters = makeCraters(seed ^ 0x5bd1e995, 7, [0.12, 0.26], [0.7, 1]);
  const crest = (v: number) => (1 - Math.min(1, Math.abs(v))) ** 2;
  return (n) => {
    const r = ridges(n.x, n.y, n.z);
    const e = terrain(n.x, n.y, n.z) + 0.1 * r - SEA;
    // Ridged multifractal: a sharp crest octave, detailed by a finer crest octave, plus per-vertex jitter for spiky peaks.
    const ridged = crest(r) * (0.6 + 0.4 * crest(ridges(n.x * 2.3, n.y * 2.3, n.z * 2.3)));
    const mountain = e > 0 ? Math.min(1, ridged * smooth(0.12, 0.5, e) * (0.8 + 0.4 * hash3(n.x, n.y, n.z))) : 0;
    // Winding canyons along the zero-crossings of a valley field, kept out of the high ridges.
    const v = valleys(n.x * 1.4, n.y * 1.4, n.z * 1.4);
    const valley = e > 0 ? smooth(0.82, 0.95, 1 - Math.min(1, Math.abs(v))) * (1 - smooth(0.35, 0.55, e)) * (1 - smooth(0.05, 0.25, mountain)) : 0;
    const crater = e > 0.04 ? craterAt(n, craters) : 0;
    const cap = smooth(0.82, 0.86, Math.abs(n.y) + 0.06 * iceEdge(n.x * 3, n.y * 3, n.z * 3));
    return { e, mountain, valley, crater, cap };
  };
}


/**
 * Height as a fraction of the radius for the extruded continent shell:
 * land sits crisply raised at ~1.028–1.044 R with gentle sculpted facets,
 * while ocean vertices drop sharply inside the 0.992 R ocean sphere to form clean 3D beveled coastlines.
 */
function planetHeight({ e, mountain, cap }: PlanetSample): number {
  if (e <= 0) return -0.045 + cap * 0.075;
  const hill = smooth(0, 0.55, e) * 0.018 + mountain * 0.018;
  return 0.042 + hill + cap * 0.01;
}

type BiomeColors = { planet: number; accent: number; ocean: number; clouds: number };

/**
 * Deterministically nudges each vertex tangentially along the unit sphere so regular icosahedron
 * triangles become bold, non-uniform origami/Delaunay polygons (some wide, some narrow).
 * Keyed purely by initial vertex position, so shared vertices across non-indexed faces never crack.
 */
function organicSphere(detail: number, tangentJitter: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const jx = (hash3(v.x, v.y, v.z) - 0.5) * tangentJitter;
    const jy = (hash3(v.y, v.z, v.x) - 0.5) * tangentJitter;
    const jz = (hash3(v.z, v.x, v.y) - 0.5) * tangentJitter;
    v.set(v.x + jx, v.y + jy, v.z + jz).normalize();
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

/** Clean faceted ocean sphere with bold, non-uniform paper-craft triangles. */
function oceanMesh(R: number, color: number): THREE.Mesh {
  const geo = sculpt(organicSphere(3, 0.16), R * 0.992, (n) => (hash3(n.x, n.y, n.z) - 0.5) * 0.036);
  return new THREE.Mesh(geo, flat(color, { roughness: 0.48, metalness: 0.05 }));
}

/**
 * Extruded continent & polar-cap shell with bold, non-uniform triangles sitting cleanly atop the ocean.
 * Drops underwater faces so only crisp raised 3D landmasses with deep shadowed coastal cliffs remain.
 */
function planetGeometry(R: number, colors: BiomeColors, sample: PlanetSampler, isEarth = false): THREE.BufferGeometry {
  const full = sculpt(organicSphere(4, isEarth ? 0.085 : 0.11), R, (n) => {
    const h = planetHeight(sample(n));
    return h + (hash3(n.x, n.y, n.z) - 0.5) * (isEarth ? 0.018 : 0.026);
  });
  const srcPos = full.getAttribute('position') as THREE.BufferAttribute;
  const keepPos: number[] = [];
  const keepCol: number[] = [];
  const land = new THREE.Color(isEarth ? 0x7bc943 : colors.planet);
  const high = isEarth ? new THREE.Color(0xa2de52) : land.clone().lerp(new THREE.Color(colors.accent), 0.35);
  const desertCol = new THREE.Color(0xe6d45e);
  const coastCol = isEarth ? new THREE.Color(0x69b23a) : land.clone().multiplyScalar(0.84);
  const bevel = isEarth ? new THREE.Color(0x8e8349) : land.clone().multiplyScalar(0.72);
  const snow = new THREE.Color(colors.clouds);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const col = new THREE.Color();
  const cutR = R * 0.986;

  for (let i = 0; i < srcPos.count; i += 3) {
    a.fromBufferAttribute(srcPos, i);
    b.fromBufferAttribute(srcPos, i + 1);
    c.fromBufferAttribute(srcPos, i + 2);
    const la = a.length();
    const lb = b.length();
    const lc = c.length();
    const under = (la < cutR ? 1 : 0) + (lb < cutR ? 1 : 0) + (lc < cutR ? 1 : 0);
    // Drop pure underwater triangles; keep land interior and crisp coastal bevel walls.
    if (under === 3) continue;
    keepPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    mid.copy(a).add(b).add(c).normalize();
    const { e, mountain, cap, desert = 0 } = sample(mid);
    if (under === 2) col.copy(bevel);
    else if (under === 1) {
      col.copy(coastCol);
      if (isEarth && desert > 0.15) col.lerp(desertCol, smooth(0.15, 0.9, desert) * 0.65);
    } else {
      col.lerpColors(land, high, smooth(0.15, 0.65, e) * 0.7 + mountain * 0.3);
      if (isEarth && desert > 0.08) col.lerp(desertCol, smooth(0.15, 0.9, desert) * 0.78);
    }
    col.lerp(snow, smooth(0.15, 0.75, cap));
    for (let k = 0; k < 3; k++) keepCol.push(col.r, col.g, col.b);
  }
  full.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(keepPos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(keepCol, 3));
  out.computeVertexNormals();
  return out;
}

/** Cone with its base on y = 0. */
const cone = (r: number, h: number, seg = 6) => new THREE.ConeGeometry(r, h, seg).translate(0, h / 2, 0);
/** Cylinder with its base on y = 0. */
const column = (rTop: number, rBottom: number, h: number, seg = 6) => new THREE.CylinderGeometry(rTop, rBottom, h, seg).translate(0, h / 2, 0);

function piece(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, tilt = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.z = tilt;
  return m;
}

/**
 * Returns a builder for one small biome prop (local +Y = surface normal, base at the origin, sized for R = 3).
 * `coastal` is true for faces near the shoreline.
 */
function propFactory(biome: BiomeId, colors: BiomeColors): (rng: () => number, coastal: boolean) => THREE.Group {
  const leaf = () => flat(new THREE.Color(colors.planet).multiplyScalar(0.55));
  const trunk = () => flat(0x8a5a3b);
  switch (biome) {
    case 'meadow': {
      const [needles, bark] = [leaf(), trunk()];
      const dome = flat(0xf1f3f8, { metalness: 0.3, roughness: 0.4 });
      const lamp = flat(0xffd27a, { emissive: 0xffb347, emissiveIntensity: 1.2 });
      let domes = 0;
      return (rng) => {
        const g = new THREE.Group();
        if (domes < 3 && rng() < 0.2) {
          domes++;
          g.add(
            piece(column(0.075, 0.08, 0.03, 8), dome),
            piece(new THREE.SphereGeometry(0.07, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), dome, 0, 0.03),
            piece(new THREE.BoxGeometry(0.03, 0.025, 0.03), lamp, 0, 0.065, 0.055),
          );
          return g;
        }
        const trees = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < trees; i++) {
          const tree = new THREE.Group();
          tree.add(piece(column(0.02, 0.026, 0.07, 5), bark), piece(cone(0.085, 0.13), needles, 0, 0.05), piece(cone(0.062, 0.11), needles, 0, 0.12));
          if (i > 0) {
            tree.position.set(range(rng, -0.1, 0.1), 0, range(rng, -0.1, 0.1));
            tree.scale.setScalar(range(rng, 0.6, 0.85));
          }
          g.add(tree);
        }
        return g;
      };
    }
    case 'glacier': {
      const ice = flat(0xcff4ff, { emissive: 0x7fd8ff, emissiveIntensity: 0.6, roughness: 0.2, transparent: true, opacity: 0.92 });
      return (rng) => {
        const g = new THREE.Group();
        const spires = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < spires; i++) {
          const h = range(rng, 2.4, 3.6);
          const geo = new THREE.OctahedronGeometry(0.045, 0).scale(1, h, 1).translate(0, 0.045 * h * 0.8, 0);
          g.add(piece(geo, ice, range(rng, -0.06, 0.06), 0, range(rng, -0.06, 0.06), range(rng, -0.35, 0.35)));
        }
        return g;
      };
    }
    case 'coral': {
      const [frond, bark] = [leaf(), trunk()];
      const coral = flat(colors.accent);
      const reef = flat(new THREE.Color(colors.accent).lerp(new THREE.Color(colors.clouds), 0.3));
      return (rng, coastal) => {
        const g = new THREE.Group();
        if (coastal) {
          // Low reef mound with tiny spires.
          g.add(piece(new THREE.IcosahedronGeometry(0.07, 0).scale(1.5, 0.4, 1.5), reef));
          for (let i = 0; i < 3; i++) g.add(piece(cone(0.018, range(rng, 0.06, 0.1), 5), coral, range(rng, -0.06, 0.06), 0.01, range(rng, -0.06, 0.06)));
        } else if (rng() < 0.5) {
          // Palm-like tuft.
          const lean = range(rng, -0.25, 0.25);
          g.add(piece(column(0.012, 0.018, 0.16, 5), bark, 0, 0, 0, lean));
          g.add(piece(new THREE.IcosahedronGeometry(0.06, 0).scale(1.5, 0.45, 1.5), frond, -Math.sin(lean) * 0.16, 0.16));
        } else {
          // Coral arch with spires around it.
          g.add(piece(new THREE.TorusGeometry(0.07, 0.018, 4, 8, Math.PI), coral));
          for (let i = 0; i < 3; i++) g.add(piece(cone(0.03, range(rng, 0.12, 0.2), 5), coral, range(rng, -0.05, 0.05), 0, range(rng, -0.05, 0.05), range(rng, -0.4, 0.4)));
        }
        return g;
      };
    }
    case 'ember': {
      const rock = flat(0x4a2b2e);
      const magma = flat(0xffa040, { emissive: 0xff5a1f, emissiveIntensity: 1.5 });
      const smoke = flat(0x6b6470, { transparent: true, opacity: 0.8 });
      return (rng) => {
        const g = new THREE.Group();
        const h = range(rng, 0.13, 0.19);
        g.add(
          piece(column(0.035, 0.14, h, 7), rock),
          piece(new THREE.IcosahedronGeometry(0.04, 0), magma, 0, h),
          piece(new THREE.IcosahedronGeometry(0.035, 0), smoke, 0.01, h + 0.06),
          piece(new THREE.IcosahedronGeometry(0.025, 0), smoke, 0.03, h + 0.11),
        );
        return g;
      };
    }
    case 'candy': {
      const pastels = [0xff9ccf, 0xa8e6cf, 0xc9a7ff, 0xfff1a8].map((c) => flat(c, { roughness: 0.5 }));
      const pastel = (rng: () => number) => pastels[Math.floor(rng() * pastels.length)]!;
      return (rng) => {
        const g = new THREE.Group();
        if (rng() < 0.5) {
          const h = range(rng, 0.14, 0.24);
          g.add(piece(column(0.035, 0.04, h), pastel(rng)), piece(cone(0.055, 0.08), pastel(rng), 0, h));
        } else {
          for (let i = 0; i < 3; i++) {
            const geo = new THREE.OctahedronGeometry(0.04, 0).scale(1, range(rng, 2, 3.2), 1).translate(0, 0.09, 0);
            g.add(piece(geo, pastel(rng), range(rng, -0.05, 0.05), 0, range(rng, -0.05, 0.05), range(rng, -0.3, 0.3)));
          }
        }
        return g;
      };
    }
  }
}

/** Cluster of overlapping 5/6-sided rock pyramids with snow caps, for highland ridges. Same frame as propFactory. */
function peakFactory(colors: BiomeColors): (rng: () => number) => THREE.Group {
  const rock = flat(new THREE.Color(colors.planet).lerp(new THREE.Color(colors.accent), 0.3).multiplyScalar(0.6));
  const snow = flat(colors.clouds, { emissive: colors.clouds, emissiveIntensity: 0.15 });
  return (rng) => {
    const g = new THREE.Group();
    const n = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const seg = rng() < 0.5 ? 5 : 6;
      const r = range(rng, 0.06, 0.09) * (i === 0 ? 1.25 : 1);
      const h = range(rng, 0.09, 0.14) * (i === 0 ? 1.25 : 1);
      const peak = new THREE.Group();
      // The cap is slightly wider than the rock slope at its base, so it sits on top without z-fighting.
      peak.add(piece(cone(r, h, seg), rock), piece(cone(r * 0.46, h * 0.42, seg), snow, 0, h * 0.58));
      peak.position.set(i === 0 ? 0 : range(rng, -0.09, 0.09), -0.03, i === 0 ? 0 : range(rng, -0.09, 0.09)); // sunk into the slope
      peak.rotation.y = rng() * Math.PI;
      g.add(peak);
    }
    return g;
  };
}

/**
 * Plants ~18-24 biome props on flat land facets plus ~6-9 snowy peak clusters on highland ridges.
 * Props stand radially. Deterministic for a given seed.
 */
function planetProps(geo: THREE.BufferGeometry, sample: PlanetSampler, seed: number, R: number, biome: BiomeId, colors: BiomeColors): THREE.Group {
  const make = propFactory(biome, colors);
  const makePeak = peakFactory(colors);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rng = mulberry32(seed ^ 0x2c1b3c6d);
  const group = new THREE.Group();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const placed: THREE.Vector3[] = [];
  const target = 18 + Math.floor(rng() * 7);
  const peakTarget = 6 + Math.floor(rng() * 4);
  let props = 0;
  let peaks = 0;
  const minE = biome === 'coral' ? -0.05 : 0.035; // coral reefs also sit in the shallows
  for (let tries = 0; (props < target || peaks < peakTarget) && tries < 6000; tries++) {
    const f = Math.floor(rng() * (pos.count / 3)) * 3;
    a.fromBufferAttribute(pos, f);
    b.fromBufferAttribute(pos, f + 1);
    c.fromBufferAttribute(pos, f + 2);
    centroid.copy(a).add(b).add(c).divideScalar(3);
    dir.copy(centroid).normalize();
    const s = sample(dir);
    if (s.cap > 0 || Math.abs(dir.y) > 0.75 || s.crater < -0.1) continue;
    const ridge = s.mountain > 0.25 && s.mountain < 0.6;
    if (ridge) {
      if (peaks >= peakTarget) continue;
    } else {
      if (props >= target || s.e < minE || s.mountain > 0.15 || s.valley > 0.4) continue;
      // Skip cliff and canyon walls, so biome props never stick out sideways.
      normal.subVectors(c, b).cross(a.sub(b)).normalize();
      if (Math.abs(normal.dot(dir)) < 0.85) continue;
    }
    if (placed.some((p) => p.distanceTo(dir) < (ridge ? 0.2 : 0.26))) continue;
    const prop = ridge ? makePeak(rng) : make(rng, s.e < 0.06);
    if (ridge) peaks++;
    else props++;
    prop.position.copy(centroid);
    prop.quaternion.setFromUnitVectors(UP, dir);
    prop.rotateY(rng() * Math.PI * 2);
    prop.scale.setScalar((R / 3) * 1.45 * range(rng, 0.85, 1.15));
    group.add(prop);
    placed.push(dir.clone());
  }
  return group;
}

/** ~10 fluffy faceted cloud clusters floating just above the planet. */
function cloudLayer(seed: number, R: number, color: number): THREE.Group {
  const rng = mulberry32(seed ^ 0x51ed270b);
  const mat = flat(color, { roughness: 1, emissive: color, emissiveIntensity: 0.12 });
  const puff = new THREE.IcosahedronGeometry(1, 1);
  const layer = new THREE.Group();
  const dir = new THREE.Vector3();
  for (let i = 0; i < 10; i++) {
    dir.set(rng() * 2 - 1, (rng() * 2 - 1) * 0.7, rng() * 2 - 1).normalize();
    const cloud = new THREE.Group();
    cloud.position.copy(dir).multiplyScalar(R * range(rng, 1.16, 1.22));
    cloud.quaternion.setFromUnitVectors(UP, dir);
    const n = 3 + Math.floor(rng() * 2);
    for (let j = 0; j < n; j++) {
      const s = R * range(rng, 0.06, 0.09) * (j === 1 ? 1.35 : 1);
      const p = new THREE.Mesh(puff, mat);
      p.scale.set(s * 1.2, s * 0.6, s); // flat, so the undersides clear ~1.17 R peaks
      p.position.set((j - (n - 1) / 2) * s * 1.3, range(rng, 0, 0.35) * s, range(rng, -0.4, 0.4) * s);
      cloud.add(p);
    }
    layer.add(cloud);
  }
  return layer;
}

/**
 * Pushes every vertex of a unit-direction sphere along its normal to `radius * (1 + height(n))`.
 * IcosahedronGeometry is non-indexed, but equal positions get equal offsets, so faces never crack.
 */
function sculpt(geo: THREE.BufferGeometry, radius: number, height: (n: THREE.Vector3) => number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i).normalize();
    const k = radius * (1 + height(n));
    pos.setXYZ(i, n.x * k, n.y * k, n.z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** One flat color per triangle, picked from the triangle's centroid direction. */
function paintFaces(geo: THREE.BufferGeometry, paint: (n: THREE.Vector3, out: THREE.Color) => void): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    n.set(0, 0, 0);
    for (let j = i; j < i + 3; j++) n.add(v.fromBufferAttribute(pos, j));
    paint(n.normalize(), c);
    for (let j = i; j < i + 3; j++) cols.set([c.r, c.g, c.b], j * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

/** Craggy, cratered space rock with bold non-uniform facets matching Earth's paper-craft style. */
function rockGeometry(radius: number, seed: number, base: THREE.ColorRepresentation, detail = 2): THREE.BufferGeometry {
  const craters = makeCraters(seed, 3, [0.35, 0.6], [0.08, 0.14]);
  const height = (n: THREE.Vector3) =>
    0.13 * (Math.abs(fbm(n, seed, 3)) * 2 - 0.55) + 0.06 * fbm(n, seed + 7, 3) + craterAt(n, craters);
  const geo = sculpt(organicSphere(detail, 0.24), radius, height);
  const rng = mulberry32(seed ^ 0x9e3779b9);
  geo.scale(range(rng, 0.88, 1.16), range(rng, 0.78, 1.02), range(rng, 0.88, 1.12)); // lumpy, not a ball
  const rock = new THREE.Color(base);
  const dark = rock.clone().multiplyScalar(0.72);
  const hi = rock.clone().multiplyScalar(1.18);
  return paintFaces(geo, (n, out) => {
    const h = height(n);
    out.lerpColors(dark, hi, smooth(-0.18, 0.18, h));
  });
}

const flat = (color: THREE.ColorRepresentation, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, metalness: 0, ...extra });

const glow = (color: THREE.ColorRepresentation, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });

function flatRing(inner: number, outer: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 96), mat);
  m.rotation.x = -Math.PI / 2;
  return m;
}

/** Faint dashed circle on the orbital plane (gravity-well marker). */
function dashedCircle(radius: number, color: THREE.ColorRepresentation, opacity: number): THREE.LineLoop {
  const n = 96;
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  });
  const line = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.2, gapSize: 0.16, depthWrite: false }),
  );
  line.computeLineDistances();
  return line;
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      std.map?.dispose();
      std.bumpMap?.dispose();
      std.roughnessMap?.dispose();
      mat.dispose();
    }
  });
}

function dotTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * Moves the children of `g` (except `keep`) into a sub-group scaled by `k`. `g` keeps its own
 * transform free for animation, and `keep` (physics-radius markers) stays true to scale.
 */
function enlarge(g: THREE.Group, k: number, keep: readonly THREE.Object3D[] = []): void {
  const body = new THREE.Group();
  body.scale.setScalar(k);
  body.add(...g.children.filter((c) => !keep.includes(c)));
  g.add(body);
}

// Visual-only scale-ups so key objects read clearly on small viewports. Physics is unchanged.
const ROCKET_SCALE = 1;
const STATION_SCALE = 1.25;
const DEBRIS_SCALE = 1.6;
const PART_SCALE = 1.3;

// ---------------------------------------------------------------------------------------------
// Particles: a fixed-size ring buffer of point sprites with per-particle color, size, and fade.

class Particles {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly baseCol: Float32Array;
  private cursor = 0;
  private readonly mat: THREE.ShaderMaterial;

  constructor(private readonly capacity: number, map: THREE.Texture, blending: THREE.Blending, private readonly grow = 0) {
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.baseCol = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.baseSize = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uHeight: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uHeight;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * projectionMatrix[1][1] * uHeight * 0.5 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  setViewportHeight(px: number): void {
    this.mat.uniforms.uHeight!.value = px;
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, color: THREE.Color, life: number, size: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.baseCol.set([color.r, color.g, color.b], i * 3);
    this.life[i] = this.maxLife[i] = life;
    this.baseSize[i] = size;
  }

  update(dt: number, drag: number): void {
    const k = Math.exp(-drag * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i]! <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      const life = this.life[i]! - dt;
      this.life[i] = life;
      const t = Math.max(0, life / this.maxLife[i]!);
      for (let j = i * 3; j < i * 3 + 3; j++) {
        const v = this.vel[j]! * k;
        this.vel[j] = v;
        this.pos[j] = this.pos[j]! + v * dt;
        this.col[j] = this.baseCol[j]! * (0.5 + 0.5 * t);
      }
      this.alpha[i] = t;
      this.size[i] = this.baseSize[i]! * (1 + this.grow * (1 - t));
    }
    const attrs = this.points.geometry.attributes;
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) attrs[name]!.needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Mesh builders

const PART_COLORS: Record<PartKind, number> = { ring: 0x5ee6f0, buoy: 0xffb547, sail: 0xe6f0ff, repulsor: 0xa77bff, nebula: 0x2dd4bf };

interface PartView {
  group: THREE.Group;
  /** Per-frame idle animation. */
  anim: (t: number, dt: number) => void;
  pulse: number;
}

/** Thin cylinder from `a` to `b`. */
function strut(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return m;
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const glowSide = (color: THREE.ColorRepresentation, opacity: number) => {
  const m = glow(color, opacity);
  m.side = THREE.DoubleSide;
  return m;
};

const opacityOf = (o: THREE.Object3D) => (o as THREE.Mesh).material as THREE.MeshBasicMaterial;

function buildPart(kind: PartKind): PartView {
  const group = new THREE.Group();
  const color = PART_COLORS[kind];
  const phase = () => group.position.x * 1.7 + group.position.z;
  /** Field markers that show a physics radius, kept at true scale. */
  const fixed: THREE.Object3D[] = [];
  let anim: PartView['anim'];

  if (kind === 'ring') {
    // Ion Gate: dark-titanium octagonal accelerator frame. The aperture faces local +X (the
    // boost direction); twin plasma rails run through it and chevrons stream forward.
    const ti = flat(0x2a2f3a, { metalness: 0.75, roughness: 0.35 });
    const nodeMat = flat(0x454c5c, { metalness: 0.7, roughness: 0.3 });
    const gate = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.TorusGeometry(RING_HALF_WIDTH + 0.08, 0.08, 4, 8), ti);
    frame.rotation.z = Math.PI / 8;
    gate.add(frame);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const node = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.2), nodeMat);
      node.position.set(Math.cos(a) * (RING_HALF_WIDTH + 0.08), Math.sin(a) * (RING_HALF_WIDTH + 0.08), 0);
      node.rotation.z = a;
      gate.add(node);
    }
    const coil = new THREE.Mesh(new THREE.TorusGeometry(RING_HALF_WIDTH - 0.06, 0.025, 6, 8), glow(color, 0.9));
    coil.rotation.z = Math.PI / 8;
    const aperture = new THREE.Mesh(new THREE.CircleGeometry(RING_HALF_WIDTH - 0.06, 8), glowSide(color, 0.2));
    aperture.rotation.z = Math.PI / 8;
    gate.add(coil, aperture);
    gate.rotation.y = Math.PI / 2;
    gate.position.y = 0.15;

    const rails: THREE.Mesh[] = [];
    for (const s of [1, -1]) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.14), ti);
      housing.position.set(0.25, 0.05, s * (RING_HALF_WIDTH + 0.02));
      const rail = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.035, 0.05), glow(0x7df9ff, 0.95));
      rail.position.set(0.25, 0.115, s * (RING_HALF_WIDTH + 0.02));
      rails.push(rail);
      group.add(housing, rail);
    }

    const chevrons = Array.from({ length: 3 }, () => {
      const c = new THREE.Group();
      const mat = glow(0xd8fbff, 0.9);
      for (const s of [1, -1]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.035, 0.08), mat);
        bar.position.set(0, 0, s * 0.13);
        bar.rotation.y = s * Math.PI * 0.25;
        c.add(bar);
      }
      c.position.y = 0.05;
      group.add(c);
      return { c, mat };
    });
    group.add(gate);
    anim = (t) => {
      const ph = phase();
      gate.position.y = 0.15 + Math.sin(t * 2 + ph) * 0.04;
      opacityOf(aperture).opacity = 0.16 + 0.08 * Math.sin(t * 4 + ph);
      for (const r of rails) opacityOf(r).opacity = 0.75 + 0.25 * Math.sin(t * 13 + ph);
      chevrons.forEach(({ c, mat }, i) => {
        const k = (t * 0.8 + i / 3) % 1;
        c.position.x = -0.2 + k * 1.5;
        mat.opacity = 0.9 * Math.sin(k * Math.PI);
      });
    };
  } else if (kind === 'buoy') {
    // Moonlet: a cratered micro-moon wearing a tilted dusty ring. A dashed amber ring marks its well.
    const tilt = new THREE.Group();
    tilt.position.y = 0.32;
    tilt.rotation.set(0.45, 0, 0.3);
    const moon = new THREE.Mesh(rockGeometry(0.42, 4242, 0xb3a796, 2), flat(0xffffff, { vertexColors: true, emissive: color, emissiveIntensity: 0.1 }));
    const dustMat = new THREE.MeshBasicMaterial({ color: 0xe8d7b8, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const dust = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.92, 64), dustMat);
    dust.rotation.x = -Math.PI / 2;
    const band = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.71, 64), new THREE.MeshBasicMaterial({ color: 0xf6e6c4, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
    band.rotation.x = -Math.PI / 2;
    tilt.add(moon, dust, band);
    const well = dashedCircle(1.6, color, 0.45);
    well.position.y = 0.02;
    const field = flatRing(FIELD_RADIUS - 0.04, FIELD_RADIUS, glow(color, 0.12));
    fixed.push(well, field);
    group.add(tilt, well, field);
    anim = (_t, dt) => {
      moon.rotation.y += dt * 0.5;
      tilt.rotation.y += dt * 0.15;
      well.rotation.y -= dt * 0.12;
    };
  } else if (kind === 'sail') {
    // Solar Sail: an origami diamond of iridescent Mylar spanning local Z (its normal is local +X),
    // stretched across four carbon-fiber booms from a metallic hub.
    const sail = new THREE.Group();
    const H = 0.6;
    const W = SAIL_HALF_LENGTH;
    const center = v3(-0.07, 0, 0); // shallow fold toward the back
    const tips = [v3(0, H, 0), v3(0, 0, W), v3(0, -H, 0), v3(0, 0, -W)];
    const verts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = tips[i]!;
      const b = tips[(i + 1) % 4]!;
      verts.push(center.x, center.y, center.z, a.x, a.y, a.z, b.x, b.y, b.z);
    }
    const foilGeo = new THREE.BufferGeometry();
    foilGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    foilGeo.computeVertexNormals();
    const foil = new THREE.Mesh(
      foilGeo,
      new THREE.MeshPhysicalMaterial({
        color: 0xe6f0ff,
        metalness: 0.85,
        roughness: 0.15,
        iridescence: 1,
        iridescenceIOR: 1.4,
        emissive: 0x6a7ca0,
        emissiveIntensity: 0.18,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
        flatShading: true,
      }),
    );
    const carbon = flat(0x111216, { roughness: 0.9 });
    const hubFront = v3(0.03, 0, 0);
    for (const tip of tips) sail.add(strut(hubFront, tip.clone().setX(0.015), 0.011, carbon));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 12).rotateZ(Math.PI / 2), flat(0xc9ced8, { metalness: 0.85, roughness: 0.25 }));
    hub.position.x = 0.03;
    const dish = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.05, 10).rotateZ(-Math.PI / 2), flat(0xf4ecd8, { metalness: 0.4 }));
    dish.position.x = 0.1;
    sail.add(foil, hub, dish);
    sail.position.y = 0.64;
    sail.rotation.z = -0.12;
    const normal = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 6), glow(0xf4f8ff, 0.8));
    normal.rotation.z = -Math.PI / 2;
    normal.position.set(0.35, 0.08, 0);
    group.add(sail, normal);
    anim = (t) => {
      const ph = phase();
      sail.rotation.x = Math.sin(t * 1.2 + ph) * 0.05;
      sail.position.y = 0.64 + Math.sin(t * 1.6 + ph) * 0.03;
    };
  } else if (kind === 'nebula') {
    // Aerobrake: a turning teal gas cloud with sparkling dust motes, filling the drag radius.
    const cloud = new THREE.Group();
    const rng = mulberry32(1515);
    const tones = [color, 0x5eead4, 0x14b8a6];
    for (let i = 0; i < 11; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * NEBULA_RADIUS * 0.62;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(range(rng, 0.3, 0.55), 12, 8), glow(tones[i % 3]!, 0.12));
      puff.position.set(Math.cos(a) * r, range(rng, 0.12, 0.38), Math.sin(a) * r);
      puff.scale.y = 0.5;
      cloud.add(puff);
    }
    const motes = new THREE.Group();
    const moteGeo = new THREE.IcosahedronGeometry(0.03, 0);
    const moteMat = glow(0xe9fffb, 0.95);
    for (let i = 0; i < 28; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * NEBULA_RADIUS * 0.9;
      const m = new THREE.Mesh(moteGeo, moteMat);
      m.position.set(Math.cos(a) * r, range(rng, 0.05, 0.5), Math.sin(a) * r);
      motes.add(m);
    }
    const halo = flatRing(NEBULA_RADIUS - 0.05, NEBULA_RADIUS, glow(color, 0.5));
    const fill = flatRing(0.01, NEBULA_RADIUS, glow(color, 0.05));
    halo.position.y = fill.position.y = 0.02;
    group.add(cloud, motes, halo, fill);
    anim = (t, dt) => {
      cloud.rotation.y += dt * 0.25;
      motes.rotation.y -= dt * 0.5;
      motes.children.forEach((m, i) => m.scale.setScalar(0.5 + 0.7 * Math.abs(Math.sin(t * 2.5 + i * 1.3))));
      opacityOf(halo).opacity = 0.4 + 0.15 * Math.sin(t * 2 + phase());
    };
  } else {
    // Pulsar: blazing miniature neutron star with a glowing tilted accretion disk, twin polar
    // lighthouse beams, and an outward-expanding repulsion wave on the orbital plane.
    const spinner = new THREE.Group();
    spinner.position.y = 0.36;
    const tilted = new THREE.Group();
    tilted.rotation.z = 0.38;
    const starR = 0.19;
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(starR, 2),
      flat(0xffffff, { emissive: 0xdff6ff, emissiveIntensity: 1.1, metalness: 0.15, roughness: 0.15 }),
    );
    const innerHalo = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 14), glow(0x7dd3fc, 0.45));
    const outerHalo = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 14), glow(0x818cf8, 0.16));
    // Glowing layered accretion disk (hot inner gold-white -> outer cyan-violet)
    const diskInner = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.44, 36).rotateX(-Math.PI / 2), glowSide(0xfff1c2, 0.72));
    const diskMid = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.68, 36).rotateX(-Math.PI / 2), glowSide(0x67e8f9, 0.45));
    const diskOuter = new THREE.Mesh(new THREE.RingGeometry(0.65, 0.88, 36).rotateX(-Math.PI / 2), glowSide(0xa78bfa, 0.24));
    tilted.add(core, innerHalo, outerHalo, diskInner, diskMid, diskOuter);
    // Twin sleek polar lighthouse beams
    const len = 1.05;
    const jetMats: THREE.MeshBasicMaterial[] = [];
    for (const s of [1, -1]) {
      const jet = new THREE.Group();
      const outer = glowSide(0x818cf8, 0.24);
      const inner = glowSide(0xe0f7ff, 0.78);
      jetMats.push(inner);
      jet.add(
        new THREE.Mesh(new THREE.ConeGeometry(0.13, len, 18, 1, true).rotateX(Math.PI).translate(0, len / 2 + starR * 0.7, 0), outer),
        new THREE.Mesh(new THREE.ConeGeometry(0.038, len * 0.9, 10, 1, true).rotateX(Math.PI).translate(0, (len * 0.9) / 2 + starR * 0.7, 0), inner),
      );
      if (s < 0) jet.rotation.x = Math.PI;
      tilted.add(jet);
    }
    spinner.add(tilted);
    // Subtle outward repulsion wave ring on the orbital plane so players read "pushes craft away"
    const wave = flatRing(0.45, 0.52, glow(0x7dd3fc, 0.55));
    wave.position.y = 0.02;
    const field = flatRing(FIELD_RADIUS - 0.015, FIELD_RADIUS, glow(0x9fd8ff, 0.2));
    fixed.push(field);
    group.add(spinner, wave, field);
    anim = (t, dt) => {
      spinner.rotation.y += dt * 1.8;
      diskMid.rotation.y -= dt * 1.1;
      spinner.position.y = 0.36 + Math.sin(t * 2) * 0.04;
      core.scale.setScalar(1 + 0.07 * Math.sin(t * 14));
      opacityOf(innerHalo).opacity = 0.38 + 0.14 * Math.sin(t * 14);
      for (const m of jetMats) m.opacity = 0.65 + 0.18 * Math.sin(t * 7);
      const w = (t * 0.75 + phase()) % 1;
      wave.scale.setScalar(0.7 + w * 2.1);
      opacityOf(wave).opacity = (1 - w) * 0.5;
    };
  }
  // The Aerobrake cloud fills its drag radius exactly, so it stays at true scale.
  if (kind !== 'nebula') enlarge(group, PART_SCALE, fixed);
  return { group, anim, pulse: 0 };
}

const AIM_COLOR = 0xf59e0b;
/** Distance from the part center to the aim knob. */
const AIM_LENGTH = 3.2;
const AIM_PICK = 0.9;

/** Aim arrow + drag knob along local +X, drawn on top of everything. */
function buildAimHandle(): { group: THREE.Group; knob: THREE.Group } {
  const mat = (color: number, opacity = 1) =>
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false });
  const group = new THREE.Group();
  const track = flatRing(AIM_LENGTH - 0.025, AIM_LENGTH + 0.025, mat(0xffffff, 0.2));
  const shape = new THREE.Shape();
  shape.moveTo(1.15, -0.07);
  shape.lineTo(2.25, -0.07);
  shape.lineTo(2.25, -0.3);
  shape.lineTo(2.75, 0);
  shape.lineTo(2.25, 0.3);
  shape.lineTo(2.25, 0.07);
  shape.lineTo(1.15, 0.07);
  const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat(AIM_COLOR));
  arrow.rotation.x = -Math.PI / 2;
  const knob = new THREE.Group();
  const outline = flatRing(0.34, 0.43, mat(0xf6f7fb));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.34, 40), mat(AIM_COLOR));
  disc.rotation.x = -Math.PI / 2;
  const core = new THREE.Mesh(new THREE.CircleGeometry(0.12, 24), mat(0x0f1523));
  core.rotation.x = -Math.PI / 2;
  knob.add(disc, core, outline);
  knob.position.x = AIM_LENGTH;
  group.add(track, arrow, knob);
  // Later children draw over earlier ones.
  let order = 20;
  group.traverse((o) => (o.renderOrder = order++));
  group.visible = false;
  return { group, knob };
}

/** Lathe profile ([radius, height] along +Y) turned into a body of revolution along local +X. */
const lathe = (pts: readonly [number, number][], segments = 24) =>
  new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segments).rotateZ(-Math.PI / 2);

/** Ogive nose profile from radius `r` at height `y0` up to a blunt tip `len` higher (tip cap added separately). */
const ogive = (r: number, y0: number, len: number): [number, number][] =>
  Array.from({ length: 10 }, (_, i) => {
    const t = (i / 9) * 0.9;
    return [r * (1 - t * t) ** 0.75, y0 + t * len];
  });

function buildRocket(): { group: THREE.Group; flame: THREE.Mesh; boosters: { mesh: THREE.Group; side: number; homeZ: number }[] } {
  // Local +X is forward. A slender two-stage launcher with twin S200-style strap-on boosters:
  // porcelain core, graphite interstage rings, an orangered livery band, an ogive payload fairing,
  // and a dark metal engine bell with a white-amber mach-diamond plume.
  const group = new THREE.Group();
  const porcelain = flat(0xf5f4f0, { roughness: 0.35, metalness: 0.08, flatShading: false });
  const orangered = flat(0xff4500, { roughness: 0.45, emissive: 0xff4500, emissiveIntensity: 0.2, flatShading: false });
  const graphite = flat(0x2b2d33, { metalness: 0.7, roughness: 0.35, flatShading: false });
  const bell = flat(0x3a3c42, { metalness: 0.85, roughness: 0.3, side: THREE.DoubleSide, flatShading: false });
  const R = 0.085;
  const F = 0.095; // payload fairing, a touch wider than the core like LVM3
  const ring = (x: number, r: number, w: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 24).rotateZ(-Math.PI / 2), mat);
    m.position.x = x;
    return m;
  };
  const core = new THREE.Mesh(lathe([[0, -0.32], [R, -0.32], [R, 0.42], [F, 0.45], [F, 0.58], ...ogive(F, 0.58, 0.24)]), porcelain);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.027, 0.035, 16).rotateZ(-Math.PI / 2), orangered);
  tip.position.x = 0.8135;
  group.add(core, tip, ring(-0.3, R + 0.003, 0.03, graphite), ring(0.06, R + 0.003, 0.025, graphite), ring(0.43, R + 0.006, 0.03, graphite), ring(0.24, R + 0.002, 0.04, orangered));
  const engine = new THREE.Mesh(lathe([[0.032, -0.32], [0.042, -0.36], [0.07, -0.42]]), bell);
  group.add(engine);
  // Twin solid strap-ons flanking the lower core (jettisoned cleanly right after gravity turn).
  const boosters: { mesh: THREE.Group; side: number; homeZ: number }[] = [];
  for (const s of [1, -1]) {
    const booster = new THREE.Group();
    booster.add(
      new THREE.Mesh(lathe([[0, -0.3], [0.048, -0.3], [0.048, 0.14], ...ogive(0.048, 0.14, 0.13), [0, 0.257]], 16), porcelain),
      ring(-0.28, 0.05, 0.025, graphite),
      new THREE.Mesh(lathe([[0.02, -0.3], [0.026, -0.32], [0.036, -0.35]], 12), bell),
    );
    const homeZ = s * (R + 0.05);
    booster.position.z = homeZ;
    group.add(booster);
    boosters.push({ mesh: booster, side: s, homeZ });
  }
  // Plume: amber outer cone, white-hot core, mach diamonds, and a warm bloom at the bell. All hide with the flame.
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.55, 14), glow(0xffb347, 0.75));
  flame.rotation.z = Math.PI / 2;
  flame.position.x = -0.42 - 0.275;
  const hot = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.36, 10), glow(0xfff6e0, 0.95));
  hot.position.y = -0.09;
  flame.add(hot);
  for (const [y, k] of [[-0.17, 1], [-0.06, 0.8], [0.05, 0.6]] as const) {
    const diamond = new THREE.Mesh(new THREE.SphereGeometry(0.03 * k, 10, 8), glow(0xfffaf0, 0.8));
    diamond.scale.y = 1.8;
    diamond.position.y = y;
    flame.add(diamond);
  }
  const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), glow(0xff8a3d, 0.4));
  bloom.position.y = -0.26;
  flame.add(bloom);
  group.add(flame);
  enlarge(group, ROCKET_SCALE);
  return { group, flame, boosters };
}

/** Top face of the launch deck in pad space (see buildLaunchPad). */
const PAD_DECK_TOP = -0.28;
/** Tangential offset of the service tower, just clear of the upright rocket's strap-on boosters. */
const PAD_TOWER_OFFSET = 0.42;
/** Flight steps over which the rocket eases from its deck seat onto the simulated path. */
const SEAT_BLEND_STEPS = 30;

/**
 * Compact cylindrical launch base on the planet surface, at scale 1. Local +X points radially
 * outward and the origin is the physics pad point, LAUNCH_ALTITUDE above the surface. The rocket
 * stands upright (radially) on the deck. `tower` and `turn` (the gravity-turn indicator, curving
 * toward local -Z) are mirrored onto the right sides by syncLevelMeshes.
 */
function buildLaunchPad(): { group: THREE.Group; tower: THREE.Group; turn: THREE.Group; arrow: THREE.Mesh; beacon: THREE.Mesh } {
  const group = new THREE.Group();
  const titanium = flat(0x3a3f4b, { metalness: 0.7, roughness: 0.35 });
  const steel = flat(0x8d93a3, { metalness: 0.6, roughness: 0.4 });
  const hazard = flat(0xff4500, { emissive: 0xff4500, emissiveIntensity: 0.6 });
  const ground = -LAUNCH_ALTITUDE;
  // Tapered base, sunk 0.25 into the crust so no gap shows on the curved surface.
  const baseBottom = ground - 0.25;
  const baseTop = PAD_DECK_TOP - 0.04;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, baseTop - baseBottom, 24).rotateZ(-Math.PI / 2), titanium);
  base.position.x = (baseTop + baseBottom) / 2;
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 28).rotateZ(-Math.PI / 2), steel);
  deck.position.x = PAD_DECK_TOP - 0.02;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 8, 40).rotateY(Math.PI / 2), hazard);
  rim.position.x = PAD_DECK_TOP;
  group.add(base, deck, rim);

  // Slim umbilical tower standing vertically beside the rocket, with its own sunk footing, a service
  // arm reaching the upper stage (-Z), and a beacon on top.
  const tower = new THREE.Group();
  const top = 0.9;
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.5, 12).rotateZ(-Math.PI / 2), titanium);
  foot.position.x = ground - 0.15;
  tower.add(foot);
  for (const y of [0.045, -0.045]) tower.add(strut(v3(ground, y, 0), v3(top, y, 0), 0.014, steel));
  for (let x = ground + 0.1; x + 0.13 <= top; x += 0.13) tower.add(strut(v3(x, 0.045, 0), v3(x + 0.13, -0.045, 0), 0.008, steel));
  tower.add(strut(v3(0.6, 0, 0), v3(0.6, 0, -(PAD_TOWER_OFFSET - 0.11)), 0.012, hazard));
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5a1f }));
  beacon.position.x = top + 0.04;
  tower.add(beacon);
  group.add(tower);

  // Gravity-turn indicator: rises straight up past the nose, then curves gently prograde.
  const turn = new THREE.Group();
  const curve = new THREE.QuadraticBezierCurve3(v3(1.1, 0, 0), v3(1.8, 0, 0), v3(2.1, 0, -0.75));
  const mat = glow(0xffd2a8, 0.55);
  const arrow = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.03, 6), mat);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 12), mat);
  head.position.copy(curve.getPoint(1));
  head.quaternion.setFromUnitVectors(UP, curve.getTangent(1));
  arrow.add(head);
  turn.add(arrow);
  group.add(turn);
  return { group, tower, turn, arrow, beacon };
}

/**
 * Modular ISS / Gateway-style outpost: a dark-titanium truss spine along X carrying four pairs of
 * sapphire solar wings, a cross of white pressurized modules with a faceted Cupola, an emerald
 * docking collar, and blinking approach lights. A hairline dashed circle marks the capture radius.
 */
function buildStation(sr: number): { group: THREE.Group; spin: THREE.Group; collar: THREE.Mesh; lights: THREE.Mesh[] } {
  const group = new THREE.Group();
  const spin = new THREE.Group();
  const titanium = flat(0x3a3f4b, { metalness: 0.75, roughness: 0.35 });
  const steel = flat(0x9aa0ad, { metalness: 0.65, roughness: 0.35 });
  const porcelain = flat(0xf2f0ea, { metalness: 0.15, roughness: 0.45 });
  const sapphire = flat(0x1d3f8f, { metalness: 0.55, roughness: 0.25, emissive: 0x0a1f55, emissiveIntensity: 0.55 });
  const gold = flat(0xd8b45a, { metalness: 0.8, roughness: 0.3, emissive: 0x5a4210, emissiveIntensity: 0.3 });

  // Integrated truss: a thin spine with zigzag cross-braces on both faces.
  const half = 1.3;
  spin.add(new THREE.Mesh(new THREE.BoxGeometry(half * 2, 0.05, 0.05), titanium));
  const step = 0.13;
  for (const z of [0.04, -0.04]) {
    for (const y of [0.035, -0.035]) spin.add(strut(v3(-half, y, z), v3(half, y, z), 0.008, titanium));
    for (let x = -half, k = 0; x + step <= half + 1e-6; x += step, k++) {
      const s = k % 2 ? 1 : -1;
      spin.add(strut(v3(x, s * 0.035, z), v3(x + step, -s * 0.035, z), 0.005, steel));
    }
  }

  // Solar wings: two pairs per side, each pair gimballed ~20 deg about the truss.
  const bladeLen = 0.9;
  const bladeW = 0.28;
  const bladeGeo = new THREE.BoxGeometry(bladeW, 0.012, bladeLen);
  const ribGeo = new THREE.BoxGeometry(bladeW + 0.01, 0.016, 0.012);
  const seamGeo = new THREE.BoxGeometry(0.012, 0.016, bladeLen);
  for (const x of [-1.2, -0.82, 0.82, 1.2]) {
    const pair = new THREE.Group();
    pair.position.x = x;
    pair.rotation.z = 0.35;
    pair.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.12), titanium)); // gimbal box
    for (const s of [1, -1]) {
      const root = 0.08;
      const mid = s * (root + bladeLen / 2);
      const blade = new THREE.Mesh(bladeGeo, sapphire);
      blade.position.z = mid;
      const seam = new THREE.Mesh(seamGeo, gold);
      seam.position.z = mid;
      pair.add(blade, seam, strut(v3(0, -0.02, s * 0.05), v3(0, -0.02, s * (root + bladeLen)), 0.01, steel));
      for (let i = 0; i <= 6; i++) {
        const rib = new THREE.Mesh(ribGeo, gold);
        rib.position.z = s * (root + (bladeLen * i) / 6);
        pair.add(rib);
      }
    }
    spin.add(pair);
  }

  // Pressurized cross: central node, two science labs along +/-Z, Cupola on top.
  spin.add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.34, 16).rotateX(Math.PI / 2), porcelain));
  const portGeo = new THREE.SphereGeometry(0.018, 8, 6);
  const portMat = flat(0xffd58a, { emissive: 0xffb347, emissiveIntensity: 1.6 });
  const labLen = 0.55;
  for (const s of [1, -1]) {
    const zc = s * (0.17 + labLen / 2);
    const lab = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, labLen, 16).rotateX(Math.PI / 2), porcelain);
    lab.position.z = zc;
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.012, 6, 20), steel);
    band.position.z = s * 0.18;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(s * Math.PI / 2), porcelain);
    cap.position.z = s * (0.17 + labLen);
    spin.add(lab, band, cap);
    for (const dz of [-0.16, 0, 0.16]) {
      for (const a of [0, 0.7, -0.7]) {
        const port = new THREE.Mesh(portGeo, portMat);
        port.position.set(Math.sin(a) * 0.108, Math.cos(a) * 0.108, zc + dz);
        spin.add(port);
      }
    }
  }
  const cupolaBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.06, 8), steel);
  cupolaBase.position.y = 0.17;
  const domeGeo = new THREE.SphereGeometry(0.085, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2);
  const dome = new THREE.Mesh(domeGeo, flat(0x9fd8ff, { metalness: 0.85, roughness: 0.1, emissive: 0x3a7bd5, emissiveIntensity: 0.6 }));
  dome.add(new THREE.LineSegments(new THREE.EdgesGeometry(domeGeo), new THREE.LineBasicMaterial({ color: 0xc9ced8 })));
  dome.position.y = 0.2;
  spin.add(cupolaBase, dome);

  // Emerald docking collar at the -Z lab's end.
  const dockZ = -(0.17 + labLen + 0.1);
  const adapter = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.1, 16).rotateX(Math.PI / 2), steel);
  adapter.position.z = dockZ + 0.05;
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.02, 8, 28), glow(0x34f5a0, 0.95));
  collar.position.z = dockZ;
  spin.add(adapter, collar);

  // Approach lights at the four extremities.
  const lightGeo = new THREE.SphereGeometry(0.03, 10, 8);
  const haloGeo = new THREE.SphereGeometry(0.075, 12, 8);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0x5cffb0 });
  const haloMat = glow(0x34f5a0, 0.4);
  const lights = [v3(half + 0.04, 0, 0), v3(0, 0.12, 0.17 + labLen + 0.08), v3(-half - 0.04, 0, 0), v3(0, 0.12, dockZ - 0.06)].map((p) => {
    const l = new THREE.Mesh(lightGeo, lightMat);
    l.position.copy(p);
    l.add(new THREE.Mesh(haloGeo, haloMat));
    spin.add(l);
    return l;
  });
  group.add(spin);

  const capture = dashedCircle(sr, 0x9cf5c8, 0.35);
  capture.position.y = 0.01;
  group.add(capture);
  enlarge(group, STATION_SCALE, [capture]);
  return { group, spin, collar, lights };
}

const DEBRIS_SPIN = [0.9, 1.3, 0.8, 2.0];

/** Visibly broken wreckage, tinted with the player's livery. Drawn DEBRIS_SCALE x larger than DEBRIS_RADIUS for legibility. */
function buildDebris(variant: DebrisVariant, accentHex: string): { group: THREE.Group; spark?: THREE.Mesh } {
  const g = new THREE.Group();
  const accent = flat(accentHex, { emissive: accentHex, emissiveIntensity: 0.25 });
  const hull = flat(0xbab4a8, { metalness: 0.35, roughness: 0.6 });
  const char = flat(0x2a2522, { roughness: 1, side: THREE.DoubleSide });
  const dark = flat(0x1c1d22, { metalness: 0.4, side: THREE.DoubleSide });
  const solar = flat(0x3d6fb6, { emissive: 0x1a3060, emissiveIntensity: 0.4, metalness: 0.4 });
  let spark: THREE.Mesh | undefined;

  if (variant === 0) {
    // Snapped Solar Wing: kinked bus, one stub wing, one jagged wing dangling from its hinge.
    const a = piece(new THREE.BoxGeometry(0.15, 0.16, 0.16), hull, -0.06, 0, 0, 0.12);
    const b = piece(new THREE.BoxGeometry(0.12, 0.15, 0.15), hull, 0.07, 0.02, 0, -0.25);
    b.rotation.y = 0.15;
    const stripe = piece(new THREE.BoxGeometry(0.03, 0.165, 0.165), accent, -0.02, 0.005, 0, 0.12);
    const stub = piece(new THREE.BoxGeometry(0.13, 0.012, 0.14), solar, -0.2, -0.01, 0, 0.12);
    const jag = new THREE.Shape();
    jag.moveTo(0, -0.07);
    jag.lineTo(0.26, -0.07);
    jag.lineTo(0.3, -0.02);
    jag.lineTo(0.24, 0);
    jag.lineTo(0.31, 0.03);
    jag.lineTo(0.22, 0.07);
    jag.lineTo(0, 0.07);
    const hinge = new THREE.Group();
    hinge.position.set(0.13, -0.02, 0);
    hinge.rotation.set(0.4, 0.2, -0.9);
    hinge.add(new THREE.Mesh(new THREE.ExtrudeGeometry(jag, { depth: 0.012, bevelEnabled: false }).rotateX(Math.PI / 2), solar));
    spark = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd08a }));
    spark.add(new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), glow(0xff6a00, 0.55)));
    spark.position.copy(hinge.position);
    g.add(a, b, stripe, stub, hinge, spark);
  } else if (variant === 1) {
    // Cracked Capsule: a torn, charred shell with a livery stripe and a scorched heat-shield shard.
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.22, 0.26, 12, 1, true, 0, 4.4), char);
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.176, 0.19, 0.045, 12, 1, true, 0.3, 3.4), flat(accentHex, { emissive: accentHex, emissiveIntensity: 0.25, side: THREE.DoubleSide }));
    stripe.position.y = -0.03;
    const shield = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12, 0.5, 3.4).rotateX(Math.PI / 2), flat(0x14100e, { emissive: 0xff4a1a, emissiveIntensity: 0.25, side: THREE.DoubleSide }));
    shield.position.y = -0.14;
    g.add(shell, stripe, shield);
    for (const [x, y, z] of [[0.2, 0.1, 0.08], [-0.16, 0.16, -0.1], [0.12, -0.18, -0.14]] as const) g.add(piece(new THREE.TetrahedronGeometry(0.045), char, x, y, z, x * 9));
    g.rotation.set(0.6, 0, 0.4);
  } else if (variant === 2) {
    // Twisted Dish: a bent, torn parabolic dish on a snapped strut with a dangling wire.
    const pts = Array.from({ length: 9 }, (_, i) => new THREE.Vector2((i / 8) * 0.26, ((i / 8) * 0.26) ** 2 * 2.2));
    const dish = new THREE.Mesh(new THREE.LatheGeometry(pts, 16, 0.4, 5.2), flat(0xd9d4c7, { metalness: 0.4, side: THREE.DoubleSide }));
    dish.add(piece(new THREE.TorusGeometry(0.26, 0.012, 4, 20, 3).rotateX(Math.PI / 2), accent, 0, 0.149, 0));
    dish.rotation.set(0.6, 0, 0.35);
    dish.scale.set(1, 1, 0.72);
    dish.position.y = 0.04;
    const tip = v3(0.12, 0.2, -0.02);
    g.add(dish, strut(v3(0, 0.05, 0), v3(0.05, 0.16, 0.03), 0.01, dark), strut(v3(0.05, 0.16, 0.03), tip, 0.01, dark), piece(new THREE.SphereGeometry(0.025, 8, 6), accent, tip.x, tip.y, tip.z));
    const snap = v3(0.03, -0.2, 0.04);
    g.add(strut(v3(0, 0.02, 0), snap, 0.025, dark), piece(new THREE.ConeGeometry(0.028, 0.05, 5), dark, snap.x, snap.y - 0.02, snap.z, Math.PI));
    const wire = new THREE.CatmullRomCurve3([snap, v3(0.08, -0.27, 0.02), v3(0.04, -0.33, -0.03), v3(0.09, -0.38, 0)]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(wire, 16, 0.006, 4), accent));
  } else {
    // Spent Booster: a scorched tank with a livery band and a torn, crooked nozzle.
    const front = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 14).rotateZ(Math.PI / 2), hull);
    front.position.x = 0.09;
    const rear = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 14).rotateZ(Math.PI / 2), char);
    rear.position.x = -0.12;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.05, 14).rotateZ(Math.PI / 2), accent);
    band.position.x = 0.05;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2), hull);
    cap.position.x = 0.21;
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.13, 0.14, 12, 1, true, 0, 4.6).rotateZ(-Math.PI / 2), dark);
    nozzle.position.x = -0.27;
    nozzle.rotation.y = 0.35;
    nozzle.scale.set(1, 1, 0.7);
    g.add(front, rear, band, cap, nozzle);
  }
  g.scale.setScalar(DEBRIS_SCALE);
  return { group: g, spark };
}

// ---------------------------------------------------------------------------------------------
// Scene

type Mode = 'build' | 'flying' | 'ended';
type EntityRef = { kind: 'launch' } | { kind: 'station' } | { kind: 'asteroid'; index: number };
type Drag =
  | { kind: 'none' }
  | { kind: 'pending'; place: boolean; sx: number; sy: number }
  | { kind: 'orbit'; lx: number; ly: number }
  | { kind: 'part'; id: string; moved: boolean; sx: number; sy: number }
  | { kind: 'aim'; id: string; yaw: number }
  | { kind: 'entity'; ref: EntityRef }
  | { kind: 'pinch'; dist: number };

interface DebrisView {
  group: THREE.Group;
  sat: THREE.Group;
  spark?: THREE.Mesh;
  spawn: number;
  spinAxis: THREE.Vector3;
  spinRate: number;
}

/** Variant and livery for a debris entry, falling back to the user's deterministic look. */
function debrisLook(d: Debris): { variant: DebrisVariant; accent: string } {
  const fallback = debrisLivery(d.user);
  return { variant: d.variant ?? fallback.variant, accent: d.accent ?? fallback.accent };
}

const TAP_SLOP = 6;
const PICK_RADIUS = 0.9;
/** Asteroid well rings mark where the pull drops to this acceleration (u/s^2). */
const WELL_ACCEL = 1;
const MIN_PART_GAP = 0.6;
const HIT_STOP = 0.22;
/** Planet, gantry, and rocket rotation speed (rad/s): one revolution in ~39 s. */
/** Earth spin in rad/s on the feed splash and during flight. Build mode holds it at 0. */
const SPLASH_SPIN = 0.1;
const FLIGHT_SPIN = 0.14;
/** previewTrajectory samples every 3rd step of 5.5 s at 120 Hz: ~221 points. */
const PREVIEW_MAX_POINTS = 240;

/** Aurora / nebula ribbon colors per biome: [lower ribbon core, curtain tip, upper ribbon + nebula]. */
const AURORA: Record<BiomeId, [number, number, number]> = {
  meadow: [0x5cf2a6, 0x3fb8e8, 0x9a7cf0],
  glacier: [0x7fe8ff, 0x6c8cff, 0xc9a8ff],
  coral: [0x4ff0d8, 0xff8fa8, 0x5a9cff],
  ember: [0xff9a4f, 0xff5c7a, 0xb066d9],
  candy: [0xff8fd0, 0x9ef0d8, 0xb08cff],
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSkyColor, uAuroraA, uAuroraB, uAuroraC;
varying vec3 vDir;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return s;
}

// One aurora curtain: a crisp luminous lower edge with shimmering vertical light pillars
// sweeping upward into flowing color-shifted folds.
vec2 ribbon(vec3 d, float t, float h, float freq, float seed) {
  float az = atan(d.z, d.x);
  vec3 q = d * 2.4 + vec3(seed, t * 0.55, -t * 0.38);
  float warp = fbm(q + 1.6 * fbm(q * 1.8 + t * 0.9)) - 0.5;
  float center = h + 0.085 * sin(az * freq + t * 1.2 + seed) + 0.17 * warp;
  float dist = d.y - center; // > 0 toward the horizon / upper curtain
  float edge = exp(-dist * dist / 0.0018);
  float curtain = smoothstep(-0.025, 0.008, dist) * exp(-max(dist, 0.0) * 5.2);
  // Crisp vertical aurora pillars / folds that ripple gently along the curtain.
  float foldA = pow(0.5 + 0.5 * sin(az * 22.0 + warp * 14.0 + t * 2.4 + seed), 2.2);
  float foldB = pow(0.5 + 0.5 * sin(az * 37.0 - warp * 9.0 - t * 1.7 + seed * 1.7), 2.6);
  float pillars = 0.35 + 0.65 * (0.65 * foldA + 0.35 * foldB);
  return vec2(edge * (0.6 + 0.4 * pillars), curtain * pillars);
}

void main() {
  vec3 d = normalize(vDir);
  float t = uTime * 0.09;
  float ay = abs(d.y);

  // Deeper midnight-cosmos backdrop so aurora curtains and spiral galaxies pop cleanly.
  vec3 col = uSkyColor * mix(0.84, 0.40, smoothstep(0.0, 0.95, ay));
  col += mix(uAuroraA, uAuroraC, 0.5) * 0.035 * exp(-d.y * d.y * 12.0);

  // Wispy deep nebula clouds.
  float neb = smoothstep(0.48, 0.86, fbm(d * 1.7 + vec3(0.0, t * 0.22, 0.0)));
  col += uAuroraC * 0.065 * neb;

  // Shimmering aurora curtains (emerald/cyan crisp lower edge rising into violet/teal folds).
  vec2 r1 = ribbon(d, t, -0.36, 3.0, 0.0);
  vec2 r2 = ribbon(d, t * 0.82, -0.64, 2.0, 4.7);
  vec2 r3 = ribbon(vec3(d.x, -d.y, d.z), t * 0.9, -0.45, 2.5, 9.1);
  vec3 glow = 0.85 * r1.x * uAuroraA + 0.95 * r1.y * mix(uAuroraA, uAuroraB, 0.68)
            + 0.65 * r2.x * uAuroraB + 0.78 * r2.y * mix(uAuroraB, uAuroraC, 0.6)
            + (0.55 * r3.x + 0.68 * r3.y) * uAuroraC;
  col += glow * 0.44;

  // Deep-space real galaxy easter eggs (hoverable to inspect their real astronomy names!):
  // 1. Andromeda (M31): tilted luminous cream-blue spiral disk in the upper-left deep sky.
  {
    vec3 c = normalize(vec3(-0.56, -0.44, -0.70));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    float ca = 0.84, sa = 0.54;
    vec2 q = vec2(p.x * ca - p.y * sa, (p.x * sa + p.y * ca) * 3.1);
    float r = length(q);
    float ang = atan(q.y, q.x);
    float arms = 0.58 + 0.42 * cos(ang * 2.0 - r * 26.0);
    float mask = smoothstep(-0.2, 0.2, dot(d, c));
    float disk = exp(-r * r * 115.0) * arms;
    float core = exp(-r * r * 950.0);
    col += mask * (vec3(0.68, 0.82, 1.0) * disk * 0.44 + vec3(1.0, 0.94, 0.82) * core * 0.88);
  }
  // 2. Whirlpool (M51 + NGC 5195): face-on twin-arm spiral + companion dwarf in the upper-right sky.
  {
    vec3 c = normalize(vec3(0.58, -0.40, -0.71));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    float r = length(p);
    float ang = atan(p.y, p.x);
    float arms = 0.52 + 0.48 * cos(ang * 2.0 - log(r + 0.012) * 5.2);
    float mask = smoothstep(-0.2, 0.2, dot(d, c));
    float spiral = exp(-r * r * 175.0) * arms;
    float core = exp(-r * r * 1700.0);
    float comp = exp(-dot(p - vec2(0.095, 0.035), p - vec2(0.095, 0.035)) * 2200.0);
    col += mask * (vec3(0.64, 0.80, 1.0) * spiral * 0.42 + vec3(1.0, 0.92, 0.80) * (core * 0.78 + comp * 0.48));
  }
  // 3. Sombrero (M104): edge-on luminous halo bisected by a crisp dark dust lane on the far sky.
  {
    vec3 c = normalize(vec3(0.18, -0.36, 0.91));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    vec2 q = vec2(p.x, p.y * 5.2);
    float mask = smoothstep(-0.2, 0.2, dot(d, c));
    float halo = exp(-dot(p, p) * 200.0) * 0.30 + exp(-dot(q, q) * 150.0) * 0.65;
    float dustLane = 1.0 - 0.82 * exp(-p.y * p.y * 11000.0) * smoothstep(0.18, 0.04, abs(p.x));
    col += mask * vec3(1.0, 0.93, 0.80) * halo * dustLane;
  }

  // Distant Solar System backdrop (far sky dome, zero foreground clutter, hoverable!):
  // 4. Sol (The Sun): aligned with the directional sun light (14, 22, 10) for physical lighting consistency.
  {
    vec3 c = normalize(vec3(14.0, 22.0, 10.0));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    float r = length(p);
    float mask = smoothstep(-0.1, 0.2, dot(d, c));
    float disc = smoothstep(0.030, 0.021, r);
    float corona = exp(-r * r * 190.0) * 0.42 + exp(-r * r * 18.0) * 0.08;
    float spikes = (exp(-abs(p.x) * 90.0) * exp(-abs(p.y) * 12.0) + exp(-abs(p.y) * 90.0) * exp(-abs(p.x) * 12.0)) * 0.28;
    col += mask * (vec3(1.0, 0.97, 0.88) * disc * 1.1 + vec3(1.0, 0.82, 0.52) * (corona + spikes));
  }
  // 5. Distant Ringed Saturn: miniature jewel in the deep background sky.
  {
    vec3 c = normalize(vec3(-0.78, -0.22, 0.58));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    float mask = smoothstep(-0.1, 0.2, dot(d, c));
    float ca = 0.91, sa = -0.41;
    vec2 q = vec2(p.x * ca - p.y * sa, (p.x * sa + p.y * ca) * 3.4);
    float body = smoothstep(0.015, 0.011, length(p));
    float rq = length(q);
    float ring = smoothstep(0.018, 0.022, rq) * smoothstep(0.036, 0.031, rq) * (1.0 - body * step(0.0, q.y));
    float glowS = exp(-dot(p, p) * 900.0) * 0.14;
    col += mask * (vec3(0.95, 0.86, 0.66) * body * 0.95 + vec3(0.92, 0.84, 0.70) * ring * 0.72 + vec3(0.95, 0.86, 0.68) * glowS);
  }
  // 6. Distant Mars: subtle rusty-vermilion dot in the far sky.
  {
    vec3 c = normalize(vec3(0.80, -0.26, 0.54));
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    vec3 v = cross(c, u);
    vec2 p = vec2(dot(d, u), dot(d, v));
    float mask = smoothstep(-0.1, 0.2, dot(d, c));
    float body = smoothstep(0.010, 0.007, length(p));
    float glowM = exp(-dot(p, p) * 1600.0) * 0.22;
    col += mask * (vec3(0.92, 0.44, 0.28) * body * 0.95 + vec3(0.95, 0.50, 0.32) * glowM);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** Real deep-space galaxies & distant solar bodies rendered in SKY_FRAG and hoverable by pointer ray. */
const GALAXIES = [
  {
    id: 'gal:m31',
    dir: new THREE.Vector3(-0.56, -0.44, -0.7).normalize(),
    title: 'Andromeda (M31)',
    subtitle: '2.5M LY · Spiral Galaxy',
    badge: 'G',
    accent: '#93c5fd',
  },
  {
    id: 'gal:m51',
    dir: new THREE.Vector3(0.58, -0.4, -0.71).normalize(),
    title: 'Whirlpool (M51)',
    subtitle: '31M LY · Interacting Spiral',
    badge: 'G',
    accent: '#a5b4fc',
  },
  {
    id: 'gal:m104',
    dir: new THREE.Vector3(0.18, -0.36, 0.91).normalize(),
    title: 'Sombrero (M104)',
    subtitle: '31M LY · Edge-On Galaxy',
    badge: 'G',
    accent: '#fde68a',
  },
  {
    id: 'sky:sol',
    dir: new THREE.Vector3(14, 22, 10).normalize(),
    title: 'Sol (The Sun)',
    subtitle: '1 AU · G2V Main-Sequence Star',
    badge: 'S',
    accent: '#fcd34d',
  },
  {
    id: 'sky:saturn',
    dir: new THREE.Vector3(-0.78, -0.22, 0.58).normalize(),
    title: 'Saturn',
    subtitle: '9.5 AU · Ringed Gas Giant',
    badge: 'P',
    accent: '#f3d8a0',
  },
  {
    id: 'sky:mars',
    dir: new THREE.Vector3(0.8, -0.26, 0.54).normalize(),
    title: 'Mars',
    subtitle: '1.5 AU · Terrestrial Planet',
    badge: 'P',
    accent: '#f2744a',
  },
];

export class OrbitalScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
  private readonly resizeObs: ResizeObserver;
  private readonly clock = new THREE.Clock();
  private readonly raycaster = new THREE.Raycaster();
  private readonly dotTex = dotTexture();

  private readonly hemi = new THREE.HemisphereLight(0xfff1d6, 0x3a2f5a, 1.1);
  private readonly sun = new THREE.DirectionalLight(0xffe2b8, 2.4);
  private readonly stars: THREE.Points;
  private readonly skyU = {
    uTime: { value: 0 },
    uSkyColor: { value: new THREE.Color() },
    uAuroraA: { value: new THREE.Color() },
    uAuroraB: { value: new THREE.Color() },
    uAuroraC: { value: new THREE.Color() },
  };
  private readonly sky = new THREE.Mesh(
    new THREE.SphereGeometry(140, 40, 28),
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyU,
    }),
  );
  private world = new THREE.Group();
  private readonly partsGroup = new THREE.Group();
  private readonly debrisGroup = new THREE.Group();
  private readonly exhaust: Particles;
  private readonly sparks: Particles;
  private readonly puffs: Particles;
  private readonly rocket: THREE.Group;
  private readonly flame: THREE.Mesh;
  private readonly boosters: { mesh: THREE.Group; parent: THREE.Object3D; side: number; homeZ: number; vel: THREE.Vector3; life: number }[] = [];
  private boostersDetached = false;
  // Near-miss slow-mo Director events scanned on launch.
  private nearMisses: { step: number; label: string; fired: boolean }[] = [];
  private slowMo = 0;
  private readonly selection: THREE.Mesh;
  private readonly aim: THREE.Group;
  private readonly aimKnob: THREE.Group;
  private aimYaw = 0;
  private aimHover = false;
  private readonly preview: THREE.Points;
  private previewCount = 0;
  private previewLocked = false;
  // Live 3D placement ghost for the active part tool.
  private ghostGroup: THREE.Group | null = null;
  private ghostKind: PartKind | null = null;
  private ghostRing: THREE.Mesh | null = null;
  private ghostMats: THREE.Material[] = [];
  // Cinematic docking shockwave ring & deep-space shooting star.
  private readonly dockRing: THREE.Mesh;
  private dockWave = 0;
  private readonly meteor: THREE.Line;
  private meteorTimer = 5.0;
  private meteorLife = 0;
  private readonly meteorPos = new THREE.Vector3();
  private readonly meteorVel = new THREE.Vector3();
  // Up to 3 fading Ghost Trails of previous failed attempts so players see convergence.
  private lastTrails: THREE.Line[] = [];
  private telemetryAccum = 0;

  // Level-dependent views.
  private planetPivot: THREE.Group | null = null;
  private planet: THREE.Mesh | null = null;
  private clouds: THREE.Group | null = null;
  private launchPad: ReturnType<typeof buildLaunchPad> | null = null;
  private station: ReturnType<typeof buildStation> | null = null;
  private asteroids: { group: THREE.Group; rock: THREE.Mesh; well: THREE.LineLoop }[] = [];
  private readonly partViews = new Map<string, PartView>();
  private readonly debrisViews = new Map<string, DebrisView>();

  // State.
  private level: Level | null = null;
  private parts: Part[] = [];
  private debris: Debris[] = [];
  private showDebris = true;
  private tool: PartKind | null = null;
  private selectedId: string | null = null;
  private splash = false;
  private ugc = false;
  private mode: Mode = 'build';
  private nextId = 1;
  /** Planet rotation around +Y in [0, 2*PI). Always 0 in build mode; spins on the splash and in flight. */
  private planetSpin = 0;
  /** `planetSpin` captured (quantized) at the last launch; what the server re-flies. */
  private launchedSpin = 0;

  // Flight playback.
  private result: SimResult | null = null;
  private playStep = 0;
  private eventIndex = 0;
  private hitStop = 0;
  private endFade = 0;
  private insideFields = new Set<string>();
  private readonly rocketPos = new THREE.Vector3();
  private readonly rocketHull: THREE.Vector3[] = [];
  /** Radial lift that seats the rocket on the deck, and its world vector at lift-off. */
  private seatLift = 0;
  private readonly seatOffset = new THREE.Vector3();
  private rocketYaw = 0;
  private squash = 0;

  // Camera.
  private cam = { az: 0.5, polar: 0.9, dist: 40, tAz: 0.5, tPolar: 0.9, tDist: 40, fit: 40, pan: 0, tPan: 0 };
  private shake = 0;

  // Input.
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag: Drag = { kind: 'none' };
  private hoveredDebris: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly cb: OrbitalSceneCallbacks = {},
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    this.sun.position.set(14, 22, 10);
    this.scene.add(this.hemi, this.sun);

    // Sky dome draws first, writes no depth, and follows the camera, so stars and the world always sit in front.
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.stars = this.buildStars();
    this.scene.add(this.sky, this.stars, this.world, this.partsGroup, this.debrisGroup);

    this.exhaust = new Particles(260, this.dotTex, THREE.AdditiveBlending);
    this.sparks = new Particles(320, this.dotTex, THREE.AdditiveBlending);
    this.puffs = new Particles(80, this.dotTex, THREE.NormalBlending, 2.5);
    this.scene.add(this.exhaust.points, this.sparks.points, this.puffs.points);

    const rocket = buildRocket();
    this.rocket = rocket.group;
    this.flame = rocket.flame;
    for (const b of rocket.boosters) {
      this.boosters.push({ mesh: b.mesh, parent: b.mesh.parent!, side: b.side, homeZ: b.homeZ, vel: new THREE.Vector3(), life: 0 });
    }
    // Hull points in rocket space (flame hidden, as on the pad), for seating it on the deck.
    this.flame.visible = false;
    this.rocket.updateMatrixWorld(true);
    this.rocket.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const pos = o.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) this.rocketHull.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
    });
    this.rocket.visible = false;
    this.scene.add(this.rocket);

    this.selection = flatRing(1.05, 1.2, glow(0xfff4c2, 0.9));
    this.selection.visible = false;
    this.scene.add(this.selection);

    const aim = buildAimHandle();
    this.aim = aim.group;
    this.aimKnob = aim.knob;
    this.scene.add(this.aim);

    const previewGeo = new THREE.BufferGeometry();
    previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PREVIEW_MAX_POINTS * 3), 3));
    previewGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PREVIEW_MAX_POINTS * 3), 3));
    previewGeo.setDrawRange(0, 0);
    this.preview = new THREE.Points(
      previewGeo,
      new THREE.PointsMaterial({
        size: 0.22,
        map: this.dotTex,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.preview.frustumCulled = false;
    this.scene.add(this.preview);

    // Expanding golden-emerald shockwave ring for cinematic docking at the station.
    this.dockRing = flatRing(0.45, 0.72, glow(0x38f5b8, 0.9));
    this.dockRing.visible = false;
    this.scene.add(this.dockRing);

    // Subtle deep-space shooting star streak across the far sky dome.
    const meteorGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.meteor = new THREE.Line(
      meteorGeo,
      new THREE.LineBasicMaterial({ color: 0xe6f8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.meteor.frustumCulled = false;
    this.meteor.visible = false;
    this.scene.add(this.meteor);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
  }

  // -------------------------------------------------------------------------------------------
  // Public API

  loadLevel(level: Level): void {
    this.level = structuredClone(level);
    this.debris = this.level.debris;
    this.parts = [];
    this.selectedId = null;
    this.clearLastTrail();
    this.buildWorld();
    this.syncParts();
    this.syncDebris();
    this.reset();
    this.fitCamera();
    this.cam.dist = this.cam.tDist;
  }

  setParts(parts: Part[]): void {
    this.parts = parts.map((p) => ({ ...p }));
    if (this.selectedId && !this.parts.some((p) => p.id === this.selectedId)) this.selectPart(null);
    this.syncParts();
    this.updatePreview();
  }

  getParts(): Part[] {
    return this.parts.map((p) => ({ ...p }));
  }

  setDebris(debris: Debris[]): void {
    this.debris = debris.map((d) => ({ ...d }));
    this.syncDebris();
    this.updatePreview();
  }

  /** Hidden debris is also removed from the simulation, so you never bounce off something unseen. */
  setShowDebris(show: boolean): void {
    this.showDebris = show;
    this.debrisGroup.visible = show;
    if (!show) this.setHovered(null);
    this.updatePreview();
  }

  /** Horizontal camera pan, -1 (left) .. 1 (right). */
  setPanX(v: number): void {
    this.cam.tPan = Math.max(-1, Math.min(1, v));
  }

  setActiveTool(kind: PartKind | null): void {
    this.tool = kind;
    if (!kind && this.ghostGroup) this.ghostGroup.visible = false;
  }

  selectPart(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    const p = this.parts.find((q) => q.id === id);
    if (p) this.aimYaw = yawOf(p.rot);
    this.cb.onSelectPart?.(this.parts.find((p) => p.id === id) ?? null);
  }

  /** Rotates the selected ring or sail by `steps` x 15 degrees. */
  rotateSelected(steps: number): void {
    const p = this.selectedAimable();
    if (p) this.setRot(p, p.rot + steps);
  }

  /**
   * Points the selected ring or sail at `rad` (0 = +X, increasing toward +Z), snapped to the
   * 15-degree grid the deterministic physics uses.
   */
  setSelectedAngle(rad: number): void {
    const p = this.selectedAimable();
    if (p) this.setRot(p, stepOf(rad));
  }

  private selectedAimable(): Part | null {
    const p = this.parts.find((q) => q.id === this.selectedId);
    return p && isAimable(p.kind) && this.mode === 'build' ? p : null;
  }

  private setRot(p: Part, rot: number): void {
    const r = ((rot % 24) + 24) % 24;
    if (r === p.rot) return;
    p.rot = r;
    sfx.playRotate();
    haptic(8);
    this.commitParts();
  }

  /** World position of the aim knob for the selected part, or null when it is hidden. */
  private aimKnobAt(): THREE.Vector3 | null {
    const p = this.selectedAimable();
    if (!p || this.splash) return null;
    return new THREE.Vector3(p.x + Math.cos(this.aimYaw) * AIM_LENGTH, 0, p.z - Math.sin(this.aimYaw) * AIM_LENGTH);
  }

  private onAimKnob(p: THREE.Vector3 | null): boolean {
    const k = this.aimKnobAt();
    return !!p && !!k && Math.hypot(k.x - p.x, k.z - p.z) < AIM_PICK;
  }

  deleteSelected(): void {
    if (!this.selectedId || this.mode !== 'build') return;
    this.parts = this.parts.filter((p) => p.id !== this.selectedId);
    this.selectPart(null);
    sfx.playDelete();
    haptic(8);
    this.commitParts();
  }

  /** Runs the full deterministic simulation and plays it back at real time. */
  launch(): SimResult | null {
    if (!this.level || this.mode !== 'build') return null;
    // Snap Earth to the quantized angle the server will verify (< 0.03 degrees, invisible).
    this.launchedSpin = this.planetSpin = normalizeSpin(this.planetSpin);
    this.result = simulate(this.simLevel(), this.parts, { launchSpin: this.launchedSpin });
    this.mode = 'flying';
    this.playStep = 0;
    this.eventIndex = 0;
    this.hitStop = 0;
    this.endFade = 0;
    this.slowMo = 0;
    this.resetBoosters();
    this.insideFields.clear();
    // Pre-scan flight path for genuine asteroid near-misses (< 0.42u clearance),
    // skipping any asteroid the rocket actually crashed into and the final 12 steps of a crash!
    this.nearMisses = [];
    const path = this.result.path;
    const totalPts = path.length / 2;
    const endLimit = this.result.outcome === 'crashed' ? Math.max(15, totalPts - 12) : totalPts;
    for (let ai = 0; ai < this.level.asteroids.length; ai++) {
      const a = this.level.asteroids[ai]!;
      if (this.result.outcome === 'crashed' && Math.hypot(this.result.end.x - a.x, this.result.end.z - a.z) < a.radius + 0.45) {
        continue;
      }
      let bestStep = -1;
      let bestClear = 0.42;
      for (let i = 15; i < endLimit; i++) {
        const cl = Math.hypot(path[2 * i]! - a.x, path[2 * i + 1]! - a.z) - a.radius;
        if (cl > 0.04 && cl < bestClear) {
          bestClear = cl;
          bestStep = i;
        }
      }
      if (bestStep >= 0) {
        const name = ASTEROID_NAMES[(this.level.seed + ai) % ASTEROID_NAMES.length]!;
        this.nearMisses.push({ step: bestStep, label: `NEAR MISS · ${name} (${(bestClear * 1.2).toFixed(1)} km)`, fired: false });
      }
    }
    sfx.resetOrbitMelody();
    this.preview.visible = false;
    if (this.ghostGroup) this.ghostGroup.visible = false;
    for (const l of this.lastTrails) l.visible = false;
    this.telemetryAccum = 0;
    this.selectPart(null);
    // Liftoff exhaust steam plume billowing off the coastal pad.
    const padPos = v3(this.level.launch.x, 0.1, this.level.launch.z);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
      const sp = 0.6 + Math.random() * 1.1;
      this.puffs.emit(
        padPos,
        this.tmpB.set(Math.cos(a) * sp, (Math.random() - 0.3) * 0.8, Math.sin(a) * sp),
        this.tmpC.set(i % 3 === 0 ? 0xfde68a : 0xf5f4f0),
        0.55 + Math.random() * 0.4,
        0.45 + Math.random() * 0.35,
      );
    }
    sfx.playLaunch();
    haptic(18);
    return this.result;
  }

  /** Back to build mode with the rocket on the pad; parts stay in place. */
  reset(): void {
    this.mode = 'build';
    this.result = null;
    this.hitStop = 0;
    this.endFade = 0;
    this.slowMo = 0;
    this.resetBoosters();
    this.dockWave = 0;
    this.dockRing.visible = false;
    this.fitCamera();
    this.cb.onTelemetry?.(null);
    for (const l of this.lastTrails) l.visible = !this.splash;
    this.exhaust.clear();
    this.setPlanetSpin(0);
    this.placeRocketOnPad();
    this.preview.visible = !this.splash;
    this.updatePreview();
  }

  setSplashMode(on: boolean): void {
    this.splash = on;
    // Let the feed scroll through the inline preview.
    this.renderer.domElement.style.touchAction = on ? 'auto' : 'none';
    if (on) {
      this.selectPart(null);
      this.setHovered(null);
      this.drag = { kind: 'none' };
      this.preview.visible = false;
      if (this.ghostGroup) this.ghostGroup.visible = false;
      for (const l of this.lastTrails) l.visible = false;
      this.cb.onTelemetry?.(null);
    } else if (this.mode === 'build') {
      this.setPlanetSpin(0);
      this.placeRocketOnPad();
      this.preview.visible = true;
      for (const l of this.lastTrails) l.visible = true;
      this.updatePreview();
    }
    this.fitCamera();
  }

  /** Planet rotation (radians around +Y) the last launch flew with. */
  getLaunchSpin(): number {
    return this.launchedSpin;
  }

  /**
   * The UGC editor holds Earth still at 0, so the launch pad is easy to drag and test flights match
   * the server's proof check (`simulate(level, parts)` at spin 0).
   */
  setUgcMode(on: boolean): void {
    this.ugc = on;
    if (on) this.setPlanetSpin(0);
  }

  private setPlanetSpin(theta: number): void {
    this.planetSpin = theta;
    if (this.planetPivot) this.planetPivot.rotation.y = theta;
  }

  /** Renders 3 crisp offscreen 3D photos of the real game assets for the onboarding modal. */
  captureTutorialShots(): [string, string, string] {
    const W = 520;
    const H = 260;
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevRatio = this.renderer.getPixelRatio();
    const cam = new THREE.PerspectiveCamera(34, W / H, 0.1, 100);
    const renderOne = (populate: (s: THREE.Scene) => void, camPos: [number, number, number], lookAt: [number, number, number]): string => {
      const s = new THREE.Scene();
      s.background = new THREE.Color(0x131d2d);
      s.add(new THREE.HemisphereLight(0xfff4e0, 0x26354d, 1.35));
      const key = new THREE.DirectionalLight(0xffe6c2, 2.3);
      key.position.set(8, 12, 10);
      s.add(key);
      const rim = new THREE.DirectionalLight(0x5ce1e6, 0.7);
      rim.position.set(-10, 4, -8);
      s.add(rim);
      populate(s);
      cam.position.set(...camPos);
      cam.lookAt(...lookAt);
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(W, H, false);
      this.renderer.render(s, cam);
      const url = this.renderer.domElement.toDataURL('image/png');
      disposeObject(s);
      return url;
    };

    const meadow = biomeOf('meadow').colors;
    const sample = planetSampler(2026, 'meadow');

    // Shot 1: Actual 3D Earth + LVM3 Rocket + Ion Gate + ISS Modular Station
    const s1 = renderOne(
      (s) => {
        const R = 1.65;
        const pGeo = planetGeometry(R, meadow, sample, true);
        const planet = new THREE.Mesh(pGeo, flat(0xffffff, { vertexColors: true, roughness: 0.78 }));
        planet.add(oceanMesh(R, 0x5ca8e6));
        planet.position.set(-3.1, -0.35, 0);
        planet.rotation.set(0.22, -0.35, 0.22);
        s.add(planet);

        const rocket = buildRocket().group;
        rocket.position.set(-1.0, 0.55, 0.3);
        rocket.rotation.set(0, 0.25, 0.42);
        rocket.scale.setScalar(1.15);
        s.add(rocket);

        const gate = buildPart('ring').group;
        gate.position.set(0.65, 0.35, 0);
        gate.rotation.y = 0.25;
        gate.scale.setScalar(0.72);
        s.add(gate);

        const station = buildStation(1.1).group;
        station.position.set(3.2, 0.15, -0.2);
        station.rotation.set(0.35, -0.5, 0.15);
        station.scale.setScalar(0.88);
        s.add(station);

        const rock = new THREE.Mesh(rockGeometry(0.55, 42, 0x8a7a6e), flat(0xffffff, { vertexColors: true }));
        rock.position.set(1.4, -1.25, 0.5);
        s.add(rock);
      },
      [0, 3.2, 8.6],
      [0.1, 0, 0],
    );

    // Shot 2: Actual 3D Ion Gate + Golden Aim Handle + Solar Sail + Pulsar
    const s2 = renderOne(
      (s) => {
        const gate = buildPart('ring').group;
        gate.position.set(-1.9, 0, 0);
        gate.rotation.y = 0.45;
        gate.scale.setScalar(0.85);
        s.add(gate);

        const aim = buildAimHandle().group;
        aim.position.set(-1.9, 0.05, 0);
        aim.rotation.y = 0.45;
        aim.scale.setScalar(0.75);
        s.add(aim);

        const sail = buildPart('sail').group;
        sail.position.set(0.7, 0.1, 0.1);
        sail.rotation.y = -0.5;
        sail.scale.setScalar(0.88);
        s.add(sail);

        const pulsar = buildPart('repulsor').group;
        pulsar.position.set(2.9, 0.05, -0.2);
        pulsar.scale.setScalar(0.95);
        s.add(pulsar);
      },
      [0.3, 3.4, 6.8],
      [0.3, 0.15, 0],
    );

    // Shot 3: Actual 3D Broken Space Wreckage + LVM3 Rocket + ISS Station
    const s3 = renderOne(
      (s) => {
        const w0 = buildDebris(0, '#f97316').group;
        w0.position.set(-2.3, 0.2, 0.2);
        w0.rotation.set(0.3, 0.5, -0.4);
        w0.scale.setScalar(1.85);
        s.add(w0);

        const w2 = buildDebris(2, '#38bdf8').group;
        w2.position.set(-0.2, -0.1, 0.4);
        w2.rotation.set(-0.3, 0.9, 0.3);
        w2.scale.setScalar(1.85);
        s.add(w2);

        const w3 = buildDebris(3, '#e5a93b').group;
        w3.position.set(1.6, 0.5, -0.2);
        w3.rotation.set(0.4, -0.6, 0.5);
        w3.scale.setScalar(1.75);
        s.add(w3);

        const station = buildStation(1.1).group;
        station.position.set(3.2, -0.2, -0.5);
        station.rotation.set(0.35, -0.5, 0.1);
        station.scale.setScalar(0.72);
        s.add(station);

        const rocket = buildRocket().group;
        rocket.position.set(-1.3, -0.9, 0.6);
        rocket.rotation.set(0, 0.3, 0.55);
        rocket.scale.setScalar(1.1);
        s.add(rocket);
      },
      [0.3, 2.8, 7.2],
      [0.3, 0, 0],
    );

    // Restore main viewport size & re-render main scene immediately so there is zero flicker.
    this.renderer.setPixelRatio(prevRatio);
    this.renderer.setSize(prevSize.x, prevSize.y, false);
    this.renderer.render(this.scene, this.camera);
    return [s1, s2, s3];
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObs.disconnect();
    const c = this.renderer.domElement;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('contextmenu', this.onContextMenu);
    c.removeEventListener('webglcontextlost', this.onContextLost);
    c.removeEventListener('webglcontextrestored', this.onContextRestored);
    for (const p of [this.exhaust, this.sparks, this.puffs]) p.dispose();
    disposeObject(this.scene);
    this.dotTex.dispose();
    this.renderer.dispose();
    c.remove();
  }

  // -------------------------------------------------------------------------------------------
  // World construction

  private buildStars(): THREE.Points {
    const n = 900;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.randomDirection().multiplyScalar(140 + Math.random() * 60);
      pos.set([v.x, v.y, v.z], i * 3);
      c.setHSL(Math.random() < 0.3 ? 0.1 : 0.6, 0.6, 0.75 + Math.random() * 0.25);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, map: this.dotTex, vertexColors: true, transparent: true, depthWrite: false }),
    );
  }

  private buildWorld(): void {
    const level = this.level!;
    const colors = biomeOf(level.biome).colors;
    this.scene.remove(this.world);
    disposeObject(this.world);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    const u = this.skyU;
    const [a, b, c] = AURORA[level.biome];
    u.uSkyColor.value.set(colors.sky);
    u.uAuroraA.value.set(a);
    u.uAuroraB.value.set(b);
    u.uAuroraC.value.set(c);
    this.hemi.groundColor.set(colors.sky).offsetHSL(0, 0, 0.1);

    // Orbital reference: glowing escape boundary, Keplerian elliptical orbital tracks (Earth at focus),
    // and dashed cyan SOI cutoff ring.
    this.world.add(flatRing(level.bounds - 0.07, level.bounds + 0.07, glow(colors.atmosphere, 0.35)));
    const guideEllipses: [number, number, number][] = [
      [8.2, 0.24, 0.35],
      [11.8, 0.28, -0.55],
      [15.4, 0.22, 1.15],
    ];
    for (const [a, ecc, rot] of guideEllipses) {
      if (a * (1 + ecc) > level.bounds - 0.6) continue;
      const b = a * Math.sqrt(1 - ecc * ecc);
      const focus = a * ecc;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 96; i++) {
        const th = (i / 96) * Math.PI * 2;
        const ex = a * Math.cos(th) - focus;
        const ez = b * Math.sin(th);
        pts.push(new THREE.Vector3(ex * Math.cos(rot) - ez * Math.sin(rot), -0.025, ex * Math.sin(rot) + ez * Math.cos(rot)));
      }
      const ell = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, depthWrite: false }),
      );
      this.world.add(ell);
    }
    // Earth's sphere of influence: planet gravity ends at this dashed ring.
    const soiRing = dashedCircle(planetSoi(level.planet), 0x5ce1e6, 0.32);
    soiRing.position.y = -0.02;
    this.world.add(soiRing);

    // S3 Daily Physics Anomaly visuals on the orbital plane.
    if (level.anomaly?.kind === 'gravity-inversion') {
      const rMin = level.anomaly.x ?? 10.5;
      const rMax = level.anomaly.z ?? 13.5;
      const band = flatRing(rMin, rMax, glow(0xa78bfa, 0.08));
      band.position.y = -0.03;
      const inner = dashedCircle(rMin, 0xa78bfa, 0.4);
      const outer = dashedCircle(rMax, 0xa78bfa, 0.4);
      inner.position.y = outer.position.y = -0.025;
      this.world.add(band, inner, outer);
    } else if (level.anomaly?.kind === 'solar-wind') {
      const wx = level.anomaly.x ?? 0.45;
      const wz = level.anomaly.z ?? -0.18;
      const ang = Math.atan2(wz, wx);
      const windMat = new THREE.LineBasicMaterial({ color: 0xfcd34d, transparent: true, opacity: 0.16, depthWrite: false });
      for (let i = -3; i <= 3; i++) {
        const perp = i * 4.2;
        const px = -Math.sin(ang) * perp;
        const pz = Math.cos(ang) * perp;
        const dx = Math.cos(ang) * 14;
        const dz = Math.sin(ang) * 14;
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([v3(px - dx, -0.03, pz - dz), v3(px + dx, -0.03, pz + dz)]),
          windMat,
        );
        this.world.add(line);
      }
    } else if (level.anomaly?.kind === 'eclipse') {
      // Dark umbral shadow cone behind the planet opposite the Sun (14, 22, 10).
      const shLen = level.bounds;
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(level.planet.radius * 2.1, shLen),
        new THREE.MeshBasicMaterial({ color: 0x05070d, transparent: true, opacity: 0.48, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      const sunAng = Math.atan2(-10, -14);
      shadow.rotation.z = -sunAng + Math.PI / 2;
      shadow.position.set(Math.cos(sunAng) * (shLen * 0.5), -0.015, Math.sin(sunAng) * (shLen * 0.5));
      this.world.add(shadow);
    }

    // Planet: fine-faceted low-poly sphere (seas, reefs, beaches, ridged highlands, craters, ice
    // caps) with biome props planted on land so they spin with it. Disposed via disposeObject.
    this.planetPivot = new THREE.Group();
    this.planetPivot.rotation.y = this.planetSpin;
    this.world.add(this.planetPivot);
    const R = level.planet.radius;
    const isEarth = level.biome === 'meadow';
    const sample = planetSampler(level.seed, level.biome);
    const planetGeo = planetGeometry(R, colors, sample, isEarth);
    this.planet = new THREE.Mesh(planetGeo, flat(0xffffff, { vertexColors: true, roughness: 0.78 }));
    this.planet.add(oceanMesh(R, isEarth ? 0x5ca8e6 : colors.ocean));
    this.planet.add(planetProps(planetGeo, sample, level.seed, R, level.biome, colors));
    this.planet.rotation.z = 0.3;
    // Rotate the planet mesh around Y so the launch gantry sits on a coastal landmass overlooking
    // open ocean in the prograde direction (just like Houston / Cape Canaveral / Sriharikota).
    {
      const padDir = new THREE.Vector3(level.launch.x, 0, level.launch.z).normalize();
      const aheadDir = new THREE.Vector3(padDir.z, 0, -padDir.x).multiplyScalar(0.22).add(padDir).normalize();
      const invQ = new THREE.Quaternion();
      const tmp = new THREE.Vector3();
      const tmpAhead = new THREE.Vector3();
      let bestY = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < 72; i++) {
        const ry = (i / 72) * Math.PI * 2;
        this.planet.rotation.set(0, ry, 0.3);
        this.planet.updateMatrix();
        invQ.copy(this.planet.quaternion).invert();
        const at = sample(tmp.copy(padDir).applyQuaternion(invQ));
        const ahead = sample(tmpAhead.copy(aheadDir).applyQuaternion(invQ));
        // Prefer solid coastal land (e > 0.04, not polar ice) right next to open ocean downrange.
        const score =
          (at.e > 0.04 ? 2 : at.e * 10) -
          Math.abs(at.e - 0.14) * 3 -
          at.cap * 4 +
          (ahead.e <= 0 ? 1.5 : -ahead.e * 2);
        if (score > bestScore) {
          bestScore = score;
          bestY = ry;
        }
      }
      this.planet.rotation.set(0, bestY, 0.3);
    }
    this.planetPivot.add(this.planet);

    // Atmosphere rim halo (fresnel on the back faces of a slightly larger sphere).
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.19, 48, 32),
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(colors.atmosphere) } },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying vec3 vNormal;
          void main() {
            float i = pow(clamp(0.72 + dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 2.5);
            gl_FragColor = vec4(uColor, i * 0.9);
            #include <colorspace_fragment>
          }`,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.world.add(atmo);

    // Low-poly cloud puffs, orbiting independently of the planet.
    this.clouds = cloudLayer(level.seed, R, colors.clouds);
    this.clouds.rotation.z = 0.25;
    this.world.add(this.clouds);

    // Launch gantry bolted to the planet pivot so it turns with Earth on the splash and during flight.
    this.launchPad = buildLaunchPad();
    this.station = buildStation(level.station.radius);
    this.planetPivot.add(this.launchPad.group);
    this.world.add(this.station.group);
    this.syncLevelMeshes();

    // Asteroids: sculpted rock plus a faint dashed ring where their pull reaches WELL_ACCEL.
    const rockMat = flat(0xffffff, { vertexColors: true });
    this.asteroids = level.asteroids.map((a, i) => {
      const group = new THREE.Group();
      const rock = new THREE.Mesh(rockGeometry(a.radius, (level.seed + i * 7919 + 1) >>> 0, 0x8a7a6e), rockMat);
      rock.rotation.set(i, i * 2, i * 3);
      const well = dashedCircle(Math.sqrt(asteroidMu(a) / WELL_ACCEL), 0xc9b8ff, 0.28);
      const core = flatRing(a.radius * 1.25, a.radius * 1.32, glow(0xc9b8ff, 0.1));
      well.position.y = core.position.y = -0.02;
      group.add(rock, well, core);
      group.position.set(a.x, 0, a.z);
      this.world.add(group);
      return { group, rock, well };
    });
  }

  private syncParts(): void {
    const ids = new Set(this.parts.map((p) => p.id));
    for (const [id, v] of this.partViews) {
      if (ids.has(id)) continue;
      this.partsGroup.remove(v.group);
      disposeObject(v.group);
      this.partViews.delete(id);
    }
    for (const p of this.parts) {
      let v = this.partViews.get(p.id);
      if (!v) {
        v = buildPart(p.kind);
        v.pulse = 1;
        this.partViews.set(p.id, v);
        this.partsGroup.add(v.group);
      }
      v.group.position.set(p.x, 0, p.z);
      v.group.rotation.y = yawOf(p.rot);
    }
    this.syncDebris();
  }

  private syncDebris(): void {
    const ids = new Set(this.debris.map((d) => d.id));
    for (const [id, v] of this.debrisViews) {
      if (ids.has(id)) continue;
      this.debrisGroup.remove(v.group);
      disposeObject(v.group);
      this.debrisViews.delete(id);
    }
    for (const d of this.debris) {
      let v = this.debrisViews.get(d.id);
      if (!v) {
        const group = new THREE.Group();
        const { variant, accent } = debrisLook(d);
        const wreck = buildDebris(variant, accent);
        group.add(wreck.group);
        // Boosters tumble end over end: spin about an axis perpendicular to the tank (local X).
        const spinAxis = variant === 3 ? new THREE.Vector3(0, Math.random() - 0.5, 1).normalize() : new THREE.Vector3().randomDirection();
        v = { group, sat: wreck.group, spark: wreck.spark, spawn: 0, spinAxis, spinRate: DEBRIS_SPIN[variant]! };
        this.debrisViews.set(d.id, v);
        this.debrisGroup.add(group);
      }
      v.group.position.set(d.x, 0, d.z);
      v.group.visible = !isDebrisCleared(d, this.parts);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Simulation glue

  private simLevel(): Level {
    return { ...this.level!, debris: this.showDebris ? this.debris : [] };
  }

  private commitParts(): void {
    this.syncParts();
    this.updatePreview();
    this.cb.onPartsChange?.(this.getParts());
  }

  private updatePreview(): void {
    const geo = this.preview.geometry;
    // Hidden on the splash; skipping it there saves CPU in the feed.
    if (!this.level || this.mode !== 'build' || this.splash) return;
    const sim = previewTrajectory(this.simLevel(), this.parts, normalizeSpin(this.planetSpin));
    const path = sim.path;
    const n = Math.min(path.length / 2, PREVIEW_MAX_POINTS);
    this.previewCount = n;
    this.previewLocked = false;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    const c = new THREE.Color(0xfff1c9);
    for (let i = 0; i < n; i++) {
      pos.setXYZ(i, path[2 * i]!, 0.05, path[2 * i + 1]!);
      const fade = 1 - (i / Math.max(n, 1)) * 0.82; // additive blending: darker = more transparent
      col.setXYZ(i, c.r * fade, c.g * fade, c.b * fade);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geo.setDrawRange(0, n);
  }

  /** Seats the rocket in the gantry, which turns with the planet pivot. */
  private placeRocketOnPad(): void {
    if (!this.level) return;
    const l = this.level.launch;
    this.rocketPos.set(l.x, 0, l.z).applyAxisAngle(UP, this.planetSpin);
    this.seatOffset.copy(this.rocketPos).multiplyScalar(this.seatLift / Math.hypot(l.x, l.z));
    this.rocketYaw = yawOfVec(l.x, l.z) + this.planetSpin; // upright: nose radially outward
    this.rocket.position.copy(this.rocketPos).add(this.seatOffset);
    this.rocket.rotation.set(0, this.rocketYaw, 0);
    this.rocket.scale.setScalar(1);
    this.rocket.visible = true;
  }

  private pathPoint(step: number, out: THREE.Vector3): THREE.Vector3 {
    const path = this.result!.path;
    const last = path.length / 2 - 1;
    const s = Math.min(Math.max(step, 0), last);
    const i = Math.min(Math.floor(s), last - 1);
    const f = Math.max(0, s - i);
    const j = Math.max(i, 0);
    const k = Math.min(j + 1, last);
    return out.set(
      path[2 * j]! + (path[2 * k]! - path[2 * j]!) * f,
      0,
      path[2 * j + 1]! + (path[2 * k + 1]! - path[2 * j + 1]!) * f,
    );
  }

  private emitRocketEvent(e: RocketEvent): void {
    switch (e.type) {
      case 'ring':
        sfx.playBoost();
        break;
      case 'sail':
        sfx.playSail();
        break;
      case 'debris':
        sfx.playDebrisBounce();
        break;
      case 'buoy':
        sfx.playBuoy();
        break;
      case 'repulsor':
        sfx.playRepulsor();
        break;
      default:
        break;
    }
    if (e.type === 'ring' || e.type === 'sail' || e.type === 'debris') {
      this.squash = 1;
      haptic(10);
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        this.slowMo = Math.max(this.slowMo, 0.22);
      }
    }
    const pv = e.ref ? this.partViews.get(e.ref) : undefined;
    if (pv) pv.pulse = 1;
    this.cb.onRocketEvent?.(e);
  }

  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Color();

  /** Re-attaches the twin solid strap-on boosters cleanly to the core launcher. */
  private resetBoosters(): void {
    this.boostersDetached = false;
    for (const b of this.boosters) {
      if (b.mesh.parent !== b.parent) b.parent.add(b.mesh);
      b.mesh.position.set(0, 0, b.homeZ);
      b.mesh.rotation.set(0, 0, 0);
      b.mesh.scale.setScalar(1);
      b.mesh.visible = true;
      b.life = 0;
    }
  }

  /** Jettisons the twin strap-on boosters outward with a cold-gas puff right after gravity turn. */
  private detachBoosters(fwdX: number, fwdZ: number): void {
    this.boostersDetached = true;
    // Right vector in XZ plane for local +Z of the rocket (rotated by rocketYaw around +Y).
    const rightX = Math.sin(this.rocketYaw);
    const rightZ = Math.cos(this.rocketYaw);
    for (const b of this.boosters) {
      this.scene.attach(b.mesh);
      b.vel.set(rightX * b.side * 1.45 - fwdX * 1.15, -0.35, rightZ * b.side * 1.45 - fwdZ * 1.15);
      b.life = 1.45;
      for (let i = 0; i < 4; i++) {
        this.puffs.emit(
          b.mesh.position,
          this.tmpB.set(rightX * b.side * (0.7 + Math.random() * 0.6), (Math.random() - 0.5) * 0.4, rightZ * b.side * (0.7 + Math.random() * 0.6)),
          this.tmpC.set(0xf5f4f0),
          0.35 + Math.random() * 0.25,
          0.22 + Math.random() * 0.14,
        );
      }
    }
    sfx.playStageSep();
  }

  private updateFlight(dt: number): void {
    const res = this.result!;
    // Drift & tumble jettisoned twin boosters cleanly in world space.
    for (const b of this.boosters) {
      if (b.life <= 0) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.mesh.visible = false;
      } else {
        b.mesh.position.addScaledVector(b.vel, dt);
        b.mesh.rotation.y += b.side * dt * 2.4;
        b.mesh.rotation.z += b.side * dt * 1.7;
        const s = Math.min(1, b.life / 0.45);
        b.mesh.scale.setScalar(s);
      }
    }
    if (this.mode === 'ended') {
      if (res.outcome === 'delivered') {
        this.endFade = Math.min(1, this.endFade + dt * 2.5);
        this.rocket.scale.setScalar(1 - this.endFade);
        this.rocket.visible = this.endFade < 1;
      }
      return;
    }
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      if (this.hitStop <= 0) this.finishFlight();
      return;
    }

    const timeScale = this.slowMo > 0 ? 0.35 : 1;
    if (this.slowMo > 0) this.slowMo = Math.max(0, this.slowMo - dt);
    this.playStep = Math.min(this.playStep + dt * HZ * timeScale, res.steps);
    const step = this.playStep;

    // Trigger Flight Director asteroid near-miss slow-mo punch-in (respects reduced motion).
    for (const nm of this.nearMisses) {
      if (!nm.fired && step >= nm.step) {
        nm.fired = true;
        if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          this.slowMo = 0.42;
          this.shake = Math.max(this.shake, 0.14);
        }
        sfx.playNearMiss();
        this.cb.onFlightCallout?.(nm.label);
      }
    }

    while (this.eventIndex < res.events.length && res.events[this.eventIndex]!.step <= step) {
      const e = res.events[this.eventIndex++]!;
      this.emitRocketEvent({ type: e.type, x: e.x, z: e.z, ref: e.ref });
    }

    this.pathPoint(step, this.rocketPos);
    this.pathPoint(step + 2, this.tmpA);
    const dx = this.tmpA.x - this.rocketPos.x;
    const dz = this.tmpA.z - this.rocketPos.z;
    if (dx * dx + dz * dz > 1e-8) {
      const target = yawOfVec(dx, dz);
      let d = target - this.rocketYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.rocketYaw += d * damp(dt, 18);
    }
    // Ease off the deck seat onto the simulated path (visual only, physics is untouched).
    this.rocket.position.copy(this.rocketPos).addScaledVector(this.seatOffset, Math.max(0, 1 - step / SEAT_BLEND_STEPS));
    this.rocket.rotation.set(0, this.rocketYaw, 0);

    // Throttled live flight telemetry (~15 Hz) for the Apollo-style mission readout.
    this.telemetryAccum += dt;
    if (this.telemetryAccum >= 0.065) {
      this.telemetryAccum = 0;
      const speed = Math.hypot(dx, dz) * (HZ / 2) * 0.72;
      this.cb.onTelemetry?.({ time: step / HZ, speed });
    }

    // Buoy/repulsor fields have no discrete physics event; announce entering their core.
    for (const p of this.parts) {
      if (p.kind !== 'buoy' && p.kind !== 'repulsor') continue;
      const inside = Math.hypot(p.x - this.rocketPos.x, p.z - this.rocketPos.z) < FIELD_RADIUS * 0.55;
      if (inside && !this.insideFields.has(p.id)) {
        this.insideFields.add(p.id);
        this.emitRocketEvent({ type: p.kind, x: this.rocketPos.x, z: this.rocketPos.z, ref: p.id });
      } else if (!inside) this.insideFields.delete(p.id);
    }

    // Exhaust trail out of the nozzle + twin SRB booster separation right after gravity turn!
    const fwdX = Math.cos(this.rocketYaw);
    const fwdZ = -Math.sin(this.rocketYaw);
    if (!this.boostersDetached && step >= 46) this.detachBoosters(fwdX, fwdZ);
    for (let i = 0; i < 3; i++) {
      this.tmpA.set(this.rocketPos.x - fwdX * 0.5, (Math.random() - 0.5) * 0.08, this.rocketPos.z - fwdZ * 0.5);
      this.tmpB.set(-fwdX * 2 + (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.5, -fwdZ * 2 + (Math.random() - 0.5) * 0.8);
      this.tmpC.setHSL(0.06 + Math.random() * 0.07, 1, 0.55);
      this.exhaust.emit(this.tmpA, this.tmpB, this.tmpC, 0.45 + Math.random() * 0.35, 0.28);
    }

    if (step >= res.steps) {
      if (res.outcome === 'delivered') {
        this.hitStop = HIT_STOP;
        this.shake = 0.15;
        this.dockWave = 0.001;
        this.dockRing.position.set(this.level!.station.x, 0.12, this.level!.station.z);
        this.dockRing.scale.setScalar(0.6);
        this.dockRing.visible = true;
      } else this.finishFlight();
    }
  }

  private clearLastTrail(): void {
    for (const l of this.lastTrails) {
      this.scene.remove(l);
      l.geometry.dispose();
      (l.material as THREE.Material).dispose();
    }
    this.lastTrails = [];
  }

  private saveLastTrail(path: readonly number[]): void {
    if (path.length < 4) return;
    const stride = Math.max(1, Math.floor(path.length / 2 / 180));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < path.length / 2; i += stride) {
      pts.push(new THREE.Vector3(path[2 * i]!, 0.035, path[2 * i + 1]!));
    }
    const last = path.length / 2 - 1;
    pts.push(new THREE.Vector3(path[2 * last]!, 0.035, path[2 * last + 1]!));
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: 0xffa67a, transparent: true, opacity: 0.42, dashSize: 0.28, gapSize: 0.22, depthWrite: false }),
    );
    line.computeLineDistances();
    line.visible = false; // Appears as soon as the player resets to build mode.
    this.scene.add(line);
    this.lastTrails.push(line);
    while (this.lastTrails.length > 3) {
      const old = this.lastTrails.shift()!;
      this.scene.remove(old);
      old.geometry.dispose();
      (old.material as THREE.Material).dispose();
    }
    const opacities = [0.42, 0.24, 0.12];
    const n = this.lastTrails.length;
    for (let i = 0; i < n; i++) {
      (this.lastTrails[n - 1 - i]!.material as THREE.LineDashedMaterial).opacity = opacities[i] ?? 0.12;
    }
  }

  private finishFlight(): void {
    const res = this.result!;
    this.mode = 'ended';
    this.cb.onTelemetry?.(null);
    const p = this.rocketPos;
    if (res.outcome === 'delivered') {
      this.clearLastTrail();
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        this.cam.tAz += 0.55;
        this.cam.tDist = Math.max(this.cam.fit * 0.45, this.cam.tDist * 0.86);
      }
      for (let i = 0; i < 160; i++) {
        this.tmpB.randomDirection().multiplyScalar(3 + Math.random() * 5);
        this.tmpC.setHSL(0.1 + Math.random() * 0.06, 1, 0.5 + Math.random() * 0.3);
        this.sparks.emit(p, this.tmpB, this.tmpC, 0.9 + Math.random() * 0.8, 0.22 + Math.random() * 0.2);
      }
      sfx.playVictory();
      haptic([20, 40, 35]);
    } else {
      this.saveLastTrail(res.path);
      if (res.outcome === 'crashed') {
        this.rocket.visible = false;
        this.shake = 0.7;
        for (let i = 0; i < 40; i++) {
          this.tmpB.randomDirection().multiplyScalar(0.8 + Math.random() * 2);
          this.tmpB.y = Math.abs(this.tmpB.y);
          this.tmpC.setHSL(0.08, 0.25, 0.75 + Math.random() * 0.2);
          this.puffs.emit(p, this.tmpB, this.tmpC, 0.7 + Math.random() * 0.6, 0.5 + Math.random() * 0.4);
        }
        for (let i = 0; i < 40; i++) {
          this.tmpB.randomDirection().multiplyScalar(2 + Math.random() * 4);
          this.tmpC.setHSL(0.07, 1, 0.55);
          this.sparks.emit(p, this.tmpB, this.tmpC, 0.4 + Math.random() * 0.3, 0.16);
        }
        sfx.playCrash();
        haptic(45);
      }
    }
    this.cb.onSimEnd?.(res);
  }

  // -------------------------------------------------------------------------------------------
  // Frame loop

  private readonly frame = (): void => {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    // Earth, gantry, and the seated rocket always turn together; the dotted preview sweeps along.
    // Build holds Earth at 0 so the preview is rock-steady; splash and flight spin it for show.
    const spinRate = this.splash ? SPLASH_SPIN : this.mode === 'build' ? 0 : FLIGHT_SPIN;
    if (!this.ugc && this.level && spinRate) {
      this.setPlanetSpin((this.planetSpin + dt * spinRate) % (2 * Math.PI));
      if (this.mode === 'build') this.placeRocketOnPad();
    }
    if (this.clouds) this.clouds.rotation.y += dt * 0.15;
    this.stars.rotation.y += dt * 0.004;
    this.skyU.uTime.value = t;
    if (this.station) {
      const { spin, collar, lights } = this.station;
      spin.rotation.y += dt * 0.12;
      spin.rotation.x = Math.sin(t * 0.5) * 0.04; // gentle attitude rock
      spin.rotation.z = Math.sin(t * 0.37) * 0.03;
      const locked = this.mode === 'build' && this.previewLocked && !this.splash;
      opacityOf(collar).opacity = locked ? 0.82 + 0.18 * Math.sin(t * 7) : 0.6 + 0.35 * Math.sin(t * 3);
      collar.scale.setScalar(locked ? 1.15 + 0.14 * Math.sin(t * 7) : 1);
      lights.forEach((l, i) => (l.visible = (t * 1.2 - i * 0.25 + 4) % 1 < 0.3)); // sequential chase
    }
    // Marching wave along the build-mode trajectory dots (dims inside Eclipse shadow).
    if (this.preview.visible && this.previewCount > 0) {
      const pos = this.preview.geometry.getAttribute('position') as THREE.BufferAttribute;
      const col = this.preview.geometry.getAttribute('color') as THREE.BufferAttribute;
      const eclipse = this.level?.anomaly?.kind === 'eclipse';
      const sunDx = -14 / Math.hypot(14, 10);
      const sunDz = -10 / Math.hypot(14, 10);
      const shadowHalfW = (this.level?.planet.radius ?? 3) * 1.05;
      for (let i = 0; i < this.previewCount; i++) {
        const fade = 1 - (i / Math.max(this.previewCount, 1)) * 0.82;
        const pulse = 0.66 + 0.34 * Math.sin(i * 0.42 - t * 7.5);
        let k = fade * pulse;
        if (eclipse) {
          const px = pos.getX(i);
          const pz = pos.getZ(i);
          const along = px * sunDx + pz * sunDz;
          const across = Math.abs(-px * sunDz + pz * sunDx);
          if (along > 0 && across < shadowHalfW) k *= 0.1;
        }
        col.setXYZ(i, k, 0.95 * k, 0.79 * k);
      }
      col.needsUpdate = true;
    }
    // Cinematic expanding golden-emerald shockwave on station docking.
    if (this.dockWave > 0) {
      this.dockWave += dt * 1.15;
      if (this.dockWave >= 1) {
        this.dockWave = 0;
        this.dockRing.visible = false;
      } else {
        const ease = 1 - (1 - this.dockWave) ** 2;
        this.dockRing.scale.setScalar(0.6 + ease * 6.2);
        opacityOf(this.dockRing).opacity = (1 - this.dockWave) * 0.9;
      }
    }
    // Deep-space shooting star every ~6-9 seconds across the far sky dome.
    if (this.meteorLife > 0) {
      this.meteorLife -= dt;
      if (this.meteorLife <= 0) {
        this.meteor.visible = false;
      } else {
        this.meteorPos.addScaledVector(this.meteorVel, dt);
        const p = this.meteor.geometry.getAttribute('position') as THREE.BufferAttribute;
        const tail = this.tmpA.copy(this.meteorPos).addScaledVector(this.meteorVel, -0.09);
        p.setXYZ(0, this.meteorPos.x, this.meteorPos.y, this.meteorPos.z);
        p.setXYZ(1, tail.x, tail.y, tail.z);
        p.needsUpdate = true;
        const fade = Math.sin((this.meteorLife / 0.65) * Math.PI);
        (this.meteor.material as THREE.LineBasicMaterial).opacity = Math.max(0, fade * 0.75);
      }
    } else {
      this.meteorTimer -= dt;
      if (this.meteorTimer <= 0) {
        this.meteorTimer = 6 + Math.random() * 4;
        this.meteorLife = 0.65;
        const dir = this.tmpA.randomDirection();
        if (dir.y > 0.25) dir.y = -Math.abs(dir.y);
        this.meteorPos.copy(this.camera.position).addScaledVector(dir, 126);
        const tan = this.tmpB.randomDirection().cross(dir).normalize();
        this.meteorVel.copy(tan).multiplyScalar(68);
        this.meteor.visible = true;
      }
    }
    if (this.launchPad) {
      opacityOf(this.launchPad.arrow).opacity = this.mode === 'build' ? 0.35 + 0.25 * Math.sin(t * 3) : 0.12;
      this.launchPad.beacon.visible = t % 1.2 < 0.6;
    }
    this.asteroids.forEach(({ rock, well }, i) => {
      rock.rotation.x += dt * (0.2 + i * 0.05);
      rock.rotation.y += dt * 0.15;
      well.rotation.y -= dt * 0.12; // dashes circulate slowly
    });

    for (const v of this.partViews.values()) {
      v.pulse = Math.max(0, v.pulse - dt * 3);
      v.group.scale.setScalar(1 + 0.25 * Math.sin(v.pulse * Math.PI));
      v.anim(t, dt);
    }

    for (const v of this.debrisViews.values()) {
      v.spawn = Math.min(1, v.spawn + dt * 1.5);
      const s = v.spawn < 1 ? Math.sin(v.spawn * Math.PI * 0.5) * (1 + 0.3 * Math.sin(v.spawn * Math.PI)) : 1;
      const ph = v.group.position.x;
      v.group.scale.setScalar(s);
      // Uneven tumble: the spin rate wobbles like a damaged, off-balance hull.
      v.sat.rotateOnAxis(v.spinAxis, dt * v.spinRate * (1 + 0.5 * Math.sin(t * 1.3 + ph)));
      v.sat.position.y = Math.sin(t * 1.3 + ph) * 0.08;
      if (v.spark) {
        v.spark.visible = Math.sin(t * 6 + ph * 3) > 0.55 && Math.random() < 0.7;
        v.spark.scale.setScalar(0.6 + Math.random() * 0.8);
      }
    }

    const sel = this.parts.find((p) => p.id === this.selectedId);
    this.selection.visible = !!sel && !this.splash;
    if (sel) {
      this.selection.position.set(sel.x, 0.03, sel.z);
      this.selection.scale.setScalar(1 + Math.sin(t * 5) * 0.05);
    }

    const aimPart = this.selectedAimable();
    this.aim.visible = !!aimPart && !this.splash;
    if (aimPart) {
      // The arrow follows the pointer freely while dragging; the part itself snaps to 15-degree steps.
      const target = this.drag.kind === 'aim' ? this.drag.yaw : yawOf(aimPart.rot);
      this.aimYaw += wrapAngle(target - this.aimYaw) * damp(dt, 22);
      this.aim.position.set(aimPart.x, 0.08, aimPart.z);
      this.aim.rotation.y = this.aimYaw;
      const active = this.drag.kind === 'aim' || this.aimHover;
      this.aimKnob.scale.setScalar(active ? 1.25 : 1 + Math.sin(t * 4) * 0.06);
    }

    if (this.result && this.mode !== 'build') this.updateFlight(dt);
    this.squash = Math.max(0, this.squash - dt * 4);
    if (this.rocket.visible && this.endFade === 0) {
      const sq = Math.sin(this.squash * Math.PI) * 0.35;
      this.rocket.scale.set(1 - sq * 0.5, 1 + sq, 1 + sq);
    }
    this.flame.visible = this.mode === 'flying';
    if (this.flame.visible) this.flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);

    const pdt = this.hitStop > 0 ? 0 : dt;
    this.exhaust.update(pdt, 1.5);
    this.sparks.update(pdt, 2.2);
    this.puffs.update(pdt, 2.5);

    this.updateCamera(dt, t);
    this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  };

  private updateCamera(dt: number, t: number): void {
    const c = this.cam;
    if (this.splash) c.tAz += dt * 0.15;
    const k = damp(dt, 8);
    c.az += (c.tAz - c.az) * k;
    c.polar += (c.tPolar - c.polar) * k;
    c.dist += (c.tDist - c.dist) * k;
    c.pan += (c.tPan - c.pan) * k;
    const sp = Math.sin(c.polar);
    // Pan slides camera and target along the screen's horizontal axis, across +-55% of the bounds.
    const off = c.pan * (this.level?.bounds ?? 0) * 0.55;
    const ox = Math.cos(c.az) * off;
    const oz = -Math.sin(c.az) * off;
    this.camera.position.set(c.dist * sp * Math.sin(c.az) + ox, c.dist * Math.cos(c.polar), c.dist * sp * Math.cos(c.az) + oz);
    this.camera.lookAt(ox, 0, oz);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.6);
      const a = this.shake * this.shake * 1.2;
      this.camera.position.x += Math.sin(t * 61) * a;
      this.camera.position.y += Math.sin(t * 47 + 1) * a;
      this.camera.position.z += Math.sin(t * 53 + 2) * a;
    }
  }

  private fitCamera(): void {
    const level = this.level;
    if (!level) return;
    // Frame the interesting content, not the whole escape boundary, so parts stay tappable on phones.
    let r = Math.max(level.planet.radius * 1.6, Math.hypot(level.launch.x, level.launch.z), Math.hypot(level.station.x, level.station.z));
    for (const a of level.asteroids) r = Math.max(r, Math.hypot(a.x, a.z) + a.radius);
    r = Math.min(r + 2.5, level.bounds + 1);
    if (this.splash) r *= 0.75;
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    this.cam.fit = r / Math.sin(Math.min(vHalf, hHalf));
    // Gameplay starts zoomed in so things are big enough to read and tap (Reddit's desktop modal
    // is ~750px wide); the pan slider and zoom buttons reach the rest.
    const w = this.container.clientWidth;
    this.cam.tDist = this.cam.fit * (this.splash ? 1 : w < 560 ? 0.5 : w <= 1024 ? 0.62 : 0.76);
    this.cam.tPolar = this.splash ? 1.0 : 0.75;
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const px = h * this.renderer.getPixelRatio();
    for (const p of [this.exhaust, this.sparks, this.puffs]) p.setViewportHeight(px);
    this.fitCamera();
  }

  // -------------------------------------------------------------------------------------------
  // Input

  private planePoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.intersectPlane(PLANE, new THREE.Vector3());
  }

  private partAt(p: THREE.Vector3): Part | null {
    let best: Part | null = null;
    let bestD = PICK_RADIUS;
    for (const q of this.parts) {
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bestD) {
        best = q;
        bestD = d;
      }
    }
    return best;
  }

  private entityAt(p: THREE.Vector3): EntityRef | null {
    const l = this.level!;
    if (Math.hypot(l.launch.x - p.x, l.launch.z - p.z) < 1) return { kind: 'launch' };
    if (Math.hypot(l.station.x - p.x, l.station.z - p.z) < l.station.radius + 0.3) return { kind: 'station' };
    const index = l.asteroids.findIndex((a) => Math.hypot(a.x - p.x, a.z - p.z) < a.radius + 0.3);
    return index >= 0 ? { kind: 'asteroid', index } : null;
  }

  /** Keeps placed objects off the planet and inside the escape boundary. */
  private clampToField(p: THREE.Vector3): void {
    const l = this.level!;
    const r = Math.hypot(p.x, p.z);
    const min = l.planet.radius + 0.8;
    const max = l.bounds - 0.8;
    if (r < 1e-6) p.set(min, 0, 0);
    else if (r < min || r > max) p.multiplyScalar(THREE.MathUtils.clamp(r, min, max) / r);
  }

  private canEdit(): boolean {
    return !!this.level && !this.splash && this.mode === 'build';
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.splash || !this.level) return;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.setHovered(null);
    if (this.ghostGroup) this.ghostGroup.visible = false;

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.drag = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) };
      return;
    }
    if (this.pointers.size > 2) return;
    if (e.button === 2) {
      this.drag = { kind: 'orbit', lx: e.clientX, ly: e.clientY };
      return;
    }

    const p = this.planePoint(e.clientX, e.clientY);
    if (p && this.canEdit()) {
      if (this.selectedId && this.onAimKnob(p)) {
        this.drag = { kind: 'aim', id: this.selectedId, yaw: this.aimYaw };
        this.setCursor('grabbing');
        return;
      }
      const part = this.partAt(p);
      if (part) {
        this.selectPart(part.id);
        this.drag = { kind: 'part', id: part.id, moved: false, sx: e.clientX, sy: e.clientY };
        return;
      }
      const ent = this.ugc ? this.entityAt(p) : null;
      if (ent) {
        this.drag = { kind: 'entity', ref: ent };
        return;
      }
    }
    this.drag = { kind: 'pending', place: !!this.tool && this.canEdit(), sx: e.clientX, sy: e.clientY };
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.splash || !this.level) return;
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType !== 'mouse') return;
      const p = this.planePoint(e.clientX, e.clientY);
      this.aimHover = this.canEdit() && this.onAimKnob(p);
      this.setCursor(this.aimHover ? 'grab' : '');
      this.setHovered(this.hoverAt(p));
      this.updateGhost(p);
      return;
    }
    prev.x = e.clientX;
    prev.y = e.clientY;
    const d = this.drag;

    if (d.kind === 'pinch') {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (d.dist > 0) this.zoomBy(d.dist / Math.max(dist, 1));
      d.dist = dist;
    } else if (d.kind === 'pending') {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > TAP_SLOP) this.drag = { kind: 'orbit', lx: e.clientX, ly: e.clientY };
    } else if (d.kind === 'orbit') {
      this.cam.tAz -= (e.clientX - d.lx) * 0.006;
      this.cam.tPolar = THREE.MathUtils.clamp(this.cam.tPolar - (e.clientY - d.ly) * 0.004, 0.12, 1.2);
      d.lx = e.clientX;
      d.ly = e.clientY;
    } else if (d.kind === 'part') {
      const p = this.planePoint(e.clientX, e.clientY);
      const part = this.parts.find((q) => q.id === d.id);
      if (!p || !part || (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < TAP_SLOP)) return;
      this.clampToField(p);
      part.x = p.x;
      part.z = p.z;
      d.moved = true;
      this.syncParts();
      this.updatePreview();
    } else if (d.kind === 'entity') {
      const p = this.planePoint(e.clientX, e.clientY);
      if (p) this.moveEntity(d.ref, p);
    } else if (d.kind === 'aim') {
      const p = this.planePoint(e.clientX, e.clientY);
      const part = this.parts.find((q) => q.id === d.id);
      if (!p || !part) return;
      const dx = p.x - part.x;
      const dz = p.z - part.z;
      if (dx * dx + dz * dz < 0.25) return; // Too close to the center to read a direction.
      d.yaw = yawOfVec(dx, dz);
      this.setRot(part, stepOf(Math.atan2(dz, dx)));
    }
  };

  private setCursor(c: string): void {
    this.renderer.domElement.style.cursor = c;
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.pointers.delete(e.pointerId)) return;
    const d = this.drag;
    if (this.pointers.size > 0) {
      // Pinch ended with one finger still down: continue as an orbit drag from that finger.
      const [rest] = [...this.pointers.values()];
      if (rest) this.drag = { kind: 'orbit', lx: rest.x, ly: rest.y };
      return;
    }
    this.drag = { kind: 'none' };
    if (d.kind === 'aim') this.setCursor(this.aimHover ? 'grab' : '');
    if (e.type === 'pointercancel') return;

    if (d.kind === 'part' && d.moved) {
      sfx.playPlace();
      this.cb.onPartsChange?.(this.getParts());
    } else if (d.kind === 'entity') {
      this.syncLevelMeshes();
      this.reset();
      this.cb.onLevelEdit?.(structuredClone(this.level!));
    } else if (d.kind === 'pending') {
      const p = this.planePoint(e.clientX, e.clientY);
      if (d.place && p) this.tryPlace(p);
      else {
        this.selectPart(null);
        // Touch has no hover: a tap on a satellite shows its tooltip instead.
        this.setHovered(this.hoverAt(p));
      }
    }
  };

  private readonly onPointerLeave = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.setHovered(null);
    this.aimHover = false;
    if (this.ghostGroup) this.ghostGroup.visible = false;
    if (this.drag.kind !== 'aim') this.setCursor('');
  };

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.renderer.setAnimationLoop(null);
  };

  private readonly onContextRestored = (): void => {
    this.renderer.setAnimationLoop(this.frame);
  };

  /** Builds or swaps the translucent 3D placement ghost for the active part tool. */
  private ensureGhost(kind: PartKind): void {
    if (this.ghostKind === kind && this.ghostGroup) return;
    if (this.ghostGroup) {
      this.scene.remove(this.ghostGroup);
      disposeObject(this.ghostGroup);
    }
    const view = buildPart(kind);
    const g = view.group;
    const mats: THREE.Material[] = [];
    g.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const src = Array.isArray(o.material) ? o.material : [o.material];
      const next = src.map((m) => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = Math.min(c.opacity ?? 1, 0.44);
        c.depthWrite = false;
        mats.push(c);
        return c;
      });
      o.material = Array.isArray(o.material) ? next : next[0]!;
    });
    const ring = flatRing(0.88, 0.98, glow(0x38f5b8, 0.65));
    ring.position.y = 0.03;
    g.add(ring);
    g.visible = false;
    this.scene.add(g);
    this.ghostGroup = g;
    this.ghostKind = kind;
    this.ghostRing = ring;
    this.ghostMats = mats;
  }

  /** Returns a short human reason if `kind` cannot be placed at `p`, or null when valid. */
  private placeBlockReason(p: THREE.Vector3, kind: PartKind): string | null {
    const level = this.level;
    if (!level) return 'Mission not loaded.';
    const r = Math.hypot(p.x, p.z);
    if (r < level.planet.radius + 0.8) return 'Too close to the planet.';
    if (r > level.bounds - 0.8) return 'Outside the orbital boundary.';
    if (level.bannedParts?.includes(kind)) return 'That hardware is offline today.';
    if (partsCost(this.parts) + PART_COSTS[kind] > level.budget) return 'Over mission budget.';
    if (this.parts.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < MIN_PART_GAP)) return 'Too close to another part.';
    if (Math.hypot(level.station.x - p.x, level.station.z - p.z) < level.station.radius + 0.35) return 'Too close to the station.';
    if (level.asteroids.some((a) => Math.hypot(a.x - p.x, a.z - p.z) < a.radius + 0.5)) return 'Too close to an asteroid.';
    return null;
  }

  /** Checks whether `kind` can be cleanly placed at `p` (budget, clearance, obstacles). */
  private canPlaceAt(p: THREE.Vector3, kind: PartKind): boolean {
    return this.placeBlockReason(p, kind) === null;
  }

  /** Updates the live 3D placement ghost position, tangent orientation, and valid/blocked tint. */
  private updateGhost(p: THREE.Vector3 | null): void {
    if (!p || !this.tool || !this.canEdit() || this.drag.kind !== 'none' || this.aimHover) {
      if (this.ghostGroup) this.ghostGroup.visible = false;
      return;
    }
    this.ensureGhost(this.tool);
    const g = this.ghostGroup!;
    g.visible = true;
    g.position.set(p.x, 0.04, p.z);
    const tangent = Math.atan2(p.x, -p.z);
    const rot = ((Math.round(tangent / STEP_RAD) % 24) + 24) % 24;
    g.rotation.y = yawOf(rot);
    const valid = this.canPlaceAt(p, this.tool);
    const tint = valid ? 0x38f5b8 : 0xff4b4b;
    if (this.ghostRing) (this.ghostRing.material as THREE.MeshBasicMaterial).color.setHex(tint);
    for (const m of this.ghostMats) {
      if ('emissive' in m && m.emissive instanceof THREE.Color) {
        m.emissive.setHex(valid ? PART_COLORS[this.tool] : 0xff2a2a);
        (m as THREE.MeshStandardMaterial).emissiveIntensity = valid ? 0.35 : 0.7;
      }
    }
  }

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.splash) return;
    e.preventDefault();
    this.zoomBy(Math.exp(e.deltaY * 0.0012));
  };

  private readonly onContextMenu = (e: Event): void => e.preventDefault();

  /** Multiplies the camera distance by `factor` (< 1 zooms in), within limits. */
  zoomBy(factor: number): void {
    this.cam.tDist = THREE.MathUtils.clamp(this.cam.tDist * factor, this.cam.fit * 0.35, this.cam.fit * 1.6);
  }

  private tryPlace(p: THREE.Vector3): void {
    const kind = this.tool!;
    const reason = this.placeBlockReason(p, kind);
    if (reason) {
      haptic(25);
      this.cb.onBlockedPlace?.(reason);
      return;
    }
    // Face along the local orbital flow (counter-clockwise tangent) as a sensible default.
    const tangent = Math.atan2(p.x, -p.z);
    const rot = ((Math.round(tangent / STEP_RAD) % 24) + 24) % 24;
    const part: Part = { id: `part-${Date.now().toString(36)}-${this.nextId++}`, kind, x: p.x, z: p.z, rot };
    this.parts.push(part);
    this.selectPart(part.id);
    sfx.playPlace();
    haptic(8);
    this.commitParts();
  }

  private moveEntity(ref: EntityRef, p: THREE.Vector3): void {
    const l = this.level!;
    this.clampToField(p);
    if (ref.kind === 'launch') {
      // Slide the pad around the equator, keeping the heading's angle to the local horizon.
      const before = stepOf(Math.atan2(l.launch.z, l.launch.x));
      l.launch = snapLaunch({ ...l, launch: { ...l.launch, x: p.x, z: p.z } });
      const after = stepOf(Math.atan2(l.launch.z, l.launch.x));
      l.launch.rot = (((l.launch.rot + after - before) % 24) + 24) % 24;
    } else if (ref.kind === 'station') {
      l.station.x = p.x;
      l.station.z = p.z;
    } else {
      const a = l.asteroids[ref.index]!;
      a.x = p.x;
      a.z = p.z;
    }
    this.syncLevelMeshes();
    this.placeRocketOnPad();
    this.updatePreview();
  }

  private syncLevelMeshes(): void {
    const l = this.level!;
    // Pad space: +X radial out, origin at the physics pad point. `rel` is the heading's yaw from radial.
    const radial = yawOfVec(l.launch.x, l.launch.z);
    // The rocket stands radially: lift it until its lowest point (the engine bell) rests on the deck.
    let deepest = 0;
    for (const p of this.rocketHull) deepest = Math.min(deepest, p.x);
    this.seatLift = Math.max(0, PAD_DECK_TOP + 0.02 - deepest);
    if (this.launchPad) {
      const pad = this.launchPad;
      pad.group.position.set(l.launch.x, 0, l.launch.z);
      pad.group.rotation.y = radial;
      // The heading's tangent is -sin(rel) along local Z: the turn indicator curves that way and
      // the tower stands on the retrograde side, mirrored so its arm faces the rocket.
      const side = Math.sin(yawOf(l.launch.rot) - radial) < 0 ? -1 : 1;
      pad.turn.scale.z = side;
      pad.tower.position.z = side * PAD_TOWER_OFFSET;
      pad.tower.scale.z = side;
    }
    this.station?.group.position.set(l.station.x, 0, l.station.z);
    l.asteroids.forEach((a, i) => this.asteroids[i]?.group.position.set(a.x, 0, a.z));
  }

  private debrisAt(p: THREE.Vector3 | null): Debris | null {
    if (!p || !this.showDebris) return null;
    let best: Debris | null = null;
    let bestD = 0.7;
    for (const d of this.debris) {
      const dist = Math.hypot(d.x - p.x, d.z - p.z);
      if (dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    return best;
  }

  private hoverAt(p: THREE.Vector3 | null): { id: string; wx: number; wy: number; wz: number; data: Omit<SceneHover, 'x' | 'y'> } | null {
    if (!p || !this.level) return null;
    const d = this.debrisAt(p);
    if (d && !isDebrisCleared(d, this.parts)) {
      const look = debrisLook(d);
      const variantLabel = DEBRIS_LABELS[look.variant] ?? 'Wreckage';
      return {
        id: `debris:${d.id}`,
        wx: d.x,
        wy: 0.4,
        wz: d.z,
        data: {
          title: d.isStarter ? d.user : `u/${d.user}`,
          subtitle: d.isStarter ? 'Orbital Probe' : d.epitaph ? `${variantLabel} · "${d.epitaph}"` : variantLabel,
          badge: d.user.charAt(0).toUpperCase(),
          avatarUrl: d.avatarUrl,
          accent: look.accent,
          user: d.user,
          variantLabel,
          isStarter: d.isStarter,
        },
      };
    }
    const part = this.partAt(p);
    if (part) {
      const info = PART_NAMES[part.kind];
      const name = info.names[fnv(part.id) % info.names.length]!;
      return {
        id: `part:${part.id}`,
        wx: part.x,
        wy: 0.6,
        wz: part.z,
        data: { title: name, subtitle: info.subtitle, badge: info.badge, accent: hexOf(PART_COLORS[part.kind]) },
      };
    }
    if (this.mode === 'build') {
      const lx = this.level.launch.x;
      const lz = this.level.launch.z;
      if (Math.hypot(p.x - lx, p.z - lz) < 0.95) {
        return {
          id: 'rocket',
          wx: lx,
          wy: 0.7,
          wz: lz,
          data: { title: 'LVM3-Lagrange', subtitle: 'Orbital Launcher', badge: 'R', accent: '#ff4500' },
        };
      }
    }
    const st = this.level.station;
    if (Math.hypot(p.x - st.x, p.z - st.z) < Math.max(st.radius * 1.15, 1.5)) {
      const name = STATION_NAMES[this.level.seed % STATION_NAMES.length]!;
      return {
        id: 'station',
        wx: st.x,
        wy: 0.9,
        wz: st.z,
        data: { title: name, subtitle: 'Orbital Station · Docking', badge: 'S', accent: '#38d9c0' },
      };
    }
    for (let i = 0; i < this.level.asteroids.length; i++) {
      const a = this.level.asteroids[i]!;
      if (Math.hypot(p.x - a.x, p.z - a.z) < a.radius * 1.35) {
        const name = ASTEROID_NAMES[(this.level.seed + i) % ASTEROID_NAMES.length]!;
        return {
          id: `ast:${i}`,
          wx: a.x,
          wy: a.radius + 0.3,
          wz: a.z,
          data: { title: name, subtitle: 'Asteroid · Gravity Well', badge: 'A', accent: '#a89a8c' },
        };
      }
    }
    if (Math.hypot(p.x, p.z) < this.level.planet.radius * 1.08) {
      const [name, subtitle] = PLANET_NAMES[this.level.biome];
      return {
        id: 'planet',
        wx: 0,
        wy: this.level.planet.radius * 0.7,
        wz: 0,
        data: { title: name, subtitle, badge: name.charAt(0).toUpperCase(), accent: hexOf(biomeOf(this.level.biome).colors.planet) },
      };
    }
    // 7. Deep-space spiral galaxies & biome-aware host star / neighboring planets on the sky dome
    const rayDir = this.raycaster.ray.direction;
    const biome = this.level.biome;
    for (const g of GALAXIES) {
      if (rayDir.dot(g.dir) > 0.985) {
        const gp = this.camera.position.clone().addScaledVector(g.dir, 60);
        let { title, subtitle, badge, accent } = g;
        if (biome === 'coral') {
          if (g.id === 'sky:sol') [title, subtitle] = ['Kepler-22', '0.85 AU · G5V Host Star'];
          else if (g.id === 'sky:saturn') [title, subtitle] = ['Kepler-22 Outer Giant', 'Exoplanet · Ringed World'];
          else if (g.id === 'sky:mars') [title, subtitle] = ['Cygnus OB2', '5,000 LY · Star Cluster'];
        } else if (biome === 'glacier' || biome === 'ember') {
          if (g.id === 'sky:sol') subtitle = '5.2 AU · G2V Main-Sequence Star';
          else if (g.id === 'sky:mars') [title, subtitle, accent] = ['Jupiter', 'Jovian Host Planet', '#e8a87c'];
        } else if (biome === 'candy') {
          if (g.id === 'sky:sol') subtitle = '9.5 AU · G2V Main-Sequence Star';
          else if (g.id === 'sky:saturn') subtitle = 'Host Ringed Gas Giant';
          else if (g.id === 'sky:mars') [title, subtitle, accent] = ['Titan', 'Saturnian Moon · Haze World', '#eab676'];
        }
        return {
          id: g.id,
          wx: gp.x,
          wy: gp.y,
          wz: gp.z,
          data: { title, subtitle, badge, accent },
        };
      }
    }
    return null;
  }

  private setHovered(target: { id: string; wx: number; wy: number; wz: number; data: Omit<SceneHover, 'x' | 'y'> } | null): void {
    if ((target?.id ?? null) === this.hoveredDebris) return;
    this.hoveredDebris = target?.id ?? null;
    if (!target) {
      this.cb.onHoverDebris?.(null);
      return;
    }
    const v = new THREE.Vector3(target.wx, target.wy, target.wz).project(this.camera);
    this.cb.onHoverDebris?.({
      ...target.data,
      x: ((v.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - v.y) / 2) * this.container.clientHeight,
    });
  }
}
