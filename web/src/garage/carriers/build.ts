import { Kit } from '../models/kit';
import { Model } from '../models/model';
import { addExtras } from './extras';
import { engineLong, wagonLong } from '../../lines/way';
import { areas, type CarrierLook, type CarrierModelId, modelIn, shownWagons } from './look';
import { addPlane } from './air';
import { addCover, asFoundCarrier } from './found';
import { addOldPlane, addOldTug, addSteamLocomotive } from './finds';
import { addJetPlane, addSmallPlane } from './airMore';
import { addLocomotive } from './rail';
import { addDiesel, addHeavy } from './railMore';
import { addBarge } from './river';
import { addLargeBarge, addOldBarge } from './riverMore';
import { addSeaShip } from './sea';
import { addCoaster, addFeeder } from './seaMore';
import { addWagon, type WagonKind, type WagonLook, wagonPaint } from './wagons';
import { wornAs } from './worn';

const builders: Record<CarrierModelId, (b: Kit, look: CarrierLook, isFlying: boolean) => void> = {
  rail_old: addSteamLocomotive, air_old: addOldPlane, river_old: addOldTug,
  rail_0: addDiesel, rail_1: addLocomotive, rail_2: addHeavy, air_0: addSmallPlane, air_1: addPlane, air_2: addJetPlane, river_0: addOldBarge, river_1: addBarge, river_2: addLargeBarge, sea_0: addCoaster, sea_1: addSeaShip, sea_2: addFeeder,
};

/** All shapes of one carrier. `isSmall` is for the map, and `isFlying` is a plane without its wheels. */
export function buildCarrier(wished: CarrierLook, isSmall = false, isFlying = false): Kit {
  if (wished.wagon) return buildWagon({ ...wagonOf(wished.wagon.kind), load: wished.wagon.load, number: '31 54 456 1204-7' }, isSmall);
  const look = asFoundCarrier(wished);
  const b = new Kit(isSmall);
  b.coats[0] = { main: look.main, second: look.second, scheme: look.scheme, rims: '#c9402f', area: [0, 0, 1, 1] };
  const model = modelIn(look.kind, look.model);
  b.part('body', () => builders[model](b, look, isFlying));
  if (look.kind === 'train') (look.loads ?? []).slice(0, shownWagons).forEach((load, i) => b.place([-engineLong / 2 - (i + 0.5) * wagonLong, 0, 0], {}, () => addWagon(b, { ...wagonOf(look.wagons?.[i]), load, number: `31 54 456 ${1204 + i * 17}-${(i * 3 + 7) % 10}` })));
  // Extras and freight do not move the pattern.
  b.coats[0]!.area = [...areas[model]];
  b.part('body', () => addExtras(b, look));
  if (look.find?.isCovered) b.part('body', () => addCover(b, look.kind));
  b.paintFaces();
  return b;
}

/** Only the cloth of a great find. Two grains of dust in the corners keep the camera where it was with everything below it. */
export function createCover(look: CarrierLook): Model {
  const all = buildCarrier(look, true).body.position;
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]] as [[number, number, number], [number, number, number]];
  for (let i = 0; i < all.length; i++) { const k = i % 3; min[k] = Math.min(min[k]!, all[i]!); max[k] = Math.max(max[k]!, all[i]!); }
  const b = new Kit();
  b.coats[0] = { main: look.main, second: look.second, scheme: 'plain', rims: '#000000', area: [0, 0, 1, 1] };
  addCover(b, look.kind);
  for (const at of [min, max]) b.box([0.001, 0.001, 0.001], at, '#8c8766');
  return new Model(b, [wornAs(look)]);
}

/** One that the page does not know yet looks like the usual one. */
const wagonOf = (kind: WagonKind = 'container') => { const known = kind in wagonPaint ? kind : 'closed'; return { kind: known, paint: wagonPaint[known] }; };
/** One wagon of a train. */
export function buildWagon(look: WagonLook, isSmall = false): Kit {
  const b = new Kit(isSmall);
  b.coats[0] = { main: look.paint, second: look.paint, scheme: 'plain', rims: '#5a4338', area: [-8, 0, 16, 4] };
  addWagon(b, look);
  return b;
}
export const createWagon = (look: WagonLook): Model => new Model(buildWagon(look), [{ model: 'bozena' }]);

export const createCarrier = (look: CarrierLook, isFlying = false): Model => new Model(buildCarrier(look, false, isFlying), [wornAs(look)]);
