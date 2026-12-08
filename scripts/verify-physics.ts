// Generates 30 consecutive daily levels and checks determinism, solvability, and numeric sanity.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EXPLOIT_SPINS, WEEK, generateDailyLevel, unassistedSafe, weekdayOf } from '../src/shared/levelGen';
import { isDeepStrictEqual as deepEq } from 'node:util';
import {
  ASCENT_STEPS,
  LAUNCH_ALTITUDE,
  PREVIEW_SECONDS,
  dir,
  normalizeSpin,
  planetSoi,
  previewTrajectory,
  sanitizeDebrisPos,
  scoreRun,
  simulate,
  spinXZ,
  validateBuild,
} from '../src/shared/physics';
import { dayKeyOf, int, mulberry32, range } from '../src/shared/prng';
import type { Part, PartKind, SimResult } from '../src/shared/types';

const DAYS = 30;
const FUZZ_PER_DAY = 25;
const KINDS: PartKind[] = ['ring', 'buoy', 'sail', 'repulsor', 'nebula'];

const finite = (r: SimResult) =>
  r.path.every(Number.isFinite) && Number.isFinite(r.end.x) && Number.isFinite(r.end.z);

// Engine-independent sin/cos inside spinXZ must match Math.sin/cos, and normalizeSpin must stay in [0, 2*PI).
for (let t = -20; t <= 20; t += 0.001) {
  const p = spinXZ({ x: 1, z: 0 }, t);
  assert.ok(Math.abs(p.x - Math.cos(t)) < 1e-14 && Math.abs(p.z + Math.sin(t)) < 1e-14, `spinXZ wrong at ${t}`);
  const n = normalizeSpin(t);
  assert.ok(n >= 0 && n < 2 * Math.PI && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-9, `normalizeSpin(${t}) = ${n}`);
}

assert.equal(PREVIEW_SECONDS, 3.0);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const seenThemes = new Set<string>();

const digest = createHash('sha256');
const rows: string[] = [];
const start = Date.parse('2026-12-08');

for (let d = 0; d < DAYS; d++) {
  const dayKey = dayKeyOf(new Date(start + d * 86_400_000));
  const a = generateDailyLevel(dayKey);
  const b = generateDailyLevel(dayKey);
  assert.deepEqual(a, b, `${dayKey}: generator not deterministic`);

  const { level, reference } = a;
  // Weekly curve: the UTC weekday picks the theme, budget, asteroid count, and banned parts.
  const plan = WEEK[weekdayOf(dayKey)]!;
  const banned = level.bannedParts ?? [];
  assert.equal(new Date(`${dayKey}T12:00:00Z`).getUTCDay(), weekdayOf(dayKey), `${dayKey}: weekday`);
  assert.deepEqual(level.theme, plan.theme, `${dayKey}: theme`);
  assert.deepEqual(banned, plan.bannedParts, `${dayKey}: bannedParts`);
  assert.equal(level.budget, plan.budget, `${dayKey}: budget`);
  assert.ok(level.asteroids.length >= plan.asteroids[0] && level.asteroids.length <= plan.asteroids[1], `${dayKey}: asteroid count`);
  assert.ok(reference.every((p) => !banned.includes(p.kind)), `${dayKey}: reference uses a banned part`);
  assert.ok(level.par <= level.budget, `${dayKey}: par over budget`);
  if (plan.theme.id === 'tight-budget') assert.ok(level.par >= 40 && level.par <= 65, `${dayKey}: Sunday par ${level.par}`);
  if (plan.theme.id === 'open-orbit') assert.equal(reference.length, 1, `${dayKey}: Monday par is not 1 part`);
  seenThemes.add(plan.theme.id);
  // Every reference part is needed: dropping any one of them fails to deliver.
  for (let j = 0; j < reference.length; j++) {
    const fewer = reference.filter((_, k) => k !== j);
    assert.notEqual(simulate(level, fewer).outcome, 'delivered', `${dayKey}: reference part ${reference[j]!.kind} not needed`);
  }
  assert.ok(unassistedSafe(level), `${dayKey}: unassistedSafe failed`);

  // Starter wrecks are historic space probes (clearly distinct from real Redditors).
  assert.ok(
    level.debris.every((s) => s.isStarter === true && s.user.length > 0 && !s.user.startsWith('u/')),
    `${dayKey}: starter debris names`,
  );
  assert.equal(level.debris.length, 12, `${dayKey}: expected 12 starter debris`);
  assert.ok(level.debris.every((s) => s.variant !== undefined && /^#[0-9a-f]{6}$/.test(s.accent ?? '')), `${dayKey}: debris livery`);
  // Starter debris is already safe; wrecks at the core, on the surface, in a rock, or past the bounds get moved to a safe spot.
  const safe = (x: number, z: number) => {
    const p = sanitizeDebrisPos(level, x, z);
    return (
      p !== null &&
      Math.hypot(p.x, p.z) >= level.planet.radius * 1.9 + 1.4 &&
      Math.hypot(p.x, p.z) <= level.bounds - 1.2 + 1e-9 &&
      level.asteroids.every((r) => Math.hypot(p.x - r.x, p.z - r.z) >= r.radius + 1.15) &&
      Math.hypot(p.x - level.station.x, p.z - level.station.z) >= level.station.radius + 1.35
    );
  };
  assert.ok(level.debris.every((d) => deepEq(sanitizeDebrisPos(level, d.x, d.z), { x: d.x, z: d.z })), `${dayKey}: unsafe starter debris`);
  const rock = level.asteroids[0]!;
  for (const [x, z] of [[0, 0], [level.launch.x, level.launch.z], [rock.x, rock.z], [level.bounds + 1, 0]] as const) {
    assert.ok(safe(x, z), `${dayKey}: sanitizeDebrisPos(${x}, ${z}) not safe`);
  }

  // Launch sits on the surface, heading prograde (counter-clockwise) and outward.
  const { x: lx, z: lz } = level.launch;
  const lv = dir(level.launch.rot);
  assert.ok(Math.abs(Math.hypot(lx, lz) - level.planet.radius - LAUNCH_ALTITUDE) < 1e-9, `${dayKey}: launch off surface`);
  assert.ok(lx * lv.z - lz * lv.x > 0 && lx * lv.x + lz * lv.z > 0, `${dayKey}: launch not prograde+outward`);
  // Gravity turn: the first step climbs straight up (radially), and the path pitches over onto the
  // launch heading by the end of the ascent burn.
  const climb = simulate(level, [], { maxTime: (ASCENT_STEPS + 1) / 120 });
  const [x0, z0, x1, z1] = climb.path;
  const up = ((x1! - x0!) * lx + (z1! - z0!) * lz) / (Math.hypot(x1! - x0!, z1! - z0!) * Math.hypot(lx, lz));
  assert.ok(up > 0.9999, `${dayKey}: lift-off not vertical (cos ${up})`);
  const n = climb.path.length;
  const hx = climb.path[n - 2]! - climb.path[n - 4]!;
  const hz = climb.path[n - 1]! - climb.path[n - 3]!;
  assert.ok((hx * lv.x + hz * lv.z) / Math.hypot(hx, hz) > 0.99, `${dayKey}: ascent did not pitch onto the heading`);
  // A heading straight down lifts off, pitches back, and must crash, never ghost through the planet.
  const down = simulate({ ...level, launch: { ...level.launch, rot: (level.launch.rot + 36) % 72 } }, []);
  assert.ok(down.outcome === 'crashed', `${dayKey}: inward launch did not crash`);
  for (let i = 0; 2 * i < down.path.length; i++) {
    assert.ok(Math.hypot(down.path[2 * i]!, down.path[2 * i + 1]!) >= level.planet.radius, `${dayKey}: inward launch inside the planet`);
  }

  const ref = simulate(level, reference);
  assert.equal(ref.outcome, 'delivered', `${dayKey}: reference solution failed`);
  assert.ok(finite(ref), `${dayKey}: NaN in reference run`);
  assert.deepEqual(ref, simulate(level, reference), `${dayKey}: simulation not deterministic`);
  assert.notEqual(simulate(level, []).outcome, 'delivered', `${dayKey}: solvable with no parts`);
  // 0-credit exploit: no planet spin (every 15 degrees) may deliver an empty build.
  const exploits = EXPLOIT_SPINS.filter((launchSpin) => simulate(level, [], { launchSpin }).outcome === 'delivered');
  assert.equal(EXPLOIT_SPINS.length, 24);
  assert.equal(exploits.length, 0, `${dayKey}: ${exploits.length}/24 spins deliver with no parts`);
  const stationR = Math.hypot(level.station.x, level.station.z);
  assert.ok(stationR >= 10.5 && stationR <= 13.5, `${dayKey}: station not in high orbit (r ${stationR.toFixed(2)})`);
  assert.ok(finite(previewTrajectory(level, reference)), `${dayKey}: NaN in preview`);
  // Planet spin: 0 is the unspun level; a spun launch starts on the rotated pad (Three.js +Y rotation).
  assert.deepEqual(simulate(level, reference, { launchSpin: 0 }), ref, `${dayKey}: launchSpin 0 changed the run`);
  const theta = normalizeSpin(level.seed);
  const spun = simulate(level, [], { launchSpin: theta, maxTime: 0 });
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  assert.ok(Math.hypot(spun.path[0]! - (lx * c + lz * s), spun.path[1]! - (-lx * s + lz * c)) < 1e-12, `${dayKey}: spun launch pad`);
  const score = scoreRun(level, reference, ref);
  assert.ok(score.total > 0 && score.underPar, `${dayKey}: bad reference score`);
  // Bounce farming: style counts at most 2 debris bounces.
  const style = (bounces: number) => scoreRun(level, reference, { ...ref, bounces }).style;
  assert.ok(style(1) < style(2) && style(2) === style(3) && style(2) === style(50), `${dayKey}: bounce bonus not capped`);

  // Server build validation: a clear spot passes; the station, overlaps, and duplicate ids do not.
  const clearR = level.planet.radius + 0.8; // exactly on the editor's drag clamp
  const allowed = KINDS.find((k) => !level.bannedParts?.includes(k))!;
  const clear: Part = { id: 'a', kind: allowed, x: level.launch.x * (clearR / Math.hypot(level.launch.x, level.launch.z)), z: level.launch.z * (clearR / Math.hypot(level.launch.x, level.launch.z)), rot: 0 };
  assert.equal(validateBuild(level, [clear]), null, `${dayKey}: clamped part failed validateBuild`);
  assert.ok(validateBuild(level, [{ ...clear, x: level.station.x, z: level.station.z }]), `${dayKey}: part on the station passed`);
  assert.ok(validateBuild(level, [clear, { ...clear, id: 'b' }]), `${dayKey}: overlapping parts passed`);
  assert.ok(validateBuild(level, [clear, { ...clear, x: -clear.x, z: -clear.z }]), `${dayKey}: duplicate part ids passed`);

  // SOI cutoff: a rocket starting outside Earth's SOI feels no planet gravity, flies a straight line, and escapes.
  const soi = planetSoi(level.planet);
  const deep = simulate(
    { ...level, anomaly: undefined, asteroids: [], debris: [], station: { x: 1e6, z: 1e6, radius: 0.9 }, launch: { x: soi + 0.5, z: 0, rot: 6, speed: 10 } },
    [],
  );
  assert.ok(deep.steps > 2 * ASCENT_STEPS, `${dayKey}: SOI run too short`);
  assert.equal(deep.outcome, 'escaped', `${dayKey}: rocket outside SOI did not escape`);
  const dx0 = deep.path[2 * ASCENT_STEPS]! - deep.path[2 * ASCENT_STEPS - 2]!;
  const dz0 = deep.path[2 * ASCENT_STEPS + 1]! - deep.path[2 * ASCENT_STEPS - 1]!;
  for (let k = ASCENT_STEPS + 1; 2 * k + 1 < deep.path.length; k++) {
    const dx = deep.path[2 * k]! - deep.path[2 * k - 2]!;
    const dz = deep.path[2 * k + 1]! - deep.path[2 * k - 1]!;
    assert.ok(Math.abs(dx - dx0) < 1e-9 && Math.abs(dz - dz0) < 1e-9, `${dayKey}: Earth gravity outside SOI (step ${k})`);
  }

  // A nebula on the free path fires one entry event and slows the rocket.
  const free = simulate(level, []);
  const neb: Part = { id: 'n', kind: 'nebula', x: free.path[60]!, z: free.path[61]!, rot: 0 };
  const braked = simulate(level, [neb], { maxTime: 0.5 });
  assert.equal(braked.events.filter((e) => e.type === 'nebula').length, 1, `${dayKey}: nebula entry event`);
  const spd = (r: SimResult) => Math.hypot(r.path.at(-2)! - r.path.at(-4)!, r.path.at(-1)! - r.path.at(-3)!);
  assert.ok(spd(braked) < spd(simulate(level, [], { maxTime: 0.5 })), `${dayKey}: nebula did not brake`);

  // Random builds, including parts dropped right on the planet, launch, and colliders.
  const rng = mulberry32(level.seed);
  const outcomes: Record<string, number> = {};
  for (let f = 0; f < FUZZ_PER_DAY; f++) {
    const parts: Part[] = Array.from({ length: 1 + int(rng, 4) }, (_, i) => ({
      id: `p${i}`,
      kind: KINDS[int(rng, KINDS.length)]!,
      x: f === 0 ? 0 : f === 1 ? level.launch.x : range(rng, -level.bounds, level.bounds),
      z: f === 0 ? 0 : f === 1 ? level.launch.z : range(rng, -level.bounds, level.bounds),
      rot: int(rng, 72),
    }));
    const r = simulate(level, parts);
    assert.ok(finite(r), `${dayKey}: NaN in fuzz run ${f}`);
    assert.deepEqual(r, simulate(level, parts), `${dayKey}: fuzz run ${f} not deterministic`);
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  }

  digest.update(JSON.stringify({ level, reference, ref }));
  rows.push(
    [
      dayKey,
      WEEKDAYS[weekdayOf(dayKey)],
      `#${level.dayNumber}`.padEnd(4),
      `${level.theme!.difficulty} - ${level.theme!.label}`.padEnd(32),
      `$${level.budget}M`.padEnd(5),
      `banned ${banned.join(',') || '-'}`.padEnd(15),
      `rocks ${level.asteroids.length}`,
      level.biome.padEnd(7),
      `try ${a.attempts}`.padEnd(7),
      `par ${level.par}`.padEnd(6),
      `ref ${reference.map((p) => p.kind).join('+')}`.padEnd(18),
      `${ref.time.toFixed(2)}s`.padEnd(7),
      `score ${score.total}`.padEnd(10),
      `fuzz ${JSON.stringify(outcomes)}`,
    ].join('  '),
  );
}

assert.equal(seenThemes.size, 7, 'not every weekday theme was generated');
console.log(rows.join('\n'));
console.log(`\nOK: ${DAYS} days, ${DAYS * FUZZ_PER_DAY} fuzz runs, digest ${digest.digest('hex').slice(0, 16)}`);
