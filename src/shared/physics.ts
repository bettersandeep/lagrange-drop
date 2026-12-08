import {
  PART_COSTS,
  type Circle,
  type Level,
  type Outcome,
  type Part,
  type ScoreBreakdown,
  type SimEvent,
  type SimResult,
  type Vec2,
} from './types';

export const HZ = 120;
export const DT = 1 / HZ;
export const MAX_SPEED = 30; // 0.25 u/step, below the smallest collider radius, so no tunneling
export const ROT_STEPS = 72;

const TAU = 2 * Math.PI;
const HALF_PI = Math.PI / 2;

export const RING_HALF_WIDTH = 0.9;
export const RING_BOOST = 3;
export const SAIL_HALF_LENGTH = 1.1;
export const GATE_COOLDOWN_STEPS = 30;
export const BUOY_STRENGTH = 25;
export const REPULSOR_STRENGTH = 30;
export const FIELD_RADIUS = 5;
export const DEBRIS_RADIUS = 0.4;
export const DEBRIS_RESTITUTION = 0.9;
/** Radius around any placed part cleared of debris so wreckage can never block a part. */
export const PART_DEBRIS_CLEAR = 1.5;
export const PREVIEW_SECONDS = 3.0;
/** Only this many debris bounces earn style points, so bounce farming does not pay. */
export const MAX_SCORED_BOUNCES = 2;
export const NEBULA_RADIUS = 1.65;
/** Per-step velocity factor inside a nebula (aerobraking). */
export const NEBULA_DRAG = 0.988;
export const ROCKET_RADIUS = 0.15;
/** Launch pad height above the planet surface. */
export const LAUNCH_ALTITUDE = 0.45;
export const LAUNCH_PAD_RADIUS = 0.35;
/** Steps after lift-off during which an outward-moving rocket ignores the planet collider. */
export const LAUNCH_GRACE_STEPS = 18;
/** Gravity turn: steps of the ascent burn that pitches the rocket from vertical lift-off onto its launch heading. */
export const ASCENT_STEPS = 54;
/** Vertical lift-off speed at step 0, as a fraction of launch.speed. */
export const LIFTOFF_FRACTION = 0.45;
/** Asteroid `mu` = radius^2 * scale (mass grows with the rock's size). */
export const ASTEROID_GRAVITY_SCALE = 10;
/** Plummer softening (squared): keeps the pull finite and smooth on grazing passes. */
export const ASTEROID_SOFTENING2 = 0.04;

/** Earth's sphere of influence: planet gravity fades out over the last 18% and is zero beyond. */
export const planetSoi = (planet: Level['planet']) => planet.radius * 2.8;
const SOI_FADE_START = 0.82;

export const asteroidMu = (a: Circle) => a.radius * a.radius * ASTEROID_GRAVITY_SCALE;

/** Unit vector for a rotation step of 5 degrees (0..71). Step 0 = +X, step 18 = +Z. */
export function dir(rot: number): Vec2 {
  const r = ((Math.round(rot) % ROT_STEPS) + ROT_STEPS) % ROT_STEPS;
  const [s, c] = sincos((r * TAU) / ROT_STEPS);
  return { x: c, z: s };
}

// `**` may be approximated per engine; plain multiplication is exact IEEE.
const dist2 = (x: number, z: number, p: Vec2) => (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);

export const partsCost = (parts: readonly Part[]) =>
  parts.reduce((sum, p) => sum + PART_COSTS[p.kind], 0);

/** Minimum center distance between two placed parts. */
export const MIN_PART_GAP = 0.6;
/** Keep-out from the planet surface and the escape boundary (also the drag clamp). */
export const PART_EDGE_MARGIN = 0.8;
/** Slack for points the editor clamps exactly onto the planet or boundary margin. */
const PLACE_EPS = 1e-6;

/** Short human reason why `part` cannot sit at its position next to `others`, or null when valid. */
export function partPlacementError(level: Level, others: readonly Part[], part: Vec2): string | null {
  const r = Math.sqrt(part.x * part.x + part.z * part.z);
  if (r < level.planet.radius + PART_EDGE_MARGIN - PLACE_EPS) return 'Too close to the planet.';
  if (r > level.bounds - PART_EDGE_MARGIN + PLACE_EPS) return 'Outside the orbital boundary.';
  if (others.some((q) => dist2(part.x, part.z, q) < MIN_PART_GAP * MIN_PART_GAP)) return 'Too close to another part.';
  const st = level.station;
  if (dist2(part.x, part.z, st) < (st.radius + 0.35) * (st.radius + 0.35)) return 'Too close to the station.';
  if (level.asteroids.some((a) => dist2(part.x, part.z, a) < (a.radius + 0.5) * (a.radius + 0.5))) return 'Too close to an asteroid.';
  return null;
}

/** Full build check shared by the client mock and the server. Returns an error message or null. */
export function validateBuild(level: Level, parts: readonly Part[]): string | null {
  if (new Set(parts.map((p) => p.id)).size !== parts.length) return 'Build has duplicate part ids.';
  if (parts.some((p) => level.bannedParts?.includes(p.kind))) return 'Build uses a part that is offline today.';
  if (partsCost(parts) > level.budget) return 'Build is over budget.';
  for (const p of parts) {
    const err = partPlacementError(level, parts.filter((q) => q !== p), p);
    if (err) return err;
  }
  return null;
}

/** Moves the launch onto the planet surface along its current bearing (+X if at the origin). */
export function snapLaunch(level: Level): Level['launch'] {
  const { x, z } = level.launch;
  const r = Math.sqrt(x * x + z * z);
  const k = (level.planet.radius + LAUNCH_ALTITUDE) / (r || 1);
  return r ? { ...level.launch, x: x * k, z: z * k } : { ...level.launch, x: k, z: 0 };
}

export const isDebrisCleared = (d: Vec2, parts: readonly Part[]) =>
  parts.some((p) => dist2(d.x, d.z, p) < PART_DEBRIS_CLEAR * PART_DEBRIS_CLEAR);

export const MIN_DEBRIS_GAP = 1.5;

/**
 * Moves a debris point to a safe orbital spot: well outside the planet (mesh, props, atmosphere,
 * clouds, and launch gantry), the launch ascent corridor, every asteroid, the station, and any
 * existing debris (so wrecks never stack on top of each other).
 */
export function sanitizeDebrisPos(level: Level, x: number, z: number, existing: readonly Vec2[] = []): Vec2 | null {
  const clearance = level.planet.radius * 1.9 + 1.4; // MIN_PLANET_CLEARANCE (clear from all 3D angles)
  const maxR = level.bounds - 1.2;
  if (!Number.isFinite(x) || !Number.isFinite(z) || maxR < clearance + 0.35) return null;
  // `to` sits a little past `min`, so a pushed point does not fail the next check by rounding.
  const keepOut = [
    { x: 0, z: 0, min: clearance, to: clearance + 0.35 },
    { x: level.launch.x, z: level.launch.z, min: 3.2, to: 3.3 },
    ...level.asteroids.map((a) => ({ x: a.x, z: a.z, min: a.radius + 1.25, to: a.radius + 1.3 })),
    { x: level.station.x, z: level.station.z, min: level.station.radius + 1.45, to: level.station.radius + 1.5 },
    ...existing.map((d) => ({ x: d.x, z: d.z, min: MIN_DEBRIS_GAP, to: MIN_DEBRIS_GAP + 0.1 })),
  ];
  for (let pass = 0; pass < 10; pass++) {
    let moved = false;
    for (const c of keepOut) {
      const dx = x - c.x;
      const dz = z - c.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d >= c.min) continue;
      // If two points are identical, use a deterministic angled escape vector instead of always +X.
      const ang = (pass * 1.7 + c.x * 0.9 + c.z * 1.3) % TAU;
      const [ux, uz] = d < 1e-6 ? [Math.cos(ang), Math.sin(ang)] : [dx / d, dz / d];
      const fx = c.x + ux * c.to;
      const fz = c.z + uz * c.to;
      const k = fx * fx + fz * fz > maxR * maxR ? -c.to : c.to;
      x = c.x + ux * k;
      z = c.z + uz * k;
      moved = true;
    }
    const r = Math.sqrt(x * x + z * z);
    if (r > maxR) {
      x *= maxR / r;
      z *= maxR / r;
      moved = true;
    }
    if (!moved) return { x, z };
  }
  return null;
}

/** Wraps a planet spin into [0, 2*PI) and quantizes it to 1 mrad, so client and server fly the same value. */
export function normalizeSpin(theta: number): number {
  const q = Math.round((((theta % TAU) + TAU) % TAU) * 1000) / 1000;
  return q < TAU ? q : 0;
}

/**
 * [sin, cos] from plain IEEE arithmetic (quadrant reduction + Taylor series to x^17), so results are
 * bit-identical across JS engines, unlike Math.sin/cos. Error < 1e-16 on the reduced range.
 */
function sincos(theta: number): [number, number] {
  const k = Math.round(theta / HALF_PI);
  const r = theta - k * HALF_PI;
  const r2 = r * r;
  let s = r;
  let c = 1;
  let ts = r;
  let tc = 1;
  for (let n = 1; n <= 8; n++) {
    ts = (-ts * r2) / ((2 * n) * (2 * n + 1));
    tc = (-tc * r2) / ((2 * n - 1) * (2 * n));
    s += ts;
    c += tc;
  }
  switch (((k % 4) + 4) % 4) {
    case 0:
      return [s, c];
    case 1:
      return [c, -s];
    case 2:
      return [-s, -c];
    default:
      return [-c, s];
  }
}

/**
 * Rotates `p` around the planet by `theta`, exactly like Three.js `rotation.y = theta`:
 * (x, z) -> (x cos + z sin, -x sin + z cos), i.e. +X turns toward -Z (counter-clockwise seen from +Y).
 */
export function spinXZ(p: Vec2, theta: number): Vec2 {
  if (!theta) return { x: p.x, z: p.z };
  const [s, c] = sincos(theta);
  return { x: p.x * c + p.z * s, z: -p.x * s + p.z * c };
}

export interface SimOptions {
  maxTime?: number;
  sampleEvery?: number;
  /** Planet rotation at lift-off (radians around +Y, see `spinXZ`). Turns the launch pad and heading. Default 0. */
  launchSpin?: number;
}

export function simulate(level: Level, parts: readonly Part[], opts: SimOptions = {}): SimResult {
  const maxSteps = Math.round((opts.maxTime ?? level.maxTime) * HZ);
  const every = opts.sampleEvery ?? 1;
  const spin = opts.launchSpin ?? 0;
  const { mu, radius: planetR } = level.planet;
  const { station, asteroids, bounds } = level;
  const debris = level.debris.filter((b) => !isDebrisCleared(b, parts));
  const launch = spinXZ(level.launch, spin);
  const soi = planetSoi(level.planet);
  const soiFade = SOI_FADE_START * soi;
  const wells = asteroids.map((a) => ({ x: a.x, z: a.z, mu: asteroidMu(a) }));
  const fields = parts.filter((p) => p.kind === 'buoy' || p.kind === 'repulsor');
  const gates = parts
    .filter((p) => p.kind === 'ring' || p.kind === 'sail')
    .map((p) => ({ p, d: dir(p.rot), last: -Infinity }));
  const nebulae = parts.filter((p) => p.kind === 'nebula').map((p) => ({ p, inside: false }));

  // Gravity turn: lift off straight up (radially), then an eased burn pitches the velocity over
  // onto the launch heading at full speed by ASCENT_STEPS. The engine holds against planet gravity.
  const ld = spinXZ(dir(level.launch.rot), spin);
  const speed = level.launch.speed;
  const lift = (speed * LIFTOFF_FRACTION) / (Math.sqrt(launch.x * launch.x + launch.z * launch.z) || 1);
  let x = launch.x;
  let z = launch.z;
  let vx = launch.x * lift;
  let vz = launch.z * lift;
  const burnX = ld.x * speed - vx;
  const burnZ = ld.z * speed - vz;
  const ease = (t: number) => t * t * (3 - 2 * t);

  const path = [x, z];
  const events: SimEvent[] = [];
  let bounces = 0;
  let outcome: Outcome = 'timeout';
  let step = 0;
  const end = (type: Outcome) => {
    outcome = type;
    if (type !== 'timeout') events.push({ step, type, x, z });
  };

  while (step < maxSteps) {
    step++;

    // Forces: planet gravity, softened asteroid gravity, and clamped, fading buoy/repulsor fields.
    const ascent = step <= ASCENT_STEPS;
    const r2 = x * x + z * z;
    const rr = Math.sqrt(r2);
    // SOI cutoff: full gravity inside soiFade, smoothstep taper to zero at soi, none beyond.
    const soiK = rr >= soi ? 0 : rr <= soiFade ? 1 : ease((soi - rr) / (soi - soiFade));
    const g = ascent || !soiK ? 0 : (soiK * mu) / (r2 * rr);
    let ax = -x * g;
    let az = -z * g;
    // Daily orbital anomalies (exact arithmetic for bit-identical client/server simulation).
    if (level.anomaly?.kind === 'solar-wind') {
      ax += level.anomaly.x ?? 0;
      az += level.anomaly.z ?? 0;
    } else if (level.anomaly?.kind === 'gravity-inversion') {
      const rMin = level.anomaly.x ?? 10.5;
      const rMax = level.anomaly.z ?? 13.5;
      if (r2 > rMin * rMin && r2 < rMax * rMax && r2 > 1e-6) {
        const invR = 1 / Math.sqrt(r2);
        ax += x * invR * 2.2;
        az += z * invR * 2.2;
      }
    }
    if (ascent) {
      const w = ease(step / ASCENT_STEPS) - ease((step - 1) / ASCENT_STEPS);
      vx += burnX * w;
      vz += burnZ * w;
    }
    for (const w of wells) {
      const dx = w.x - x;
      const dz = w.z - z;
      const d2 = dx * dx + dz * dz + ASTEROID_SOFTENING2;
      const k = w.mu / (d2 * Math.sqrt(d2));
      ax += dx * k;
      az += dz * k;
    }
    for (const f of fields) {
      const dx = f.x - x;
      const dz = f.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= FIELD_RADIUS * FIELD_RADIUS || d2 < 1e-9) continue;
      const fade = 1 - d2 / (FIELD_RADIUS * FIELD_RADIUS);
      const strength = f.kind === 'buoy' ? BUOY_STRENGTH : -REPULSOR_STRENGTH;
      const k = (strength * fade * fade) / ((d2 + 1) * Math.sqrt(d2));
      ax += dx * k;
      az += dz * k;
    }

    // Semi-implicit Euler.
    vx += ax * DT;
    vz += az * DT;
    const s2 = vx * vx + vz * vz;
    if (s2 > MAX_SPEED * MAX_SPEED) {
      const k = MAX_SPEED / Math.sqrt(s2);
      vx *= k;
      vz *= k;
    }

    // Nebulae: aerobraking drag while inside; one event per entry.
    for (const n of nebulae) {
      const inside = dist2(x, z, n.p) < NEBULA_RADIUS * NEBULA_RADIUS;
      if (inside) {
        vx *= NEBULA_DRAG;
        vz *= NEBULA_DRAG;
        if (!n.inside) events.push({ step, type: 'nebula', ref: n.p.id, x, z });
      }
      n.inside = inside;
    }

    const px = x;
    const pz = z;
    x += vx * DT;
    z += vz * DT;

    // Gates: crossing the line through the part, perpendicular to its facing, within its span.
    for (const gate of gates) {
      const { p, d } = gate;
      const s0 = (px - p.x) * d.x + (pz - p.z) * d.z;
      const s1 = (x - p.x) * d.x + (z - p.z) * d.z;
      if ((s0 < 0) === (s1 < 0) || step - gate.last < GATE_COOLDOWN_STEPS) continue;
      const t = s0 / (s0 - s1);
      const lateral = (px + (x - px) * t - p.x) * -d.z + (pz + (z - pz) * t - p.z) * d.x;
      if (p.kind === 'ring') {
        if (Math.abs(lateral) > RING_HALF_WIDTH) continue;
        const sp = Math.min(Math.sqrt(vx * vx + vz * vz) + RING_BOOST, MAX_SPEED);
        vx = d.x * sp;
        vz = d.z * sp;
      } else {
        if (Math.abs(lateral) > SAIL_HALF_LENGTH) continue;
        const vn = vx * d.x + vz * d.z;
        vx -= 2 * vn * d.x;
        vz -= 2 * vn * d.z;
        x = px;
        z = pz;
      }
      gate.last = step;
      events.push({ step, type: p.kind === 'ring' ? 'ring' : 'sail', ref: p.id, x, z });
    }

    // Community debris: elastic-ish bounce.
    for (const b of debris) {
      const dx = x - b.x;
      const dz = z - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= DEBRIS_RADIUS * DEBRIS_RADIUS || d2 < 1e-12) continue;
      const dist = Math.sqrt(d2);
      const nx = dx / dist;
      const nz = dz / dist;
      const vn = vx * nx + vz * nz;
      if (vn >= 0) continue;
      vx -= (1 + DEBRIS_RESTITUTION) * vn * nx;
      vz -= (1 + DEBRIS_RESTITUTION) * vn * nz;
      x = b.x + nx * DEBRIS_RADIUS;
      z = b.z + nz * DEBRIS_RADIUS;
      bounces++;
      events.push({ step, type: 'debris', ref: b.id, x, z });
    }

    // The rocket lifts off from the surface: only an outward-moving rocket in the first few steps
    // may overlap the planet. After that, the planet and the launch pad are solid.
    const r = Math.sqrt(x * x + z * z);
    const grace = step < LAUNCH_GRACE_STEPS;
    const hitPlanet = r < planetR + ROCKET_RADIUS && !(grace && x * vx + z * vz > 0);
    const hitPad = !grace && dist2(x, z, launch) < LAUNCH_PAD_RADIUS * LAUNCH_PAD_RADIUS;
    if (hitPlanet || hitPad || asteroids.some((a) => dist2(x, z, a) < a.radius * a.radius)) {
      end('crashed');
    } else if (dist2(x, z, station) < station.radius * station.radius) {
      end('delivered');
    } else if (r > bounds) {
      end('escaped');
    }

    if (outcome !== 'timeout' || step % every === 0 || step === maxSteps) path.push(x, z);
    if (outcome !== 'timeout') break;
  }
  if (outcome === 'timeout') end('timeout');

  return { outcome, steps: step, time: step * DT, path, events, bounces, end: { x, z } };
}

/** Short dotted-line preview shown while building. */
export const previewTrajectory = (level: Level, parts: readonly Part[], launchSpin = 0) =>
  simulate(level, parts, { maxTime: PREVIEW_SECONDS, sampleEvery: 3, launchSpin });

export function scoreRun(level: Level, parts: readonly Part[], result: SimResult): ScoreBreakdown {
  const cost = partsCost(parts);
  if (result.outcome !== 'delivered' || cost > level.budget) {
    return { base: 0, budgetSaved: 0, speed: 0, style: 0, total: 0, underPar: false };
  }
  const base = 500;
  const budgetSaved = (level.budget - cost) * 10;
  const speed = Math.max(0, Math.round((level.maxTime - result.time) * 20));
  const style = new Set(parts.map((p) => p.kind)).size * 25 + Math.min(result.bounces, MAX_SCORED_BOUNCES) * 40;
  const b = level.bonus;
  const bonusHit =
    !!b &&
    (b.maxParts === undefined || parts.length <= b.maxParts) &&
    (b.maxTime === undefined || result.time <= b.maxTime) &&
    (b.maxCost === undefined || cost <= b.maxCost);
  const bonus = bonusHit ? b!.points : 0;
  return {
    base,
    budgetSaved,
    speed,
    style,
    ...(bonus > 0 ? { bonus, bonusLabel: b!.label } : {}),
    total: base + budgetSaved + speed + style + bonus,
    underPar: cost <= level.par,
  };
}
