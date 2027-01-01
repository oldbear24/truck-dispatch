import { Kit } from '../models/kit';
import { Model } from '../models/model';
import { addExtras } from './extras';
import { engineLong, wagonLong } from '../../lines/way';
import { areas, type CarrierLook, shownWagons } from './look';
import { addPlane } from './air';
import { addLocomotive } from './rail';
import { addBarge } from './river';
import { addWagon, type WagonLook, wagonPaint } from './wagons';
import { wornAs } from './worn';

const builders: Record<CarrierLook['kind'], (b: Kit, look: CarrierLook, isFlying: boolean) => void> = { train: addLocomotive, plane: addPlane, boat: addBarge };

/** All shapes of one carrier. `isSmall` is for the map, and `isFlying` is a plane without its wheels. */
export function buildCarrier(look: CarrierLook, isSmall = false, isFlying = false): Kit {
  const b = new Kit(isSmall);
  b.coats[0] = { main: look.main, second: look.second, scheme: look.scheme, rims: '#c9402f', area: [0, 0, 1, 1] };
  b.part('body', () => builders[look.kind](b, look, isFlying));
  if (look.kind === 'train') (look.loads ?? []).slice(0, shownWagons).forEach((load, i) => b.place([-engineLong / 2 - (i + 0.5) * wagonLong, 0, 0], {}, () => addWagon(b, { kind: 'container', paint: wagonPaint.container, load, number: `31 54 456 ${1204 + i * 17}-${(i * 3 + 7) % 10}` })));
  // Extras and freight do not move the pattern.
  b.coats[0]!.area = [...areas[look.kind]];
  b.part('body', () => addExtras(b, look));
  b.paintFaces();
  return b;
}

/** One wagon of a train. */
export function buildWagon(look: WagonLook, isSmall = false): Kit {
  const b = new Kit(isSmall);
  b.coats[0] = { main: look.paint, second: look.paint, scheme: 'plain', rims: '#5a4338', area: [-8, 0, 16, 4] };
  addWagon(b, look);
  return b;
}
export const createWagon = (look: WagonLook): Model => new Model(buildWagon(look), [{ model: 'bozena' }]);

export const createCarrier = (look: CarrierLook, isFlying = false): Model => new Model(buildCarrier(look, false, isFlying), [wornAs(look)]);
