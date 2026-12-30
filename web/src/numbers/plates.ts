import type { Plate } from '../plates/plate';

// The number plates of the player's own vehicles, trailers and service trucks. The server has the rules, and the page only helps to write.

export const shortest = 3;
export const longest = 8;

/** What can stand on a plate: letters without marks, and numbers. "Boženka 7" becomes BOZENKA7. */
export const plateText = (typed: string): string => typed.normalize('NFD').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, longest);

/** A usual plate has groups with a space between them, and an own text has none. */
export const isOwnText = ({ text }: Pick<Plate, 'text'>): boolean => !text.includes(' ');
