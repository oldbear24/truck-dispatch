import type { Truck, VehicleType } from './api';

/** In the order in which they are shown. */
export const vehicleTypes = ['truck', 'van'] as const satisfies readonly VehicleType[];

export const typeName: Record<VehicleType, string> = { truck: 'Truck', van: 'Van' };

/** The types that a fleet has. */
export const typesOf = (fleet: Pick<Truck, 'type'>[]): VehicleType[] => vehicleTypes.filter((v) => fleet.some((t) => t.type === v));

/** Which loads a player probably wants to see first: those for a vehicle that waits, or else for one that has nothing to do after its trip. */
export function firstType(fleet: Truck[]): VehicleType {
  return (fleet.find((t) => !t.trip) ?? fleet.find((t) => !t.next) ?? fleet[0])?.type ?? 'truck';
}
