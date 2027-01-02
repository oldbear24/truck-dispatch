import { type CarePart, careParts } from '../catalogue/maintenance';
import type { Vehicle } from '../catalogue/vehicles';
import { asFoundCarrier, foundWear } from './found';
import { type CarrierLook, carrierParts } from './look';

/** The wear of a carrier in the words that the material of the trucks knows. */
export function wornAs(look: CarrierLook): Vehicle {
  if (look.find) return { model: 'bozena', dirt: asFoundCarrier(look).dirt ?? 0, condition: foundWear(look) };
  const { kind, condition = {}, dirt = 0 } = look;
  const names: Readonly<Record<string, CarePart>> = carrierParts[kind];
  const found = Object.fromEntries(Object.entries(condition).flatMap(([part, value]) => (names[part] && names[part] in careParts ? [[names[part], value]] : [])));
  return { model: 'bozena', dirt, condition: found };
}
