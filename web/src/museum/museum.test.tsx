import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { museum } from '../dev/fakeUsed';
import { MuseumPart } from './Museum';
import type { Truck, Yard } from '../api';
import { onlyDriving } from '../fleet';
import { isWithoutDriver } from '../people/crew';
import { truckState, whenReady } from '../text';
import { earnsOf, guestsIn, museumOf, standName, ticketOf, withExhibit } from './words';

describe('the museum', () => {
  it('adds up what a visitor pays, and an empty one is free', () => {
    expect(ticketOf(museum, [3, null, 4])).toBe(500);
    expect(ticketOf(museum, [null, null, null])).toBe(0);
    expect(earnsOf(museum)).toBe(500 * museum.visitors * museum.billDays);
    const page = renderToStaticMarkup(<MuseumPart yard={1} museum={museum} onChanged={() => {}} />);
    expect(page).toContain('€5.00');
    expect(page).toContain('For Murmel');
    expect(renderToStaticMarkup(<MuseumPart yard={1} museum={{ ...museum, stands: [null] }} onChanged={() => {}} />)).toContain('Nobody pays to see empty stands');
  });

  it('never shows a vehicle twice', () => {
    expect(withExhibit([3, null, 4], 1, 2)).toEqual([3, 2, 4]);
    expect(withExhibit([3, null, 4], 1, 4)).toEqual([3, 4, null]);
    expect(withExhibit([3, 2, 4], 0, 4)).toEqual([4, 2, 3]);
    expect(withExhibit([3, 2, 4], 1, null)).toEqual([3, null, 4]);
  });

  it('keeps its vehicles away from loads, drivers and the map', () => {
    const names = { city: () => 'Prague', place: () => undefined } as unknown as Parameters<typeof truckState>[2];
    const shown = { id: 3, isShown: true, cityId: 'prague', placeId: null, trip: null, next: null, driver: null, own: {} } as unknown as Truck;
    const other = { ...shown, id: 4, isShown: false } as Truck;
    expect(onlyDriving([shown, other])).toEqual([other]);
    const all = [other];
    expect(onlyDriving(all)).toBe(all);
    expect(isWithoutDriver(shown)).toBe(false);
    expect(isWithoutDriver(other)).toBe(true);
    expect(truckState(shown, 0, names)).toBe('Stands in the museum in Prague');
    expect(whenReady(shown, 0)).toBe('Museum');
  });

  it('knows on which plot a vehicle stands, and shows it there', () => {
    const [, , murmel] = museum.exhibits;
    const yards = [{ id: 1, plots: [{ plot: 1, guests: null }] }, { id: 2, plots: [{ plot: 1 }, { plot: 2, guests: [null, murmel] }] }] as unknown as Yard[];
    expect(museumOf(yards, murmel!.id)).toEqual({ yard: yards[1], plot: 2 });
    expect(museumOf(yards, 99)).toBeNull();
    expect(guestsIn(yards[1]!.plots[1]!).guests).toEqual([null, expect.objectContaining({ model: 'murmel' })]);
    expect(guestsIn(yards[0]!.plots[0]!)).toEqual({});
  });

  it('has a name for each stand', () => {
    for (const count of [1, 3, 6]) expect(new Set(Array.from({ length: count }, (_, i) => standName(i, count))).size).toBe(count);
  });
});
