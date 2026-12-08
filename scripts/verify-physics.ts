// Generates 30 consecutive daily levels and checks determinism, solvability, and numeric sanity.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateDailyLevel } from '../src/shared/levelGen';
import { LAUNCH_ALTITUDE, dir, previewTrajectory, scoreRun, simulate } from '../src/shared/physics';
import { dayKeyOf, int, mulberry32, range } from '../src/shared/prng';
import type { Part, PartKind, SimResult } from '../src/shared/types';

const DAYS = 30;
const FUZZ_PER_DAY = 25;
const KINDS: PartKind[] = ['ring', 'buoy', 'sail', 'repulsor', 'nebula'];

const finite = (r: SimResult) =>
  r.path.every(Number.isFinite) && Number.isFinite(r.end.x) && Number.isFinite(r.end.z);

const digest = createHash('sha256');
const rows: string[] = [];
const start = Date.parse('2026-12-08');

for (let d = 0; d < DAYS; d++) {
  const dayKey = dayKeyOf(new Date(start + d * 86_400_000));
  const a = generateDailyLevel(dayKey);
  const b = generateDailyLevel(dayKey);
  assert.deepEqual(a, b, `${dayKey}: generator not deterministic`);

  const { level, reference } = a;
  assert.equal(level.debris.length, 12, `${dayKey}: expected 12 starter debris`);
  assert.ok(level.debris.every((s) => s.variant !== undefined && /^#[0-9a-f]{6}$/.test(s.accent ?? '')), `${dayKey}: debris livery`);

  // Launch sits on the surface, heading prograde (counter-clockwise) and outward.
  const { x: lx, z: lz } = level.launch;
  const lv = dir(level.launch.rot);
  assert.ok(Math.abs(Math.hypot(lx, lz) - level.planet.radius - LAUNCH_ALTITUDE) < 1e-9, `${dayKey}: launch off surface`);
  assert.ok(lx * lv.z - lz * lv.x > 0 && lx * lv.x + lz * lv.z > 0, `${dayKey}: launch not prograde+outward`);
  // A launch straight down must crash at once, never ghost through the planet.
  const down = simulate({ ...level, launch: { ...level.launch, rot: (level.launch.rot + 12) % 24 } }, []);
  assert.ok(down.outcome === 'crashed' && down.steps < 18, `${dayKey}: inward launch did not crash`);

  const ref = simulate(level, reference);
  assert.equal(ref.outcome, 'delivered', `${dayKey}: reference solution failed`);
  assert.ok(finite(ref), `${dayKey}: NaN in reference run`);
  assert.deepEqual(ref, simulate(level, reference), `${dayKey}: simulation not deterministic`);
  assert.notEqual(simulate(level, []).outcome, 'delivered', `${dayKey}: solvable with no parts`);
  assert.ok(finite(previewTrajectory(level, reference)), `${dayKey}: NaN in preview`);
  const score = scoreRun(level, reference, ref);
  assert.ok(score.total > 0 && score.underPar, `${dayKey}: bad reference score`);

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
      rot: int(rng, 24),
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
      `#${level.dayNumber}`.padEnd(4),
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

console.log(rows.join('\n'));
console.log(`\nOK: ${DAYS} days, ${DAYS * FUZZ_PER_DAY} fuzz runs, digest ${digest.digest('hex').slice(0, 16)}`);
