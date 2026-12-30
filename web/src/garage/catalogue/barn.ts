import type { Vehicle } from './vehicles';

// An old truck from a barn, and how far its restoration has come.

/** The steps in the order in which one usually does them. Each one can be seen, in any order. */
export const restoreSteps = ['body', 'paint', 'engine', 'cab', 'wheels'] as const;
export type RestoreStep = (typeof restoreSteps)[number];

export interface Barn {
  /** It still stands under its blanket. */
  isCovered?: boolean;
  /** What is finished. With all steps, it is a truck like any other. */
  done: readonly RestoreStep[];
}

export const isRestored = ({ barn }: Pick<Vehicle, 'barn'>): boolean => !barn || (!barn.isCovered && restoreSteps.every((step) => barn.done.includes(step)));
export const isDone = ({ barn }: Pick<Vehicle, 'barn'>, step: RestoreStep): boolean => !barn || barn.done.includes(step);

/** New metal gets a grey ground before its colour. */
const ground = { main: '#a4a89f', second: '#878b84' };

/** The vehicle as one finds it: its restoration decides how old each part looks. Everything else stays as it is. */
export function asFound(vehicle: Vehicle): Vehicle {
  if (isRestored(vehicle)) return vehicle;
  const [body, paint, engine, cab, wheels] = restoreSteps.map((step) => isDone(vehicle, step)) as [boolean, boolean, boolean, boolean, boolean];
  const [bad, good] = [7, 100];
  const of = (is: boolean) => (is ? good : bad);
  return {
    ...vehicle,
    dirt: paint ? 0.08 : body ? 0.25 : 0.8,
    condition: {
      body: of(body), engine: of(engine), oil: of(engine), cooling: of(engine), gearbox: of(engine), battery: of(engine), brakes: of(wheels), 'tyres-1': of(wheels), 'tyres-2': of(wheels), 'tyres-3': of(wheels),
      suspension: good, // it stands on flat tyres already
    },
    ...(body && !paint && { paint: { ...vehicle.paint, ...ground } }),
    // Whoever has no seats needs no mirrors, either.
    ...(!cab && { parts: { ...vehicle.parts, mirrors: null, curtains: null, mascot: null, plate: null } }),
  };
}
