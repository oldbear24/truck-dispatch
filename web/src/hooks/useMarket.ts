import { useMemo } from 'react';
import { type Truck, getMarket } from '../api';
import { offersByCity, usableOffers, visibleCities, whereabouts } from '../fleet';
import { useLoaded } from './useLoaded';

/** The offers in the cities that the player can see, loaded again whenever a truck sets out or arrives. */
export function useMarket(fleet: Truck[], now: number) {
  const visible = useMemo(() => visibleCities(fleet), [fleet]);
  const { data, error, reload } = useLoaded(async () => {
    const asked = [...visible];
    return { asked, offers: asked.length ? await getMarket() : [] };
  }, whereabouts(fleet));
  const byCity = useMemo(() => {
    // An answer from before a truck set out says nothing about its new destination.
    const answered = data?.asked.filter((c) => visible.has(c)) ?? [];
    return offersByCity(data?.offers ?? [], answered, now);
  }, [data, visible, now]);
  const usable = useMemo(() => usableOffers(byCity, fleet), [byCity, fleet]);
  return { visible, byCity, usable, error, reload };
}

export type Market = ReturnType<typeof useMarket>;
