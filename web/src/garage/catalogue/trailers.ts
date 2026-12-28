import { fittedOn } from './rules';
import { type CargoId, modelOf, type Vehicle, type VehicleId } from './vehicles';

/** The trailers that a company can have. */
export const trailerTypes = ['curtain', 'reefer', 'tipper', 'container'] as const satisfies readonly VehicleId[];
export type TrailerType = (typeof trailerTypes)[number];

const isPale = (colour: string) => [1, 3, 5].every((i) => parseInt(colour.slice(i, i + 2), 16) > 200);

/**
 * A trailer in the colours of a truck, with what lies in it or on it. Cargo that nobody can see on this trailer is left out.
 *
 *     trailerLike('tipper', { model: 'bozena' }, 'coal')
 */
export function trailerLike(type: TrailerType, truck: Vehicle, cargo?: CargoId): Vehicle {
  const { main, second, rims } = { ...modelOf(truck.model).paint, ...truck.paint };
  const scheme = fittedOn(truck).scheme!;
  // A reefer stays white, because of the sun, and has one colour of the truck beside it.
  const isWhite = type === 'reefer';
  return {
    model: type,
    paint: isWhite ? { main: modelOf(type).paint.main, second: isPale(main) ? second : main, rims } : { main, second, rims },
    parts: { scheme: isWhite && scheme === 'scheme-plain' ? 'scheme-wave' : scheme },
    dirt: truck.dirt ?? 0,
    ...(cargo && modelOf(type).cargo?.includes(cargo) && { cargo }),
  };
}
