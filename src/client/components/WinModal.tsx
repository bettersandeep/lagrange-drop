import { useState } from 'react';
import { formatAttemptRow, formatFlightLog } from '../../shared/flightLog';
import { biomeOf } from '../../shared/levelGen';
import type { AttemptRow, CommentResponse, LeaderboardEntry, Level, PartKind, ScoreBreakdown, ScoreResponse } from '../../shared/types';

export function LeaderboardTable({ rows, me }: { rows: LeaderboardEntry[]; me: string | null }) {
  if (rows.length === 0) return <p className="muted">No deliveries yet. Be the first!</p>;
  return (
    <table className="board">
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.username} className={r.username === me ? 'me' : undefined}>
            <td className={`rank r${i + 1}`}>{i + 1}</td>
            <td className="who">u/{r.username}</td>
            <td className="pts">{r.score}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const medalOf = (cost: number, par: number) =>
  cost <= par ? { name: 'Gold', cls: 'gold' } : cost <= par + 20 ? { name: 'Silver', cls: 'silver' } : { name: 'Bronze', cls: 'bronze' };

interface Props {
  level: Level;
  cost: number;
  time: number;
  /** Local estimate until the server's authoritative breakdown arrives. */
  breakdown: ScoreBreakdown;
  /** Community wrecks or historic probes bounced off during this run. */
  bouncedWrecks?: string[];
  attempts?: AttemptRow[];
  kinds?: Partial<Record<PartKind, number>>;
  response: ScoreResponse | null;
  error: string | null;
  leaderboard: LeaderboardEntry[];
  username: string | null;
  isUgc: boolean;
  onComment: () => Promise<CommentResponse>;
  onAgain: () => void;
  onBuild: () => void;
}

export function WinModal(p: Props) {
  const [comment, setComment] = useState<{ busy: boolean; res: CommentResponse | null }>({ busy: false, res: null });
  const [copied, setCopied] = useState(false);
  const b = p.response?.breakdown ?? p.breakdown;
  const medal = medalOf(p.cost, p.level.par);
  const pending = !p.response && !p.error;

  const share = async () => {
    setComment({ busy: true, res: null });
    setComment({ busy: false, res: await p.onComment() });
  };

  const copyLog = async () => {
    const header = p.isUgc
      ? `Lagrange Drop · Custom Orbit`
      : `Lagrange Drop - Day #${p.level.dayNumber} · ${biomeOf(p.level.biome).name}`;
    const text = formatFlightLog({
      header,
      attempts: p.attempts ?? [],
      score: b.total,
      cost: p.cost,
      par: p.level.par,
      time: p.time,
      kinds: p.kinds ?? {},
      bonus: b.bonus,
      bonusLabel: b.bonusLabel,
      assistedBy: p.bouncedWrecks,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in sandboxed iframe.
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal panel win" role="dialog" aria-label="Delivery complete">
        <div className="win-head">
          <div className="win-kicker">Delivered</div>
          <div className="win-score">{b.total.toLocaleString()}</div>
          {p.response && (
            <div className="muted">
              Rank #{p.response.rank} · best {p.response.best} · {p.response.streak} day streak
            </div>
          )}
          {pending && <div className="muted">Verifying with Reddit…</div>}
          {p.error && <div className="error">{p.error}</div>}
        </div>

        <div className="stat-grid">
          <div className={`stat medal ${medal.cls}`}>
            <b>{medal.name}</b>
            <span>
              ${p.cost}M / par ${p.level.par}M USD
            </span>
          </div>
          <div className="stat">
            <b>${p.level.budget - p.cost}M USD</b>
            <span>budget saved</span>
          </div>
          <div className="stat">
            <b>{p.time.toFixed(2)}s</b>
            <span>flight time</span>
          </div>
          <div className="stat">
            <b>{p.response?.flair ?? '…'}</b>
            <span>your flair</span>
          </div>
        </div>

        <div className="breakdown muted">
          base {b.base} + saved {b.budgetSaved} + speed {b.speed} + style {b.style}
          {b.bonus ? ` + bonus ${b.bonus}` : ''}
        </div>
        {(p.response?.parBreaker || (!p.isUgc && p.level.par > 0 && p.cost < p.level.par)) && (
          <div className="badge ok" style={{ alignSelf: 'center', marginTop: 4 }}>
            PAR BREAKER · Beat today&apos;s ${p.level.par}M par!
          </div>
        )}
        {b.bonus && b.bonusLabel && (
          <div className="badge ok" style={{ alignSelf: 'center', marginTop: 4 }}>
            +{b.bonus} Daily Bonus · {b.bonusLabel}
          </div>
        )}
        {p.bouncedWrecks && p.bouncedWrecks.length > 0 && (
          <div className="badge warn" style={{ alignSelf: 'center', marginTop: 4 }}>
            Ricocheted off {p.bouncedWrecks.slice(0, 2).join(', ')} (+{Math.min(p.bouncedWrecks.length, 2) * 40} style)
          </div>
        )}

        {p.attempts && p.attempts.length > 0 && (
          <pre
            className="panel"
            style={{
              margin: '6px 0 2px',
              padding: '8px 10px',
              fontSize: 11,
              lineHeight: 1.5,
              fontFamily: 'var(--mono)',
              color: 'var(--ink)',
              background: 'var(--well)',
              overflowX: 'auto',
            }}
          >
            {p.attempts.slice(-5).map(formatAttemptRow).join('\n')}
          </pre>
        )}

        <h3>{p.isUgc ? 'Course Leaderboard' : 'Daily Leaderboard'}</h3>
        <div className="board-wrap">
          <LeaderboardTable rows={p.response?.leaderboard ?? p.leaderboard} me={p.username} />
        </div>

        <div className="row">
          <button
            className="btn btn-primary"
            style={{ flex: 2 }}
            onClick={share}
            disabled={!p.response || comment.busy || comment.res?.ok === true}
          >
            {comment.res?.ok ? 'Posted to comments' : comment.busy ? 'Posting…' : 'Post Flight Log'}
          </button>
          <button className="btn" style={{ flex: 1 }} onClick={copyLog}>
            {copied ? 'Copied' : 'Copy Log'}
          </button>
        </div>
        {comment.res && <div className={comment.res.ok ? 'success' : 'error'}>{comment.res.status}</div>}

        <div className="row">
          <button className="btn" onClick={p.onAgain}>
            Play Again
          </button>
          <button className="btn" onClick={p.onBuild}>
            Build a Course
          </button>
        </div>
      </div>
    </div>
  );
}
