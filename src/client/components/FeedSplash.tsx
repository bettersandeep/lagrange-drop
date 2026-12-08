import type { MouseEvent } from 'react';
import { biomeOf } from '../../shared/levelGen';
import type { InitResponse } from '../../shared/types';

interface Props {
  init: InitResponse;
  onPlay: (e: MouseEvent<HTMLButtonElement>) => void;
}

export function FeedSplash({ init, onPlay }: Props) {
  const { level } = init;
  return (
    <div className="splash">
      <div className="splash-card panel">
        <div className="splash-kicker">
          {init.isUgcPost ? `Custom orbit by u/${init.ugcAuthor ?? 'unknown'}` : `DAY ${String(level.dayNumber).padStart(2, '0')}`}
          <span className={`badge biome-${level.biome}`}>{biomeOf(level.biome).name}</span>
        </div>
        <h1 className="splash-title">Lagrange Drop</h1>
        <p className="splash-sub">Bend gravity. Deliver the parcel. Spend less than par.</p>
        <div className="splash-stats">
          <div>
            <b>{init.totalDeliveries}</b>
            <span>deliveries</span>
          </div>
          <div>
            <b>{level.debris.length + init.debris.length}</b>
            <span>debris</span>
          </div>
          <div>
            <b>{init.userStreak}</b>
            <span>day streak</span>
          </div>
        </div>
        <button className="btn btn-play" onClick={onPlay}>
          Play
        </button>
      </div>
    </div>
  );
}
