import type { Leg, Segment, StageKind, TripFuel } from '../api';
import { usePlaceName } from '../cities';
import { clock, duration } from '../format';
import { shortPlaceName } from '../places';
import { stageAt } from '../progress';
import { stageText } from '../text';

// As on a tachograph printout, taller blocks mean more demanding work.
export const height: Record<StageKind, number> = { rest: 14, park: 14, harbour: 14, ferry: 22, break: 22, wait: 30, repair: 30, check: 30, unload_rest: 30, service: 40, workshop: 40, swap: 40, refuel: 40, load: 40, unload: 40, drive: 64 };
/** A drive to the load is not the real work yet. */
const emptyHeight = 48;
const width = 1000;
const top = 64;

interface Props {
  segments: Segment[];
  legs: Leg[];
  /** Tells which station of the city it is. */
  fuel?: TripFuel | null;
  /** Game hours per real hour. */
  speed: number;
  /** Omit for a trip that is not running. */
  now?: number;
}

/** The trip drawn like a tachograph strip. The same stages follow as a list. */
export function Tachograph({ segments, legs, fuel, speed, now }: Props) {
  const placeName = usePlaceName();
  /** The column is narrow, and the full names are among the facts of the trip. */
  const shortName = (id: string | null) => {
    const name = placeName(id);
    return name && shortPlaceName(name);
  };
  const start = segments[0]!.startsAt;
  const end = segments.at(-1)!.endsAt;
  const x = (t: number) => ((t - start) / (end - start)) * width;
  const current = now === undefined ? -1 : stageAt(segments, now);
  // On a trip that is empty all the way, it does not matter.
  const hasLoad = legs.some((l) => l.loaded);
  const stages = segments.map((s) => {
    const isEmpty = s.kind === 'drive' && hasLoad && !legs[s.leg]?.loaded;
    return { ...s, look: `stage-${s.kind}${isEmpty ? ' is-empty' : ''}`, tall: isEmpty ? emptyHeight : height[s.kind] };
  });
  return (
    <div className="tacho">
      <svg viewBox={`0 0 ${width} ${top}`} preserveAspectRatio="none" aria-hidden="true">
        {stages.map((s, i) => (
          <rect key={s.startsAt} className={`${s.look}${i < current ? ' is-past' : ''}`} x={x(s.startsAt)} y={top - s.tall} width={x(s.endsAt) - x(s.startsAt)} height={s.tall} />
        ))}
        {now !== undefined && <line className="tacho-now" x1={x(Math.min(now, end))} x2={x(Math.min(now, end))} y1="0" y2={top} />}
      </svg>
      <details>
        <summary>All stages</summary>
        <ol className="stages">
          {stages.map((s, i) => (
            <li key={s.startsAt} className={i < current ? 'is-past' : undefined} aria-current={i === current ? 'step' : undefined}>
              <span className={`swatch ${s.look}`} aria-hidden="true" />
              <span>{stageText(segments, i, legs, shortName, fuel)}</span>
              <span className="number">{duration(s.endsAt - s.startsAt)}</span>
              <span className="number">until {clock(s.endsAt)}</span>
            </li>
          ))}
        </ol>
        <p className="hint">These are your local times. One hour for you is {speed} hours in the game.</p>
      </details>
    </div>
  );
}
