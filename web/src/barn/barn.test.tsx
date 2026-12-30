import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import { finds } from '../dev/fakeUsed';
import { restoreSteps } from '../garage/catalogue/barn';
import { vehicleModels } from '../garage/catalogue/vehicles';
import type { Find } from './api';
import type { Yard } from '../api';
import { BarnCard, BarnFind, BarnList } from './BarnFind';
import { barnYard, dueNow, findOf, inYard } from './useFinds';
import { firstLook, stepText } from './words';

const [heard, covered, started, working, done, without] = finds as [Find, Find, Find, Find, Find, Find];
const page = (find: Find, balance = 5_000_000) => renderToStaticMarkup(<BarnFind find={find} balance={balance} speed={4} now={Date.now()} onChanged={() => {}} />);

describe('something from a barn', () => {
  it('has words for every step and for every truck that no dealer has', () => {
    expect(Object.keys(stepText)).toEqual([...restoreSteps]);
    expect(Object.keys(firstLook).toSorted()).toEqual(vehicleModels.filter((m) => m.isOld).map((m) => m.id).toSorted());
  });

  it('does not tell its name before the blanket is gone', () => {
    for (const find of [heard, { ...heard, state: 'coming' as const, arrivesAt: Date.now() + 1e6 }, covered]) {
      const text = page(find);
      expect(text).toContain('Something large under a brown blanket.');
      // Neither the page nor the data say what it is.
      const old = vehicleModels.filter((m) => m.isOld);
      for (const word of [...old.flatMap((m) => [m.name, m.id]), 'Murmel', 'TD 00']) {
        expect(text).not.toContain(word);
        expect(JSON.stringify(find)).not.toContain(word);
      }
    }
    expect(page({ ...covered, barn: { done: [] }, known: started.known })).toContain(firstLook[started.known!.model]!.called);
  });

  it('can only be repaired with money, with a workshop and one step after the other', () => {
    expect(page(started)).toContain('1 of 5 are done');
    expect(page(without)).toContain('You need a workshop in your yard');
    expect(page(working)).toContain('Your mechanics need');
    expect(page(working).match(/disabled=""/g)).toHaveLength(5);
    expect(page(done)).toContain('It drives again!');
    expect(page(heard, 100_000)).toContain('You need €500 more.');
  });

  it('is on the start page until somebody has looked under the blanket', () => {
    const card = (find: Find) => renderToStaticMarkup(<BarnCard find={find} now={Date.now()} />);
    expect(card(heard)).toContain('Hear more');
    expect(card(covered)).toContain('Go and look');
    expect(card(started)).toBe('');
  });

  it('is in the list of vehicles from the purchase until it drives', () => {
    const list = renderToStaticMarkup(<BarnList finds={finds} chosen={undefined} />);
    expect(list).toContain('Nobody has looked under it yet');
    expect(list).toContain('1 of 5 steps are done');
    expect(list).toContain('Your mechanics repair it: engine');
    expect(list.match(/<li>/g)).toHaveLength(finds.filter((f) => f.state !== 'heard' && f.truckId === null).length);
    expect(renderToStaticMarkup(<BarnList finds={[heard, done]} chosen={undefined} />)).toBe('');
  });

  it('is asked for again when a step should be finished, and not for ever', () => {
    const { endsAt } = working.work!;
    expect(dueNow(finds, endsAt - 1)).toBeNull();
    const asked = Array.from({ length: 600 }, (_, i) => dueNow([working], endsAt + i * 500));
    expect(asked[0]).not.toBeNull();
    expect(new Set(asked).size).toBe(9);
  });

  it('stands in the yard with the best workshop, or at home', () => {
    const yard = (id: number, isHome: boolean, level: number) => ({ id, isHome, plots: [{ kind: level ? 'workshop' : null, level }] }) as unknown as Yard;
    expect(barnYard([yard(5, false, 0), yard(7, true, 0)])).toBe(7);
    expect(barnYard([yard(5, false, 2), yard(7, true, 1)])).toBe(5);
    expect(barnYard([])).toBeUndefined();
    expect(findOf(inYard(3))).toBe(3);
    expect(findOf(-4)).toBeNull();
    expect(findOf(12)).toBeNull();
  });

  it('has an address', () => {
    expect(formatAddress(parseAddress('/trucks/barn/3'))).toBe('/trucks/barn/3');
  });
});
