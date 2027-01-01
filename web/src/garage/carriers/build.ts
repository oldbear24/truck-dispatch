import { Kit } from '../models/kit';
import { Model } from '../models/model';
import type { CarrierLook } from './look';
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
  // The pattern of the paint goes over the whole carrier.
  const { position } = b.body;
  let [low, high, floor, roof] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) { [low, high] = [Math.min(low, position[i]!), Math.max(high, position[i]!)]; [floor, roof] = [Math.min(floor, position[i + 1]!), Math.max(roof, position[i + 1]!)]; }
  b.coats[0]!.area = look.kind === 'train' ? [low, 1.1, high - low, 2.9] : look.kind === 'plane' ? [low, 1.05, high - low, 2.85] : [low, floor, high - low, roof - floor];
  b.paintFaces();
  return b;
}

export const createCarrier = (look: CarrierLook, isFlying = false): Model => new Model(buildCarrier(look, false, isFlying), [wornAs(look)]);
