import * as THREE from 'three';
import {
  FIELD_RADIUS,
  HZ,
  asteroidMu,
  RING_HALF_WIDTH,
  SAIL_HALF_LENGTH,
  partsCost,
  previewTrajectory,
  simulate,
} from '../../shared/physics';
import { biomeOf } from '../../shared/levelGen';
import { mulberry32, range } from '../../shared/prng';
import { PART_COSTS, type BiomeId, type Debris, type Level, type Part, type PartKind, type SimEventType, type SimResult } from '../../shared/types';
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

export interface DebrisHover {
  user: string;
  /** Pixel coordinates relative to the scene container's top-left corner. */
  x: number;
  y: number;
}

export interface OrbitalSceneCallbacks {
  onPartsChange?: (parts: Part[]) => void;
  onRocketEvent?: (e: RocketEvent) => void;
  onSimEnd?: (result: SimResult) => void;
  onHoverDebris?: (hover: DebrisHover | null) => void;
  onSelectPart?: (part: Part | null) => void;
  /** UGC mode only: fired after the player drags the launch moon, station, or an asteroid. */
  onLevelEdit?: (level: Level) => void;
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
}

type PlanetSampler = (n: THREE.Vector3) => PlanetSample;

function planetSampler(seed: number): PlanetSampler {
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

/** Subtle recessed ocean shell so the globe stays cleanly round while coasts step gently up. */
const OCEAN = -0.012;

/**
 * Height as a fraction of the radius: keeps the planet cleanly round (0.988 R oceans,
 * 1.00–1.022 R continents, subtle 1.05 R ridges) while 3D props provide bold silhouette detail.
 */
function planetHeight({ e, mountain, valley, crater, cap }: PlanetSample): number {
  if (e <= 0) return OCEAN + cap * 0.018;
  const t = Math.min(e / 0.6, 1) * 3;
  const terrace = (Math.floor(t) + smooth(0.75, 1, t % 1)) / 3;
  let h = 0.022 * terrace + mountain * 0.032 + crater * 0.018;
  h += (-0.008 - h) * valley;
  return Math.max(h, OCEAN + 0.006) + cap * 0.01;
}

type BiomeColors = { planet: number; accent: number; ocean: number; clouds: number };

/** Fine-faceted low-poly home planet with one flat biome color per face. */
function planetGeometry(R: number, colors: BiomeColors, sample: PlanetSampler): THREE.BufferGeometry {
  const geo = sculpt(new THREE.IcosahedronGeometry(1, 4), R, (n) => planetHeight(sample(n)));
  const ocean = new THREE.Color(colors.ocean);
  const land = new THREE.Color(colors.planet);
  const accent = new THREE.Color(colors.accent);
  const snow = new THREE.Color(colors.clouds);
  const deep = ocean.clone().multiplyScalar(0.5);
  const shallow = ocean.clone().lerp(new THREE.Color(0x6ff2e0), 0.45);
  const sand = accent.clone().lerp(snow, 0.35);
  const low = land.clone().multiplyScalar(0.78);
  const high = land.clone().lerp(accent, 0.55).multiplyScalar(1.08);
  const shadow = land.clone().multiplyScalar(0.5);
  const rim = land.clone().lerp(snow, 0.35);
  const lush = land.clone().lerp(new THREE.Color(0x2f8a4a), 0.35).multiplyScalar(0.55);
  const river = ocean.clone().multiplyScalar(0.75);
  const rock = land.clone().lerp(accent, 0.3).multiplyScalar(0.62);
  return paintFaces(geo, (n, out) => {
    const { e, mountain, valley, crater, cap } = sample(n);
    if (e < 0) out.lerpColors(shallow, ocean, smooth(0, 0.08, -e)).lerp(deep, smooth(0.08, 0.6, -e));
    else if (e < 0.035) out.copy(sand);
    else if (e < 0.3) out.lerpColors(low, land, (e - 0.035) / 0.265);
    else out.lerpColors(land, high, smooth(0.3, 0.6, e));
    out.lerp(lush, smooth(0.15, 0.5, valley)).lerp(river, smooth(0.7, 0.95, valley)); // canyon walls and riverbeds
    out.lerp(rock, smooth(0.15, 0.45, mountain)).lerp(snow, smooth(0.5, 0.8, mountain)); // bare ridges, snowy peaks
    if (crater < -0.15) out.lerp(shadow, Math.min(1, -crater));
    else if (crater > 0.08) out.lerp(rim, Math.min(1, crater * 2.5));
    out.lerp(snow, cap);
    out.offsetHSL((hash3(n.x, n.y, n.z) - 0.5) * 0.02, 0, (hash3(n.z, n.x, n.y) - 0.5) * 0.07);
  });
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

/** Craggy, cratered space rock with per-face color variation. Deterministic for a given seed. */
function rockGeometry(radius: number, seed: number, base: THREE.ColorRepresentation, detail = 2): THREE.BufferGeometry {
  const craters = makeCraters(seed, 3, [0.35, 0.6], [0.08, 0.14]);
  const height = (n: THREE.Vector3) =>
    0.12 * (Math.abs(fbm(n, seed, 3)) * 2 - 0.6) + 0.06 * fbm(n, seed + 7, 4) + craterAt(n, craters);
  const geo = sculpt(new THREE.IcosahedronGeometry(1, detail), radius, height);
  const rng = mulberry32(seed ^ 0x9e3779b9);
  geo.scale(range(rng, 0.9, 1.15), range(rng, 0.8, 1), range(rng, 0.9, 1.1)); // lumpy, not a ball
  const rock = new THREE.Color(base);
  return paintFaces(geo, (n, out) => {
    const h = height(n);
    out.copy(rock).offsetHSL((hash3(n.x, n.y, n.z) - 0.5) * 0.03, 0, (hash3(n.z, n.x, n.y) - 0.5) * 0.08 + h * 0.6);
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

function labelSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 48;
  const g = c.getContext('2d')!;
  g.font = '600 26px system-ui, sans-serif';
  const w = Math.min(248, g.measureText(text).width + 20);
  g.fillStyle = 'rgba(20,24,48,0.55)';
  g.beginPath();
  g.roundRect((256 - w) / 2, 6, w, 36, 18);
  g.fill();
  g.fillStyle = '#f4ecd8';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 25, 236);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.8, depthWrite: false }));
  s.scale.set(2.4, 0.45, 1);
  return s;
}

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

const PART_COLORS: Record<PartKind, number> = { ring: 0x5ee6f0, buoy: 0xffb547, sail: 0xf2c94c, repulsor: 0xa77bff };

interface PartView {
  group: THREE.Group;
  /** Child spun or pulsed every frame. */
  spin: THREE.Object3D;
  halo?: THREE.Mesh;
  pulse: number;
}

function buildPart(kind: PartKind): PartView {
  const group = new THREE.Group();
  const color = PART_COLORS[kind];
  let spin: THREE.Object3D = group;
  let halo: THREE.Mesh | undefined;

  if (kind === 'ring') {
    // Ion Gate: dark octagonal truss around a glowing ion aperture. The aperture faces local +X
    // (the boost direction); the chevrons point forward.
    const gate = new THREE.Group();
    const trussMat = flat(0x2c3242, { metalness: 0.6, roughness: 0.45 });
    const frame = new THREE.Mesh(new THREE.TorusGeometry(RING_HALF_WIDTH + 0.08, 0.07, 4, 8), trussMat);
    frame.rotation.z = Math.PI / 8;
    const inner = new THREE.Mesh(new THREE.TorusGeometry(RING_HALF_WIDTH - 0.1, 0.035, 4, 8), trussMat);
    inner.rotation.z = Math.PI / 8;
    gate.add(frame, inner);
    const nodeMat = flat(0x4a5266, { metalness: 0.5 });
    for (let i = 0; i < 8; i++) {
      // Radial struts between the two octagons, with a node block on each outer corner.
      const a = (i / 8) * Math.PI * 2;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.04), trussMat);
      strut.position.set(Math.cos(a) * (RING_HALF_WIDTH - 0.01), Math.sin(a) * (RING_HALF_WIDTH - 0.01), 0);
      strut.rotation.z = a - Math.PI / 2;
      const node = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.16), nodeMat);
      node.position.set(Math.cos(a) * (RING_HALF_WIDTH + 0.08), Math.sin(a) * (RING_HALF_WIDTH + 0.08), 0);
      node.rotation.z = a;
      gate.add(strut, node);
    }
    const coil = new THREE.Mesh(new THREE.TorusGeometry(RING_HALF_WIDTH - 0.17, 0.03, 8, 48), glow(color, 0.95));
    const aperture = new THREE.Mesh(
      new THREE.CircleGeometry(RING_HALF_WIDTH - 0.17, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    gate.add(coil, aperture);
    gate.rotation.y = Math.PI / 2;
    gate.position.y = 0.15;
    spin = gate;
    halo = aperture;
    const chevron = new THREE.Group();
    const barMat = glow(0xd8fbff, 0.9);
    for (const s of [1, -1]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.09), barMat);
      bar.position.set(0, 0, s * 0.15);
      bar.rotation.y = s * Math.PI * 0.25;
      chevron.add(bar);
    }
    chevron.position.set(0.55, 0.02, 0);
    const chevron2 = chevron.clone();
    chevron2.position.x = 0.95;
    group.add(gate, chevron, chevron2);
  } else if (kind === 'buoy') {
    // Moonlet: a captured, cratered micro-moon. A faint dashed ring marks its gravity well.
    const moon = new THREE.Mesh(
      rockGeometry(0.45, 4242, 0xb3a796),
      flat(0xffffff, { vertexColors: true, emissive: color, emissiveIntensity: 0.12 }),
    );
    moon.position.y = 0.3;
    spin = moon;
    const well = dashedCircle(1.6, color, 0.45);
    well.position.y = 0.02;
    group.add(moon, well, flatRing(FIELD_RADIUS - 0.04, FIELD_RADIUS, glow(color, 0.12)));
  } else if (kind === 'sail') {
    // Solar Sail: gold Kapton foil spanning the local Z axis (perpendicular to its normal, local
    // +X), framed by diagonal cross-booms and tilted slightly back.
    const sail = new THREE.Group();
    const h = 0.8;
    const w = SAIL_HALF_LENGTH * 2;
    const foil = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, h, w),
      new THREE.MeshStandardMaterial({
        color: 0xf2c94c,
        metalness: 0.9,
        roughness: 0.18,
        emissive: 0xb8860b,
        emissiveIntensity: 0.3,
        flatShading: true,
      }),
    );
    const boomMat = flat(0xd9dde6, { metalness: 0.6, roughness: 0.35 });
    const diag = Math.hypot(h, w);
    for (const s of [1, -1]) {
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, diag, 6), boomMat);
      boom.position.x = 0.03;
      boom.rotation.x = s * Math.atan2(w, h);
      sail.add(boom);
    }
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), flat(0x6b7088, { metalness: 0.5 }));
    hub.position.x = 0.04;
    sail.add(foil, hub);
    sail.position.y = 0.35;
    sail.rotation.z = -0.18;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), flat(0x8a8f9e, { metalness: 0.5 }));
    mast.position.set(-0.05, 0.25, 0);
    const normal = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 6), glow(0xfff0b0, 0.85));
    normal.rotation.z = -Math.PI / 2;
    normal.position.set(0.3, 0.05, 0);
    group.add(sail, mast, normal);
    spin = sail;
  } else {
    // Pulsar: a tiny, white-hot neutron star with twin tilted emission rings and a radiation pulse.
    const star = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 2), new THREE.MeshBasicMaterial({ color: 0xf4eeff }));
    const corona = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 14), glow(color, 0.35));
    star.add(core, corona);
    for (const s of [1, -1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.025, 6, 48), glow(s > 0 ? 0xd9c8ff : color, 0.85));
      ring.rotation.set(Math.PI / 2 + s * 0.55, 0, s * 0.35);
      star.add(ring);
    }
    for (const s of [1, -1]) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.7, 10, 1, true), glow(0xe6dcff, 0.5));
      beam.position.y = s * 0.45;
      beam.rotation.x = s > 0 ? Math.PI : 0;
      star.add(beam);
    }
    star.position.y = 0.3;
    star.rotation.z = 0.35; // magnetic axis offset from the spin axis, like a real pulsar
    spin = star;
    halo = flatRing(0.55, 0.7, glow(color, 0.6));
    halo.position.y = 0.02;
    group.add(star, halo, flatRing(FIELD_RADIUS - 0.04, FIELD_RADIUS, glow(color, 0.12)));
  }
  return { group, spin, halo, pulse: 0 };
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

function buildRocket(): { group: THREE.Group; flame: THREE.Mesh } {
  // Local +X is forward.
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.6, 10), flat(0xe8574b, { roughness: 0.6 }));
  body.rotation.z = -Math.PI / 2;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.34, 10), flat(0xfff1d6));
  nose.rotation.z = -Math.PI / 2;
  nose.position.x = 0.47;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.08, 10), flat(0xfff1d6));
  band.rotation.z = -Math.PI / 2;
  band.position.x = 0.12;
  const porthole = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), flat(0x7fd8ff, { emissive: 0x2a7aa0, emissiveIntensity: 0.6 }));
  porthole.position.set(0.05, 0.17, 0);
  const finMat = flat(0x4fb3bf);
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.04), finMat);
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    fin.position.set(-0.24, Math.sin(a) * 0.22, Math.cos(a) * 0.22);
    fin.rotation.x = -a + Math.PI / 2;
    group.add(fin);
  }
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.1, 10), flat(0x3a3f55));
  nozzle.rotation.z = -Math.PI / 2;
  nozzle.position.x = -0.35;
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 10), glow(0xffa340, 0.9));
  flame.rotation.z = Math.PI / 2;
  flame.position.x = -0.55;
  group.add(body, nose, band, porthole, nozzle, flame);
  return { group, flame };
}

function buildSatellite(): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), flat(0xd9d4c7, { metalness: 0.3 })));
  const panelMat = flat(0x3d6fb6, { emissive: 0x1a3060, emissiveIntensity: 0.4 });
  for (const s of [1, -1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.16), panelMat);
    p.position.x = s * 0.28;
    g.add(p);
  }
  const dish = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.1, 6), flat(0xf4ecd8));
  dish.position.y = 0.14;
  g.add(dish);
  return g;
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
  spawn: number;
  spinAxis: THREE.Vector3;
}

const TAP_SLOP = 6;
const PICK_RADIUS = 0.9;
/** Asteroid well rings mark where the pull drops to this acceleration (u/s^2). */
const WELL_ACCEL = 1;
const MIN_PART_GAP = 0.6;
const HIT_STOP = 0.22;
/** previewTrajectory samples every 3rd step of 2.5 s at 120 Hz: about 101 points. */
const PREVIEW_MAX_POINTS = 128;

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

// One aurora curtain: a thin bright edge at height h, warped by flowing noise, with rays fading
// toward the horizon. Returns (edge, curtain) so the caller can tint them separately.
vec2 ribbon(vec3 d, float t, float h, float freq, float seed) {
  float az = atan(d.z, d.x);
  vec3 q = d * 2.2 + vec3(seed, t * 0.6, -t * 0.4);
  float warp = fbm(q + 1.5 * fbm(q * 1.7 + t)) - 0.5;
  float center = h + 0.09 * sin(az * freq + t * 1.3 + seed) + 0.16 * warp;
  float dist = d.y - center; // > 0 toward the horizon
  float edge = exp(-dist * dist / 0.0025);
  float curtain = smoothstep(-0.03, 0.0, dist) * exp(-max(dist, 0.0) * 6.0);
  float rays = 0.55 + 0.45 * fbm(vec3(az * 7.0 + seed, d.y * 1.5, t * 0.5));
  return vec2(edge, curtain) * rays;
}

void main() {
  vec3 d = normalize(vDir);
  float t = uTime * 0.08;
  float ay = abs(d.y);

  // Deep-space gradient: darker toward the poles, faint cosmic haze along the orbital plane.
  vec3 col = uSkyColor * mix(1.12, 0.6, smoothstep(0.0, 0.95, ay));
  col += mix(uAuroraA, uAuroraC, 0.5) * 0.045 * exp(-d.y * d.y * 12.0);

  // Wispy nebula clouds.
  float neb = smoothstep(0.45, 0.85, fbm(d * 1.6 + vec3(0.0, t * 0.25, 0.0)));
  col += uAuroraC * 0.07 * neb;

  // The default camera looks ~20-60 degrees below the orbital plane, so both curtains hang there
  // (one mirrored above for free-look).
  vec2 r1 = ribbon(d, t, -0.42, 3.0, 0.0);
  vec2 r2 = ribbon(d, t * 0.8, -0.7, 2.0, 4.7);
  vec2 r3 = ribbon(vec3(d.x, -d.y, d.z), t * 0.9, -0.5, 2.5, 9.1);
  vec3 glow = 0.55 * r1.x * uAuroraA + 0.75 * r1.y * mix(uAuroraA, uAuroraB, 0.6)
            + 0.45 * r2.x * uAuroraB + 0.6 * r2.y * mix(uAuroraB, uAuroraC, 0.5)
            + (0.4 * r3.x + 0.55 * r3.y) * uAuroraC;
  col += glow * 0.24;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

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
  private readonly selection: THREE.Mesh;
  private readonly aim: THREE.Group;
  private readonly aimKnob: THREE.Group;
  private aimYaw = 0;
  private aimHover = false;
  private readonly preview: THREE.Points;

  // Level-dependent views.
  private planet: THREE.Mesh | null = null;
  private clouds: THREE.Group | null = null;
  private launchGroup: THREE.Group | null = null;
  private launchArrow: THREE.Mesh | null = null;
  private stationGroup: THREE.Group | null = null;
  private stationRings: THREE.Mesh[] = [];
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

  // Flight playback.
  private result: SimResult | null = null;
  private playStep = 0;
  private eventIndex = 0;
  private hitStop = 0;
  private endFade = 0;
  private insideFields = new Set<string>();
  private readonly rocketPos = new THREE.Vector3();
  private rocketYaw = 0;
  private squash = 0;

  // Camera.
  private cam = { az: 0.5, polar: 0.9, dist: 40, tAz: 0.5, tPolar: 0.9, tDist: 40, fit: 40 };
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

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);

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
    if (!show) this.setHoveredDebris(null);
    this.updatePreview();
  }

  setActiveTool(kind: PartKind | null): void {
    this.tool = kind;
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
    this.commitParts();
  }

  /** Runs the full deterministic simulation and plays it back at real time. */
  launch(): SimResult | null {
    if (!this.level || this.mode !== 'build') return null;
    this.result = simulate(this.simLevel(), this.parts);
    this.mode = 'flying';
    this.playStep = 0;
    this.eventIndex = 0;
    this.hitStop = 0;
    this.endFade = 0;
    this.insideFields.clear();
    this.preview.visible = false;
    this.selectPart(null);
    sfx.playLaunch();
    return this.result;
  }

  /** Back to build mode with the rocket on the pad; parts stay in place. */
  reset(): void {
    this.mode = 'build';
    this.result = null;
    this.hitStop = 0;
    this.endFade = 0;
    this.exhaust.clear();
    this.placeRocketOnPad();
    this.preview.visible = true;
    this.updatePreview();
  }

  setSplashMode(on: boolean): void {
    this.splash = on;
    // Let the feed scroll through the inline preview.
    this.renderer.domElement.style.touchAction = on ? 'auto' : 'none';
    if (on) {
      this.selectPart(null);
      this.setHoveredDebris(null);
      this.drag = { kind: 'none' };
    }
    this.fitCamera();
  }

  setUgcMode(on: boolean): void {
    this.ugc = on;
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

    // Orbital reference: glowing escape boundary plus faint guide circles.
    this.world.add(flatRing(level.bounds - 0.07, level.bounds + 0.07, glow(colors.atmosphere, 0.35)));
    for (let r = 6; r < level.bounds - 1; r += 4) this.world.add(flatRing(r - 0.025, r + 0.025, glow(0xffffff, 0.05)));

    // Planet: fine-faceted low-poly sphere (seas, reefs, beaches, ridged highlands, craters, ice
    // caps) with biome props planted on land so they spin with it. Disposed via disposeObject.
    const R = level.planet.radius;
    const sample = planetSampler(level.seed);
    const planetGeo = planetGeometry(R, colors, sample);
    this.planet = new THREE.Mesh(planetGeo, flat(0xffffff, { vertexColors: true, roughness: 0.9 }));
    this.planet.add(planetProps(planetGeo, sample, level.seed, R, level.biome, colors));
    this.planet.rotation.z = 0.3;
    this.world.add(this.planet);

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

    // Launch moon + pad + fixed heading arrow.
    this.launchGroup = new THREE.Group();
    const moon = new THREE.Mesh(rockGeometry(0.55, 1969, 0xcfc8bb), flat(0xffffff, { vertexColors: true }));
    moon.position.set(-0.75, -0.25, 0);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.1, 8), flat(0x6b7088, { metalness: 0.2 }));
    pad.position.set(-0.3, -0.2, 0);
    pad.rotation.z = Math.PI / 2;
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, -0.09);
    arrowShape.lineTo(1.1, -0.09);
    arrowShape.lineTo(1.1, -0.28);
    arrowShape.lineTo(1.6, 0);
    arrowShape.lineTo(1.1, 0.28);
    arrowShape.lineTo(1.1, 0.09);
    arrowShape.lineTo(0, 0.09);
    this.launchArrow = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), glow(0xfff1b0, 0.55));
    this.launchArrow.rotation.x = -Math.PI / 2;
    this.launchArrow.position.set(0.5, -0.02, 0);
    this.launchGroup.add(moon, pad, this.launchArrow);
    this.launchGroup.position.set(level.launch.x, 0, level.launch.z);
    this.launchGroup.rotation.y = yawOf(level.launch.rot);
    this.world.add(this.launchGroup);

    // Delivery station: hub + two spinning docking rings + soft glow.
    this.stationGroup = new THREE.Group();
    const sr = level.station.radius;
    const ringMat = flat(0x9cf5c8, { emissive: 0x5fe8a8, emissiveIntensity: 0.9, roughness: 0.3 });
    this.stationRings = [
      new THREE.Mesh(new THREE.TorusGeometry(sr, 0.07, 8, 40), ringMat),
      new THREE.Mesh(new THREE.TorusGeometry(sr * 0.78, 0.05, 8, 40), ringMat),
    ];
    this.stationRings[0]!.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), flat(0xfff1d6, { emissive: 0xffe0a0, emissiveIntensity: 0.5 }));
    const aura = new THREE.Mesh(new THREE.SphereGeometry(sr * 1.15, 16, 12), glow(0x5fe8a8, 0.12));
    this.stationGroup.add(...this.stationRings, hub, aura, flatRing(sr - 0.05, sr + 0.05, glow(0x9cf5c8, 0.5)));
    this.stationGroup.position.set(level.station.x, 0, level.station.z);
    this.world.add(this.stationGroup);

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
        const sat = buildSatellite();
        const label = labelSprite(`u/${d.user}`);
        label.position.y = 0.55;
        group.add(sat, label);
        v = { group, sat, spawn: 0, spinAxis: new THREE.Vector3().randomDirection() };
        this.debrisViews.set(d.id, v);
        this.debrisGroup.add(group);
      }
      v.group.position.set(d.x, 0, d.z);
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
    if (!this.level || this.mode !== 'build') return;
    const path = previewTrajectory(this.simLevel(), this.parts).path;
    const n = Math.min(path.length / 2, PREVIEW_MAX_POINTS);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    const c = new THREE.Color(0xfff1c9);
    for (let i = 0; i < n; i++) {
      pos.setXYZ(i, path[2 * i]!, 0.05, path[2 * i + 1]!);
      const fade = 1 - i / n; // additive blending: darker = more transparent
      col.setXYZ(i, c.r * fade, c.g * fade, c.b * fade);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geo.setDrawRange(0, n);
  }

  private placeRocketOnPad(): void {
    if (!this.level) return;
    const l = this.level.launch;
    this.rocketPos.set(l.x, 0, l.z);
    this.rocketYaw = yawOf(l.rot);
    this.rocket.position.copy(this.rocketPos);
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
    if (e.type === 'ring' || e.type === 'sail' || e.type === 'debris') this.squash = 1;
    const pv = e.ref ? this.partViews.get(e.ref) : undefined;
    if (pv) pv.pulse = 1;
    this.cb.onRocketEvent?.(e);
  }

  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Color();

  private updateFlight(dt: number): void {
    const res = this.result!;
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

    this.playStep = Math.min(this.playStep + dt * HZ, res.steps);
    const step = this.playStep;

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
    this.rocket.position.copy(this.rocketPos);
    this.rocket.rotation.set(0, this.rocketYaw, 0);

    // Buoy/repulsor fields have no discrete physics event; announce entering their core.
    for (const p of this.parts) {
      if (p.kind !== 'buoy' && p.kind !== 'repulsor') continue;
      const inside = Math.hypot(p.x - this.rocketPos.x, p.z - this.rocketPos.z) < FIELD_RADIUS * 0.55;
      if (inside && !this.insideFields.has(p.id)) {
        this.insideFields.add(p.id);
        this.emitRocketEvent({ type: p.kind, x: this.rocketPos.x, z: this.rocketPos.z, ref: p.id });
      } else if (!inside) this.insideFields.delete(p.id);
    }

    // Exhaust trail out of the nozzle.
    const fwdX = Math.cos(this.rocketYaw);
    const fwdZ = -Math.sin(this.rocketYaw);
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
      } else this.finishFlight();
    }
  }

  private finishFlight(): void {
    const res = this.result!;
    this.mode = 'ended';
    const p = this.rocketPos;
    if (res.outcome === 'delivered') {
      for (let i = 0; i < 160; i++) {
        this.tmpB.randomDirection().multiplyScalar(3 + Math.random() * 5);
        this.tmpC.setHSL(0.1 + Math.random() * 0.06, 1, 0.5 + Math.random() * 0.3);
        this.sparks.emit(p, this.tmpB, this.tmpC, 0.9 + Math.random() * 0.8, 0.22 + Math.random() * 0.2);
      }
      sfx.playVictory();
    } else if (res.outcome === 'crashed') {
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
    }
    this.cb.onSimEnd?.(res);
  }

  // -------------------------------------------------------------------------------------------
  // Frame loop

  private readonly frame = (): void => {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.planet) this.planet.rotation.y += dt * 0.08;
    if (this.clouds) this.clouds.rotation.y += dt * 0.15;
    this.stars.rotation.y += dt * 0.004;
    this.skyU.uTime.value = t;
    this.stationRings[0]?.rotation.set(Math.PI / 2, 0, t * 0.8);
    this.stationRings[1]?.rotation.set(t * 1.3, t * 0.7, 0);
    if (this.launchArrow) (this.launchArrow.material as THREE.MeshBasicMaterial).opacity = this.mode === 'build' ? 0.35 + 0.25 * Math.sin(t * 3) : 0.12;
    this.asteroids.forEach(({ rock, well }, i) => {
      rock.rotation.x += dt * (0.2 + i * 0.05);
      rock.rotation.y += dt * 0.15;
      well.rotation.y -= dt * 0.12; // dashes circulate slowly
    });

    for (const [id, v] of this.partViews) {
      v.pulse = Math.max(0, v.pulse - dt * 3);
      v.group.scale.setScalar(1 + 0.25 * Math.sin(v.pulse * Math.PI));
      const p = this.parts.find((q) => q.id === id);
      if (p?.kind === 'buoy') v.spin.rotation.y += dt * 0.5;
      else if (p?.kind === 'repulsor') {
        v.spin.rotation.y += dt * 3;
        v.spin.position.y = 0.3 + Math.sin(t * 2) * 0.06;
        const k = (t * 0.8) % 1;
        v.halo!.scale.setScalar(1 + k * 2.5);
        (v.halo!.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - k);
      } else if (p?.kind === 'ring') {
        v.spin.position.y = 0.15 + Math.sin(t * 2 + p.x) * 0.04;
        (v.halo!.material as THREE.MeshBasicMaterial).opacity = 0.18 + 0.08 * Math.sin(t * 4 + p.z);
      }
    }

    for (const v of this.debrisViews.values()) {
      v.spawn = Math.min(1, v.spawn + dt * 1.5);
      const s = v.spawn < 1 ? Math.sin(v.spawn * Math.PI * 0.5) * (1 + 0.3 * Math.sin(v.spawn * Math.PI)) : 1;
      v.group.scale.setScalar(s);
      v.sat.rotateOnAxis(v.spinAxis, dt * 0.9);
      v.sat.position.y = Math.sin(t * 1.3 + v.group.position.x) * 0.08;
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
    const sp = Math.sin(c.polar);
    this.camera.position.set(c.dist * sp * Math.sin(c.az), c.dist * Math.cos(c.polar), c.dist * sp * Math.cos(c.az));
    this.camera.lookAt(0, 0, 0);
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
    this.cam.tDist = this.cam.fit;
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
    this.setHoveredDebris(null);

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
      this.setHoveredDebris(this.debrisAt(p));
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
        this.setHoveredDebris(this.debrisAt(p));
      }
    }
  };

  private readonly onPointerLeave = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.setHoveredDebris(null);
    this.aimHover = false;
    if (this.drag.kind !== 'aim') this.setCursor('');
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.splash) return;
    e.preventDefault();
    this.zoomBy(Math.exp(e.deltaY * 0.0012));
  };

  private readonly onContextMenu = (e: Event): void => e.preventDefault();

  private zoomBy(factor: number): void {
    this.cam.tDist = THREE.MathUtils.clamp(this.cam.tDist * factor, this.cam.fit * 0.35, this.cam.fit * 1.6);
  }

  private tryPlace(p: THREE.Vector3): void {
    const level = this.level!;
    const kind = this.tool!;
    const r = Math.hypot(p.x, p.z);
    if (r < level.planet.radius + 0.8 || r > level.bounds - 0.8) return;
    if (partsCost(this.parts) + PART_COSTS[kind] > level.budget) return;
    if (this.parts.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < MIN_PART_GAP)) return;
    // Face along the local orbital flow (counter-clockwise tangent) as a sensible default.
    const tangent = Math.atan2(p.x, -p.z);
    const rot = ((Math.round(tangent / STEP_RAD) % 24) + 24) % 24;
    const part: Part = { id: `part-${Date.now().toString(36)}-${this.nextId++}`, kind, x: p.x, z: p.z, rot };
    this.parts.push(part);
    this.selectPart(part.id);
    sfx.playPlace();
    this.commitParts();
  }

  private moveEntity(ref: EntityRef, p: THREE.Vector3): void {
    const l = this.level!;
    this.clampToField(p);
    if (ref.kind === 'launch') {
      l.launch.x = p.x;
      l.launch.z = p.z;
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
    this.launchGroup?.position.set(l.launch.x, 0, l.launch.z);
    this.stationGroup?.position.set(l.station.x, 0, l.station.z);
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

  private setHoveredDebris(d: Debris | null): void {
    if ((d?.id ?? null) === this.hoveredDebris) return;
    this.hoveredDebris = d?.id ?? null;
    if (!d) {
      this.cb.onHoverDebris?.(null);
      return;
    }
    const v = new THREE.Vector3(d.x, 0.4, d.z).project(this.camera);
    this.cb.onHoverDebris?.({
      user: d.user,
      x: ((v.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - v.y) / 2) * this.container.clientHeight,
    });
  }
}
