import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { setPlate, type Trailer, type Truck } from '../api';
import { vehicleOf } from '../shop/vehicle';
import { vehicleOfTrailer } from '../trailers/look';
import { baysOf } from '../yard/plots';
import { OwnPlate, PlateDialog } from './PlatePart';
import { isOwnText, plateText } from './plates';
import { SmallPlate } from './SmallPlate';

const plate = { country: 'DE', text: 'M TD 2041' };
const page = (content: ReactNode) => renderToStaticMarkup(content);

describe('an own text on a number plate', () => {
  it('is written as it can stand there', () => {
    expect([' božena-7 ', 'Žluťoučký kůň', 'ß!', '12 34'].map(plateText)).toEqual(['BOZENA7', 'ZLUTOUCK', 'SS', '1234']);
  });

  it('is known by its missing gaps', () => {
    expect([plate, { text: 'BOZENA7' }].map(isOwnText)).toEqual([false, true]);
  });

  it('is sent with the price that the player has seen', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => { sent.push([path, JSON.parse(String(init.body))]); return new Response('{}'); });
    await setPlate('service-trucks', 4, 'HELPER', 15_000, 'k');
    expect(sent).toEqual([['/api/service-trucks/4/plate', { text: 'HELPER', price: 15_000, key: 'k' }]]);
    vi.unstubAllGlobals();
  });

  it('can be taken off again only if there is one', () => {
    const dialog = (text: string) => page(<PlateDialog of="vehicles" id={1} name="Božena" plate={{ country: 'DE', text }} balance={100_000} onClose={() => {}} />);
    expect(dialog('BOZENA7')).toContain('Take a usual plate');
    expect(dialog('M TD 2041')).not.toContain('Take a usual plate');
  });
});

describe('the number plate of a vehicle', () => {
  it('is on its model, its trailer and its service truck', () => {
    const truck = { id: 1, type: 'truck', model: 'bozena', look: { parts: {}, paint: {}, sign: '' }, name: 'Božena', plate } as unknown as Truck;
    expect(vehicleOf(truck).plate).toEqual(plate);
    expect(vehicleOfTrailer({ kind: 'reefer', truckId: 1, comesWith: null, plate: { country: 'DE', text: 'M AB 12' } } as Trailer, [truck]).plate?.text).toBe('M AB 12');
    expect(baysOf({ kind: 'workshop', level: 3, site: null, helpers: [null, 'Wrench'], plates: [null, plate] }).map((b) => b.plate)).toEqual([plate]);
  });

  it('is missing with an older server, and then nothing is shown', () => {
    expect(page(<><SmallPlate plate={undefined} /><OwnPlate of="trailers" id={1} name="trailer 1" plate={undefined} balance={0} /></>)).toBe('');
  });
});
