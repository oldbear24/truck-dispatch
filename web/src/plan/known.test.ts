import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Truck } from '../api';
import { askDrafts, draftTrigger, forgetDrafts, knowDraft, seen } from './known';

const truck = (id: number, more: object = {}) => ({ id, cityId: 'dresden', trip: null, next: null, afterNext: null, steps: [], driver: { name: 'You' }, ...more }) as unknown as Truck;
const draft = (truckId: number, version = 1) => ({ truckId, version, steps: [] }) as unknown as Draft;
const on = () => false;

describe('the drafts that the board knows', () => {
  beforeEach(forgetDrafts);

  it('are asked for once, one after the other', async () => {
    const asked = new Map<number, string>();
    let open = 0;
    const get = vi.fn(async (id: number) => { expect(++open).toBe(1); await Promise.resolve(); open--; return draft(id); });
    const fleet = [truck(1), truck(2), truck(3)];
    await askDrafts(fleet, asked, on, get);
    await askDrafts(fleet, asked, on, get);
    expect(get.mock.calls.map(([id]) => id)).toEqual([1, 2, 3]);
    expect([...seen().keys()]).toEqual([1, 2, 3]);
  });

  it('are asked for again when something has happened to the vehicle, and only for that one', async () => {
    const asked = new Map<number, string>();
    const get = vi.fn(async (id: number) => draft(id));
    await askDrafts([truck(1), truck(2)], asked, on, get);
    const gone = truck(2, { cityId: 'kiel' });
    expect(draftTrigger(gone)).not.toBe(draftTrigger(truck(2)));
    await askDrafts([truck(1), gone], asked, on, get);
    expect(get.mock.calls.map(([id]) => id)).toEqual([1, 2, 2]);
  });

  it('are only asked for where the live connection knows some, and again with each new version', async () => {
    const asked = new Map<number, string>();
    const get = vi.fn(async (id: number) => draft(id));
    const at = (steps: number, version: number) => truck(1, { draft: { steps, version } });
    await askDrafts([at(0, 0)], asked, on, get);
    expect(get).not.toHaveBeenCalled();
    await askDrafts([at(2, 1)], asked, on, get);
    await askDrafts([at(2, 1)], asked, on, get);
    expect([get.mock.calls.length, seen().has(1)]).toEqual([1, true]);
    await askDrafts([at(3, 2)], asked, on, get);
    await askDrafts([at(0, 3)], asked, on, get);
    expect([get.mock.calls.length, seen().has(1)]).toEqual([2, false]);
  });

  it('never ask an older server, or for the vehicle of somebody else', async () => {
    const get = vi.fn(async (id: number) => draft(id));
    await askDrafts([truck(1, { steps: undefined }), truck(2, { steps: null })], new Map(), on, get);
    expect(get).not.toHaveBeenCalled();
  });

  it('try again after a failure, and go on with the others', async () => {
    const asked = new Map<number, string>();
    const get = vi.fn(async (id: number) => draft(id)).mockRejectedValueOnce(new Error('no'));
    await askDrafts([truck(1), truck(2)], asked, on, get);
    expect([...seen().keys()]).toEqual([2]);
    await askDrafts([truck(1), truck(2)], asked, on, get);
    expect(get.mock.calls.map(([id]) => id)).toEqual([1, 2, 1]);
  });

  it('stop when the board is closed, and are forgotten with the player', async () => {
    let isOver = false;
    const get = vi.fn(async (id: number) => { isOver = true; return draft(id); });
    await askDrafts([truck(1), truck(2)], new Map(), () => isOver, get);
    expect([get.mock.calls.length, seen().size]).toEqual([1, 0]);
    knowDraft(draft(4, 2));
    expect(seen().get(4)?.version).toBe(2);
    forgetDrafts();
    expect(seen().size).toBe(0);
  });
});
