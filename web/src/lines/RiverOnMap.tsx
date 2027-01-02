import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useMemo } from 'react';
import { Pin } from '../map/Pin';
import { drawRoads } from '../map/style';
import type { Line } from './api';
import { coloursOf, dayDepth, depthName, lockText } from './river';
import type { RiverMap } from './riverApi';
import './river.css';
import { placeAt, wayOf } from './way';

/** The river in its colours, its locks, and the place that decides. Only there, a number says how deep it is. */
export function RiverOnMap({ map, line, river, day, needsCm }: { map: MapLibre; line: Line; river: RiverMap; day: number; needsCm: number }) {
  const way = useMemo(() => wayOf(line.points, line.meters), [line]);
  const today = river.days[day] ?? river.days[0]!;
  const key = JSON.stringify([today.stretches, needsCm]);
  useEffect(() => {
    const colours = coloursOf(way, today, needsCm);
    for (const kind of ['deep', 'just', 'shallow'] as const) drawRoads(map, kind, colours[kind]);
    return () => { for (const kind of ['deep', 'just', 'shallow'] as const) drawRoads(map, kind, []); };
  }, [map, way, key]);
  const depth = dayDepth(today, river, needsCm);
  return (
    <>
      {river.locks.filter((l) => l.isAlways || today.isLockNeeded).map((l) => (
        <Pin key={l.name} map={map} at={placeAt(way, l.meters)} layer={4}><span className="lock-pin is-lock" title={`${l.name}: ${lockText(l)}`}><i aria-hidden="true" /><span>{l.name}</span></span></Pin>
      ))}
      <Pin map={map} at={placeAt(way, river.shallow.meters)} layer={5}><span className={`lock-pin is-${depth}`}>{river.shallow.name}<small>{today.isFlood ? 'Flood' : `${today.cm} cm, ${depthName[depth].toLowerCase()}`}</small></span></Pin>
    </>
  );
}
