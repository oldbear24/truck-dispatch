import { asFound, isDone, isRestored } from '../catalogue/barn';
import { conditionOf } from '../catalogue/maintenance';
import { fittedOn } from '../catalogue/rules';
import { modelOf, type Vehicle } from '../catalogue/vehicles';
import type { Job } from './cab';
import { Kit, light } from './kit';
import type { Scheme } from './schemes';
import { addRigid } from './rigid';
import { addTractor } from './tractors';
import { addTrailer } from './trailers';
import { addVan } from './vans';

/** How bad the body looks: a dent and tape below 60 %, and parts that hang down below 30 %. */
export const damageOf = (vehicle: Vehicle): 0 | 1 | 2 => {
  const body = conditionOf(vehicle.condition, 'body');
  return body < 30 ? 2 : body < 60 ? 1 : 0;
};

/**
 * Builds all shapes of a vehicle and, if there is one, of the trailer behind it. The origin is where both are joined. A trailer
 * without a truck stands on its legs, unless `isPulled` says that somebody else puts a truck in front of it.
 */
export function buildVehicle(given: Vehicle, trailer?: Vehicle | null, isSmall = false, isPulled = false): Kit {
  const b = new Kit(isSmall);
  const vehicle = asFound(given);
  addUnit(b, vehicle, 0, !isPulled);
  if (trailer) addUnit(b, trailer, 1, false);
  b.paintFaces();
  return b;
}

function addUnit(b: Kit, vehicle: Vehicle, unit: 0 | 1, isAlone: boolean): void {
  const model = modelOf(vehicle.model);
  const fitted = fittedOn(vehicle);
  const paint = { ...model.paint, ...vehicle.paint };
  b.unit = unit;
  b.coats[unit] = { ...paint, scheme: (fitted.scheme?.slice('scheme-'.length) ?? 'plain') as Scheme, area: [0, 0, 1, 1], isDull: !isRestored(vehicle) && isDone(vehicle, 'body') && !isDone(vehicle, 'paint') };
  const job: Job = { b, vehicle, fitted, damage: damageOf(vehicle), isAlone };
  const build = { tractor: addTractor, rigid: addRigid, van: addVan, trailer: addTrailer }[model.kind];
  const lamps = b.halos.length;
  b.flat = isRestored(vehicle) || isDone(vehicle, 'wheels') ? 0 : 0.085;
  b.part('body', () => b.place([0, -b.flat, 0], {}, () => build(job)));
  b.flat = 0;
  // A wreck has only one eye left, see material.ts for its glass.
  if (job.damage > 1) b.halos.splice(lamps, Infinity, ...b.halos.slice(lamps).filter(({ at, colour }) => !(at[2] < 0 && light(colour)[2]! > 0.35)));
}

