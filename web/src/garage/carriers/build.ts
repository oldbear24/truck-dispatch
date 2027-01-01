import { Kit } from '../models/kit';
import { Model } from '../models/model';
import { addExtras } from './extras';
import { areas, type CarrierLook } from './look';
import { addPlane } from './air';
import { addLocomotive } from './rail';
import { addBarge } from './river';
import { wornAs } from './worn';

const builders: Record<CarrierLook['kind'], (b: Kit, look: CarrierLook, isFlying: boolean) => void> = { train: addLocomotive, plane: addPlane, boat: addBarge };

/** All shapes of one carrier. `isSmall` is for the map, and `isFlying` is a plane without its wheels. */
export function buildCarrier(look: CarrierLook, isSmall = false, isFlying = false): Kit {
  const b = new Kit(isSmall);
  b.coats[0] = { main: look.main, second: look.second, scheme: look.scheme, rims: '#c9402f', area: [0, 0, 1, 1] };
  b.part('body', () => builders[look.kind](b, look, isFlying));
  // Extras and freight do not move the pattern.
  b.coats[0]!.area = [...areas[look.kind]];
  b.part('body', () => addExtras(b, look));
  b.paintFaces();
  return b;
}

export const createCarrier = (look: CarrierLook, isFlying = false): Model => new Model(buildCarrier(look, false, isFlying), [wornAs(look)]);
