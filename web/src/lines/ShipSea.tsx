import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { courseOf } from '../ferry/words';
import { seaKey } from '../ferry/seaLevel';
import type { SeaPicture } from '../ferry/sea/SeaScene';
import type { CarrierLook } from '../garage/carriers/look';
import { type Level, recallLevel } from '../garage/view/device';
import { useSwitch } from '../hooks/useSwitch';
import type { Air } from '../map/land';
import type { LngLat } from '../map/style';
import '../ferry/ferry.css';
import type { Emergency, Line } from './api';
import { lineFor, wayOfLine } from './carrier';
import { weatherAt } from './seaWords';
import './ship.css';
import { atSeaNow, isOnOpenSea, outsideAtSea } from './shipAtSea';
import { ShipPicture } from './ShipPicture';
import type { Wagon } from './TrainPicture';
import { type LinePart, metersAt, placeAt } from './way';

const SeaView = lazy(() => import('../ferry/sea/SeaView').then((m) => ({ default: m.SeaView })));

export interface ShipNow {
  line: Line;
  parts: readonly LinePart[] | undefined;
  isBack: boolean;
  isSheltered: boolean;
  look: CarrierLook;
  /** What is on deck, for the drawing. */
  loads: readonly Wagon[];
  places: number;
  emergency?: Pick<Emergency, 'kind' | 'at' | 'goesOnAt'> | null;
  airAt: (place: LngLat) => Air;
}
export const isShipAtSea = ({ line, parts, isSheltered }: Pick<ShipNow, 'line' | 'parts' | 'isSheltered'>, now: number): boolean => line.kind === 'ship' && isOnOpenSea(parts, lineFor(line, isSheltered).meters, now);

/** The open sea around a ship, in place of the land of the map. Where that is too much for a device, there is a drawing. */
export function ShipSea({ ship: { line, parts = [], isBack, isSheltered, look, loads, places, emergency, airAt }, tick, isInside, onReady }: { ship: ShipNow; tick: number; isInside: boolean; onReady: () => void }) {
  // The same switch as on board of a ferry
  const [is3d] = useSwitch('truck-dispatch-sea-3d');
  const [level, setLevel] = useState<Level>(() => (!is3d || recallLevel() === 'still' ? 'still' : recallLevel(Date.now(), seaKey) ?? 'full'));
  const [isReady, setReady] = useState(false);
  const way = wayOfLine(lineFor(line, isSheltered));
  const at = metersAt(parts, tick);
  const place = placeAt(way, at);
  const ahead = placeAt(way, Math.max(0, Math.min(way.meters, at + (isBack ? -2000 : 2000))));
  const weather = line.sea ? weatherAt(line.sea, at, tick, isSheltered) : undefined;
  const now = atSeaNow(parts, weather, emergency, tick);
  const { hour, day, outside } = airAt(place);
  const wish: SeaPicture = { ship: { look, now }, vehicle: null, trailer: null, line: '', crossing: 0, outside: outsideAtSea(outside, weather), hour, day: day ?? 0, course: courseOf(place, ahead) };
  // Another wind, or ice, would make the water jump. So the picture goes away for a moment, and comes back with it.
  const { speed: _speed, smokes: _smokes, ...kept } = now;
  const key = JSON.stringify([{ ...kept, wind: [Math.round(kept.wind.kmh / 6), Math.round(kept.wind.from / 15)] }]);
  const [shown, setShown] = useState({ key, picture: wish });
  const latest = useRef(wish);
  latest.current = wish;
  useEffect(() => {
    if (key === shown.key) return;
    const timer = window.setTimeout(() => setShown({ key, picture: latest.current }), 450);
    return () => window.clearTimeout(timer);
  }, [key, shown.key]);
  const isSame = key === shown.key;
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => { if (level === 'still') ready.current(); }, [level]);
  const began = parts[0]?.startsAt ?? 0;
  return (
    <div className={`ship-sea${isReady && isSame && level !== 'still' ? ' is-3d' : ''}`}>
      {(level === 'still' || !isReady) && <div className="ship-still"><ShipPicture paint={look} loads={loads} places={places} waves={weather?.waves ?? 0.7} /></div>}
      {level !== 'still' && (
        <Suspense fallback={null}>
          <SeaView level={level} picture={isSame ? { ...wish, ship: { look, now: { ...now, wind: shown.picture.ship!.now.wind } } } : shown.picture} isInside={isInside} since={() => Math.max(0, Date.now() - began) / 1000}
            onLevel={(to) => { setReady(false); setLevel(to); }} onReady={() => { setReady(true); ready.current(); }} />
        </Suspense>
      )}
    </div>
  );
}
