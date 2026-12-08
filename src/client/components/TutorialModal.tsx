import { useState, type ReactNode } from 'react';
import { PART_GLYPH } from './icons';

export const TUTORIAL_KEY = 'oa_seen_tutorial_v1';

const BRASS = '#e5a93b';
const INK = '#ede8dd';
const DIM = 'rgba(237,232,221,0.35)';
const TEAL = '#38d9c0';
const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

/** A part glyph from the dock, drawn at (x, y) with the given size. */
const Glyph = ({ kind, x, y, s }: { kind: keyof typeof PART_GLYPH; x: number; y: number; s: number }) => (
  <g transform={`translate(${x - s / 2} ${y - s / 2}) scale(${s / 24})`} color={INK} fill="none" stroke={INK} strokeWidth={1.5} strokeLinecap="square">
    {PART_GLYPH[kind]}
  </g>
);

const Station = ({ x, y }: { x: number; y: number }) => (
  <g stroke={TEAL} fill="none" strokeWidth={1.5}>
    <circle cx={x} cy={y} r={13} />
    <circle cx={x} cy={y} r={7} />
    <path d={`M${x} ${y - 3}l3 3-3 3-3-3Z`} fill={TEAL} stroke="none" />
  </g>
);

const Rocket = ({ x, y }: { x: number; y: number }) => <path d={`M${x + 9} ${y}L${x - 6} ${y - 6}L${x - 3} ${y}L${x - 6} ${y + 6}Z`} fill={INK} />;

const STEPS: { title: string; body: string; art: ReactNode }[] = [
  {
    title: 'Build the Route',
    body: 'Your rocket launches straight off the surface of the home planet on a fixed heading. Pick a part below (Ion Gate, Moonlet, Solar Sail, Pulsar or Aerobrake), then tap space to place it. Asteroids pull with their own gravity. Build the route to the station.',
    art: (
      <>
        <circle cx={6} cy={104} r={30} fill="#1c1a17" stroke={INK} strokeWidth={1.5} />
        <path d="M44 88 C 80 82, 100 60, 128 58 S 190 70, 214 64" stroke={DIM} strokeWidth={1.5} strokeDasharray="3 5" fill="none" />
        <Rocket x={36} y={88} />
        <rect x={108} y={38} width={40} height={40} rx={3} fill="#1c1a17" stroke={BRASS} strokeWidth={1.5} />
        <Glyph kind="ring" x={128} y={58} s={26} />
        <Station x={222} y={64} />
      </>
    ),
  },
  {
    title: 'Aim & Adjust',
    body: 'Select any Ion Gate or Solar Sail, then drag its aim handle or use the angle slider to steer the rocket.',
    art: (
      <>
        <circle cx={100} cy={64} r={62} stroke={DIM} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        <Glyph kind="ring" x={100} y={64} s={34} />
        <path d="M122 56 L 140 51" stroke={BRASS} strokeWidth={4} />
        <path d="M138 44.3 L 153.5 47.2 L 142 57.7 Z" fill={BRASS} />
        <circle cx={163} cy={44.5} r={9} fill={BRASS} stroke={INK} strokeWidth={2} />
        <circle cx={163} cy={44.5} r={3} fill="#141311" />
        <path d="M180 30 a 22 22 0 0 1 4 26" stroke={INK} strokeWidth={1.5} fill="none" />
        <path d="M180 52 l4 5 4-5" stroke={INK} strokeWidth={1.5} fill="none" />
        <text x={196} y={48} fill={INK} fontSize={13} fontWeight={600} fontFamily={MONO}>
          045°
        </text>
      </>
    ),
  },
  {
    title: 'Beat Par & Share',
    body: 'Deliver under the Par budget for Gold. Failed launches become floating Community Debris that everyone can bounce off.',
    art: (
      <>
        <text x={24} y={30} fill={DIM} fontSize={10} fontWeight={600} fontFamily={MONO} letterSpacing="0.1em">
          BUDGET
        </text>
        <rect x={24} y={38} width={128} height={6} fill="rgba(237,232,221,0.1)" />
        <rect x={24} y={38} width={70} height={6} fill={TEAL} />
        <rect x={104} y={33} width={2} height={16} fill={BRASS} />
        <text x={95} y={62} fill={BRASS} fontSize={10} fontWeight={600} fontFamily={MONO}>
          PAR
        </text>
        <g transform="translate(196 72) rotate(-20)" stroke={INK} strokeWidth={1.5} fill="none">
          <rect x={-7} y={-7} width={14} height={14} />
          <path d="M-24 -5h13v10h-13ZM11 -5h13v10h-13ZM-11 0h4M7 0h4" />
        </g>
        <text x={166} y={108} fill={DIM} fontSize={10} fontWeight={600} fontFamily={MONO}>
          u/someone
        </text>
        <path d="M120 112 L 178 84 L 230 112" stroke={DIM} strokeWidth={1.5} strokeDasharray="3 5" fill="none" />
      </>
    ),
  },
];

export function TutorialModal({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal panel tutorial" role="dialog" aria-label="How to play" onClick={(e) => e.stopPropagation()}>
        <div className="tut-art">
          <svg viewBox="0 0 250 128" width="100%" height="100%" aria-hidden="true">
            {step.art}
          </svg>
        </div>
        <div className="tut-step">
          Step {i + 1} of {STEPS.length}
        </div>
        <h2>{step.title}</h2>
        <p className="tut-body">{step.body}</p>
        <div className="tut-dots" aria-hidden="true">
          {STEPS.map((_, j) => (
            <span key={j} className={j === i ? 'on' : ''} />
          ))}
        </div>
        <div className="tut-actions">
          <button className="link-quiet" onClick={onClose}>
            Skip
          </button>
          <button className="btn btn-primary" onClick={() => (last ? onClose() : setI(i + 1))} autoFocus>
            {last ? 'Start Building' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
