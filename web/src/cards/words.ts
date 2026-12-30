import type { Postcard } from '../api';

/** Nobody writes a card to himself, so there is no name when the player drove. */
export const signedBy = ({ driver }: Pick<Postcard, 'driver'>): string | null => (driver.name === 'You' ? null : driver.name);

export const countText = (count: number, all: number): string => `${count} of ${all}`;
