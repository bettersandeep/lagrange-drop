// Generates 30 consecutive daily levels and checks determinism, solvability, and numeric sanity.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateDailyLevel } from '../src/shared/levelGen';
import { previewTrajectory, scoreRun, simulate } from '../src/shared/physics';
import { dayKeyOf, int, mulberry32, range } from '../src/shared/prng';
import type { Part, PartKind, SimResult } from '../src/shared/types';

const DAYS = 30;
const FUZZ_PER_DAY = 25;
const KINDS: PartKind[] = ['ring', 'buoy', 'sail', 'repulsor'];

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

  const ref = simulate(level, reference);
  assert.equal(ref.outcome, 'delivered', `${dayKey}: reference solution failed`);
  assert.ok(finite(ref), `${dayKey}: NaN in reference run`);
  assert.deepEqual(ref, simulate(level, reference), `${dayKey}: simulation not deterministic`);
  assert.notEqual(simulate(level, []).outcome, 'delivered', `${dayKey}: solvable with no parts`);
  assert.ok(finite(previewTrajectory(level, reference)), `${dayKey}: NaN in preview`);
  const score = scoreRun(level, reference, ref);
  assert.ok(score.total > 0 && score.underPar, `${dayKey}: bad reference score`);

  // Random builds, including parts dropped right on the planet, launch, and colliders.
  const rng = mulberry32(level.seed);
  const outcomes: Record<string, number> = {};
  for (let f = 0; f < FUZZ_PER_DAY; f++) {
    const parts: Part[] = Array.from({ length: 1 + int(rng, 4) }, (_, i) => ({
      id: `p${i}`,
      kind: KINDS[int(rng, 4)]!,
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
