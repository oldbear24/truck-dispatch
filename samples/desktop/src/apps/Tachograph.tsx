import { clock, duration } from '../game/format';
import { stageAt } from '../game/progress';
import { stageName } from '../game/text';
import type { Segment, StageKind } from '../game/types';

// As on a tachograph printout, taller blocks mean more demanding work.
const height: Record<StageKind, number> = { rest: 14, break: 22, load: 40, unload: 40, drive: 64 };
const width = 1000;
const top = 64;

/** The trip drawn like a tachograph strip. The same stages follow as a list. */
export function Tachograph({ segments, now }: { segments: Segment[]; now?: number }) {
  const start = segments[0]!.startsAt;
  const end = segments.at(-1)!.endsAt;
  const x = (t: number) => ((t - start) / (end - start)) * width;
  const current = now === undefined ? -1 : stageAt(segments, now);
  return (
    <div className="tacho">
      <svg viewBox={`0 0 ${width} ${top}`} preserveAspectRatio="none" aria-hidden="true">
        {segments.map((s, i) => (
          <rect key={i} className={`stage-${s.kind}`} x={x(s.startsAt)} y={top - height[s.kind]} width={x(s.endsAt) - x(s.startsAt)} height={height[s.kind]} />
        ))}
      </svg>
      <details>
        <summary>All stages</summary>
        <ol className="stages">
          {segments.map((s, i) => (
            <li key={i} aria-current={i === current ? 'step' : undefined}>
              <span className={`swatch stage-${s.kind}`} aria-hidden="true" />
              <span>{stageName[s.kind]}</span>
              <span className="number">{duration(s.endsAt - s.startsAt)}</span>
              <span className="number">until {clock(s.endsAt)}</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
