import { type CarePart, careParts } from '../catalogue/maintenance';
import type { Vehicle } from '../catalogue/vehicles';
import { type CarrierLook, carrierParts } from './look';

/** The wear of a carrier in the words that the material of the trucks knows. */
export function wornAs({ kind, condition = {}, dirt = 0 }: CarrierLook): Vehicle {
  const names: Readonly<Record<string, CarePart>> = carrierParts[kind];
  const found = Object.fromEntries(Object.entries(condition).flatMap(([part, value]) => (names[part] && names[part] in careParts ? [[names[part], value]] : [])));
  return { model: 'bozena', dirt, condition: found };
}
