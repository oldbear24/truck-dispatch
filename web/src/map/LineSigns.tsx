import type { Map as MapLibre, Marker } from 'maplibre-gl';
import { useEffect, useMemo, useRef } from 'react';
import { Icon } from '../Icon';
import type { Line } from '../lines/api';
import { signText, wagonsOf, whereIs } from '../lines/carrier';
import { placeAt, wayOf } from '../lines/way';
import '../lines/lines.css';
import { landOf, type TrainOnLand } from './land';
import { Pin } from './Pin';
import { drawRoads } from './style';

interface Props {
  map: MapLibre;
  isShown: boolean;
  lines: readonly Line[];
  /** The main colour of the company. */
  paint: string;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onSelect?: (line: Line['id'], carrier: number) => void;
}

const icons = { train: 'rail', boat: 'port', plane: 'plane' } as const;

/** The lines with own trains, and the trains on them. The server only sends times, so the page moves them. */
export function LineSigns({ map, isShown, lines, paint, now, tick, onSelect }: Props) {
  const pins = useRef(new Map<string, Marker>());
  const used = useMemo(() => lines.filter((l) => l.carriers.length > 0), [lines]);
  const ways = useMemo(() => new Map(used.map((l) => [l.id, wayOf(l.points, l.meters)])), [used]);
  useEffect(() => {
    drawRoads(map, 'rail', used.map((l) => [...l.points]));
    return () => drawRoads(map, 'rail', []);
  }, [map, used]);

  useEffect(() => {
    if (!isShown) return;
    const onLand = used.flatMap((line) => line.carriers.map((c): TrainOnLand => ({
      id: c.id, kind: line.kind, way: ways.get(line.id)!, head: (later) => whereIs(c, line, now() + later).meters, isBack: whereIs(c, line, now()).isBack, paint, loads: wagonsOf(c, line),
    })));
    let frame = requestAnimationFrame(function move() {
      frame = requestAnimationFrame(move);
      const t = now();
      for (const line of used) for (const c of line.carriers) pins.current.get(`${line.id} ${c.id}`)?.setLngLat(placeAt(ways.get(line.id)!, whereIs(c, line, t).meters));
      landOf(map)?.trains(onLand);
    });
    return () => cancelAnimationFrame(frame);
  }, [map, isShown, used, ways, paint, now]);

  return used.flatMap((line) => line.carriers.map((c) => {
    const { meters, isMoving } = whereIs(c, line, tick);
    const text = signText(c, line, isMoving);
    const key = `${line.id} ${c.id}`;
    return (
      <Pin key={key} map={map} at={placeAt(ways.get(line.id)!, meters)} layer={5} onReady={(m) => { if (m) pins.current.set(key, m); else pins.current.delete(key); }}>
        <button type="button" className={`carrier-pin${c.trip?.emergency && !c.trip.emergency.goesOnAt ? ' is-trouble' : ''}`} style={{ '--paint': paint } as React.CSSProperties} aria-label={text} title={text} onClick={() => onSelect?.(line.id, c.id)}>
          <Icon name={icons[line.kind]} /><b>{c.number}</b>
        </button>
      </Pin>
    );
  }));
}
