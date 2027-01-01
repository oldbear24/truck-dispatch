import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { above, choiceOf, formatAddress, parseAddress } from '../address';
import { lineName } from '../panels/Bank';
import { project } from '../yard/framing';
import { DecorPanel } from '../yards/DecorPanel';
import type { OwnHome, Wage } from './api';
import { type HomeLook, homeSlots, type HomeSlot, homeThings } from './decor/catalogue';
import { roomText } from './FlatView';
import { dressedHome, FlatCard, MemoriesCard, PrivateCard, WageCard } from './HomeCards';
import { flat } from './models/flat';
import { boxesOf, boxKey } from './models/parts';
import { type Box, frameForRoom, frameForThing, homeRules, roomOf, sideOf, slotsOf, walls } from './rooms';
import { wageIn } from './useHome';
import { WagePanel } from './WagePanel';
import { inRoom, keptFor, moneyText, placeOf } from './words';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
vi.mock('../cities', async (real) => ({ ...(await real<object>()), useCityName: () => (id: string) => (id === 'prague' ? 'Prague' : id) }));
const now = new Date(2027, 0, 1, 12).getTime();
const wage = (more: Partial<Wage> = {}): Wage => ({
  amount: 0, step: 5000, most: 200_000, billsAYear: 16, nextAt: null, ready: 0, waits: null, keeps: 742_000, reserve: 200_000, due: { leases: 320_000, people: 162_000, buildings: 60_000, debts: 0 }, days: 28, balance: 1_210_000, lastWeek: 145_000, ...more,
});
const nothing = { letters: [], postcards: [], sights: [], badges: [], models: [] };
const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, at: i }));
const home = (more: Partial<OwnHome> = {}): OwnHome => ({
  kind: 'small_flat', city: 'prague', address: { id: 'w1', name: 'Přátelství, Uhříněves', lon: 14.6, lat: 50 }, look: {}, owned: {}, money: 0, wage: wage(), statement: [],
  help: { bed: { level: 0, minutes: [660, 640, 620, 600] }, desk: { level: 0, minutes: [0, 3, 6, 10] }, kitchen: { level: 0, percent: [0, 0.5, 1, 1.5] } }, memories: nothing, ...more,
});
/** What one reads. The hours have spaces that never break. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replaceAll('&#x27;', '\'').replace(/\s+/g, ' ');
const read = (node: React.ReactNode) => text(renderToStaticMarkup(node));

describe('the address of the own flat', () => {
  it('says which room is open, and what one does there', () => {
    for (const path of ['/?flat', '/?flat=bedroom', '/?flat&decor', '/?flat=bedroom&decor=bed', '/?flat&wage', '/map?flat']) expect(formatAddress(parseAddress(path))).toBe(path);
    expect(parseAddress('/?flat=cellar')).toEqual({ panel: 'home', flat: 'living' });
    // A yard, a land and the flat cannot be open at the same time.
    expect(parseAddress('/?flat&yard=3&plot=2&stop=x')).toEqual({ panel: 'home', flat: 'living' });
    expect(parseAddress('/map?flat&truck=3').flat).toBeUndefined();
  });
  it('goes back in steps', () => {
    expect(formatAddress(above(parseAddress('/?flat=bedroom&decor=bed')))).toBe('/?flat=bedroom&decor');
    expect(formatAddress(above(parseAddress('/?flat=bedroom&wage')))).toBe('/?flat=bedroom');
    expect(choiceOf(parseAddress('/?flat&wage'))).toBe('wage');
  });
});

describe('the places in the flat', () => {
  it('each belong to one room, or to both', () => {
    expect([...slotsOf('living'), ...slotsOf('bedroom'), ...slotsOf('both')].sort()).toEqual(Object.keys(homeSlots).sort());
    expect(roomOf('bed', 'living')).toBe('bedroom');
    expect(roomOf('curtains', 'bedroom')).toBe('bedroom');
  });
  it('are where their models are, so nobody writes them down twice', () => {
    const boxes = boxesOf({}, { letters: 0, postcards: 0, models: [] });
    for (const [slot, info] of Object.entries(homeSlots) as [HomeSlot, { room: string; kind: string }][]) {
      if (['floor', 'walls', 'lamp'].includes(info.kind)) continue; // they have no place of their own
      for (const room of info.room === 'both' ? ['living', 'bedroom'] as const : [info.room as 'living']) expect(boxes.has(boxKey(slot, room)), `${slot} ${room}`).toBe(true);
    }
  });
  const [size, free] = [{ width: 1440, height: 824 }, { left: 416, top: 0, right: 1440, bottom: 824 }];
  const isIn = ([x, y]: readonly [number, number]) => x > free.left && x < free.right && y > free.top && y < free.bottom;
  it('can all be seen from the front of their room', () => {
    const boxes = boxesOf({}, { letters: 0, postcards: 0, models: [] });
    for (const room of ['living', 'bedroom'] as const) for (const slot of slotsOf(room)) {
      const box = boxes.get(boxKey(slot, room));
      if (box) expect(isIn(project(frameForRoom(size, free, room), size, box.min.map((v, i) => (v + box.max[i]!) / 2) as Box['min'])), slot).toBe(true);
    }
  });
  it('are in the middle of the picture when they are open, and those at a side wall are seen from the other side', () => {
    const look = Object.fromEntries((Object.keys(homeSlots) as HomeSlot[]).map((slot) => [slot, homeThings.findLast((t) => t.kind === homeSlots[slot].kind)!.id])) as HomeLook;
    const boxes = boxesOf(look, { letters: 0, postcards: 0, models: [] });
    const side = (slot: HomeSlot, room: 'living' | 'bedroom') => sideOf(boxes.get(boxKey(slot, room))!, room);
    expect([side('shelf', 'living'), side('wardrobe', 'bedroom'), side('kitchen', 'living'), side('bed', 'bedroom')]).toEqual(['left', 'right', null, null]);
    for (const [key, box] of boxes) {
      const room = key.endsWith('bedroom') ? 'bedroom' : 'living';
      const frame = frameForThing(size, free, box, room);
      const [x, y] = project(frame, size, frame.target);
      expect(Math.abs(x - (free.left + free.right) / 2), key).toBeLessThan(220);
      expect(isIn([x, y]), key).toBe(true);
    }
    expect(walls.bedroom[1]).toBeCloseTo(flat.living + flat.wall + flat.bedroom);
  });
  it('are told to those who cannot see them', () => {
    expect(roomText({ bed: 'bed-wide' }, 'bedroom')).toBe('Bedroom: Old lino, White, Only a bulb, Wide bed, Clothes rack.');
  });
});

describe('decorating the flat', () => {
  const panel = (h: OwnHome, slot: HomeSlot | null, look: HomeLook = h.look) => read(<DecorPanel yard={dressedHome(h, 'living', 'Prague')} look={look} onLook={() => {}} slot={slot} balance={h.money} onDone={() => {}} />);
  it('has all places in the groups of the rooms', () => {
    expect(panel(home(), null)).toMatch(/Living room .*Hot plate and a small fridge.*Desk Empty.* Bedroom .*Mattress on pallets.* Both rooms .*Old lino/);
  });
  it('says what a thing is good for before one pays', () => {
    expect(panel(home(), 'bed')).toContain('Simple bed €350 You are rested after 10 h 40 min in Prague, instead of 11 h');
    expect(panel(home(), 'kitchen')).toContain('Simple kitchen €500 Trips from Prague need 0.5% less fuel, with less wear');
    expect(panel(home(), 'sofa')).not.toContain('Prague');
  });
  it('asks for private money, and shows the way to it', () => {
    expect(panel(home(), 'bed', { bed: 'bed-simple' })).toContain('You need €350 more private money. Your ideas stay here until you come back. Choose a wage');
    expect(panel(home({ wage: wage({ amount: 20_000 }) }), 'bed', { bed: 'bed-simple' })).not.toContain('Choose a wage');
    expect(panel(home({ money: 100_000 }), 'bed', { bed: 'bed-simple' })).toContain('Buy it for €350');
  });
  it('takes out again for free what was bought once', () => {
    const own = home({ owned: { 'bed-simple': 1 } });
    expect(panel(own, 'bed')).toContain('Simple bed Yours');
    expect(panel(own, 'bed', { bed: 'bed-simple' })).toContain('Keep it');
    expect(homeRules.put({ bed: 'bed-simple' }, 'bed', 'bed-pallets')).toEqual({});
  });
  it('leaves out what only a newer server knows', () => {
    const newer = { bed: 'bed-of-clouds', garden: 'tree' } as unknown as HomeLook;
    expect(homeRules.fill(newer, homeRules.names).bed).toBe('bed-pallets');
    expect(panel(home({ look: newer }), null)).toContain('Mattress on pallets');
  });
});

describe('the wage', () => {
  const card = (w: Partial<Wage>) => read(<WageCard home={home({ wage: wage(w) })} room="living" now={now} />);
  const panel = (w: Partial<Wage>) => read(<WagePanel home={home({ wage: wage(w) })} room="living" speed={4} />);
  it('is told in few words on its card', () => {
    expect(card({})).toContain('You have no wage yet.');
    expect(card({ amount: 20_000, nextAt: now + 5 * 3_600_000 })).toContain('€200 €3,200 in a game year. The next one comes at 17:00, in 5 h.');
    expect(card({ amount: 20_000, waits: 'money' })).toContain('Nobody owes it to you');
    // Without a wage, an old reason does not matter any more.
    expect(card({ waits: 'away' })).not.toContain('away');
  });
  it('says everything that matters before the button', () => {
    const all = panel({});
    expect(all).toContain('It never goes back to the company.');
    expect(all).toContain('at least €7,420 stays in the company');
    expect(all).toContain('about every 42 h for you');
    expect(all).toContain('the money moves only when you look in');
    expect(all).toContain('at most 7 days');
    expect(all).not.toContain('Debts');
    expect(all).toContain('Move the slider');
  });
  it('warns when it is more than the company can pay or earns', () => {
    expect(panel({ amount: 150_000 })).toContain('more than your company earned');
    expect(panel({ amount: 20_000, balance: 750_000 })).toContain('There is not enough for this wage now.');
    // On a phone one sees only the first lines, so it stands directly below the slider.
    expect(panel({ amount: 20_000, balance: 750_000 })).toMatch(/There is not enough for this wage now.*In a game year/);
    expect(panel({ amount: 20_000, balance: 762_000 })).not.toContain('There is not enough');
  });
  it('keeps exactly what stands in the list', () => {
    const w = wage();
    const more = { ...w, due: { ...w.due, trips: 41_000 }, keeps: w.keeps + 41_000 };
    expect(keptFor(more).reduce((sum, { amount }) => sum + amount, 0)).toBe(more.keeps);
    expect(panel(more)).toContain('Trips that are planned or on the road €410');
    expect(panel({ days: 120 })).toContain('enough for everything that it has to pay in the next 120 game days, and something for fuel');
    expect(keptFor(w).reduce((sum, { amount }) => sum + amount, 0)).toBe(w.keeps);
  });
  it('is fetched when it lies ready, and soon after the next bill', () => {
    expect(wageIn({ ready: 20_000, nextAt: now }, now)).toBe(0);
    expect(wageIn({ ready: 0, nextAt: null }, now)).toBeNull();
    expect(wageIn({ ready: 0, nextAt: now + 60_000 }, now)).toBe(63_000);
    expect(wageIn({ ready: 0, nextAt: now + 1e9 }, now)).toBe(3_600_000);
    expect(wageIn({ ready: 0, nextAt: now - 5 }, now)).toBe(3000);
  });
  it('has a name in the bank of the company', () => { expect(lineName({ kind: 'own_wage', amount: -20_000, trailer: null, yard: null } as never)).toBe('Your own wage'); });
});

describe('what one sees of the flat on its cards', () => {
  it('is where it is, its money, and what helps a little', () => {
    const html = read(<FlatCard home={home({ money: 84_000, look: { bed: 'bed-wide' }, help: { ...home().help, bed: { level: 2, minutes: [660, 640, 620, 600] } } })} room="living" />);
    expect(html).toMatch(/Your flat in Prague Přátelství, Uhříněves Private money €840 Wide bed You are rested after 10 h 20 min in Prague, instead of 11 h Desk Empty With a desk/);
    expect(read(<FlatCard home={home({ address: null })} room="living" />)).not.toContain('Show on the map');
  });
  it('are memories that open what they belong to', () => {
    const memories = { ...nothing, letters: some(2), postcards: some(1), sights: some(3), models: [{ kind: 'truck' as const, model: 'bozena', at: 0 }] };
    const html = renderToStaticMarkup(<MemoriesCard home={home({ memories })} room="living" onLetters={() => {}} />);
    expect(html).toContain('/notebook/cards');
    expect(html).toContain('/notebook/seen');
    expect(html).not.toContain('/notebook/badges');
    expect(text(html)).toMatch(/2 letters on your table .*1 postcard .*A board on the wall would show them.*1 small model.*A shelf would show them/);
    expect(read(<MemoriesCard home={home()} room="living" onLetters={() => {}} />)).toContain('They come by themselves');
  });
  it('have the colours of the own vehicles', () => {
    const models = [{ kind: 'truck', model: 'bozena', at: 0 }, { kind: 'van', model: 'unknown', at: 0 }, { kind: 'car', model: 'ladybird', at: 0 }, { kind: 'train', model: 'vectron', at: 0 }] as const;
    expect(inRoom({ ...nothing, models: [...models] }, new Map([['bozena', '#123456']]), '#abcdef').models.map((m) => m.main)).toEqual(['#123456', '#abcdef', '#c9402f', '#abcdef']);
    expect([placeOf('letters', {}), placeOf('letters', { desk: 'desk-wood' }), placeOf('postcards', {}), placeOf('models', { shelf: 'shelf-case' })]).toEqual(['table', 'desk', null, 'shelf']);
  });
  it('is the private account, with the names of the things', () => {
    expect(moneyText({ kind: 'things', things: { 'sofa-two': 1, 'plant-fig': 2, 'new-thing': 1 } })).toBe('Small sofa, 2 × Fig tree, Something for your flat');
    const line = (id: number) => ({ id, at: now, kind: 'wage' as const, amount: 20_000, balance: 0, things: {} });
    expect(read(<PrivateCard home={home({ statement: [1, 2, 3, 4, 5].map(line) })} />)).toContain('Show all');
    expect(renderToStaticMarkup(<PrivateCard home={home()} />)).toBe('');
  });
});

describe('the files of the flat', () => {
  // The first file of the page has to stay small, so the models come only when somebody opens the tab.
  const sources = import.meta.glob<string>('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
  /** All files that one loads at once, without those behind `import()` and without types. */
  const reach = (file: string, found = new Set<string>()): Set<string> => {
    if (found.has(file)) return found;
    found.add(file);
    for (const [, what, from] of sources[file]!.matchAll(/^(?:import|export) ([^;]*?) from '([^']+)'/gm)) {
      const isOnlyTypes = what!.startsWith('type ') || (what!.startsWith('{') && what!.slice(1, -1).split(',').every((name) => !name.trim() || name.trim().startsWith('type ')));
      if (isOnlyTypes || from!.endsWith('.css')) continue;
      if (!from!.startsWith('.')) { found.add(from!); continue; }
      const path = new URL(from!, `file://${file}`).pathname;
      const next = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((p) => sources[p] !== undefined);
      expect(next ?? path.endsWith('.json'), `${from} in ${file}`).toBeTruthy();
      if (next) reach(next, found);
    }
    return found;
  };
  it('do not load three.js or a model before the tab is open', () => {
    for (const name of ['HomeCards.tsx', 'FlatView.tsx', 'WagePanel.tsx', 'HomeSign.tsx']) {
      const all = reach(`/src/home/${name}`);
      expect(all.has('/src/home/size.ts') && all.size > 20, name).toBe(true);
      expect([...all].filter((f) => f === 'three' || /\/home\/(models|scene)\//.test(f)), name).toEqual([]);
    }
    // The same walk finds them where they are.
    expect(reach('/src/home/scene/FlatScene.ts').has('three')).toBe(true);
  }, 20_000);
});
