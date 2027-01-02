import type { Map as MapLibre, MapMouseEvent, Marker } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../Icon';
import type { Carrier, Line } from '../lines/api';
import { lineFor, lineOf, wagonKindsOf, wagonsOf, wayOfLine, whereIs } from '../lines/carrier';
import { signText } from '../lines/doing';
import { berthId } from '../lines/berths';
import { flightOf } from '../lines/flight';
import { loadGround, taxiOf, wayWith } from '../lines/ground';
import { type Colours, firstLook } from '../lines/look';
import { nearestTo, type Other, otherName } from '../lines/others';
import { isThere, type Movement, otherOnLand, spotOfOther } from '../lines/traffic';
import { placeAt, type Way, wayOf } from '../lines/way';
import { kindOf, nameOf } from '../lines/words';
import '../lines/lines.css';
import { landOf, type TrainOnLand } from './land';
import { lookInto, useLevel } from './near';
import { Pin } from './Pin';
import { groupText, standsOf } from './rows';
import { drawOthers, drawRoads } from './style';

interface Props {
  map: MapLibre;
  isShown: boolean;
  lines: readonly Line[];
  company: Colours;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onSelect?: (line: Line['id'], carrier: number) => void;
  /** The own one that the player looks at. */
  selected?: number | undefined;
  /** The traffic of others, see `useTraffic`. */
  traffic: ReadonlyMap<Line['id'], readonly Movement[]>;
  /** One of them that is chosen. It gets a sign, and stays for who rides along until the end. */
  other?: Other;
  onOther?: (line: Line['id'], id: string) => void;
  /** Ferries at sea, for the land in 3D. Their signs are not in here. */
  ships?: () => readonly TrainOnLand[];
}

const labelled = (text: string) => ({ 'aria-label': text, title: text });
const icons = { train: 'rail', boat: 'port', plane: 'plane', ship: 'ferry' } as const;

/** Which way it is on now, and how far. A plane can also circle, fly to another airport, or stand there. */
export function spotOf(c: Carrier, line: Line, way: Way, now: number): { way: Way; meters: number; isBack: boolean } {
  const own = lineOf(line, c);
  if (own !== line) { const { meters, isBack } = whereIs(c, own, now); return { way: wayOfLine(own), meters, isBack }; }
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
/** So far apart are the signs of two that stand at one stop, in pixels. */
const apart = 56;
/** Whether it stands at its stop, and not on its way. A plane rolls to the runway before it departs. */
export const isStanding = ({ stop, trip }: Pick<Carrier, 'stop' | 'trip'>, now: number): boolean => stop !== null && !(trip && now >= Math.min(trip.departsAt, trip.parts.find((p) => p.fromMeters !== p.toMeters || p.ground)?.startsAt ?? Infinity));

/** Side tracks and places at the bank where it waits on this trip. */
const withStays = ({ trip }: Carrier, way: Way): Way => (trip ? wayWith(way, trip.parts.flatMap((p) => p.ground?.way ?? [])) : way);

/** The lines with own trains, and the trains on them. The server only sends times, so the page moves them. */
export function LineSigns({ map, isShown, lines, company, now, tick, onSelect, selected, traffic: others, other, onOther, ships }: Props) {
  const pins = useRef(new Map<string, Marker>());
  const wayFor = (line: Line, m: Pick<Movement, 'isSheltered'>) => wayOfLine(lineFor(line, m.isSheltered));
  const used = useMemo(() => lines.filter((l) => l.carriers.length > 0), [lines]);
  const { name, main, second } = company;
  const looks = useMemo(() => new Map(used.flatMap((l) => l.carriers.map((c) => [`${l.id} ${c.id}`, firstLook(l, c, { name, main, second })]))), [used, name, main, second]);
  const ways = useMemo(() => new Map(used.map((l) => [l.id, wayOf(l.points, l.meters)])), [used]);
  const latest = useRef({ other, onOther, ships });
  latest.current = { other, onOther, ships };
  const otherPin = useRef<Marker | null>(null);
  const [hasGround, setHasGround] = useState(false);
  const needsGround = used.length > 0;
  // Without them, everything stays on its line.
  useEffect(() => { if (needsGround) loadGround().then(() => setHasGround(true), () => {}); }, [needsGround]);
  useEffect(() => {
    drawRoads(map, 'rail', used.flatMap((l) => [[...l.points], ...(l.carriers.some((c) => lineOf(l, c) !== l) ? [[...lineFor(l, true).points]] : [])]));
    return () => drawRoads(map, 'rail', []);
  }, [map, used]);

  useEffect(() => {
    if (!isShown) return;
    const onLand = used.flatMap((line) => (line.kind === 'plane' ? [] : line.carriers.map((c): TrainOnLand => ({
      id: c.id, kind: line.kind, way: lineOf(line, c) === line ? withStays(c, ways.get(line.id)!) : wayOfLine(lineOf(line, c)), head: (later) => whereIs(c, lineOf(line, c), now() + later).meters, isBack: whereIs(c, line, now()).isBack, look: looks.get(`${line.id} ${c.id}`)!, loads: wagonsOf(c, line), wagons: wagonKindsOf(c, line), berths: [berthId(line.id, false), berthId(line.id, true)],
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
      const there = used.flatMap((line) => (others.get(line.id) ?? []).filter((m) => isThere(m, t)).map((m) => otherOnLand(m, wayFor(line, m), t, line.id)));
      const chosen = latest.current.other;
      // Who rides along stays with it after its last part, until he leaves.
      if (chosen && ways.has(chosen.line.id) && !isThere(chosen.movement, t)) there.push(otherOnLand(chosen.movement, wayFor(chosen.line, chosen.movement), chosen.movement.parts.at(-1)!.endsAt - 1, chosen.line.id));
      landOf(map)?.trains([...onLand, ...inAir, ...there, ...(latest.current.ships?.() ?? [])]);
      if (chosen && ways.has(chosen.line.id)) { const { way, meters } = spotOfOther(chosen.movement, wayFor(chosen.line, chosen.movement), t); otherPin.current?.setLngLat(placeAt(way, meters)); }
      // On the flat map they are dots, and once a second is enough for them.
      if (t - drawnAt > 1000) { drawnAt = t; drawOthers(map, there.map((o) => placeAt(o.way, o.head(0)))); }
    });
    return () => { cancelAnimationFrame(frame); drawOthers(map, []); };
  }, [map, isShown, used, ways, looks, now, hasGround, others]);

  // The others are only points on the map, so a click looks for the nearest one.
  useEffect(() => {
    if (!isShown) return;
    const find = (e: MapMouseEvent) => {
      const t = now();
      const all = used.flatMap((line) => (others.get(line.id) ?? []).filter((m) => isThere(m, t)).map((m) => { const { way, meters } = spotOfOther(m, wayFor(line, m), t); return { line, m, at: map.project(placeAt(way, meters)) }; }));
      return nearestTo(all, e.point);
    };
    const click = (e: MapMouseEvent) => { const one = e.originalEvent.target === map.getCanvas() ? find(e) : undefined; if (one) latest.current.onOther?.(one.line.id, one.m.id); };
    const move = (e: MapMouseEvent) => { if (latest.current.onOther) map.getCanvas().style.cursor = find(e) ? 'pointer' : ''; };
    map.on('click', click);
    map.on('mousemove', move);
    return () => { map.off('click', click); map.off('mousemove', move); };
  }, [map, isShown, used, ways, others, now]);
  // All that stand at one stop lie on each other, also those of two lines. So they stand side by side, or share one sign, as the vehicles in a city do.
  const level = useLevel(map);
  const stands = standsOf(used.flatMap((line) => line.carriers.map((c) => ({ id: c.id, companyId: 0, cityId: isStanding(c, tick) ? c.stop : null, placeId: null, name: nameOf(line.kind, c) }))), 0, level, selected);
  // Planes stand beside each other on the airport, and from so near one sees that.
  const isClose = map.getZoom() > 13;
  const spot = other && ways.has(other.line.id) ? spotOfOther(other.movement, wayFor(other.line, other.movement), tick) : null;
  const sign = spot && other && (
    <Pin key="other" map={map} at={placeAt(spot.way, spot.meters)} layer={6} onReady={(m) => { otherPin.current = m; }}>
      <span className="carrier-pin is-other"><Icon name={icons[other.line.kind]} />{otherName(other.movement)}</span>
    </Pin>
  );
  return [sign, ...used.flatMap((line) => line.carriers.map((c) => {
    const spot = spotOf(c, line, ways.get(line.id)!, tick);
    const text = signText(line, c, tick);
    const key = `${line.id} ${c.id}`;
    const stand = stands.get(c.id);
    if (!stand && isStanding(c, tick)) return null; // another sign shows it
    const at = placeAt(spot.way, spot.meters);
    if (stand?.group) return (
      <Pin key={key} map={map} at={at} layer={5}>
        <button type="button" className="carrier-pin is-group" style={{ '--paint': company.main } as React.CSSProperties} {...labelled(groupText(stand.group, true, `${kindOf[line.kind].low}s`))} onClick={() => lookInto(map, at)}>
          <Icon name={icons[line.kind]} /><b className="how-many">{stand.group.length}</b>
        </button>
      </Pin>
    );
    return (
      <Pin key={key} map={map} at={at} layer={5} onReady={(m) => { if (m) pins.current.set(key, m); else pins.current.delete(key); }}>
        <button type="button" className={`carrier-pin${c.trip?.emergency && !c.trip.emergency.goesOnAt ? ' is-trouble' : ''}`} style={{ '--paint': company.main, ...(stand?.row && !(c.stand && isClose) && { translate: `${stand.row * apart}px` }) } as React.CSSProperties} {...labelled(text)} onClick={() => onSelect?.(line.id, c.id)}>
          <Icon name={icons[line.kind]} /><b>{c.number}</b>
        </button>
      </Pin>
    );
  }))];
}
