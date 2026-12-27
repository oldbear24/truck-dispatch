import { describe, expect, it } from 'vitest';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { change, empty, shownIn, startAgain, undo } from './draft';

const now: Vehicle = { model: 'regional', name: 'Rosie' };
const red: Vehicle = { ...now, paint: { main: '#c9402f' } };

describe('trying a look', () => {
  it('goes back one step at a time', () => {
    const horns: Vehicle = { ...red, parts: { horns: 'horns-twin' } };
    const draft = change(change(empty, now, red), now, horns);
    expect(shownIn(draft, now)).toBe(horns);
    expect(shownIn(undo(draft), now)).toBe(red);
    expect(shownIn(undo(undo(draft)), now)).toBe(now);
    expect(shownIn(undo(empty), now)).toBe(now);
  });

  it('counts many small moves as one step', () => {
    let draft = change(empty, now, red);
    for (const main of ['#101010', '#202020', '#303030']) draft = change(draft, now, { ...now, paint: { main } }, 'paint-main');
    expect(shownIn(draft, now).paint!.main).toBe('#303030');
    expect(shownIn(undo(draft), now)).toBe(red);
    const second = change(draft, now, { ...now, paint: { second: '#ffffff' } }, 'paint-second');
    expect(second.steps).toHaveLength(3);
    // After a step back, the next move is a step of its own.
    expect(change(undo(second), now, red, 'paint-second').steps).toHaveLength(3);
  });

  it('can bring everything back after starting again', () => {
    const fresh = startAgain(change(empty, now, red), now);
    expect(shownIn(fresh, now)).toBe(now);
    expect(shownIn(undo(fresh), now)).toBe(red);
    expect(startAgain(empty, now)).toBe(empty);
  });

  it('takes no step for nothing', () => {
    expect(change(empty, now, { ...now, parts: {} })).toBe(empty);
  });

  it('keeps a space at the end while the player types', () => {
    expect(shownIn(change(empty, now, { ...now, name: 'Rosie ' }, 'name'), now).name).toBe('Rosie ');
  });
});
