import { useEffect, useState, type ReactNode } from 'react';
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
};
const KINDS = Object.keys(PART_INFO) as PartKind[];
const STEP_DEG = 15;

const TIPS = [
  'Asteroids pull with their own gravity. Skim close to slingshot around them.',
  'Select an Ion Gate or Solar Sail, then drag its amber knob or press Q / E to aim.',
  'Hover floating debris satellites to see which Redditor crashed there.',
  'You can bounce off Community Debris to bend your path and save credits.',
  'Deliver under the Par budget for a Gold medal and a higher leaderboard score.',
  'Moonlets curve trajectories gently. Pair one with a Solar Sail for tight turns.',
  "Pulsars push craft outward. Place one to stay clear of a planet's pull.",
  'Drag empty space to tilt the camera and inspect the 3D orbital plane.',
  'Press Space anytime to launch your rocket or reset back to build mode.',
  'Use the wrench icon in the top bar to design and publish your own custom solar course.',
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

interface Props {
  level: Level;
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

function TopButton(p: { label: string; title: string; on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      className={`icon-btn ${p.on ? 'on' : ''}`}
      onClick={p.onClick}
      aria-label={p.label}
      aria-pressed={p.on}
      title={p.title}
    >
      <Icon size={18}>{p.children}</Icon>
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
            {deg}°
          </span>
          <button className="btn btn-small btn-ghost" onClick={() => onRotate(-1)} title="Rotate -15° (Q / ←)">
            −15°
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
          <button className="btn btn-small btn-ghost" onClick={() => onRotate(1)} title="Rotate +15° (E / →)">
            +15°
          </button>
        </>
      ) : (
        <span className="insp-cue">{info.cue}</span>
      )}
      <button className="icon-btn icon-btn-danger" onClick={onDelete} aria-label="Delete part" title="Delete (Backspace)">
        <Icon size={18}>{UI_GLYPH.trash}</Icon>
      </button>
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
      <header className="topbar panel">
        <div className="topbar-row">
          <div className="title">
            <b>{p.title}</b>
            <span className={`badge biome-${p.level.biome}`}>{biomeOf(p.level.biome).name}</span>
          </div>
          <div className="icon-row">
            <TopButton label={p.muted ? 'Unmute' : 'Mute'} title="Sound (M)" onClick={p.onMute}>
              {p.muted ? UI_GLYPH.muted : UI_GLYPH.sound}
            </TopButton>
            <TopButton label={p.music ? 'Music off' : 'Music on'} title="Music" on={p.music} onClick={p.onMusic}>
              {p.music ? UI_GLYPH.music : UI_GLYPH.musicOff}
            </TopButton>
            {!p.ugc && (
              <TopButton label="Community debris" title="Community debris (D)" on={p.showDebris} onClick={p.onToggleDebris}>
                {UI_GLYPH.satellite}
              </TopButton>
            )}
            <TopButton label="Course builder" title="Course builder" on={p.ugc} onClick={p.onBuilder}>
              {UI_GLYPH.wrench}
            </TopButton>
            {!p.ugc && (
              <TopButton label="Leaderboard" title="Leaderboard" onClick={p.onBoard}>
                {UI_GLYPH.trophy}
              </TopButton>
            )}
            <TopButton label="How to play" title="How to play" onClick={p.onHelp}>
              {UI_GLYPH.help}
            </TopButton>
          </div>
        </div>
        <div className="budget" title={`Par ${p.level.par} cr`}>
          <div className="budget-track">
            <div className={`budget-fill ${p.level.par && cost > p.level.par ? 'over' : ''}`} style={{ width: pct(cost) }} />
            {p.level.par > 0 && <div className="par-tick" style={{ left: pct(p.level.par) }} />}
          </div>
          <span className="budget-label">
            <b>{left}</b> / {p.level.budget} cr{p.level.par > 0 && <em> · par {p.level.par}</em>}
          </span>
        </div>
      </header>

      {p.hover && (
        <div className="tooltip" style={{ left: p.hover.x, top: p.hover.y }}>
          u/{p.hover.user}
        </div>
      )}

      <footer className="bottom">
        {p.status ? (
          <div className="hint panel">{p.status}</div>
        ) : p.showHint ? (
          building && <div className="hint panel">Pick a part below, tap space to place it, then Launch.</div>
        ) : (
          building && !p.selected && tipsOn && <Tip index={tip} onNext={() => setTip((i) => i + 1)} onHide={hideTips} />
        )}

        {p.selected && building && <Inspector part={p.selected} onRotate={p.onRotate} onAngle={p.onAngle} onDelete={p.onDelete} />}

        <div className="dock panel">
          <div className="parts">
            {KINDS.map((k, i) => {
              const info = PART_INFO[k];
              const tooPricey = PART_COSTS[k] > left;
              return (
                <button
                  key={k}
                  className={`part-btn ${p.tool === k ? 'active' : ''}`}
                  disabled={!building || tooPricey}
                  onClick={() => p.onTool(p.tool === k ? null : k)}
                  title={`${info.name} (${i + 1}): ${info.tip}`}
                  aria-label={`${info.name}, ${PART_COSTS[k]} credits`}
                  aria-pressed={p.tool === k}
                >
                  <span className="part-key">{i + 1}</span>
                  <Icon>{PART_GLYPH[k]}</Icon>
                  <span className="part-name">{info.short}</span>
                  <span className="part-cost">{PART_COSTS[k]}cr</span>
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
