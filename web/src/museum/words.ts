import type { Museum } from './api';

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
