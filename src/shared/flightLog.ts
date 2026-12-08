import type { AttemptRow, Level, Outcome, Part, PartKind, SimResult } from './types';

export const PRESET_EPITAPHS = [
  'Trust the math',
  'Tell NASA I tried',
  'Gravity is a social construct',
  'Hold my coffee',
  'Calculated risk',
  'Skill issue',
] as const;

const PART_LABELS: Record<PartKind, string> = {
  ring: 'Ion Gate',
  buoy: 'Moonlet',
  sail: 'Solar Sail',
  repulsor: 'Pulsar',
  nebula: 'Aerobrake',
};

/** Closest distance from a simulated flight path to the station docking collar (in km). */
export function closestApproachKm(level: Level, path: readonly number[]): number {
  const st = level.station;
  let minD = Infinity;
  for (let i = 0; i < path.length; i += 2) {
    const d = Math.hypot(path[i]! - st.x, path[i + 1]! - st.z);
    if (d < minD) minD = d;
  }
  return Math.max(0, (minD - st.radius) * 1.2);
}

/** Builds a compact, spoiler-safe attempt telemetry row from a deterministic SimResult. */
export function buildAttemptRow(level: Level, result: SimResult): AttemptRow {
  const km = Number(closestApproachKm(level, result.path).toFixed(1));
  if (result.outcome === 'delivered') {
    return { squares: 5, outcome: 'delivered', bounced: result.bounces > 0, km: 0, time: Number(result.time.toFixed(2)) };
  }
  const startDist = Math.max(1, Math.hypot(level.launch.x - level.station.x, level.launch.z - level.station.z) - level.station.radius);
  const ratio = Math.max(0, Math.min(0.92, 1 - km / (startDist * 1.2)));
  const squares = Math.max(1, Math.min(4, Math.round(ratio * 5)));
  return { squares, outcome: result.outcome, bounced: result.bounces > 0, km, time: Number(result.time.toFixed(2)) };
}

/** Formats one Flight Log progress row using clean Apollo ASCII bars (zero emojis). */
export function formatAttemptRow(a: AttemptRow): string {
  const bar = `[${'#'.repeat(a.squares)}${'-'.repeat(5 - a.squares)}]`;
  const bounce = a.bounced ? ' BOUNCE ·' : '';
  if (a.outcome === 'delivered') return `${bar}${bounce} DOCKED (${a.time.toFixed(2)}s)`;
  const tag: Record<Exclude<Outcome, 'delivered'>, string> = {
    crashed: 'CRASH',
    escaped: 'ESCAPED',
    timeout: 'TIMEOUT',
  };
  return `${bar}${bounce} ${tag[a.outcome]} (${a.km.toFixed(1)} km short)`;
}

/** Auto-generated cause of death for crashed/escaped runs. */
export function autoCauseOfDeath(level: Level, parts: readonly Part[], result: SimResult): string {
  const km = closestApproachKm(level, result.path);
  if (parts.length === 0) return 'Tried the $0 unassisted launch';
  if (km < 0.9) return `Missed the dock by ${km.toFixed(1)} km`;
  if (result.outcome === 'escaped') return 'Lost to deep space';
  if (result.outcome === 'timeout') return `Ran out of time (${km.toFixed(1)} km short)`;
  return `Crashed ${km.toFixed(1)} km from dock`;
}

/** Formats the complete spoiler-safe Flight Log card shared to comments and clipboard. */
export function formatFlightLog(opts: {
  header: string;
  attempts: readonly AttemptRow[];
  score: number;
  cost: number;
  par: number;
  time: number;
  kinds: Partial<Record<PartKind, number>>;
  bonus?: number;
  bonusLabel?: string;
  assistedBy?: readonly string[];
}): string {
  const medal = opts.cost <= opts.par ? 'Gold' : opts.cost <= opts.par + 20 ? 'Silver' : 'Bronze';
  const partsText = Object.entries(opts.kinds)
    .map(([k, n]) => `${n}x ${PART_LABELS[k as PartKind] ?? k}`)
    .join(', ');
  const rows = opts.attempts.slice(-5).map(formatAttemptRow);
  const lines = [
    `**${opts.header}**`,
    ...(rows.length ? ['```', ...rows, '```'] : []),
    `Score: **${opts.score}** (${medal}) | Budget: $${opts.cost}M / Par $${opts.par}M USD | Time: ${opts.time.toFixed(2)}s`,
    `Parts: ${partsText || 'None'}`,
    ...(opts.bonus && opts.bonus > 0 && opts.bonusLabel ? [`Daily Bonus: ${opts.bonusLabel} (+${opts.bonus})`] : []),
    ...(opts.assistedBy && opts.assistedBy.length > 0 ? [`Ricochet assist: ${opts.assistedBy.slice(0, 2).join(', ')}`] : []),
  ];
  return lines.join('\n\n');
}
