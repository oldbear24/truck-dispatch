import { useEffect, useMemo, useState } from 'react';
import { useLoaded } from '../hooks/useLoaded';
import type { LandOnMap } from '../map/land';
import type { LngLat } from '../map/style';
import type { LandDress } from '../yard/models/lineLand';
import { landKindOf, type LandPlaceView, landPlans, type LandPlaces } from '../yard/landPlan';
import { stepAt } from '../yard/plots';
import type { Line } from './api';
import { wayBeside } from './berths';
import { loadGround } from './ground';
import { getLandMap, type PublicLand } from './landApi';
import { ownLands } from './landWords';
import type { Colours } from './look';

const free: LandPlaceView = { kind: null, level: 0, site: null };
/** What the 3D model takes. Places and kinds that it does not know stay free. */
export function placesOf({ size, places }: Pick<PublicLand, 'size' | 'places'>): LandPlaces {
  const of = (place: string): LandPlaceView => { const p = places.find((x) => x.place === place); return p?.kind ? { kind: p.kind as LandPlaceView['kind'], level: p.level, site: p.site } : free; };
  return { crane: of('crane'), works: of('works'), plots: landPlans[size].plots.map((_, i) => of(String(i + 1))) };
}

/** The own land as the page knows it, and the land of all others as the server says it. */
export function everyLand(lines: readonly Line[], others: readonly PublicLand[], company: Colours, now: number): PublicLand[] {
  const own = ownLands(lines).map(({ line, stop, land }): PublicLand => ({
    id: land.id, stop: stop.id, line: line.id, companyId: -1, name: company.name, colours: [company.main, company.second], size: land.size, look: land.look,
    // A building site goes on while the page is open.
    places: land.places.map(({ place, kind, level, site }) => ({ place, kind, level, site: site && { level: site.level, step: stepAt(site, now) } })),
  }));
  return [...own, ...others.filter((o) => !own.some((l) => l.id === o.id))];
}

/** For the 3D map, which finds the ground by itself. A stop without a line has no land. */
/** @param placeOf Where the trucks go at a stop, because a quay has to be on the same side of the river. */
export function landsOnMap(lines: readonly Line[], lands: readonly PublicLand[], placeOf: (place: string) => LngLat | undefined = () => undefined): LandOnMap[] {
  return lands.flatMap((land): LandOnMap[] => {
    const here = lines.filter((l) => l.stops.some((s) => s.id === land.stop));
    const line = here.find((l) => l.id === land.line) ?? here[0];
    const along = line && wayBeside(line, land.stop);
    if (!line || !along) return [];
    const { id, size, places, name, colours, look = {} } = land;
    const near = placeOf(line.stops.find((s) => s.id === land.stop)!.place);
    const company: LandDress = { name, colours, look };
    return [{ id: String(id), kind: landKindOf(line.kind), size, along, ...(near && { near }), key: JSON.stringify([size, places, company]), make: () => ({ places: placesOf(land), company }) }];
  });
}

/**
 * All land at the lines, for the 3D map. It changes only when something looks different.
 * @param version Of the map of all yards, from the live connection. Another number means that somebody has changed something, also on a land.
 */
export function useLandsOnMap(lines: readonly Line[], company: Colours, isShown: boolean, now: number, placeOf: (place: string) => LngLat | undefined, version: number | null): readonly LandOnMap[] {
  const hasLands = lines.some((l) => l.lands !== undefined);
  // An airport has its ways on the ground in a file of its own.
  const [hasGround, setHasGround] = useState(false);
  useEffect(() => { if (hasLands && isShown) loadGround().then(() => setHasGround(true), () => {}); }, [hasLands, isShown]);
  const own = JSON.stringify(ownLands(lines).map(({ land }) => [land.id, land.size, land.places.map((p) => [p.kind, p.level, p.site?.level])]));
  const { data } = useLoaded(async () => (hasLands && isShown ? await getLandMap() : null), `${hasLands && isShown} ${own} ${version}`, true);
  const all = everyLand(lines, data ?? [], company, now);
  const looks = JSON.stringify(all);
  return useMemo(() => landsOnMap(lines, all, placeOf), [looks, hasGround, lines.length]);
}
