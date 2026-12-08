import type { MouseEvent } from 'react';
import { biomeOf } from '../../shared/levelGen';
import { dayKeyOf } from '../../shared/prng';
import type { InitResponse } from '../../shared/types';

interface Props {
  init: InitResponse;
  onPlay: (e: MouseEvent<HTMLButtonElement>) => void;
}

export function FeedSplash({ init, onPlay }: Props) {
  const { level } = init;
  const { theme } = level;
  const isArchive = !init.isUgcPost && level.dayKey !== dayKeyOf();
  return (
    <div className="splash">
      <div className="splash-card panel">
        <div className="splash-kicker">
          {init.isUgcPost ? `Custom orbit by u/${init.ugcAuthor ?? 'unknown'}` : `DAY ${String(level.dayNumber).padStart(2, '0')}`}
          <span className={`badge biome-${level.biome}`}>{biomeOf(level.biome).name}</span>
          {theme && (
            <span className="splash-theme" title={theme.note}>
              {theme.label}
            </span>
          )}
        </div>
        <h1 className="splash-title">Lagrange Drop</h1>
        <p className="splash-sub">{theme?.note ?? 'Bend gravity. Deliver the parcel. Spend less than par.'}</p>
        {level.anomaly && (
          <p className="splash-sub" style={{ color: '#c4b5fd', marginBottom: 6 }}>
            Anomaly · {level.anomaly.label}: {level.anomaly.note}
          </p>
        )}
        {level.bonus && (
          <p className="splash-sub" style={{ color: 'var(--brass)', marginBottom: 8 }}>
            Daily Bonus (+{level.bonus.points}): {level.bonus.label}
          </p>
        )}
        {isArchive && (
          <p className="splash-sub" style={{ color: 'var(--stone)', marginBottom: 8 }}>
            Archive Orbit · Daily streak counts on today&apos;s post
          </p>
        )}
        {init.userBest != null && (
          <p className="splash-sub" style={{ color: 'var(--phosphor)', marginBottom: 8 }}>
            Your best: {init.userBest.toLocaleString()} pts{init.userRank ? ` · Rank #${init.userRank}` : ''}
          </p>
        )}
        {(init.userAssists ?? 0) > 0 && (
          <p className="splash-sub" style={{ color: 'var(--brass)', marginBottom: 10 }}>
            Your wrecks assisted {init.userAssists} {init.userAssists === 1 ? 'pilot' : 'pilots'} into orbit
          </p>
        )}
        <div className="splash-stats">
          <div>
            <b>{init.totalDeliveries}</b>
            <span>deliveries</span>
          </div>
          <div>
            {/* Player wrecks only: the level's seeded probe wrecks are not players. */}
            <b>{init.debris.filter((d) => !d.isStarter).length}</b>
            <span>wrecks</span>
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
