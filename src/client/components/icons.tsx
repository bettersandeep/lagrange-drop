import type { ReactNode } from 'react';
import type { PartKind } from '../../shared/types';

/** 24x24 technical line glyph. Inherits color from `currentColor`. */
export function Icon({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const PART_GLYPH: Record<PartKind, ReactNode> = {
  // Ion Gate: octagonal truss, ion aperture with crosshair, forward thrust chevron.
  ring: (
    <>
      <path d="M6.5 3.5h5L15 7v10l-3.5 3.5h-5L3 17V7Z" />
      <circle cx="9" cy="12" r="3" />
      <path d="M9 7.5V9M9 15v1.5M4.5 12H6M12 12h1.5" strokeWidth={1} />
      <path d="M17.5 8.5 21 12l-3.5 3.5" />
    </>
  ),
  // Moonlet: cratered micro-moon inside a dashed gravity well with cardinal ticks.
  buoy: (
    <>
      <circle cx="12" cy="12" r="9.5" strokeDasharray="1.5 2.5" strokeWidth={1} />
      <path d="M12 1v1.5M12 21.5V23M1 12h1.5M21.5 12H23" strokeWidth={1} />
      <circle cx="12" cy="12" r="5.5" />
      <circle cx="10.25" cy="10.75" r="1.25" strokeWidth={1} />
      <circle cx="14" cy="14" r="0.75" strokeWidth={1} />
    </>
  ),
  // Solar Sail: square foil on diagonal booms, with the reflection normal.
  sail: (
    <>
      <path d="M12 4 20 12 12 20 4 12Z" />
      <path d="M12 2v20M2 12h20" strokeWidth={1} />
      <path d="M16 8l3.5-3.5M19.5 7.5v-3h-3" />
    </>
  ),
  // Pulsar: solid core, two tilted emission rings, polar beams.
  repulsor: (
    <>
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.25" transform="rotate(-30 12 12)" strokeWidth={1.25} />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.25" transform="rotate(30 12 12)" strokeWidth={1.25} />
      <path d="M12 1.5v4.5M12 18v4.5" />
    </>
  ),
  // Aerobrake: wispy dust bands around chevrons that bunch up as the craft slows.
  nebula: (
    <>
      <path d="M2 6.5c2.5-1.5 5-1.5 7.5 0s5 1.5 7.5 0" strokeWidth={1} />
      <path d="M7 17.5c2.5-1.5 5-1.5 7.5 0s5 1.5 7.5 0" strokeWidth={1} />
      <path d="M3 9.5 5.5 12 3 14.5" />
      <path d="M9 9.5 11.5 12 9 14.5" strokeOpacity={0.8} />
      <path d="M13.5 9.5 16 12l-2.5 2.5" strokeOpacity={0.6} />
      <path d="M17 9.5 19.5 12 17 14.5" strokeOpacity={0.4} />
      <path d="M21.5 9v6" />
    </>
  ),
};

export const UI_GLYPH = {
  sound: (
    <>
      <path d="M4 9.5h3l4.5-4v13l-4.5-4H4Z" />
      <path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" />
    </>
  ),
  muted: (
    <>
      <path d="M4 9.5h3l4.5-4v13l-4.5-4H4Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
  music: (
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
    </>
  ),
  musicOff: (
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
      <path d="M3 3l18 18" />
    </>
  ),
  satellite: (
    <>
      <rect x="9.5" y="9.5" width="5" height="5" />
      <path d="M3 9.5h4.5v5H3ZM16.5 9.5H21v5h-4.5ZM7.5 12h2M14.5 12h2M12 9.5V6.5M10.5 5h3" />
    </>
  ),
  wrench: (
    <path d="M14.5 6.5a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.3-3.3a6 6 0 0 1-7.9 7.9l-6.5 6.5a2.1 2.1 0 0 1-3-3l6.5-6.5a6 6 0 0 1 7.9-7.9Z" />
  ),
  trophy: (
    <>
      <path d="M8 4h8v5.5a4 4 0 0 1-8 0Z" />
      <path d="M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13.5V17M8.5 20h7M10 17h4v3h-4Z" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.6" />
      <rect x="11.25" y="16.25" width="1.5" height="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  trash: <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  chevronDown: <path d="M7 10l5 5 5-5" />,
  chevronRight: <path d="M10 7l5 5-5 5" />,
};
