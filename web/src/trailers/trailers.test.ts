import { describe, expect, it } from 'vitest';
import type { DriverMessage, Freight, NextLoad, Segment, Trailer, TrailerKind, Trip, TripReport, Truck } from '../api';
import { partsOf } from '../board/blocks';
import { bestTruck, canTake, fitOf, pullFor, trailerAfter, usableOffers } from '../fleet';
import { costLines, whyLoss } from '../freight';
import { headline, decidedText, fineText, timeText } from '../mail/words';
import type { Names } from '../names';
import { delayTexts } from '../road/delays';
import { fitText, stageText, troubleOf, truckState } from '../text';
import { cargoOn, freeIn, hasSpecial, isForOthers, kindsToTake, standingIn, standInFor, whyKept } from './trailers';
import { keptText, oddsText, swapText, whereText } from './words';

const names: Names = { city: (id) => id[0]!.toUpperCase() + id.slice(1), place: () => undefined };
const trailer = (id: number, kind: TrailerKind, at: string | number, o: Partial<Trailer> = {}): Trailer =>
  ({ id, number: id, kind, cityId: typeof at === 'string' ? at : null, truckId: typeof at === 'number' ? at : null, reservedBy: null, isInherited: false, comesWith: null, value: 100, lease: null, ...o });
const truck = (id: number, city: string, pulls: TrailerKind | null | undefined, o: Partial<Truck> = {}) =>
  ({ id, number: id, type: 'truck', name: `Truck ${id}`, cityId: city, placeId: null, trip: null, next: null, driver: { id, name: 'You', readyAt: 0 }, own: {}, ...(pulls !== undefined && { trailer: pulls }), ...o }) as Truck;
const load = (from: string, needs?: TrailerKind | null) => ({ id: 1, vehicle: 'truck', from, to: 'kiel', expiresAt: 9, ...(needs !== undefined && { trailer: needs }) }) as Freight;
const pulled = (kind: TrailerKind) => ({ id: 1, number: 1, kind, takes: false, leaves: null });

describe('the trailer for a load', () => {
  const tippers = [trailer(5, 'tipper', 'opole'), trailer(4, 'tipper', 'opole'), trailer(3, 'tipper', 'opole', { reservedBy: 9 }), trailer(2, 'tipper', 8)];

  it('is the one that the truck has, or a free one where it stands, with the lowest number', () => {
    expect(pullFor(truck(1, 'opole', 'tipper'), load('opole', 'tipper'), tippers)).toEqual({ kind: 'has' });
    expect(pullFor(truck(1, 'opole', 'curtain'), load('opole', 'tipper'), tippers)).toMatchObject({ kind: 'takes', trailer: { id: 4 } });
    expect(freeIn(tippers, 'tipper', null)).toEqual([]);
  });

  it('counts where the truck begins, and not where the load is', () => {
    expect(fitOf(truck(1, 'opole', 'curtain'), { freight: load('kiel', 'tipper') }, tippers)).toMatchObject({ kind: 'now', emptyFrom: 'opole' });
    expect(fitOf(truck(1, 'kiel', 'curtain'), { freight: load('opole', 'tipper') }, tippers)).toEqual({ kind: 'noTrailer', needs: 'tipper', stands: ['opole'], hasAny: true, isNext: false, begins: 'kiel' });
    const [t, order] = [truck(1, 'kiel', 'curtain'), { freight: load('opole', 'tipper') }];
    expect(fitText(fitOf(t, order, tippers), t, order, names)).toBe('Needs a tipper in Kiel. Yours stands in Opole');
  });

  it('can be missing, and the page says what to do', () => {
    const say = (trailers: Trailer[]) => {
      const [t, order] = [truck(1, 'kiel', 'curtain'), { freight: load('kiel', 'tipper') }];
      const fit = fitOf(t, order, trailers);
      expect(canTake(fit)).toBe(false);
      return fitText(fit, t, order, names);
    };
    expect(say(tippers)).toBe('Needs a tipper. Yours stands in Opole');
    expect(say([trailer(1, 'tipper', 'opole'), trailer(2, 'tipper', 'brno')])).toBe('Needs a tipper. Yours stand in Opole and Brno');
    expect(say([trailer(2, 'tipper', 8)])).toBe('Needs a tipper, and yours is busy');
    expect(say([trailer(2, 'curtain', 1)])).toBe('Needs a tipper, and you have none');
  });

  it('is the one after everything that is planned', () => {
    const trip = { to: 'opole', arrivesAt: 5, legs: [], trailer: pulled('reefer') } as unknown as Trip;
    const busy = truck(1, 'x', 'reefer', { cityId: null, trip });
    expect(trailerAfter(busy)).toBe('reefer');
    const next = { to: 'opole', arrivesAt: 8, legs: [], trailer: pulled('tipper') } as unknown as NextLoad;
    expect(trailerAfter({ ...busy, next })).toBe('tipper');
    expect(trailerAfter({ ...busy, trip: { ...trip, trailer: null } })).toBeNull();
    expect(fitOf({ ...busy, next }, { freight: load('opole', 'tipper') }, [])).toMatchObject({ kind: 'next' });
  });

  it('does not matter with a server from before trailers, and never for a van', () => {
    const old = truck(1, 'kiel', undefined);
    expect(fitOf(old, { freight: load('kiel') }, null)).toEqual({ kind: 'now' });
    expect(trailerAfter({ ...old, cityId: null, trip: { to: 'kiel', legs: [] } as unknown as Trip })).toBeUndefined();
    expect(fitOf({ ...old, type: 'van' }, { freight: { ...load('kiel', null), vehicle: 'van' } }, [])).toEqual({ kind: 'now' });
  });

  it('decides which loads count and which truck comes first', () => {
    const fleet = [truck(1, 'kiel', 'curtain'), truck(2, 'kiel', 'tipper')];
    const offers = new Map([['kiel', [{ ...load('kiel', 'tipper'), id: 1 }, { ...load('kiel', 'reefer'), id: 2 }, { ...load('kiel', 'curtain'), id: 3 }]]]);
    expect(usableOffers(offers, fleet, []).get('kiel')!.map((f) => f.id)).toEqual([1, 3]);
    expect(usableOffers(offers, fleet).get('kiel')).toHaveLength(3);
    expect(bestTruck(fleet, { freight: load('kiel', 'tipper') }, [])!.id).toBe(2);
  });
});

describe('the trailers of a company', () => {
  it('are quiet as long as all of them are normal', () => {
    expect(hasSpecial(null)).toBe(false);
    expect(hasSpecial([trailer(1, 'curtain', 1)])).toBe(false);
    expect(hasSpecial([trailer(1, 'curtain', 1), trailer(2, 'reefer', 'kiel')])).toBe(true);
    expect(isForOthers({ trailer: 'reefer' }, [trailer(1, 'curtain', 1)])).toBe(true);
    expect(isForOthers({ trailer: 'reefer' }, [trailer(2, 'reefer', 'opole')])).toBe(false);
    expect(isForOthers({ trailer: 'curtain' }, [])).toBe(false);
    expect(isForOthers({}, null)).toBe(false);
  });

  it('can come along on an empty trip, each kind once', () => {
    const all = [trailer(1, 'tipper', 'kiel'), trailer(2, 'tipper', 'kiel'), trailer(3, 'reefer', 'kiel', { reservedBy: 2 }), trailer(4, 'curtain', 'kiel'), trailer(5, 'container', 'opole')];
    expect(kindsToTake(all, truck(1, 'kiel', 'curtain'))).toEqual(['tipper']);
    expect(kindsToTake(all, truck(1, 'kiel', null))).toEqual(['curtain', 'tipper']);
    expect(kindsToTake(null, truck(1, 'kiel', undefined))).toEqual([]);
  });

  it('say where they are and why they stay', () => {
    const fleet = [truck(7, 'kiel', 'curtain'), truck(8, 'x', 'tipper', { cityId: null })];
    const where = (t: Trailer) => whereText(t, fleet, names.city);
    expect(where(trailer(1, 'curtain', 7))).toBe('Behind Truck 7, in Kiel');
    expect(where(trailer(1, 'tipper', 8))).toBe('Behind Truck 8, on the road');
    expect(where(trailer(1, 'tipper', 'opole', { reservedBy: 8 }))).toBe('Stands in Opole, and Truck 8 takes it next');
    const kept = (t: Trailer) => { const why = whyKept(t, [t], 'dresden'); return why && keptText(why, t, fleet, 'Dresden'); };
    expect(kept(trailer(1, 'tipper', 'dresden'))).toBeNull();
    expect(kept(trailer(1, 'curtain', 'dresden', { isInherited: true, comesWith: 7 }))).toContain('stays in the family');
    expect(kept(trailer(1, 'curtain', 'dresden', { comesWith: 7 }))).toBe('It came with Truck 7, so it also goes back with Truck 7.');
    expect(kept(trailer(1, 'tipper', 8))).toContain('when it stands alone in Dresden');
    expect(kept(trailer(1, 'tipper', 'dresden', { reservedBy: 7 }))).toContain('Truck 7 takes it with its next load');
    expect(kept(trailer(1, 'tipper', 'opole'))).toContain('only in Dresden');
  });

  it('are all alike if they are normal, so another one can go instead', () => {
    const mine = trailer(5, 'curtain', 8);
    const home = trailer(1, 'curtain', 'dresden', { comesWith: 7 });
    const why = (t: Trailer, ...others: Trailer[]) => whyKept(t, [t, ...others], 'dresden');
    expect(standInFor(mine, [mine, home], 'dresden')).toBe(home);
    expect([why(mine, home), why({ ...mine, truckId: null, cityId: 'opole' }, home), why({ ...mine, reservedBy: 3, truckId: null, cityId: 'dresden' }, home)]).toEqual([null, null, null]);
    // Not with one that is leased, has other work, or is somewhere else, and never for a special one or one that came with a truck.
    const lease = { payment: 1, everyDays: 7, nextAt: 0, deposit: 9, missed: 0 };
    expect([{ ...home, lease }, { ...home, reservedBy: 2 }, { ...home, cityId: 'opole' }].map((o) => why(mine, o))).toEqual(['behind', 'behind', 'behind']);
    expect(why(trailer(6, 'tipper', 8), home)).toBe('behind');
    expect(why(trailer(6, 'curtain', 8, { comesWith: 8 }), home)).toBe('comesWith');
    // One that stands free at home goes itself.
    expect(standInFor(trailer(5, 'curtain', 'dresden'), [home], 'dresden')).toBeUndefined();
    expect(keptText('behind', mine, [], 'Dresden')).toContain('Or at once, when another normal trailer stands free in Dresden.');
  });

  it('are on the map where free ones stand, but only for a company with special ones', () => {
    const normal = [trailer(1, 'curtain', 'kiel'), trailer(2, 'curtain', 7)];
    expect(standingIn(normal).size).toBe(0);
    expect(standingIn(null).size).toBe(0);
    expect([...standingIn([...normal, trailer(3, 'tipper', 'kiel'), trailer(4, 'tipper', 'kiel'), trailer(5, 'reefer', 'opole', { reservedBy: 7 })])]).toEqual([['kiel', ['curtain', 'tipper']]]);
  });

  it('show only cargo that lies in the open', () => {
    expect([cargoOn('coal'), cargoOn('heating_material'), cargoOn('sea_goods'), cargoOn('fish'), cargoOn(null)]).toEqual(['coal', 'coal', 'container', undefined, undefined]);
  });

  it('are changed before a trip', () => {
    const all = [trailer(11, 'curtain', 7)];
    expect(swapText({ id: 31, number: 3, kind: 'tipper', takes: true, leaves: 11 }, all, 'Opole')).toBe('First the driver takes tipper 3. Normal trailer 11 stays in Opole until a truck takes it again.');
    expect(swapText({ id: 31, number: 3, kind: 'tipper', takes: true, leaves: null }, all, 'Opole')).toBe('First the driver takes tipper 3. The truck has none now.');
    expect(swapText({ id: 31, number: 3, kind: 'tipper', takes: false, leaves: null }, all, 'Opole')).toBeNull();
    expect(swapText(undefined, null, null)).toBeNull();
  });
});

describe('a truck that is too heavy', () => {
  const stage = (kind: Segment['kind'], startsAt: number, endsAt: number, cause: string | null = null): Segment => ({ kind, leg: 0, startsAt, endsAt, driveFrom: 0, driveTo: 0, cause });
  const minute = 60_000;
  const segments = [stage('swap', 0, 7 * minute), stage('drive', 7 * minute, 20 * minute), stage('check', 20 * minute, 22 * minute, 'weight_check'), stage('unload_rest', 22 * minute, 40 * minute, 'too_heavy'), stage('drive', 40 * minute, 60 * minute)];
  const legs = [{ fromPlace: null, toPlace: null, routeId: 'r', meters: 9, loaded: true }];
  const on = truck(1, 'x', 'tipper', { cityId: null, trip: { from: 'opole', to: 'kiel', departedAt: 0, arrivesAt: 60 * minute, legs, segments } as unknown as Trip });

  it('is stopped, and everybody can read what happens', () => {
    const at = (m: number) => truckState(on, m * minute, names);
    expect(at(3)).toBe('Changes the trailer, then to Kiel');
    expect(at(21)).toBe('Stands at a weight check, then to Kiel');
    expect(at(30)).toBe('Waits for a truck that takes what is too much, then to Kiel');
    expect(troubleOf(on, 3 * minute)).toBeNull();
    expect(troubleOf(on, 21 * minute)?.kind).toBe('check');
    expect(segments.map((_, i) => stageText(segments, i, legs, () => null))).toEqual(['Changing the trailer', 'Driving', 'Weight check', 'Waiting for a truck that takes what is too much', 'Driving']);
    expect(delayTexts({ segments }, true)).toEqual(['Waited 2 min at a weight check.', 'Waited 18 min for a truck that takes what is too much.']);
    expect(partsOf(segments, legs, 0, 1).map((p) => p.look)).toEqual(['work', 'drive', 'trouble', 'drive']);
  });

  it('costs a fine and help, and the report says so', () => {
    const costs = { fuel: 100, fines: 24_000, service: 11_000 };
    expect(costLines(costs).map((c) => c.name)).toEqual(['Fuel', 'Tolls', 'Wages', 'Maintenance', 'Fine', 'Help on the road']);
    expect(costLines({ service: 5, fines: 0 }).map((c) => c.name)).toContain('Service truck');
    const loss = (profit: number, penalty = 0) => whyLoss({ profit, penalty, reward: 50_000, costs } as unknown as TripReport);
    expect(loss(-5_000)).toBe('The truck was too heavy, and that made the loss. Without the fine and the help, this trip would have earned €300.');
    expect(loss(-50_000)).toBe('The customer paid less than the trip cost.');
  });

  it('writes a message with a fine and two answers', () => {
    const m = { kind: 'too_heavy', cause: 'too_heavy', truckName: 'Božena', fine: 24_000, until: 30 * minute, options: [] } as unknown as DriverMessage;
    expect(headline(m)).toBe('Božena is too heavy');
    expect(fineText(m)).toContain('€240');
    expect(fineText({ fine: null })).toBeNull();
    expect(timeText(m, 0)).toContain('the cheaper truck comes by itself');
    expect(decidedText({ kind: 'too_heavy', answer: 'quick' })).toBe('Decided: a truck that comes soon');
    expect(decidedText({ kind: 'too_heavy', answer: null })).toBe('Nobody answered, so the cheaper truck came');
  });

  it('knows its risk in words', () => {
    expect([5, 14, 26, 60, 99].map(oddsText)).toEqual(['about 1 of 20 such trips', 'about 1 of 7 such trips', 'about 1 of 4 such trips', 'more likely than not', 'more likely than not']);
  });
});
