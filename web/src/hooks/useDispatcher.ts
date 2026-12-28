import { getDispatcher, type Truck } from '../api';
import { useLoaded } from './useLoaded';

/** Changes with everything that the dispatcher does to a truck, and with the money that pays the wage. */
const planOf = (fleet: Truck[], balance: number | null) =>
  [balance, ...fleet.map((t) => [t.id, t.own?.isPlanned, t.own?.planPausedUntil, t.own?.planNote, t.next?.freightId, t.afterNext?.freightId].join(':'))].join();

/** The dispatcher of the company with their rules, or the terms of the job while nobody has it. */
export const useDispatcher = (fleet: Truck[], balance: number | null) => useLoaded(getDispatcher, planOf(fleet, balance));

export type Office = ReturnType<typeof useDispatcher>;
