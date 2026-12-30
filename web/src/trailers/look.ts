import type { Trailer, Truck } from '../api';
import { trailerLike } from '../garage/catalogue/trailers';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { vehicleOf } from '../shop/vehicle';

/** How a trailer looks: in the colours of the truck that pulls it or came with it, or of the first one. */
export function vehicleOfTrailer({ kind, truckId, comesWith, plate }: Pick<Trailer, 'kind' | 'truckId' | 'comesWith' | 'plate'>, fleet: readonly Truck[]): Vehicle {
  const truck = [truckId, comesWith].map((id) => fleet.find((t) => t.id === id)).find(Boolean) ?? fleet.find((t) => t.type === 'truck');
  return { ...trailerLike(kind, truck ? vehicleOf(truck) : { model: 'bozena' }), ...(plate && { plate }) };
}
