import { useState } from 'react';
import { BIOMES, biomeOf, generateLevel } from '../../shared/levelGen';
import { ROT_STEPS } from '../../shared/physics';
import { MAX_ASTEROIDS, TITLE_MAX, type Level, type PartKind, type UgcPublishResponse, type Vec2 } from '../../shared/types';
import { Icon, UI_GLYPH } from './icons';

const PART_CHIPS: { kind: PartKind; label: string }[] = [
  { kind: 'ring', label: 'Ion Gate' },
  { kind: 'buoy', label: 'Moonlet' },
  { kind: 'sail', label: 'Sail' },
  { kind: 'repulsor', label: 'Pulsar' },
  { kind: 'nebula', label: 'Brake' },
];

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Random asteroid spot that keeps clear of the planet, edge, launch, station, and other rocks. */
function randomAsteroid(level: Level): Level['asteroids'][number] | null {
  for (let i = 0; i < 80; i++) {
    const radius = 0.45 + Math.random() * 0.4;
    const r = level.planet.radius + 1.5 + Math.random() * (level.bounds - level.planet.radius - 3);
    const a = Math.random() * Math.PI * 2;
    const p = { x: Math.cos(a) * r, z: Math.sin(a) * r };
    if (dist(p, level.launch) < radius + 1.5 || dist(p, level.station) < radius + 1.5) continue;
    if (level.asteroids.some((o) => dist(o, p) < o.radius + radius + 0.6)) continue;
    return { ...p, radius };
  }
  return null;
}

interface Props {
  level: Level;
  verified: boolean;
  onLevel: (level: Level) => void;
  onPublish: (title: string) => Promise<UgcPublishResponse>;
  onOpen: (url: string) => void;
  onExit: () => void;
}

export function UgcEditor({ level, verified, onLevel, onPublish, onOpen, onExit }: Props) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; url?: string } | null>(null);
  const [open, setOpen] = useState(true);

  const edit = (next: Level) => {
    setMsg(null);
    onLevel(next);
  };

  const addAsteroid = () => {
    const a = randomAsteroid(level);
    if (a) edit({ ...level, asteroids: [...level.asteroids, a] });
    else setMsg({ ok: false, text: 'No free space for another asteroid.' });
  };

  const randomize = () => {
    try {
      const seed = (Math.random() * 2 ** 32) >>> 0;
      const fresh = generateLevel(seed, { dayKey: level.dayKey, dayNumber: 0, biome: biomeOf(level.biome) }).level;
      edit({ ...fresh, id: level.id, debris: [], par: 0 });
    } catch {
      setMsg({ ok: false, text: 'Could not find a layout. Try again.' });
    }
  };

  const publish = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await onPublish(title.trim());
      setMsg({
        ok: true,
        text: res.url ? 'Published! Your course is live.' : 'Course validated (local mode, nothing posted).',
        url: res.url || undefined,
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Publish failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className={`ugc panel ${open ? '' : 'collapsed'}`}>
      <div className="ugc-head">
        <button className="ugc-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="caret">
            <Icon size={14}>{open ? UI_GLYPH.chevronDown : UI_GLYPH.chevronRight}</Icon>
          </span>
          Course Builder
        </button>
        {verified ? <span className="badge ok">Verified</span> : <span className="badge warn">Not verified</span>}
        <button className="switch" onClick={onExit} aria-label="Exit builder" title="Exit builder">
          <Icon size={18}>{UI_GLYPH.close}</Icon>
        </button>
      </div>

      {open && (
        <div className="ugc-body">
          <p className="muted small">
            Drag the launch pad, station and asteroids. Place parts and launch to prove it is solvable.
          </p>

          <div className="chips">
            {BIOMES.map((b) => (
              <button
                key={b.id}
                className={`chip ${level.biome === b.id ? 'active' : ''}`}
                onClick={() => edit({ ...level, biome: b.id })}
                title={b.name}
              >
                {b.name.split(' ')[0]}
              </button>
            ))}
          </div>

          <div className="ugc-row">
            <span>Asteroids</span>
            <button
              className="btn btn-small"
              disabled={level.asteroids.length === 0}
              onClick={() => edit({ ...level, asteroids: level.asteroids.slice(0, -1) })}
            >
              -
            </button>
            <b>{level.asteroids.length}</b>
            <button className="btn btn-small" disabled={level.asteroids.length >= MAX_ASTEROIDS} onClick={addAsteroid}>
              +
            </button>
          </div>

          <div className="ugc-row">
            <span>Launch heading</span>
            <button
              className="btn btn-small"
              aria-label="Rotate heading -5°"
              onClick={() => edit({ ...level, launch: { ...level.launch, rot: (level.launch.rot + ROT_STEPS - 1) % ROT_STEPS } })}
            >
              -5
            </button>
            <b>{String((level.launch.rot * 360) / ROT_STEPS).padStart(3, '0')}°</b>
            <button
              className="btn btn-small"
              aria-label="Rotate heading +5°"
              onClick={() => edit({ ...level, launch: { ...level.launch, rot: (level.launch.rot + 1) % ROT_STEPS } })}
            >
              +5
            </button>
          </div>

          <div className="ugc-row">
            <span>Allowed parts</span>
          </div>
          <div className="chips">
            {PART_CHIPS.map(({ kind, label }) => {
              const banned = level.bannedParts ?? [];
              const off = banned.includes(kind);
              const toggle = () => {
                if (off) {
                  const next = banned.filter((k) => k !== kind);
                  edit({ ...level, bannedParts: next.length ? next : undefined });
                } else if (banned.length < PART_CHIPS.length - 1) {
                  edit({ ...level, bannedParts: [...banned, kind] });
                }
              };
              return (
                <button
                  key={kind}
                  className={`chip ${!off ? 'active' : ''}`}
                  onClick={toggle}
                  title={off ? `${label} blocked (tap to allow)` : `${label} allowed (tap to block)`}
                >
                  {off ? `${label} OFF` : label}
                </button>
              );
            })}
          </div>

          <button className="btn btn-wide" onClick={randomize}>
            Randomize layout
          </button>

          <input
            className="input"
            placeholder="Course title"
            maxLength={TITLE_MAX}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button className="btn btn-primary btn-wide" disabled={!verified || !title.trim() || busy || !!msg?.ok} onClick={publish}>
            {busy ? 'Publishing…' : msg?.ok ? 'Published' : 'Publish as Reddit Post'}
          </button>
          {!verified && <p className="muted small">Deliver the parcel once to unlock publishing.</p>}
          {msg && (
            <p className={msg.ok ? 'success' : 'error'}>
              {msg.text}{' '}
              {msg.url && (
                <button className="link" onClick={() => onOpen(msg.url!)}>
                  Open post
                </button>
              )}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
