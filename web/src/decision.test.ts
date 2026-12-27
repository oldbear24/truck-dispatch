import { describe, expect, it } from 'vitest';
import { Refused, Unclear } from './api';
import { failureOf, Keys } from './decision';

describe('the key of a decision', () => {
  const buy = { model: 'van', how: 'buy', name: 'Rosie' };

  it('stays the same until it has worked, also after another decision', () => {
    const keys = new Keys();
    const first = keys.keyFor('dealer', buy);
    const lease = keys.keyFor('dealer', { ...buy, how: 'lease' });
    expect(lease).not.toBe(first);
    expect(keys.keyFor('dealer', { ...buy })).toBe(first);
    expect(keys.keyFor('vehicle-1', buy)).not.toBe(first);
  });

  it('is a new one for the same wish after a success', () => {
    const keys = new Keys();
    const [red, blue] = [keys.keyFor('look-1', 'red'), keys.keyFor('look-1', 'blue')];
    keys.done('look-1'); // blue has worked, and the answer about red never came
    expect(keys.keyFor('look-1', 'red')).not.toBe(red);
    expect(keys.keyFor('look-1', 'blue')).not.toBe(blue);
  });

  it('is not used again much later', () => {
    const keys = new Keys();
    const first = keys.keyFor('advert', null, 0);
    expect(keys.keyFor('advert', null, 60_000)).toBe(first);
    expect(keys.keyFor('advert', null, 3_600_000)).not.toBe(first);
  });
});

it('says whether something may have happened', () => {
  expect(failureOf(new Unclear('The server cannot be reached.'))).toMatchObject({ isUnclear: true, title: 'No clear answer.' });
  expect(failureOf(new Refused('Somebody else was faster.'))).toEqual({ isUnclear: false, title: 'Not done.', text: 'Somebody else was faster.' });
  expect(failureOf(new Refused('This request key was used for another trip.')).title).toBe('Done already.');
});
