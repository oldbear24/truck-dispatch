import type { Trailer, Truck, Yard, YardOnMap } from '../api';
import { trailerLike } from '../garage/catalogue/trailers';
import { modelOf } from '../garage/catalogue/vehicles';
import type { YardOnLand } from '../map/land';
import { guestsIn } from '../museum/words';
import { vehicleOf } from '../shop/vehicle';
import { vehicleOfTrailer } from '../trailers/look';
import { titleOf } from '../trailers/words';
import { apart, type Parked } from '../yard/vehicle';
import { viewOf } from '../yards/words';

/** The name of the company, and the colours of its first truck. */
export function coloursOfCompany(fleet: readonly Truck[]): { name: string; main: string; second: string } {
  const paint = fleet.find((t) => t.type === 'truck');
  const worn = paint && vehicleOf(paint);
  const { main, second } = worn ? { ...modelOf(worn.model).paint, ...worn.paint } : { main: '#ffb81c', second: '#f4f6f7' };
  return { name: fleet[0]?.companyName ?? '', main, second };
}
export const paintOfCompany = (fleet: readonly Truck[]): string => coloursOfCompany(fleet).main;

/** The yards of the game for the map in 3D: the own ones as on the page Home, and those of others with their wall and their colours. */
export function yardsOnLand(own: readonly Yard[] | null, everybody: readonly YardOnMap[], fleet: readonly Truck[], trailers: readonly Trailer[] | null, companyId: number, now: number): YardOnLand[] {
  const mine = (own ?? []).flatMap(({ id, site, size, city, plots, look, isHome }): YardOnLand[] => {
    if (!site) return [];
    const home = fleet.filter((t) => t.cityId === city && !t.isShown && !t.at);
    const alone = (trailers ?? []).filter((t) => t.cityId === city);
    const views = plots.map((p) => ({ ...viewOf(p, now), ...guestsIn(p) }));
    return [{
      id, at: [site.lon, site.lat], size, key: JSON.stringify([size, look, views, home.map((t) => [t.id, t.look, t.plate, t.trailer]), alone.map((t) => t.id)]), vehicles: home.map((t) => t.id),
      make: () => {
        const paint = fleet.find((t) => t.type === 'truck');
        const worn = paint && vehicleOf(paint);
        const { main, second } = worn ? { ...modelOf(worn.model).paint, ...worn.paint } : { main: '#ffb81c', second: '#f4f6f7' };
        const parked: Parked[] = [
          ...home.map((t): Parked => { const vehicle = vehicleOf(t); return { id: t.id, number: t.number, kind: t.type, name: t.name, isHome: true, vehicle, ...(t.trailer !== undefined && { trailer: t.trailer && { ...trailerLike(t.trailer, vehicle), ...(t.trailerPlate && { plate: t.trailerPlate }) } }) }; }),
          ...alone.map((t): Parked => ({ id: apart(t.id), number: t.number, kind: 'trailer', name: titleOf(t), isHome: true, vehicle: vehicleOfTrailer(t, fleet) })),
        ];
        return { plots: views, dress: { look, company: { name: fleet[0]?.companyName ?? '', colours: [main, second] }, isHome, isOpen: false, isChristmas: false }, parked };
      },
    }];
  });
  const others = everybody.filter((y) => y.companyId !== companyId).map((y): YardOnLand => ({
    id: y.id, at: [y.site.lon, y.site.lat], size: y.size, key: JSON.stringify([y.size, y.colours, y.name]), vehicles: [],
    make: () => ({ plots: [], dress: { look: {}, company: { name: y.name, colours: y.colours }, isHome: false, isOpen: false, isChristmas: false }, parked: [] }),
  }));
  return [...mine, ...others];
}
