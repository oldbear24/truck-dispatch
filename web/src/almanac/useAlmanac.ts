import { getAlmanac, type World } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { dayNumber } from './calendar';

/** The weather and what happens in the world, loaded again with each new day of the game. Without an answer, the page just does not talk about the weather. */
export const useAlmanac = (world: World, gameTime: number) => useLoaded(getAlmanac, dayNumber(world, gameTime)).data;
