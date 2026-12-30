import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { calendarAt, dayText } from '../almanac/calendar';
import { getPostcards, type Postcards, type SpecialPlace, type World } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { gameTime } from '../progress';

interface Known {
  places: readonly SpecialPlace[];
  /** Null until it is loaded. */
  data: Postcards | null;
  error: Error | null;
  reload: () => void;
  /** "Winter, day 12" in the game, for a moment in reality. */
  dateOf: (at: number) => string;
}

const Context = createContext<Known>({ places: [], data: null, error: null, reload: () => {}, dateOf: () => '' });
export const usePostcards = () => useContext(Context);

/** The special places, and what the vans have sent from there. `trigger` changes when a van has arrived or gone. */
export function PostcardsOf({ world, trigger, children }: { world: World; trigger: string; children: ReactNode }) {
  const { data, error, reload } = useLoaded(getPostcards, trigger);
  const known = useMemo((): Known => ({ places: world.specialPlaces ?? [], data, error, reload, dateOf: (at) => dayText(calendarAt(world, gameTime(world, at))) }), [world, data, error, reload]);
  return <Context value={known}>{children}</Context>;
}
