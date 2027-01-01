import { describe, expect, it } from 'vitest';
import { type Address, above, choiceOf, formatAddress, isStep, knowCarriers, parseAddress } from './address';

const known: [string, Address][] = [
  ['/', { panel: 'home' }],
  ['/freight', { panel: 'freight' }],
  ['/freight?from=kiel', { panel: 'freight', from: 'kiel' }],
  ['/freight/12', { panel: 'freight', offer: 12 }],
  ['/freight/12?truck=3&from=kiel', { panel: 'freight', offer: 12, truck: 3, from: 'kiel' }],
  ['/freight/empty', { panel: 'freight', isEmpty: true }],
  ['/freight?from=kiel&vehicle=van', { panel: 'freight', from: 'kiel', vehicle: 'van' }],
  ['/freight/empty/brno?truck=3', { panel: 'freight', isEmpty: true, city: 'brno', truck: 3 }],
  ['/board', { panel: 'board' }],
  ['/board?from=kiel&vehicle=van', { panel: 'board', from: 'kiel', vehicle: 'van' }],
  ['/board/12', { panel: 'board', offer: 12 }],
  ['/board/12?truck=3', { panel: 'board', offer: 12, truck: 3 }],
  ['/board?truck=3', { panel: 'board', truck: 3 }],
  ['/board?truck=3&block=now', { panel: 'board', truck: 3, block: 'now' }],
  ['/board?truck=3&block=12', { panel: 'board', truck: 3, block: 12 }],
  ['/trucks/3', { panel: 'trucks', truck: 3 }],
  ['/trucks/3/look', { panel: 'trucks', truck: 3, isLook: true }],
  ['/trucks/dealer', { panel: 'trucks', isDealer: true }],
  ['/trucks/dealer/regional', { panel: 'trucks', isDealer: true, model: 'regional' }],
  ['/people', { panel: 'people' }],
  ['/people/5', { panel: 'people', driver: 5 }],
  ['/people/interview', { panel: 'people', isInterview: true }],
  ['/map', { panel: 'map' }],
  ['/map/kiel', { panel: 'map', city: 'kiel' }],
  ['/map?truck=3', { panel: 'map', truck: 3 }],
  ['/map?truck=3&ride', { panel: 'map', truck: 3, isRide: true }],
  ['/map?carrier=3&ride', { panel: 'map', carrier: 3, isRide: true }],
  ['/map?border=eastern-poland', { panel: 'map', border: 'eastern-poland' }],
  ['/map?badges', { panel: 'map', isBadges: true }],
  ['/notebook/badges', { panel: 'notebook', isBadges: true }],
  ['/notebook/album', { panel: 'notebook', isAlbum: true }],
  ['/map?trouble=5', { panel: 'map', trouble: 5 }],
  ['/map?closed=17', { panel: 'map', closed: 17 }],
  ['/map?radio=5', { panel: 'map', radio: 5 }],
  ['/map?call=9', { panel: 'map', call: 9 }],
  ['/map?service=4', { panel: 'map', service: 4 }],
  ['/map?yard=3', { panel: 'map', yard: 3 }],
  ['/map?land=kiel', { panel: 'map', landIn: 'kiel' }],
  ['/map?land=kiel&site=kiel-am-kai', { panel: 'map', landIn: 'kiel', site: 'kiel-am-kai' }],
  ['/map?move=3&site=kiel-am-kai', { panel: 'map', moves: 3, site: 'kiel-am-kai' }],
  ['/?visit=12&yard=30', { panel: 'home', visit: 12, yard: 30 }],
  ['/?plot=2', { panel: 'home', plot: 2 }],
  ['/?yard=3&plot=2', { panel: 'home', yard: 3, plot: 2 }],
  ['/?decor', { panel: 'home', isDecor: true }],
  ['/?yard=3&decor=tree-1', { panel: 'home', yard: 3, isDecor: true, slot: 'tree-1' }],
  ['/?land', { panel: 'home', isLand: true }],
  ['/?visit=12', { panel: 'home', visit: 12 }],
  ['/trips/45', { panel: 'trips', trip: 45 }],
  ['/trips/film/0', { panel: 'trips', film: 0 }],
  ['/trips/records', { panel: 'trips', isRecords: true }],
  ['/bank', { panel: 'bank' }],
  ['/notebook/kiel', { panel: 'notebook', city: 'kiel' }],
  ['/notebook/fuel', { panel: 'notebook', isFuel: true }],
  ['/admin', { panel: 'admin' }],
  ['/?messages', { panel: 'home', isMessages: true }],
  ['/freight/12?truck=3&messages', { panel: 'freight', offer: 12, truck: 3, isMessages: true }],
  ['/admin/prices', { panel: 'admin', part: 'prices' }],
  ['/admin/players/5', { panel: 'admin', part: 'players', player: 5 }],
  ['/trucks/trailer/31', { panel: 'trucks', trailer: 31 }],
];

describe('the address of a panel', () => {
  it('leads to the line of the own trains, and to one train', () => {
    for (const text of ['/trucks/train-12', '/trucks/plane-7/look', '/trucks/boat-8/care', '/trucks/train-12/diary', '/trucks/train-12/book', '/trucks/train-12/load', '/freight/train', '/freight/plane', '/freight/boat/41', '/people/crew-7', '/people/interview/engineDriver', '/map?carrier=12', '/map?carrier=12&ride']) expect(formatAddress(parseAddress(text))).toBe(text);
    expect(parseAddress('/trucks/train-12')).toEqual({ panel: 'trucks', line: 'rail', carrier: 12 });
    expect(parseAddress('/freight/boat/41')).toEqual({ panel: 'freight', line: 'river', order: 41 });
    expect([parseAddress('/trucks/car-12'), parseAddress('/trucks/train'), parseAddress('/trucks/5/load')]).toEqual([{ panel: 'trucks' }, { panel: 'trucks' }, { panel: 'trucks', truck: 5 }]);
    // One step back: from the care to the train, and from there to the list of all vehicles
    expect(above(parseAddress('/trucks/train-12/load'))).toEqual({ panel: 'trucks', line: 'rail', carrier: 12 });
    expect(above(parseAddress('/trucks/train-12'))).toEqual({ panel: 'trucks' });
    expect(above(parseAddress('/freight/train/41'))).toEqual({ panel: 'freight', line: 'rail' });
    // Looking through the vehicles or the lists of freight is no step, but opening something is
    const step = (from: string, to: string) => isStep(parseAddress(from), parseAddress(to));
    expect([step('/trucks/5', '/trucks/train-12'), step('/freight', '/freight/train'), step('/freight/train', '/freight/train/41'), step('/trucks/train-12', '/trucks/train-12/care')]).toEqual([false, false, true, true]);
    expect([choiceOf(parseAddress('/freight/train')), choiceOf(parseAddress('/trucks/boat-8'))]).toEqual([null, 'carrier-8']);
  });

  it('of people are the same for all kinds of work', () => {
    expect(parseAddress('/people/crew-7')).toEqual({ panel: 'people', member: 7 });
    expect(parseAddress('/people/interview/captain')).toEqual({ panel: 'people', isInterview: true, job: 'captain' });
    expect([parseAddress('/people/interview/king'), parseAddress('/people/train')]).toEqual([{ panel: 'people', isInterview: true }, { panel: 'people' }]);
    expect(isStep(parseAddress('/people/5'), parseAddress('/people/crew-7'))).toBe(false);
    expect(above(parseAddress('/people/crew-7'))).toEqual({ panel: 'people' });
  });

  it('need only the number of a train, a plane or a boat', () => {
    knowCarriers(new Map([[7, 'air']]));
    expect([formatAddress({ panel: 'trucks', carrier: 7 }), formatAddress({ panel: 'trucks', carrier: 7, isCare: true }), formatAddress({ panel: 'trucks', carrier: 9 })]).toEqual(['/trucks/plane-7', '/trucks/plane-7/care', '/trucks/train-9']);
    knowCarriers(new Map());
  });

  it('leads from the old places of trains, planes and boats to the new ones', () => {
    for (const [old, now] of [['/lines', '/freight/train'], ['/lines/river', '/freight/boat'], ['/lines/road', '/freight/train'], ['/lines/rail/12', '/trucks/train-12'], ['/lines/air/7/look', '/trucks/plane-7/look'], ['/lines/rail/12/load', '/trucks/train-12/load'], ['/lines/rail/12/book', '/trucks/train-12/book'], ['/lines/air/crew', '/people'], ['/lines/rail?messages', '/freight/train?messages']] as const) expect(formatAddress(parseAddress(old))).toBe(now);
    expect(formatAddress({ panel: 'lines' })).toBe('/freight/train');
  });

  it('is read and written the same way', () => {
    for (const [text, address] of known) {
      expect(parseAddress(text)).toEqual(address);
      expect(formatAddress(address)).toBe(text);
    }
  });

  it('leaves out what makes no sense', () => {
    expect(parseAddress('/nowhere/12')).toEqual({ panel: 'home' });
    expect(parseAddress('/freight/abc?truck=x&vehicle=ship')).toEqual({ panel: 'freight' });
    expect(parseAddress('/board/empty/brno?block=now')).toEqual({ panel: 'board' });
    expect(parseAddress('/board/12?truck=3&block=now')).toEqual({ panel: 'board', offer: 12, truck: 3 });
    expect(parseAddress('/trucks/abc/look')).toEqual({ panel: 'trucks' });
    expect(parseAddress('/trucks/3/wheels')).toEqual({ panel: 'trucks', truck: 3 });
    expect(parseAddress('/trucks/trailer/x')).toEqual({ panel: 'trucks' });
    expect(parseAddress('/people/marta')).toEqual({ panel: 'people' });
    expect(parseAddress('/trips/-1/')).toEqual({ panel: 'trips' });
    expect(parseAddress('/trips/film/spring')).toEqual({ panel: 'trips' });
    expect(parseAddress('/bank/12?from=kiel')).toEqual({ panel: 'bank' });
    expect(parseAddress('/admin/server')).toEqual({ panel: 'admin' });
    expect(parseAddress('/map?truck=3&trouble=5')).toEqual({ panel: 'map', truck: 3 });
    expect(parseAddress('/map/kiel?ride')).toEqual({ panel: 'map', city: 'kiel' });
    expect(parseAddress('/nowhere?messages=')).toEqual({ panel: 'home', isMessages: true });
    expect(parseAddress('/admin/log/5?truck=3')).toEqual({ panel: 'admin', part: 'log' });
  });
});

describe('going back', () => {
  const at = parseAddress;

  it('leads from the details to their list', () => {
    const steps = ['/freight/12?truck=3&from=kiel', '/freight/12?vehicle=van', '/freight/empty/brno', '/freight/empty', '/map?truck=3', '/map?truck=3&ride', '/notebook/kiel', '/trips', '/admin/players/5', '/trucks/3/look', '/trucks/dealer/regional', '/trucks/dealer', '/people/interview', '/trips/film/3', '/trips/records', '/board/12?truck=3&from=kiel', '/board?truck=3&block=now', '/trucks/trailer/31', '/map?yard=3', '/map?land=kiel&site=kiel-am-kai', '/?visit=12&yard=30'];
    expect(steps.map((s) => formatAddress(above(at(s))))).toEqual(['/freight?from=kiel', '/freight?vehicle=van', '/freight/empty', '/freight', '/map', '/map?truck=3', '/notebook', '/trips', '/admin/players', '/trucks/3', '/trucks/dealer', '/trucks', '/people', '/trips', '/trips', '/board?from=kiel', '/board', '/trucks', '/map', '/map', '/']);
  });

  it('knows what was chosen, but not the truck of a plan', () => {
    expect(known.map(([s]) => choiceOf(at(s)))).toEqual(
      [null, null, null, 'offer-12', 'offer-12', 'empty', null, 'city-brno', null, null, 'offer-12', 'offer-12', 'truck-3', 'block-3-now', 'block-3-12', 'truck-3', 'look-3', 'dealer', 'model-regional', null, 'driver-5', 'interview', null, 'city-kiel', 'truck-3', 'ride-3', 'ride-carrier-3', 'border-eastern-poland', null, 'badges', 'album', 'trouble-5', 'closed-17', 'radio-5', 'call-9', 'service-4', 'yard-3', 'land-kiel', 'land-kiel', 'move-3', 'visit-12', 'plot-2', 'plot-2', 'decor', 'slot-tree-1', 'land', 'visit-12', 'trip-45', 'film-0', 'records', null, 'city-kiel', 'fuel', null, null, 'offer-12', null, 'player-5', 'trailer-31']);
  });

  it('does not go through everything that the player looked at in one list', () => {
    const step = (a: string, b: string) => isStep(at(a), at(b));
    expect(step('/freight/12', '/freight/13?from=kiel')).toBe(false);
    expect(step('/freight/12', '/freight/12?truck=3')).toBe(false);
    expect(step('/freight', '/freight?from=kiel')).toBe(false);
    expect(step('/freight?vehicle=truck', '/freight?vehicle=van')).toBe(false);
    expect(step('/freight/12?vehicle=truck', '/freight/13?vehicle=van')).toBe(false);
    expect(step('/map/kiel', '/map?truck=3')).toBe(false);
    expect(step('/map?land=kiel', '/map?land=kiel&site=kiel-am-kai')).toBe(false);
    expect(step('/freight/empty/brno', '/freight/empty/kiel')).toBe(false);
  });

  it('is only one step from the board to any of its trips and loads', () => {
    const step = (a: string, b: string) => isStep(at(a), at(b));
    expect(step('/board', '/board/12')).toBe(true);
    expect(step('/board', '/board?truck=3&block=now')).toBe(true);
    expect(step('/board/12', '/board/12?truck=3')).toBe(false);
    expect(step('/board/12', '/board/13?truck=3')).toBe(false);
  });

  it('is possible from the details, from an empty trip and from another panel', () => {
    const step = (a: string, b: string) => isStep(at(a), at(b));
    expect(step('/trips', '/trips/45')).toBe(true);
    expect(step('/freight/empty', '/freight/empty/brno')).toBe(true);
    expect(step('/freight/12', '/freight/empty/brno')).toBe(true);
    expect(step('/trips', '/bank')).toBe(true);
    expect(step('/admin/news', '/admin/log')).toBe(true);
    expect(step('/admin/players/5', '/admin/players/6')).toBe(false);
    expect(step('/trucks/3', '/trucks/3/look')).toBe(true);
    expect(step('/trucks/dealer', '/trucks/dealer/van')).toBe(true);
    expect(step('/trucks/dealer/van', '/trucks/dealer/heavy')).toBe(false);
    expect(step('/people/5', '/people/interview')).toBe(false);
    expect(step('/map', '/map?trouble=5')).toBe(true);
    expect(step('/?land', '/map?land=kiel')).toBe(true);
  });

  it('closes the messages first, and then what was open below them', () => {
    const step = (a: string, b: string) => isStep(at(a), at(b));
    expect(step('/board', '/board?messages')).toBe(true);
    expect(step('/map?truck=3', '/map?truck=3&messages')).toBe(true);
    expect(formatAddress({ ...at('/map?truck=3&messages'), isMessages: undefined })).toBe('/map?truck=3');
  });
});
