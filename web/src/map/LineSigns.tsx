import type { Map as MapLibre, Marker } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../Icon';
import type { Carrier, Line } from '../lines/api';
import { wagonKindsOf, wagonsOf, whereIs } from '../lines/carrier';
import { signText } from '../lines/doing';
import { berthId } from '../lines/berths';
import { flightOf } from '../lines/flight';
import { loadGround, taxiOf, wayWith } from '../lines/ground';
import { type Colours, firstLook } from '../lines/look';
import { isThere, otherOnLand, useTraffic } from '../lines/traffic';
import { placeAt, type Way, wayOf } from '../lines/way';
import '../lines/lines.css';
import { landOf, type TrainOnLand } from './land';
import { Pin } from './Pin';
import { drawOthers, drawRoads } from './style';

interface Props {
  map: MapLibre;
  isShown: boolean;
  lines: readonly Line[];
  company: Colours;
  now: () => number;
  /** The same once a second. */
  tick: number;
  /** How many times the game is quicker than the real world. */
  speed: number;
  onSelect?: (line: Line['id'], carrier: number) => void;
}

const icons = { train: 'rail', boat: 'port', plane: 'plane' } as const;

/** Which way it is on now, and how far. A plane can also circle, fly to another airport, or stand there. */
export function spotOf(c: Carrier, line: Line, way: Way, now: number): { way: Way; meters: number; isBack: boolean } {
  const { meters, isBack } = whereIs(c, line, now);
  if (line.kind !== 'plane') return { way: withStays(c, way), meters, isBack };
  // It rolls to the runway before it departs, if the server plans that.
  const isGone = !!c.trip && now >= Math.min(c.trip.departsAt, c.trip.parts[0]?.startsAt ?? Infinity);
  const other = line.alternate;
  if (other && (isGone ? null : c.trip?.from ?? c.stop) === other.id) return { way: wayOf([other.at, [other.at[0] + 0.02, other.at[1]]], 1400), meters: 0, isBack: false };
  if (c.trip && isGone) return flightOf(c.trip.parts, way, isBack, now);
  const stand = c.stand ? taxiOf(c.stand) : null;
  return stand ? { way: stand, meters: stand.push ? 0 : stand.meters, isBack: false } : { way, meters, isBack };
}
/** Side tracks and places at the bank where it waits on this trip. */
const withStays = ({ trip }: Carrier, way: Way): Way => (trip ? wayWith(way, trip.parts.flatMap((p) => p.ground?.way ?? [])) : way);

/** The lines with own trains, and the trains on them. The server only sends times, so the page moves them. */
export function LineSigns({ map, isShown, lines, company, now, tick, speed, onSelect }: Props) {
  const pins = useRef(new Map<string, Marker>());
  const used = useMemo(() => lines.filter((l) => l.carriers.length > 0), [lines]);
  const { name, main, second } = company;
  const looks = useMemo(() => new Map(used.flatMap((l) => l.carriers.map((c) => [`${l.id} ${c.id}`, firstLook(l, c, { name, main, second })]))), [used, name, main, second]);
  const ways = useMemo(() => new Map(used.map((l) => [l.id, wayOf(l.points, l.meters)])), [used]);
  const others = useTraffic(useMemo(() => used.map((l) => l.id), [used]), isShown, speed, now);
  const [hasGround, setHasGround] = useState(false);
  const needsGround = used.length > 0;
  // Without them, everything stays on its line.
  useEffect(() => { if (needsGround) loadGround().then(() => setHasGround(true), () => {}); }, [needsGround]);
  useEffect(() => {
    drawRoads(map, 'rail', used.map((l) => [...l.points]));
    return () => drawRoads(map, 'rail', []);
  }, [map, used]);

  useEffect(() => {
    if (!isShown) return;
    const onLand = used.flatMap((line) => (line.kind === 'plane' ? [] : line.carriers.map((c): TrainOnLand => ({
      id: c.id, kind: line.kind, way: withStays(c, ways.get(line.id)!), head: (later) => whereIs(c, line, now() + later).meters, isBack: whereIs(c, line, now()).isBack, look: looks.get(`${line.id} ${c.id}`)!, loads: wagonsOf(c, line), wagons: wagonKindsOf(c, line), berths: [berthId(line.id, false), berthId(line.id, true)],
    }))));
    let drawnAt = -Infinity;
    let frame = requestAnimationFrame(function move() {
      frame = requestAnimationFrame(move);
      const t = now();
      const inAir: TrainOnLand[] = [];
      for (const line of used) for (const c of line.carriers) {
        const { way, meters, isBack } = spotOf(c, line, ways.get(line.id)!, t);
        pins.current.get(`${line.id} ${c.id}`)?.setLngLat(placeAt(way, meters));
        if (line.kind === 'plane') inAir.push({ id: c.id, kind: 'plane', way, head: () => meters, isBack, look: looks.get(`${line.id} ${c.id}`)!, loads: [] });
      }
      const there = used.flatMap((line) => (others.get(line.id) ?? []).filter((m) => isThere(m, t)).map((m) => otherOnLand(m, ways.get(line.id)!, t, line.id)));
      landOf(map)?.trains([...onLand, ...inAir, ...there]);
      // On the flat map they are dots, and once a second is enough for them.
      if (t - drawnAt > 1000) { drawnAt = t; drawOthers(map, there.map((o) => placeAt(o.way, o.head(0)))); }
    });
    return () => { cancelAnimationFrame(frame); drawOthers(map, []); };
  }, [map, isShown, used, ways, looks, now, hasGround, others]);

  return used.flatMap((line) => line.carriers.map((c) => {
    const spot = spotOf(c, line, ways.get(line.id)!, tick);
    const text = signText(line, c, tick);
    const key = `${line.id} ${c.id}`;
    return (
      <Pin key={key} map={map} at={placeAt(spot.way, spot.meters)} layer={5} onReady={(m) => { if (m) pins.current.set(key, m); else pins.current.delete(key); }}>
        <button type="button" className={`carrier-pin${c.trip?.emergency && !c.trip.emergency.goesOnAt ? ' is-trouble' : ''}`} style={{ '--paint': company.main } as React.CSSProperties} aria-label={text} title={text} onClick={() => onSelect?.(line.id, c.id)}>
          <Icon name={icons[line.kind]} /><b>{c.number}</b>
        </button>
      </Pin>
    );
  }));
}
