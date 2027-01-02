import type { Map as MapLibre, Marker } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { Truck } from '../api';
import { clock, duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { useView } from '../map/near';
import { Pin } from '../map/Pin';
import { PinCard } from '../map/PinCard';
import { drawRoads } from '../map/style';
import { ferries, placeOfShip, shipsAt } from './ferries';
import { goalOf, onBoard, shipId, timetable } from './ships';
import './ferry.css';

interface Props {
  map: MapLibre;
  isShown: boolean;
  /** The own vehicles, to say which of them are on board. */
  fleet: readonly Truck[];
  /** The chosen ship, as in the address. */
  selected: string | undefined;
  speed: number;
  /** The time in the game at a moment. */
  gameTimeAt: (now: number) => number;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onSelect: (id: string) => void;
  onClose: () => void;
}

/** From here on, one sees the harbour of a city, and there is room for its name. */
const portsFrom = 9;
/** The ways of the ferries, their ports, and the ships at sea. They only need the clock. */
export function FerrySigns({ map, isShown, fleet, selected, speed, gameTimeAt, now, tick, onSelect, onClose }: Props) {
  const list = ferries();
  const pins = useRef(new Map<string, Marker>());
  const { zoom } = useView(map);
  useEffect(() => {
    drawRoads(map, 'ferry', list.map((f) => [...f.way]));
    return () => drawRoads(map, 'ferry', []);
  }, [map, list]);
  useEffect(() => {
    if (!isShown || !list.length) return;
    let frame = requestAnimationFrame(function move() {
      frame = requestAnimationFrame(move);
      for (const ship of shipsAt(list, gameTimeAt(now()))) pins.current.get(shipId(ship))?.setLngLat(placeOfShip(ship));
    });
    return () => cancelAnimationFrame(frame);
  }, [map, isShown, list, gameTimeAt, now]);
  const game = gameTimeAt(tick);
  const ships = shipsAt(list, game);
  const inReal = (ms: number) => (ms - game) / speed;
  const chosen = ships.find((s) => shipId(s) === selected);
  const own = chosen ? onBoard(chosen, fleet, tick, inReal(chosen.landsAt), speed) : [];
  return (
    <>
      {zoom >= portsFrom && list.flatMap((f) => f.ports.map((p) => <Pin key={p.id} map={map} at={[p.lon, p.lat]} layer={2}><span className="ferry-pin is-port" title={`Ferry port: ${p.name}`}><Icon name="port" /><span>{p.name}</span></span></Pin>))}
      {ships.map((ship) => {
        const id = shipId(ship);
        const text = `Ferry to ${goalOf(ship)}, at sea until ${clock(tick + inReal(ship.landsAt))}`;
        return (
          <Pin key={id} map={map} at={placeOfShip(ship)} layer={id === selected ? 5 : 3} onReady={(m) => { if (m) pins.current.set(id, m); else pins.current.delete(id); }}>
            <button type="button" className="ferry-pin" data-choice={`ship-${id}`} aria-label={text} title={text} onClick={() => onSelect(id)}><Icon name="ferry" /></button>
          </Pin>
        );
      })}
      {chosen && (
        <PinCard map={map} id={chosen.leavesAt + chosen.from} lon={placeOfShip(chosen)[0]} lat={placeOfShip(chosen)[1]} title={`Ferry to ${goalOf(chosen)}`} onClose={onClose}>
          <p>{chosen.ferry.name}. It lands at {clock(tick + inReal(chosen.landsAt))}, in {duration(inReal(chosen.landsAt))}.</p>
          {own.length ? <ul className="ferry-board">{own.map((t) => <li key={t.id}><Link to={{ panel: 'map', truck: t.id }}>{t.name}</Link> is on board</li>)}</ul> : <p className="hint">None of your vehicles is on board.</p>}
          <p className="hint">{timetable(chosen.ferry, speed, game, tick)}</p>
        </PinCard>
      )}
    </>
  );
}
