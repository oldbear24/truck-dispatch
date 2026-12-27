import { type ReactNode, useContext, useRef } from 'react';
import type { City, Freight, Trip } from '../api';
import { Cities } from '../cities';
import { type Label, type Point, fitInto, labelsThatFit } from '../drawing';
import { kilometres } from '../format';
import { useRoads } from '../hooks/useRoads';
import { useSize } from '../hooks/useSize';
import { drivenAt, lineOf, splitRoute } from '../progress';
import { TruckSign } from '../TruckSign';
import type { Look } from './look';
import type { LngLat } from './style';

type Line = PictureProps['lines'][number];

const placeOf = (c: City): LngLat => [c.lon, c.lat];

interface RoadProps {
  from: string;
  to: string;
  meters?: number;
  /** Null until the server has planned the road. */
  routeId: number | null;
  /** A truck that is on this road now. */
  truck?: { number: number; trip: Trip; now: number };
}

/** A drawing of one road with the cities around it. */
export function RoadMap({ from, to, meters, routeId, truck }: RoadProps) {
  const cities = useContext(Cities);
  const road = useRoads([routeId]).get(routeId ?? -1);
  const [start, goal] = [cities.get(from), cities.get(to)];
  if (!start || !goal) return null;
  const line = road ? lineOf(road) : [];
  const driven = road && truck ? splitRoute(road, drivenAt(truck.trip.segments, truck.now)) : null;
  return (
    <Picture label={`The road from ${start.name} to ${goal.name}`} fit={[placeOf(start), placeOf(goal), ...line]} start={start} goal={goal} meters={meters}
      lines={driven ? [{ kind: 'is-behind', points: line }, { kind: '', points: driven.ahead }] : [{ kind: '', points: line }]}
      truck={driven && truck ? { number: truck.number, at: driven.ahead[0]! } : undefined} />
  );
}

/** Where the loads in a list go. The one that the player points at shows its road. */
export function LoadsMap({ from, loads, pointed }: { from: string; loads: Freight[]; pointed: Look | null }) {
  const cities = useContext(Cities);
  const road = useRoads([pointed?.routeId]).get(pointed?.routeId ?? -1);
  const start = cities.get(pointed?.from ?? from);
  if (!start) return null;
  const goals = [...new Set(loads.map((f) => f.to))].flatMap((id) => cities.get(id) ?? []);
  return (
    <Picture label={`Where the loads from ${start.name} go: ${goals.map((c) => c.name).join(', ')}`} fit={[...cities.values()].map(placeOf)}
      start={start} goal={pointed ? cities.get(pointed.to) : undefined} meters={pointed?.meters} known={goals}
      lines={[...goals.map((c): Line => ({ kind: 'is-hint', points: [placeOf(start), placeOf(c)] })), ...(road ? [{ kind: '', points: lineOf(road) } as const] : [])]} />
  );
}

interface PictureProps {
  label: string;
  /** Everything that has to be inside. */
  fit: LngLat[];
  lines: { kind: '' | 'is-behind' | 'is-hint'; points: LngLat[] }[];
  start: City;
  goal?: City;
  meters?: number;
  /** Other cities that matter here. The rest is grey. */
  known?: City[];
  truck?: { number: number; at: LngLat };
}

const edge = { top: 58, right: 28, bottom: 58, left: 28 };
/** About as wide as the letters are. It only has to be good enough to keep names apart. */
const widthOf = (text: string, perLetter: number) => text.length * perLetter;
const path = (points: Point[]) => points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

function Picture(props: PictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const cities = useContext(Cities);
  return <div ref={box} className="road-map" role="img" aria-label={props.label}>{size && draw(props, size, [...cities.values()])}</div>;
}

function draw({ fit, lines, start, goal, meters, known = [], truck }: PictureProps, size: { width: number; height: number }, cities: City[]): ReactNode {
  const at = fitInto(fit, size, edge);
  const a = at(placeOf(start));
  const b = goal && at(placeOf(goal));
  // Each sign stands on the side of its city that the road does not come from.
  const up = b && b.y > a.y ? 1 : -1;
  const sign = (p: Point, side: number, width: number): Point => ({ x: Math.min(Math.max(p.x, width / 2 + 6), size.width - width / 2 - 6), y: p.y + side * 30 });
  const goalText = goal ? [goal.name, meters !== undefined && kilometres(meters)].filter(Boolean).join(' ') : '';
  const goalWidth = widthOf(goalText, 10) + 20;
  const startWidth = widthOf(start.name, 8);
  const startAt = sign(a, -up, startWidth);
  const goalAt = b && sign(b, up, goalWidth);
  const others = [...known, ...cities.filter((c) => !known.includes(c))].filter((c) => c !== start && c !== goal).map((c) => ({ name: c.name, isKnown: known.includes(c), p: at(placeOf(c)) }))
    .filter(({ p }) => p.x > 4 && p.x < size.width - 4 && p.y > 4 && p.y < size.height - 4);
  const signs: Label[] = [{ text: start.name, x: startAt.x - startWidth / 2, y: startAt.y, width: startWidth }];
  if (goalAt) signs.push({ text: goalText, x: goalAt.x - goalWidth / 2, y: goalAt.y, width: goalWidth });
  const road = lines.filter((l) => l.kind !== 'is-hint').flatMap((l) => l.points.map(at));
  // A name stands on the right of its city, or on the left if that is better.
  const labels = labelsThatFit(others.flatMap(({ name, p }): Label[] => {
    const width = widthOf(name, 7);
    return [{ text: name, x: p.x + 9, y: p.y, width }, { text: name, x: p.x - 9 - width, y: p.y, width }];
  }), { signs, road }, size);
  const truckAt = truck && at(truck.at);
  return (
    <>
      <svg width={size.width} height={size.height} aria-hidden="true">
        {lines.map((l, i) => l.kind !== 'is-hint' && <polyline key={i} className="edge" points={path(l.points.map(at))} />)}
        {lines.map((l, i) => <polyline key={i} className={`road ${l.kind}`} points={path(l.points.map(at))} />)}
        {others.map(({ name, isKnown, p }) => <circle key={name} className={isKnown ? 'known' : 'other'} cx={p.x} cy={p.y} r={isKnown ? 4.5 : 3.5} />)}
        {others.map(({ name, isKnown, p }) => {
          const l = labels.find((k) => k.text === name);
          return l && <text key={name} className={isKnown ? 'is-known' : undefined} x={l.x > p.x ? l.x : p.x - 9} y={l.y + 4.5} textAnchor={l.x > p.x ? 'start' : 'end'}>{name}</text>;
        })}
        {[a, b].map((p, i) => p && <circle key={i} className="end" cx={p.x} cy={p.y} r="5.5" />)}
      </svg>
      <span className="start-name" style={{ left: startAt.x, top: startAt.y }}>{start.name}</span>
      {goalAt && <span className="goal-sign" style={{ left: goalAt.x, top: goalAt.y }}>{goalText}</span>}
      {truckAt && <span className="truck-at" style={{ left: truckAt.x, top: truckAt.y }}><TruckSign number={truck!.number} /></span>}
    </>
  );
}
