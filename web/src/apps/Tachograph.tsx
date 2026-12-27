import type { Segment, StageKind } from '../api';
import { clock, duration } from '../format';
import { stageAt } from '../progress';
import { stageName } from '../text';

// As on a tachograph printout, taller blocks mean more demanding work.
const height: Record<StageKind, number> = { rest: 14, break: 22, load: 40, unload: 40, drive: 64 };
const width = 1000;
const top = 64;

interface Props {
  segments: Segment[];
  /** Game hours per real hour. */
  speed: number;
  /** Omit for a trip that is not running. */
  now?: number;
}

/** The trip drawn like a tachograph strip. The same stages follow as a list. */
export function Tachograph({ segments, speed, now }: Props) {
  const start = segments[0]!.startsAt;
  const end = segments.at(-1)!.endsAt;
  const x = (t: number) => ((t - start) / (end - start)) * width;
  const current = now === undefined ? -1 : stageAt(segments, now);
  return (
    <div className="tacho">
      <svg viewBox={`0 0 ${width} ${top}`} preserveAspectRatio="none" aria-hidden="true">
        {segments.map((s, i) => (
          <rect key={s.startsAt} className={`stage-${s.kind}${i < current ? ' is-past' : ''}`} x={x(s.startsAt)} y={top - height[s.kind]} width={x(s.endsAt) - x(s.startsAt)} height={height[s.kind]} />
        ))}
        {now !== undefined && <line className="tacho-now" x1={x(Math.min(now, end))} x2={x(Math.min(now, end))} y1="0" y2={top} />}
      </svg>
      <details>
        <summary>All stages</summary>
        <ol className="stages">
          {segments.map((s, i) => (
            <li key={s.startsAt} className={i < current ? 'is-past' : undefined} aria-current={i === current ? 'step' : undefined}>
              <span className={`swatch stage-${s.kind}`} aria-hidden="true" />
              <span>{stageName[s.kind]}</span>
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
