import { useMemo, useState } from 'react';
import type { City, Trip, VehicleType } from '../api';
import { fitInto, flat, type Point } from '../drawing';
import type { LngLat } from '../map/style';
import { positionAt, type Roads, splitTrip, waysOf } from '../progress';
import { marksOf } from '../road/marks';
import { Icon } from '../Icon';
import { TruckSign } from '../TruckSign';

/** So much of the land is in the picture from left to right, in km: beside the vehicle, and around that of another company. */
const across = { near: 9, others: 170 };
const earth = 6371;

interface Props {
  trip: Trip;
  roads: Roads;
  cities: readonly City[];
  number: number;
  type: VehicleType;
  /** Of another company, one sees where it is and nothing of where it goes, as on the large map. */
  isMine: boolean;
  /** Changes once a second, and the picture with it. */
  tick: number;
  width: number;
  height: number;
}

/** A place in the picture around a middle, with so many km from side to side. North is up. */
export function around(middle: LngLat, km: number, { width, height }: { width: number; height: number }): (place: LngLat) => Point {
  const centre = flat(middle);
  const scale = (width * earth * Math.cos((middle[1] * Math.PI) / 180)) / km;
  return (place) => { const p = flat(place); return { x: width / 2 + (p.x - centre.x) * scale, y: height / 2 + (p.y - centre.y) * scale }; };
}

/** The part of a line that is in the picture, without points that are closer than a pixel or two. It begins at the first point and ends far outside. */
export function drawn(line: readonly LngLat[], at: (place: LngLat) => Point, { width, height }: { width: number; height: number }): string {
  const points: string[] = [];
  let last: Point | null = null;
  for (const place of line) {
    const p = at(place);
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1.5) continue;
    points.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    last = p;
    if (p.x < -width || p.x > 2 * width || p.y < -height || p.y > 2 * height) break;
  }
  return points.join(' ');
}

/** The small map of a ride. It is only a drawing without the land, because a second real map would take time from the 3D picture. */
export function RideMap({ trip, roads, cities, number, type, isMine, tick, width, height }: Props) {
  const [isWhole, setIsWhole] = useState(false);
  const size = { width, height };
  const stands = positionAt(trip, roads, tick);
  const ways = useMemo(() => (isMine ? waysOf(trip, roads) : []), [trip.id, trip.segments, roads, isMine]);
  const marks = useMemo(() => (isMine ? marksOf(trip, roads) : []), [trip.id, trip.segments, roads, isMine]);
  const whole = useMemo(() => {
    const all = ways.flat();
    return all.length > 1 ? fitInto(all, size, { top: 22, right: 22, bottom: 22, left: 22 }, 400_000) : null;
  }, [ways, width, height]);
  if (!stands) return null;
  const showsAll = isWhole && whole !== null;
  const at = showsAll ? whole : around(stands, isMine ? across.near : across.others, size);
  const parts = isMine ? splitTrip(trip, roads, tick) ?? [] : [];
  // Near by, each line is read from the vehicle on, until it leaves the picture.
  const behind = parts.flatMap((p) => p.behind ?? []).reverse();
  const ahead = parts.flatMap((p) => p.ahead ?? []);
  const goal = ways.at(-1)?.at(-1);
  const isInside = ({ x, y }: Point) => x > 4 && x < width - 4 && y > 4 && y < height - 4;
  const names = cities.map((c) => ({ name: c.name, p: at([c.lon, c.lat]) })).filter(({ p }) => isInside(p));
  const [truck, end] = [at(stands), goal && at(goal)];
  const picture = (
    <>
      <svg width={width} height={height} aria-hidden="true">
        {names.map(({ name, p }) => <g key={name}><circle className="city" cx={p.x} cy={p.y} r="3.5" />{!showsAll && <text x={p.x > width * 0.6 ? p.x - 8 : p.x + 8} y={p.y + 4} textAnchor={p.x > width * 0.6 ? 'end' : 'start'}>{name}</text>}</g>)}
        <polyline className="is-behind" points={drawn(behind, at, size)} />
        <polyline className="is-ahead" points={drawn(ahead, at, size)} />
        {end && isInside(end) && <circle className="goal" cx={end.x} cy={end.y} r="5.5" />}
      </svg>
      {marks.map((m, i) => ({ ...m, i, p: at(m.at) })).filter(({ p }) => isInside(p)).map(({ i, kind, p }) => <span key={i} className={`road-mark is-${kind}`} style={{ left: p.x, top: p.y }}><Icon name={kind === 'wait' || kind === 'repair' ? 'warning' : kind} /></span>)}
      <span style={{ left: truck.x, top: truck.y }}><TruckSign number={number} type={type} isForeign={!isMine} /></span>
    </>
  );
  if (!whole) return <div className="ride-map" style={size} role="img" aria-label="Map with the vehicle">{picture}</div>;
  return <button type="button" className="ride-map" style={size} aria-label={showsAll ? 'Map of the whole trip. Show the vehicle from near by' : 'Map around the vehicle. Show the whole trip'} title={showsAll ? 'Closer' : 'The whole trip'} onClick={() => setIsWhole(!isWhole)}>{picture}</button>;
}
