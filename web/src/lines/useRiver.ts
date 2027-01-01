import { useState } from 'react';
import { useLoaded } from '../hooks/useLoaded';
import { type BoatQuote, type Carrier, type Line, quoteTrip } from './api';
import { getRiver, type RiverMap } from './riverApi';

export interface River { river: RiverMap | null; error: Error | null; reload: () => void; needsCm: number | null; as: 'trip' | 'plan' | 'empty'; /** When the boat comes past the shallow place on its trip. */ crossesAt: number | null; day: number; setDay: (day: number) => void }

/** The water of a river, and how much of it a boat needs: with the loads of a plan, as it is loaded on its trip, or empty. All three numbers are from the server. */
export function useRiver(line: Line | undefined, boat: Carrier | undefined, planned: number | undefined): River {
  const [day, setDay] = useState(0);
  const { data, error, reload } = useLoaded(async () => (line ? { of: line.id, river: await getRiver(line.id) } : null), line ? `${line.id} ${boat?.trip?.id ?? 0}` : 'none');
  const river = data?.of === line?.id ? data?.river ?? null : null;
  const onTrip = river?.boats.find((b) => b.carrierId === boat?.id);
  const asksEmpty = line && boat && planned === undefined && !boat.trip && boat.stop !== null ? boat.id : undefined;
  const { data: empty } = useLoaded(async () => (asksEmpty === undefined ? null : { of: asksEmpty, needsCm: ((await quoteTrip(asksEmpty, { loads: [], departsAt: null })) as BoatQuote).water?.needsCm ?? null }), `empty ${asksEmpty}`, true);
  const needsCm = planned ?? onTrip?.needsCm ?? (empty?.of === boat?.id ? empty?.needsCm ?? null : null);
  return { river, error, reload, needsCm, as: planned !== undefined ? 'plan' : onTrip ? 'trip' : 'empty', crossesAt: planned === undefined ? onTrip?.crossesAt ?? null : null, day, setDay };
}
