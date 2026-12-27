import { createContext, useCallback, useContext } from 'react';
import type { City } from './api';

/** The cities of the world by id. */
export const Cities = createContext<ReadonlyMap<string, City>>(new Map());

export function useCityName(): (id: string) => string {
  const cities = useContext(Cities);
  return useCallback((id) => cities.get(id)?.name ?? 'an unknown place', [cities]);
}
