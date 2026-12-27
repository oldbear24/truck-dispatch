import { useMemo } from 'react';
import { type Truck, getMarket } from '../api';
import { offersByCity, visibleCities } from '../fleet';
import { useLoaded } from './useLoaded';

/** The offers in the cities that the player can see. */
export function useMarket(fleet: Truck[], now: number) {
  const visible = useMemo(() => visibleCities(fleet), [fleet]);
  const { data, error, reload } = useLoaded(async () => {
    const asked = [...visible];
    return { asked, offers: asked.length ? await getMarket() : [] };
  }, [...visible].sort().join());
  const byCity = useMemo(() => {
    // An answer from before a truck set out says nothing about its new destination.
    const answered = data?.asked.filter((c) => visible.has(c)) ?? [];
    return offersByCity(data?.offers ?? [], answered, now);
  }, [data, visible, now]);
  return { visible, byCity, error, reload };
}

export type Market = ReturnType<typeof useMarket>;
