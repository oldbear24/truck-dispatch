import { getPeople, type Truck } from '../api';
import { crewOf } from '../people/crew';
import { useLoaded } from './useLoaded';

/** The drivers of the company and those who want to work here, loaded again whenever somebody gets another vehicle. */
export const usePeople = (fleet: Truck[]) => useLoaded(getPeople, crewOf(fleet));

export type Crew = ReturnType<typeof usePeople>;
