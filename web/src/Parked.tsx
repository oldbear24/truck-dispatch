import { useEffect, useRef } from 'react';
import { type City, type Freight, type Truck, getMarket } from './api';
import { type Sorting, waitingByCity } from './freight';
import { EmptyTrips, Market } from './Market';
import { Planner } from './Planner';
import { useLoaded } from './useLoaded';

/** What the player is doing with a parked truck. Null shows its freight. */
export type Choice = 'empty' | { freight: Freight } | { to: string } | null;

interface Props {
  truck: Truck & { cityId: string };
  cities: City[];
  cityName: (id: string | null) => string;
  choice: Choice;
  onChoose: (c: Choice) => void;
  sorting: Sorting;
  onSort: (by: Sorting) => void;
  speed: number;
  now: number;
  onRoute: (id: number | null) => void;
}

/** Finds the next trip for a truck that waits in a city. */
export function Parked({ truck, cities, cityName, choice, onChoose, sorting, onSort, speed, now, onRoute }: Props) {
  const { data, error, reload } = useLoaded(getMarket);
  const offers = data?.filter((f) => f.expiresAt > now) ?? null;
  const here = offers?.filter((f) => f.from === truck.cityId) ?? null;
  const waiting = offers && waitingByCity(offers);

  // A new screen takes the keyboard focus. It scrolls only if its top would be
  // out of sight or far down, below many trucks.
  const screen = useRef<HTMLDivElement>(null);
  const shown = useRef(choice);
  useEffect(() => {
    const el = screen.current;
    if (shown.current === choice || !el) return;
    shown.current = choice;
    el.focus({ preventScroll: true });
    const panel = el.parentElement!.getBoundingClientRect();
    const top = el.getBoundingClientRect().top - panel.top;
    if (top < 0 || top > panel.height / 2) el.scrollIntoView();
  }, [choice]);

  const toFreight = () => onChoose(null);
  return (
    <div ref={screen} tabIndex={-1}>
      {choice === null && (
        <Market offers={here} error={error?.message ?? null} city={cityName(truck.cityId)} speed={speed} sorting={sorting} onSort={onSort}
          cityName={cityName} onRetry={reload} onEmpty={() => onChoose('empty')} onTake={(freight) => onChoose({ freight })} />
      )}
      {choice === 'empty' && (
        <EmptyTrips from={cityName(truck.cityId)} cities={cities.filter((c) => c.id !== truck.cityId)} waiting={waiting}
          onChoose={(to) => onChoose({ to })} onBack={toFreight} />
      )}
      {choice !== null && choice !== 'empty' && (
        <Planner key={'freight' in choice ? choice.freight.id : choice.to} speed={speed} truck={truck} order={choice} cityName={cityName}
          paid={'to' in choice && here ? here.filter((f) => f.to === choice.to) : []} waiting={'to' in choice ? waiting?.get(choice.to) : undefined}
          onRoute={onRoute} onTake={(freight) => onChoose({ freight })} onBack={() => onChoose('to' in choice ? 'empty' : null)}
          onFreight={toFreight} onRefused={reload} />
      )}
    </div>
  );
}
