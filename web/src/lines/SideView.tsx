import { memo, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { degrees, weatherIcon } from '../almanac/almanac';
import { Icon } from '../Icon';
import { chance } from '../ride/path';
import type { Layer } from '../sky/sky';
import { type AirPiece, hasIce, heightAt, helpOf, shareOf, skyText } from './side';
import './side.css';

interface Props {
  /** From the start to the goal. */
  air: readonly AirPiece[];
  /** In metres, from the lowest to the highest. */
  heights: readonly { id: string; high: number }[];
  chosen: string;
  /** Where the plane flies to, in degrees from north. The plan takes one course for the whole flight, too. */
  course: number;
  start: string;
  goal: string;
  onChoose?: (id: string) => void;
}

const round = (n: number) => Math.round(n * 10) / 10;
/** A cloud with a flat bottom and round heaps on it. */
function heap(x: number, bottom: number, wide: number, high: number, seed: number): string {
  const n = Math.max(5, Math.round(wide / 7.5));
  const points = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [x + wide * t, bottom - high * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)) * (0.58 + 0.42 * chance(seed, i, 401))] as const;
  });
  let d = `M${round(x)} ${round(bottom)}`;
  for (let i = 1; i <= n; i++) {
    const [[ax, ay], [bx, by]] = [points[i - 1]!, points[i]!];
    const r = round(Math.hypot(bx - ax, by - ay) * 0.58 + 0.5);
    d += `A${r} ${r} 0 0 1 ${round(bx)} ${round(by)}`;
  }
  return `${d}Z`;
}
/** A grey cover without gaps, with a soft edge below. */
function cover(x0: number, x1: number, top: number, bottom: number, seed: number, goesOn: readonly [before: boolean, after: boolean]): string {
  const step = 17;
  const n = Math.max(2, Math.round((x1 - x0) / step));
  const at = (i: number) => x0 + ((x1 - x0) * i) / n;
  const r = Math.min(16, (bottom - top) / 2);
  let d = goesOn[0] ? `M${round(x0)} ${round(bottom)}L${round(x0)} ${round(top + 3)}` : `M${round(x0)} ${round(bottom)}C${round(x0 - r)} ${round(bottom - 2)} ${round(x0 - r * 1.1)} ${round(bottom - (bottom - top) * 0.45)} ${round(x0 - r * 0.35)} ${round((top + bottom) / 2)}C${round(x0 - r)} ${round(top + r)} ${round(x0 - r * 0.6)} ${round(top + 3)} ${round(x0)} ${round(top + 3)}`;
  for (let i = 1; i <= n; i++) d += `A11 9 0 0 1 ${round(at(i))} ${round(top + 1 + 3.5 * chance(seed, i, 402))}`;
  d += goesOn[1] ? `L${round(x1)} ${round(bottom)}` : `C${round(x1 + r * 0.7)} ${round(top + 3)} ${round(x1 + r)} ${round(top + r)} ${round(x1 + r * 0.35)} ${round((top + bottom) / 2)}C${round(x1 + r * 1.1)} ${round(bottom - (bottom - top) * 0.4)} ${round(x1 + r)} ${round(bottom - 2)} ${round(x1)} ${round(bottom)}`;
  for (let i = n - 1; i >= 0; i--) d += `Q${round((at(i) + at(i + 1)) / 2)} ${round(bottom + 2 + 3 * chance(seed, i, 403))} ${round(at(i))} ${round(bottom)}`;
  return `${d}Z`;
}
function tower(x: number, bottom: number, top: number, wide: number): string {
  const [a, b] = [wide * 0.3, wide * 0.62];
  const neck = top + (bottom - top) * 0.24;
  return `M${round(x - a)} ${round(bottom)}C${round(x - a * 1.5)} ${round(bottom - 12)} ${round(x - a * 1.25)} ${round(neck + 26)} ${round(x - a)} ${round(neck + 8)}`
    + `C${round(x - b)} ${round(neck)} ${round(x - b * 1.2)} ${round(top + 3)} ${round(x - b * 1.25)} ${round(top)}L${round(x + b * 1.5)} ${round(top)}`
    + `C${round(x + b * 1.2)} ${round(top + 5)} ${round(x + a)} ${round(neck)} ${round(x + a * 0.95)} ${round(neck + 10)}C${round(x + a * 1.5)} ${round(neck + 30)} ${round(x + a * 1.3)} ${round(bottom - 10)} ${round(x + a)} ${round(bottom)}Z`;
}

/** The flight from the side: the clouds and winds on the way, the three heights, and where there is ice. */
export const SideView = memo(function SideView(props: Props) {
  return props.air.at(-1)?.toMeters ? <Picture {...props} /> : null;
});

function Picture({ air, heights, chosen, course, start, goal, onChoose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(640);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => { if (el.clientWidth > 0) setWide(el.clientWidth); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const whole = air.at(-1)!.toMeters;
  const [left, right, top, ground] = [58, wide - 12, 10, 196];
  const xOf = (m: number) => left + ((right - left) * m) / whole;
  const yOf = (m: number) => ground - (ground - top) * shareOf(m);
  const pathOf = (high: number, from = 0, to = whole) => {
    const n = Math.max(2, Math.ceil(((to - from) / whole) * 90));
    return Array.from({ length: n + 1 }, (_, i) => { const at = from + ((to - from) * i) / n; return `${i ? 'L' : 'M'}${round(xOf(at))} ${round(yOf(heightAt(at, high, whole)))}`; }).join('');
  };
  const now = heights.find((h) => h.id === chosen) ?? heights[0];

  const cloudsOf = (p: AirPiece, i: number): ReactNode => {
    const [x0, x1] = [xOf(p.fromMeters), xOf(p.toMeters)];
    const room = x1 - x0;
    const draw = (l: Layer, j: number): ReactNode => {
      const [low, high] = [yOf(l.base), yOf(l.top)];
      const key = `${i}-${j}`;
      const seed = i * 37 + j * 5 + 11;
      if (l.kind === 'stratus') {
        const isGrey = (q?: AirPiece) => q === undefined || q.layers.some((o) => o.kind === 'stratus');
        const [before, after] = [isGrey(air[i - 1]), isGrey(air[i + 1])];
        return <path key={key} className="is-stratus" d={cover(x0 + (before ? -1 : 10), x1 - (after ? -1 : 10), high, low, seed, [before, after])} />;
      }
      if (l.kind === 'cirrus') return <path key={key} className="is-cirrus" d={Array.from({ length: Math.max(1, Math.round((room * l.cover) / 24)) }, (_, k) => { const x = x0 + room * chance(seed, k, 404); const y = high + (low - high) * chance(seed, k, 405); return `M${round(x)} ${round(y)}q12 -5 ${round(20 + 16 * chance(seed, k, 406))} -2`; }).join('')} />;
      if (l.kind === 'cumulonimbus') {
        const n = Math.max(1, Math.round((room * Math.min(1, l.cover * 1.2)) / 150));
        return <g key={key} className="is-tower">{Array.from({ length: l.cover > 0.5 || room > 90 ? n : 1 }, (_, k) => {
          const x = x0 + (room * (k + 0.5)) / n;
          const size = Math.min(74, room * 0.8);
          return <g key={k}><path d={tower(x, low, high, size)} />{p.kind === 'storm' && <path className="bolt" d={`M${round(x + 2)} ${round(low - 4)}l-7 13h6l-4 11 12 -15h-6l5 -9z`} />}</g>;
        })}</g>;
      }
      // Heaps with gaps between them: small high ones on a sunny day, wide flat ones on a grey one.
      const isFlat = l.kind === 'stratocumulus';
      const size = isFlat ? 62 : 34;
      const n = Math.max(1, Math.round((room * Math.max(0.16, l.cover)) / size));
      return <g key={key} className={isFlat ? 'is-flat' : 'is-heap'}>{Array.from({ length: n }, (_, k) => {
        const slot = room / n;
        const w = Math.min(slot * 0.96, size * (0.78 + 0.5 * chance(seed, k, 407)));
        const x = x0 + slot * k + (slot - w) * chance(seed, k, 408);
        return <path key={k} d={heap(x, low, w, Math.max(5, (low - high) * (0.62 + 0.38 * chance(seed, k, 409))), seed + k)} />;
      })}</g>;
    };
    const falls = p.kind === 'rain' || p.kind === 'storm' || p.kind === 'snow';
    const bottom = yOf(Math.min(...p.layers.filter((l) => l.kind === 'stratus').map((l) => l.base), 9000));
    return (
      <g key={i}>
        {falls && <path className={p.kind === 'snow' ? 'is-snowfall' : 'is-rainfall'} d={Array.from({ length: Math.max(3, Math.round(room / 9)) }, (_, k) => { const x = x0 + (room * (k + 0.3)) / Math.max(3, Math.round(room / 9)); const y = bottom + 2 + (k % 3) * 3; return y < ground - 4 ? `M${round(x)} ${round(y)}l-2 ${round(Math.min(7, ground - 2 - y))}` : ''; }).join('')} />}
        {p.layers.toSorted((a, b) => b.base - a.base).map(draw)}
      </g>
    );
  };

  /** An arrow for the wind along the way: to the right it helps. */
  const windsOf = (p: AirPiece, i: number): ReactNode => {
    const middle = (p.fromMeters + p.toMeters) / 2;
    const [x, room] = [xOf(middle), xOf(p.toMeters) - xOf(p.fromMeters)];
    if (room < 26) return null;
    return heights.map(({ id, high }) => {
      // Where it still climbs, there is no arrow at that height.
      if (heightAt(middle, high, whole) < high * 0.9) return null;
      const kmh = helpOf(p, high, course);
      const long = Math.min(room - 12, 6 + Math.abs(kmh) * 0.42);
      const y = round(yOf(high) - 9);
      if (Math.abs(kmh) < 3) return <circle key={`${i}-${id}`} className="wind is-calm" cx={round(x)} cy={y} r="2" />;
      const to = kmh > 0 ? 1 : -1;
      const d = `M${round(x - (to * long) / 2)} ${y}h${round(to * long)}m${-4.5 * to} -4l${4.5 * to} 4l${-4.5 * to} 4`;
      return <g key={`${i}-${id}`} className={`wind${kmh > 0 ? ' is-help' : ' is-against'}${id === now?.id ? ' is-chosen' : ''}`}><path className="edge" d={d} /><path d={d} /></g>;
    });
  };
  const ices = now ? air.filter((p) => hasIce(p, now.high)) : [];
  const freezing = air.filter((p) => p.freezesAt > 0);
  // Nobody flies through a thunderstorm, so the plane is drawn beside it.
  const calm = air.filter((p) => p.kind !== 'storm').toSorted((a, b) => Math.abs(a.fromMeters + a.toMeters - whole) - Math.abs(b.fromMeters + b.toMeters - whole))[0];
  // A little further than the middle, where the arrow of the wind is.
  const planeAt = ((34 / (right - left)) * whole) + (calm && air.some((p) => p.kind === 'storm' && p.fromMeters <= whole / 2 && p.toMeters >= whole / 2) ? (calm.fromMeters + calm.toMeters) / 2 : whole / 2);
  return (
    <div className="side-view" ref={box}>
      <p className="sr-only">The sky from {start} to {goal}: {skyText(air)}.</p>
      <svg width={wide} height="238" viewBox={`0 0 ${wide} 238`} aria-hidden="true">
        <defs>
          <linearGradient id="side-sky" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#3f6788" /><stop offset="0.55" stopColor="#274766" /><stop offset="1" stopColor="#142a42" /></linearGradient>
          <clipPath id="side-air"><rect x={left} y={top - 8} width={right - left} height={ground - top + 8} rx="6" /></clipPath>
        </defs>
        <rect x={left} y={top - 8} width={right - left} height={ground - top + 8} rx="6" fill="url(#side-sky)" />
        <g clipPath="url(#side-air)">
          <g className="clouds">{air.map(cloudsOf)}</g>
          {freezing.length > 0 && <path className="freezes" d={freezing.map((p) => `M${round(xOf(p.fromMeters))} ${round(yOf(p.freezesAt))}H${round(xOf(p.toMeters))}`).join('')} />}
          {freezing[0] && <text className="freezes-text" x={round(xOf(freezing[0].fromMeters) + 5)} y={round(yOf(freezing[0].freezesAt) - 4)}>0°</text>}
          <path className="land" d={`M${left} ${ground}v-3q${(right - left) / 4} -4 ${(right - left) / 2} -1t${(right - left) / 2} 0v4z`} />
          {heights.map(({ id, high }) => (
            <g key={id} className={id === now?.id ? 'flies is-chosen' : 'flies'} onClick={() => onChoose?.(id)}>
              <path className="touch" d={pathOf(high)} />
              {id === now?.id && ices.map((p) => <path key={p.fromMeters} className="ice" d={pathOf(high, p.fromMeters, p.toMeters)} />)}
              <path className="track" d={pathOf(high)} />
            </g>
          ))}
          {air.map(windsOf)}
          {now && ices.map((p) => { const x = xOf((p.fromMeters + p.toMeters) / 2) + 22; const y = yOf(heightAt((p.fromMeters + p.toMeters) / 2, now.high, whole)) + 12; return <path key={p.fromMeters} className="flake" d={`M${round(x)} ${round(y - 6)}v12M${round(x - 5.2)} ${round(y - 3)}l10.4 6M${round(x + 5.2)} ${round(y - 3)}l-10.4 6`} />; })}
          {now && <path className="plane" transform={`translate(${round(xOf(planeAt))} ${round(yOf(heightAt(planeAt, now.high, whole)))})`} d="M17 0c0-2.500-4-4-8-4H-9L-14-11h-4l2 9c0 3.500 3 5 7 5H10c4 0 7-1 7-3zM2 1h-9L-13 8h5z" />}
        </g>
        {heights.map(({ id, high }) => <text key={id} className={id === now?.id ? 'high is-chosen' : 'high'} x={left - 6} y={round(yOf(high) + 4)} textAnchor="end">{high.toLocaleString('en-GB')} m</text>)}
        <text className="end" x={left} y="230">{start}</text>
        <text className="end" x={right} y="230" textAnchor="end">{goal}</text>
      </svg>
      <div className="side-weather" aria-hidden="true">
        {air.map((p) => { const room = xOf(p.toMeters) - xOf(p.fromMeters); return <span key={p.fromMeters} style={{ left: xOf(p.fromMeters), width: room }}>{room > 20 && <Icon name={weatherIcon[p.kind]} />}{room > 54 && degrees(p.temperature)}</span>; })}
      </div>
    </div>
  );
}
