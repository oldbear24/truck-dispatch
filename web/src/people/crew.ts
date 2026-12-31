import type { Driver, People, Truck } from '../api';

/** Only then it can change its driver, be sold or be given back. */
export const isFree = (t: Truck) => !t.trip && !t.next && !t.steps?.length;

/** One of the own vehicles that cannot drive, because nobody sits in it. In a museum, nobody has to. */
export const isWithoutDriver = (t: Truck) => !t.isShown && t.own !== null && t.own !== undefined && t.driver === null;

/** "You drive", but "Marta drives". */
export const verb = ({ isOwner }: Pick<Driver, 'isOwner'>, you: string, they = `${you}s`) => (isOwner ? you : they);

/** Whether a driver can take over a vehicle now. */
export type Choice =
  | { kind: 'here' }
  | { kind: 'free' }
  /** The other vehicle would stand without a driver. */
  | { kind: 'leaves'; other: Truck }
  /** The other vehicle is on the road, or has a next load. */
  | { kind: 'busy'; other: Truck };

export function choiceFor(driver: Driver, truck: Truck, fleet: Truck[]): Choice {
  if (driver.vehicleId === null) return { kind: 'free' };
  if (driver.vehicleId === truck.id) return { kind: 'here' };
  const other = fleet.find((t) => t.id === driver.vehicleId);
  if (!other) return { kind: 'free' };
  return isFree(other) ? { kind: 'leaves', other } : { kind: 'busy', other };
}

/** Those who can start at once come first, and then those who would leave another vehicle. */
export function driversFor(truck: Truck, drivers: readonly Driver[], fleet: Truck[]): { driver: Driver; choice: Choice }[] {
  const order: Choice['kind'][] = ['here', 'free', 'leaves', 'busy'];
  return drivers.map((driver) => ({ driver, choice: choiceFor(driver, truck, fleet) })).sort((a, b) => order.indexOf(a.choice.kind) - order.indexOf(b.choice.kind));
}

/** Those who sit in the kitchen of the yard and wait for the player. They go home when their time is over. */
export const waitingNow = (people: People | null, now: number) =>
  (people && people.applicants.length > 0 && (people.applicantsUntil === null || people.applicantsUntil > now) ? people.applicants : []);

/** Changes when the answer to "who works here" can be another one. */
export const crewOf = (fleet: Truck[]) => fleet.map((t) => `${t.id}:${t.driver?.id}:${t.driver?.readyAt}:${t.trip?.id}`).join();
