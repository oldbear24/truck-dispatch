import type { Guest, Plot, Yard } from '../api';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { vehicleOf } from '../shop/vehicle';
import type { PlotView } from '../yard/plots';
import type { Museum } from './api';

export const guestOf = ({ model, type, look, name, plate }: Guest): Vehicle => vehicleOf({ model, type, look, name, plate });
/** What the picture of a yard shows of those in its museum. */
export const guestsIn = ({ guests }: Pick<Plot, 'guests'>): Pick<PlotView, 'guests'> => (guests ? { guests: guests.map((g) => g && guestOf(g)) } : {});

/** The plot where a vehicle stands on show, or null. */
export function museumOf(yards: readonly Yard[] | null, truckId: number): { yard: Yard; plot: number } | null {
  for (const yard of yards ?? []) for (const { plot, guests } of yard.plots) if (guests?.some((g) => g?.id === truckId)) return { yard, plot };
  return null;
}

/** What one visitor pays with these vehicles on the stands. */
export const ticketOf = ({ entrance, exhibits }: Pick<Museum, 'entrance' | 'exhibits'>, stands: Museum['stands']): number =>
  (stands.some((id) => id !== null) ? entrance + stands.reduce<number>((sum, id) => sum + (exhibits.find((e) => e.id === id)?.adds ?? 0), 0) : 0);

/** What all visitors pay until the next bill. */
export const earnsOf = (museum: Museum, stands = museum.stands): number => ticketOf(museum, stands) * museum.visitors * museum.billDays;

/** Puts a vehicle on a stand. If it stands on another one, both change their places. Null takes away who stands there. */
export function withExhibit(stands: Museum['stands'], place: number, id: number | null): Museum['stands'] {
  const from = id === null ? -1 : stands.indexOf(id);
  return stands.map((old, i) => (i === place ? id : i === from ? stands[place]! : old));
}

/** Three stand below and three above in the largest one. */
export const standName = (i: number, count: number): string => {
  if (count === 1) return 'The place of honour';
  const side = ['on the left', 'in the middle', 'on the right'][i % 3]!;
  return count > 3 ? `${i < 3 ? 'Below' : 'Above'}, ${side}` : `${side[0]!.toUpperCase()}${side.slice(1)}`;
};
