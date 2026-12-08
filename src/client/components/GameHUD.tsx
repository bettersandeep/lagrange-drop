import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { biomeOf } from '../../shared/levelGen';
import { partsCost } from '../../shared/physics';
import { PART_COSTS, type Level, type Part, type PartKind } from '../../shared/types';
import type { DebrisHover } from '../scene/OrbitalScene';
import { Icon, PART_GLYPH, UI_GLYPH } from './icons';

export type Phase = 'build' | 'flying' | 'ended';

export const PART_INFO: Record<PartKind, { name: string; short: string; tip: string; aim: boolean; cue: string }> = {
  ring: { name: 'Ion Gate', short: 'Ion Gate', tip: 'Ion accelerator that redirects and speeds up the rocket', aim: true, cue: '' },
  buoy: { name: 'Moonlet', short: 'Moonlet', tip: 'Captured micro-moon whose gravity pulls the rocket', aim: false, cue: 'Drag to move · Gravity pulls rocket' },
  sail: { name: 'Solar Sail', short: 'Sail', tip: 'Gold reflective foil that bounces the rocket like a mirror', aim: true, cue: '' },
  repulsor: { name: 'Pulsar', short: 'Pulsar', tip: 'Radiation pressure pushes the rocket away', aim: false, cue: 'Drag to move · Radiation pushes rocket' },
  nebula: { name: 'Aerobrake', short: 'Brake', tip: 'Dust cloud that slows the rocket while it passes through', aim: false, cue: 'Drag to move · Dust slows rocket' },
};
const KINDS = Object.keys(PART_INFO) as PartKind[];
const STEP_DEG = 15;
/** Pan values this close to zero snap to center, like a detent. */
const PAN_DETENT = 0.05;

const TIPS = [
  'Asteroids pull with their own gravity. Skim close to slingshot around them.',
  'Select an Ion Gate or Solar Sail, then drag its amber knob or press Q / E to aim.',
  'Tap or hover floating wreckage to see who crashed there.',
  'You can bounce off Community Debris to bend your path and save budget.',
  'Deliver under the Par budget for a Gold medal and a higher leaderboard score.',
  'Moonlets curve trajectories gently. Pair one with a Solar Sail for tight turns.',
  "Outside the planet's dashed blue gravity ring, your rocket glides straight through deep space.",
  "Pulsars push craft outward. Place one to stay clear of a planet's pull.",
  'Aerobrakes bleed off speed. Put one before the station to slow a fast approach.',
  'Drag empty space to tilt the camera and inspect the 3D orbital plane.',
  'Press Space anytime to launch your rocket or reset back to build mode.',
  'Use the wrench switch in the top rail to design and publish your own course.',
];
const TIP_MS = 16000;
const TIPS_KEY = 'oa_tips_v1';
const tipsHidden = () => {
  try {
    return localStorage.getItem(TIPS_KEY) === '0';
  } catch {
    return false;
  }
};

const pad3 = (n: number) => String(n).padStart(3, '0');

interface Props {
  level: Level;
  /** Flight code shown on the badge, e.g. `LD-07`. */
  title: string;
  parts: Part[];
  selected: Part | null;
  tool: PartKind | null;
  phase: Phase;
  status: string | null;
  muted: boolean;
  music: boolean;
  showDebris: boolean;
  hover: DebrisHover | null;
  showHint: boolean;
  ugc: boolean;
  pan: number;
  telemetryRef: RefObject<HTMLSpanElement | null>;
  onPan: (v: number) => void;
  /** Multiplies camera distance: < 1 zooms in. */
  onZoom: (factor: number) => void;
  onTool: (kind: PartKind | null) => void;
  onRotate: (steps: number) => void;
  onAngle: (deg: number) => void;
  onDelete: () => void;
  onLaunch: () => void;
  onReset: () => void;
  onMute: () => void;
  onMusic: () => void;
  onToggleDebris: () => void;
  onBuilder: () => void;
  onBoard: () => void;
  onHelp: () => void;
}

function Switch(p: { label: string; title: string; on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`switch ${p.on ? 'on' : ''}`} onClick={p.onClick} aria-label={p.label} aria-pressed={p.on} title={p.title}>
      <Icon size={16}>{p.children}</Icon>
    </button>
  );
}

function Tip({ index, onNext, onHide }: { index: number; onNext: () => void; onHide: () => void }) {
  useEffect(() => {
    const t = setTimeout(onNext, TIP_MS);
    return () => clearTimeout(t);
  }, [index]);
  return (
    <div className="tip panel">
      <button className="tip-body" onClick={onNext} title="Next tip">
        <span className="tip-tag">TIP</span>
        <span key={index} className="tip-text" style={{ animationDuration: `${TIP_MS}ms` }}>
          {TIPS[index % TIPS.length]}
        </span>
      </button>
      <button className="tip-close" onClick={onHide} aria-label="Hide tips" title="Hide tips">
        <Icon size={14}>{UI_GLYPH.close}</Icon>
      </button>
    </div>
  );
}

function Inspector({ part, onRotate, onAngle, onDelete }: { part: Part; onRotate: Props['onRotate']; onAngle: Props['onAngle']; onDelete: () => void }) {
  const info = PART_INFO[part.kind];
  const deg = part.rot * STEP_DEG;
  return (
    <div className="inspector panel" role="group" aria-label={`${info.name} settings`}>
      <span className="insp-name">
        <Icon size={18}>{PART_GLYPH[part.kind]}</Icon>
        <span>{info.name}</span>
      </span>
      {info.aim ? (
        <>
          <span className="insp-deg" aria-live="polite">
            {pad3(deg)}°
          </span>
          <button className="btn btn-small" onClick={() => onRotate(-1)} title="Rotate -15° (Q / Left)">
            -15
          </button>
          <input
            className="range"
            type="range"
            min={0}
            max={360 - STEP_DEG}
            step={STEP_DEG}
            value={deg}
            onChange={(e) => onAngle(Number(e.target.value))}
            aria-label="Aim angle"
          />
          <button className="btn btn-small" onClick={() => onRotate(1)} title="Rotate +15° (E / Right)">
            +15
          </button>
        </>
      ) : (
        <span className="insp-cue">{info.cue}</span>
      )}
      <button className="switch switch-danger" onClick={onDelete} aria-label="Delete part" title="Delete (Backspace)">
        <Icon size={16}>{UI_GLYPH.trash}</Icon>
      </button>
    </div>
  );
}

const ZOOM_STEP = 1.2;

function PanRail({ value, onPan, onZoom }: { value: number; onPan: (v: number) => void; onZoom: (factor: number) => void }) {
  return (
    <div className="pan-rail panel">
      <span className="pan-tag">PAN</span>
      <input
        className="range range-pan"
        type="range"
        min={-1}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          onPan(Math.abs(v) < PAN_DETENT ? 0 : v);
        }}
        onDoubleClick={() => onPan(0)}
        aria-label="Pan camera"
      />
      <button className="pan-center" onClick={() => onPan(0)} disabled={value === 0} aria-label="Center camera" title="Center camera">
        <span />
      </button>
      <span className="zoom-btns">
        <button className="btn btn-small" onClick={() => onZoom(ZOOM_STEP)} aria-label="Zoom out" title="Zoom out">
          -
        </button>
        <button className="btn btn-small" onClick={() => onZoom(1 / ZOOM_STEP)} aria-label="Zoom in" title="Zoom in">
          +
        </button>
      </span>
    </div>
  );
}

function DebrisTip({ hover }: { hover: DebrisHover }) {
  return (
    <div className="tooltip" style={{ left: hover.x, top: hover.y }}>
      <span className="avatar" style={{ background: hover.accent ?? 'var(--stone)' }}>
        {hover.avatarUrl ? <img src={hover.avatarUrl} alt="" /> : hover.badge}
      </span>
      <span className="tooltip-text">
        <b>{hover.title}</b>
        <small>{hover.subtitle}</small>
      </span>
    </div>
  );
}

export function GameHUD(p: Props) {
  const cost = partsCost(p.parts);
  const left = p.level.budget - cost;
  const pct = (v: number) => `${Math.min(100, (v / p.level.budget) * 100)}%`;
  const building = p.phase === 'build';
  const [tip, setTip] = useState(0);
  const [tipsOn, setTipsOn] = useState(() => !tipsHidden());
  const hideTips = () => {
    setTipsOn(false);
    try {
      localStorage.setItem(TIPS_KEY, '0');
    } catch {
      // Sandboxed storage: tips stay hidden for this session only.
    }
  };

  return (
    <div className="hud">
      <header className="strip">
        <div className="flight-id">
          <span className={`flight-badge ${p.phase === 'flying' ? 'hide-flying-sm' : ''}`} title={p.level.theme ? `${p.level.theme.label}: ${p.level.theme.note}` : undefined}>
            {p.title}
          </span>
          {/* Last word only ("Mossy Meadow" -> "Meadow") so the plate never truncates. */}
          <span className={`badge biome-${p.level.biome} ${p.phase === 'flying' ? 'hide-flying-sm' : ''}`} title={biomeOf(p.level.biome).name}>
            {biomeOf(p.level.biome).name.split(' ').pop()}
          </span>
          {!p.ugc && p.level.theme && (
            <span className="badge badge-theme" style={{ color: 'var(--brass)' }} title={p.level.theme.note}>
              {p.level.theme.label}
            </span>
          )}
          <span
            ref={p.telemetryRef}
            className="badge"
            style={{ display: 'none', color: 'var(--signal)', fontVariantNumeric: 'tabular-nums', textTransform: 'none' }}
            aria-live="off"
          />
        </div>

        <div className="gauge" title={p.level.par > 0 ? `Par $${p.level.par}M USD` : undefined}>
          <span className="gauge-readout">
            <b>${left}M</b>
            <span>/ ${p.level.budget}M USD</span>
            {p.level.par > 0 && <em>PAR ${p.level.par}M</em>}
          </span>
          <div className="gauge-track">
            <div className={`gauge-fill ${p.level.par && cost > p.level.par ? 'over' : ''}`} style={{ width: pct(cost) }} />
            {p.level.par > 0 && <div className="par-notch" style={{ left: pct(p.level.par) }} />}
          </div>
        </div>

        <nav className="switch-rail" aria-label="Controls">
          {!p.ugc && (
            <Switch label="Community debris" title="Community debris (D)" on={p.showDebris} onClick={p.onToggleDebris}>
              {UI_GLYPH.satellite}
            </Switch>
          )}
          <Switch label="Course builder" title="Course builder" on={p.ugc} onClick={p.onBuilder}>
            {UI_GLYPH.wrench}
          </Switch>
          {!p.ugc && (
            <Switch label="Leaderboard" title="Leaderboard" onClick={p.onBoard}>
              {UI_GLYPH.trophy}
            </Switch>
          )}
          <Switch label={p.music ? 'Music off' : 'Music on'} title="Music" on={p.music} onClick={p.onMusic}>
            {p.music ? UI_GLYPH.music : UI_GLYPH.musicOff}
          </Switch>
          <Switch label={p.muted ? 'Unmute' : 'Mute'} title="Sound (M)" on={!p.muted} onClick={p.onMute}>
            {p.muted ? UI_GLYPH.muted : UI_GLYPH.sound}
          </Switch>
          <Switch label="How to play" title="How to play" onClick={p.onHelp}>
            {UI_GLYPH.help}
          </Switch>
        </nav>
      </header>

      {p.hover && <DebrisTip hover={p.hover} />}

      <footer className="bottom">
        {p.status ? (
          <div className="hint panel">{p.status}</div>
        ) : p.showHint ? (
          building && <div className="hint panel">1. Pick a part below · 2. Tap empty space to place · 3. Hit Launch.</div>
        ) : (
          building && !p.selected && tipsOn && <Tip index={tip} onNext={() => setTip((i) => i + 1)} onHide={hideTips} />
        )}

        {p.selected && building && <Inspector part={p.selected} onRotate={p.onRotate} onAngle={p.onAngle} onDelete={p.onDelete} />}

        <PanRail value={p.pan} onPan={p.onPan} onZoom={p.onZoom} />

        <div className="dock panel">
          <div className="parts">
            {KINDS.map((k, i) => {
              const info = PART_INFO[k];
              const tooPricey = PART_COSTS[k] > left;
              const offline = p.level.bannedParts?.includes(k) ?? false;
              return (
                <button
                  key={k}
                  className={`part-btn ${p.tool === k ? 'active' : ''}`}
                  disabled={p.phase === 'flying' || tooPricey || offline}
                  onClick={() => p.onTool(building && p.tool === k ? null : k)}
                  title={offline ? `${info.name}: offline today` : `${info.name} (${i + 1}): ${info.tip}`}
                  aria-label={`${info.name}, $${PART_COSTS[k]}M USD${offline ? ', offline today' : ''}`}
                  aria-pressed={p.tool === k}
                >
                  <span className="part-key">{i + 1}</span>
                  <Icon size={22}>{PART_GLYPH[k]}</Icon>
                  <span className="part-name">{info.short}</span>
                  <span className={`part-cost ${offline ? 'off' : ''}`}>{offline ? 'OFF' : PART_COSTS[k]}</span>
                </button>
              );
            })}
          </div>
          {building ? (
            <button className="btn btn-launch" onClick={p.onLaunch} title="Launch (Space)">
              Launch
            </button>
          ) : (
            <button className="btn btn-reset" onClick={p.onReset} title="Reset (Space)">
              Reset
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
