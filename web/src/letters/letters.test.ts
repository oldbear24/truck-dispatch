import { describe, expect, it } from 'vitest';
import type { Freight, Letter, Truck } from '../api';
import { firstStep, partsOf } from './letters';

describe('the parts of a letter', () => {
  it('are its greeting, the text, the name and what he forgot to say', () => {
    expect(partsOf('My dear,\n\nif you read this, the truck is yours.\n\nStart with him.\n\nYour grandfather\n\nP.S. Keep the key.').map((p) => p.kind)).toEqual(['greeting', 'text', 'text', 'name', 'postscript']);
  });

  it('can be fewer', () => {
    expect(partsOf('My dear,\n\nstop when you are tired.\n\nYour grandfather\n').map((p) => p.kind)).toEqual(['greeting', 'text', 'name']);
    expect(partsOf('One long sentence without a name, which is only text and nothing else.')).toEqual([{ kind: 'text', text: 'One long sentence without a name, which is only text and nothing else.' }]);
    expect(partsOf('')).toEqual([]);
  });
});

describe('the first step of a new company', () => {
  const letter = (read: boolean, id = 'start') => ({ id, read }) as Letter;
  const boxes = { id: 9, vehicle: 'truck', from: 'prague', to: 'prague', training: true } as Freight;
  const other = { id: 8, vehicle: 'truck', from: 'prague', to: 'kiel' } as Freight;
  const truck = { id: 1, type: 'truck', cityId: 'prague', trip: null, next: null } as Truck;
  const van = { ...truck, id: 2, type: 'van' } as Truck;
  const step = (more: Partial<Parameters<typeof firstStep>[0]> = {}) => firstStep({ letters: [letter(false)], hasTrips: false, offers: [other, boxes], fleet: [truck, van], ...more });

  it('is the letter, and then the boxes', () => {
    expect(step()?.kind).toBe('letter');
    expect(step({ letters: [letter(true)] })).toEqual({ kind: 'training', load: boxes });
  });

  it('does not depend on the letters', () => {
    expect(step({ letters: [] })?.kind).toBe('training');
  });

  it('is over after any trip', () => {
    expect(step({ hasTrips: true })).toBeNull();
  });

  it('waits while there are no boxes, or no truck for them', () => {
    const letters = [letter(true)];
    expect(step({ letters, offers: [other] })).toBeNull();
    expect(step({ letters, fleet: [van] })).toBeNull();
    expect(step({ letters, fleet: [{ ...truck, cityId: null, trip: { to: 'kiel', legs: [] as object[] } } as Truck, van] })).toBeNull();
  });
});
