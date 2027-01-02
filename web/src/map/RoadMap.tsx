import { type ReactNode, useContext, useRef } from 'react';
import type { City, Detour, Freight, Leg, Place, Segment, Stop, Trip, VehicleType } from '../api';
import { stopLines } from '../road/stops';
import { Cities, Places, useCityOfPlace, usePlaceName } from '../cities';
import { type Label, type Point, fitInto, freeCorner, labelsThatFit } from '../drawing';
import { kilometres, roadText } from '../format';
import { useRoads } from '../hooks/useRoads';
import { useSize } from '../hooks/useSize';
import { Icon, type IconName } from '../Icon';
import { type Drive, approachOf, endsOf, isFetching, mainMeters } from '../legs';
import { isLocal } from '../names';
import { shortPlaceName } from '../places';
import { lineOf, positionAt, splitTrip, waysOf } from '../progress';
import { type Mark, marksOf } from '../road/marks';
import { TruckSign } from '../TruckSign';
import type { Look } from './look';
import { placesAround } from './start';
import type { LngLat } from './style';

type Line = PictureProps['lines'][number];

const pointOf = ({ lon, lat }: City | Place): LngLat => [lon, lat];
const cityEnd = (c: City, place?: Place): End => ({ name: c.name, at: pointOf(place ?? c) });
const placeEnd = (p: Place): End => ({ name: shortPlaceName(p.name), at: pointOf(p) });

interface RoadProps {
  /** Cities. */
  from: string;
  /** It begins at the road, and not in a city. */
  fromStop?: Stop | null;
  to: string;
  legs: Drive[];
  /** How the server has planned it: with the stops, and the roads to them. */
  plan?: { legs: Leg[]; segments?: Segment[]; detours?: Detour[] };
  /** A truck that is on this road now. */
  truck?: { number: number; type: VehicleType; trip: Trip; now: number };
}

/** A drawing of the road of one trip with the cities around it. A short drive to the load is also shown from near by. */
export function RoadMap({ from: city, fromStop, to, legs, plan, truck }: RoadProps) {
  const [cities, places] = [useContext(Cities), useContext(Places)];
  const placeName = usePlaceName();
  const cityOfPlace = useCityOfPlace();
  const roads = useRoads([...legs, ...(plan?.detours ?? [])].map((l) => l.routeId));
  // An empty trip from a stop at the road begins only there.
  const isStop = fromStop != null && !legs.some((l) => l.loaded);
  const from = isStop ? '' : city;
  const [start, goal] = [isStop ? { ...cities.get(to)!, name: stopLines(fromStop)[0], lon: fromStop.lon, lat: fromStop.lat, places: [] } : cities.get(from), cities.get(to)];
  if (!start || !goal) return null;
  const ends = endsOf(legs);
  const approach = approachOf(legs);
  const kindOf = (l: Drive) => (approach && !l.loaded ? 'is-empty' : '');
  const parts = truck && splitTrip(truck.trip, roads, truck.now);
  const ways = plan?.segments && waysOf({ ...plan, segments: plan.segments }, roads);
  const atSea = legs.flatMap(({ sea, routeId }): Line[] => (sea ? [{ kind: 'is-sea', points: lineOf((roads.get(routeId ?? '') ?? []).filter(([, , ms]) => ms === sea.atMs || ms === sea.atMs + 1)) }] : []));
  const whole = legs.map((l, i): Line => ({ kind: kindOf(l), points: ways?.[i] ?? lineOf(roads.get(l.routeId ?? '') ?? []) }));
  const lines = parts ? [
    ...parts.flatMap((p): Line[] => (p.behind ? [{ kind: 'is-behind', points: p.behind }] : [])),
    ...parts.flatMap((p, i): Line[] => (p.ahead ? [{ kind: kindOf(legs[i]!), points: p.ahead }] : [])), ...atSea,
  ] : [...whole, ...atSea];
  const stands = truck && positionAt(truck.trip, roads, truck.now);
  const sign = stands && { number: truck.number, type: truck.type, at: stands };
  // From another city, or from near by, the empty drive is large enough in the drawing itself.
  const isFar = approach !== null && cityOfPlace(approach.fromPlace) !== cityOfPlace(approach.toPlace);
  const isClose = isLocal({ from, to }) && places.has(ends.from ?? '') && places.has(ends.to ?? '');
  const isNear = !isClose && !isFar && approach !== null && whole[0]!.points.length > 1 && (!truck || isFetching(truck.trip, truck.now));
  const [startsAt, endsAt] = [places.get(ends.from ?? '') ?? start, places.get(ends.to ?? '') ?? goal];
  const stops = legs.flatMap((l) => places.get(l.fromPlace ?? '') ?? []).filter((p) => p !== startsAt).map(pointOf);
  const [first, last] = isClose ? [placeEnd(startsAt as Place), placeEnd(endsAt as Place)] : [cityEnd(start, startsAt as Place), cityEnd(goal, endsAt as Place)];
  return (
    <Picture label={`The road from ${first.name} to ${last.name}${approach ? `, after ${kilometres(approach.meters)} empty to ${placeName(approach.toPlace)}` : ''}`}
      fit={[pointOf(startsAt), pointOf(endsAt), ...stops, ...whole.flatMap((l) => l.points)]} lines={lines} stops={stops} marks={plan && marksOf(plan, roads)}
      start={first} goal={last} others={isClose ? start.places.map(placeEnd) : [...cities.values()].map((c) => cityEnd(c))} isClose={isClose} meters={mainMeters(legs)} hasFerry={atSea.length > 0} truck={isNear ? undefined : sign}
      near={isNear ? { lines: lines.slice(0, parts ? 2 : 1), fit: whole[0]!.points, text: `First ${kilometres(approach.meters)} empty`, icon: places.get(approach.toPlace ?? '')?.kind, truck: sign } : undefined} />
  );
}

/** Where the loads in a list go. The one that the player points at shows its road. */
export function LoadsMap({ from, loads, pointed }: { from: string; loads: Freight[]; pointed: Look | null }) {
  const [cities, places] = [useContext(Cities), useContext(Places)];
  const road = useRoads([pointed?.routeId]).get(pointed?.routeId ?? '');
  const start = cities.get(pointed?.from ?? from);
  if (!start) return null;
  const local = loads.filter(isLocal);
  if (pointed ? pointed.from === pointed.to : loads.length > 0 && local.length === loads.length) {
    const ends = local.map((f) => [places.get(f.fromPlace), places.get(f.toPlace)]).filter((e): e is [Place, Place] => e.every((p) => p !== undefined));
    const [first, last] = [places.get(pointed?.fromPlace ?? ''), places.get(pointed?.toPlace ?? '')];
    return (
      <Picture label={`Where the loads in and around ${start.name} go: ${[...new Set(ends.map(([, p]) => placeEnd(p).name))].join(', ')}`} fit={start.places.map(pointOf)} isClose
        start={first && placeEnd(first)} goal={last && placeEnd(last)} meters={pointed?.meters} known={[...new Set(ends.flat())].map(placeEnd)} others={start.places.map(placeEnd)}
        lines={[...ends.map(([a, b]): Line => ({ kind: 'is-hint', points: [pointOf(a), pointOf(b)] })), ...(road ? [{ kind: '', points: lineOf(road) } as const] : [])]} />
    );
  }
  const goal = pointed ? cities.get(pointed.to) : undefined;
  const goals = [...new Set(loads.map((f) => f.to))].flatMap((id) => cities.get(id) ?? []);
  return (
    <Picture label={`Where the loads from ${start.name} go: ${goals.map((c) => c.name).join(', ')}`} fit={placesAround([...cities.values()], [start.id, ...goals.map((c) => c.id), ...(goal ? [goal.id] : [])]) ?? [...cities.values()].map(pointOf)}
      start={cityEnd(start, places.get(pointed?.fromPlace ?? ''))} goal={goal && cityEnd(goal, places.get(pointed?.toPlace ?? ''))}
      meters={pointed?.meters} known={goals.map((c) => cityEnd(c))} others={[...cities.values()].map((c) => cityEnd(c))}
      lines={[...goals.map((c): Line => ({ kind: 'is-hint', points: [pointOf(start), pointOf(c)] })), ...(road ? [{ kind: '', points: lineOf(road) } as const] : [])]} />
  );
}

/** A city or a place with its name. A road between two cities ends at places, but the drawing names only the cities. */
interface End { name: string; at: LngLat }

interface PictureProps {
  label: string;
  /** Everything that has to be inside. */
  fit: LngLat[];
  lines: { kind: '' | 'is-behind' | 'is-hint' | 'is-empty' | 'is-sea'; points: LngLat[] }[];
  /** Missing while the player looks at loads from several places. */
  start?: End;
  goal?: End;
  meters?: number;
  /** A part of the way goes over the sea. */
  hasFerry?: boolean;
  /** Where the truck also stops, or where it comes from. */
  stops?: LngLat[];
  /** Where it takes a break, and what holds it up. */
  marks?: Mark[];
  /** Others that matter here. */
  known?: End[];
  /** Everything else that has a name. It is grey. */
  others: End[];
  /** In and around one city. */
  isClose?: boolean;
  truck?: Sign;
  /** A part of the road that is too short to see. It is drawn again in a corner. */
  near?: Near;
}

interface Sign { number: number; type: VehicleType; at: LngLat }

interface Near {
  lines: PictureProps['lines'];
  fit: LngLat[];
  text: string;
  /** Of the place where it ends. */
  icon?: IconName;
  truck?: Sign;
}

const edge = { top: 58, right: 28, bottom: 58, left: 28 };
/** About as wide as the letters are. It only has to be good enough to keep names apart. */
const widthOf = (text: string, perLetter: number) => text.length * perLetter;
const path = (points: Point[]) => points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

function Picture(props: PictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  return <div ref={box} className="road-map" role="img" aria-label={props.label}>{size && draw(props, size)}</div>;
}

function draw({ fit, lines, start, goal, meters, hasFerry = false, stops = [], marks = [], known = [], others: rest, isClose, truck, near }: PictureProps, size: { width: number; height: number }): ReactNode {
  const at = fitInto(fit, size, edge, isClose ? 400_000 : undefined);
  const a = start && at(start.at);
  const b = goal && at(goal.at);
  // Each sign stands on the side of its city that the road does not come from.
  const up = a && b && b.y > a.y ? 1 : -1;
  const sign = (p: Point, side: number, width: number): Point => ({ x: Math.min(Math.max(p.x, width / 2 + 6), size.width - width / 2 - 6), y: p.y + side * 30 });
  const goalText = goal ? [goal.name, meters !== undefined && roadText(meters, hasFerry)].filter(Boolean).join(' ') : '';
  const goalWidth = widthOf(goalText, 10) + 20;
  const startWidth = widthOf(start?.name ?? '', 8);
  const startAt = a && sign(a, -up, startWidth);
  const goalAt = b && sign(b, up, goalWidth);
  const isKnown = (name: string) => known.some((k) => k.name === name);
  const others = [...known, ...rest.filter((c) => !isKnown(c.name))].filter((c) => c.name !== start?.name && c.name !== goal?.name).map((c) => ({ name: c.name, isKnown: isKnown(c.name), p: at(c.at) }))
    .filter(({ p }) => p.x > 4 && p.x < size.width - 4 && p.y > 4 && p.y < size.height - 4);
  const signs: Label[] = [];
  if (start && startAt) signs.push({ text: start.name, x: startAt.x - startWidth / 2, y: startAt.y, width: startWidth });
  if (goalAt) signs.push({ text: goalText, x: goalAt.x - goalWidth / 2, y: goalAt.y, width: goalWidth });
  const roads = lines.filter((l) => l.kind !== 'is-hint').map((l) => l.points.map(at));
  const beside = marks.map((m) => ({ ...m, p: at(m.at) }));
  signs.push(...beside.map(({ p }): Label => ({ text: '', x: p.x - 10, y: p.y, width: 20, height: 20 })));
  const nearAt = near && freeCorner(nearSize, roads, signs, size);
  if (nearAt) signs.push({ text: '', x: nearAt.x, y: nearAt.y + nearSize.height / 2, ...nearSize });
  // A city below the small picture would only show half of its sign.
  const dots = others.filter(({ p }) => !nearAt || p.x < nearAt.x - 6 || p.x > nearAt.x + nearSize.width + 6 || p.y < nearAt.y - 6 || p.y > nearAt.y + nearSize.height + 6);
  // A name stands on the right of its city, or on the left if that is better.
  const labels = labelsThatFit(dots.flatMap(({ name, p }): Label[] => {
    const width = widthOf(name, 7);
    return [{ text: name, x: p.x + 9, y: p.y, width }, { text: name, x: p.x - 9 - width, y: p.y, width }];
  }), { signs: [...signs, ...dots.map(({ p }): Label => ({ text: '', x: p.x - 5, y: p.y, width: 10, height: 10 }))], road: roads.flat() }, size);
  const truckAt = truck && at(truck.at);
  return (
    <>
      <svg width={size.width} height={size.height} aria-hidden="true">
        {lines.map((l, i) => l.kind !== 'is-hint' && l.kind !== 'is-sea' && <polyline key={i} className="edge" points={path(l.points.map(at))} />)}
        {lines.map((l, i) => <polyline key={i} className={`road ${l.kind}`} points={path(l.points.map(at))} />)}
        {dots.map(({ name, isKnown, p }) => <circle key={name} className={isKnown ? 'known' : 'other'} cx={p.x} cy={p.y} r={isKnown ? 4.5 : 3.5} />)}
        {dots.map(({ name, isKnown, p }) => {
          const l = labels.find((k) => k.text === name);
          return l && <text key={name} className={isKnown ? 'is-known' : undefined} x={l.x > p.x ? l.x : p.x - 9} y={l.y + 4.5} textAnchor={l.x > p.x ? 'start' : 'end'}>{name}</text>;
        })}
        {stops.map(at).map((p, i) => <circle key={i} className="stop" cx={p.x} cy={p.y} r="3.5" />)}
        {[a, b].map((p, i) => p && <circle key={i} className="end" cx={p.x} cy={p.y} r="5.5" />)}
      </svg>
      {startAt && <span className="start-name" style={{ left: startAt.x, top: startAt.y }}>{start!.name}</span>}
      {goalAt && <span className="goal-sign" style={{ left: goalAt.x, top: goalAt.y }}>{goalText}</span>}
      {beside.map(({ kind, text, p }, i) => <span key={i} className={`road-mark is-${kind}`} style={{ left: p.x, top: p.y }} title={text}><Icon name={kind === 'wait' || kind === 'repair' ? 'warning' : kind} /></span>)}
      {truckAt && <span style={{ left: truckAt.x, top: truckAt.y }}><TruckSign number={truck!.number} type={truck!.type} /></span>}
      {nearAt && <Corner {...near} at={nearAt} />}
    </>
  );
}

const nearSize = { width: 148, height: 112 };
const nearEdge = { top: 20, right: 24, bottom: 42, left: 24 };

/** The short drive before loading, from near by. */
function Corner({ lines, fit, text, icon, truck, at: { x, y } }: Near & { at: Point }) {
  const at = fitInto(fit, nearSize, nearEdge, 120_000);
  const [start, goal] = [at(fit[0]!), at(fit.at(-1)!)];
  const truckAt = truck && at(truck.at);
  return (
    <div className="near" style={{ left: x, top: y, ...nearSize }}>
      <svg width={nearSize.width} height={nearSize.height}>
        {lines.map((l, i) => <polyline key={i} className={`road ${l.kind}`} points={path(l.points.map(at))} />)}
        <circle className="stop" cx={start.x} cy={start.y} r="4.5" />
      </svg>
      <span className="place-sign" style={{ left: goal.x, top: goal.y }}>{icon && <Icon name={icon} />}</span>
      {truckAt && <span style={{ left: truckAt.x, top: truckAt.y }}><TruckSign number={truck!.number} type={truck!.type} /></span>}
      <p>{text}</p>
    </div>
  );
}
