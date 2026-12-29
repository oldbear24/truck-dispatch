// Only for development: yards as in the yard contract, on top of a server that has none. main.tsx loads it with
// `VITE_FAKE_YARD=1 npm run dev`, and it never gets into a build. The number is how many times faster than in the game they build.
import type { LevelTerms, Plot, World, Yard, YardCatalogue } from '../api';
import type { YardSize } from '../yard/plan';
import type { BuildingKind, BuildingLevel } from '../yard/plots';

const real = window.fetch.bind(window);
const quick = Number(import.meta.env.VITE_FAKE_YARD) || 1;
const hours = [16, 48, 96];
const terms = (prices: number[], costs: number[], does: Record<string, number>[]): LevelTerms[] => prices.map((price, i) => ({ price: price * 100, hours: hours[i]!, costs: costs[i]! * 100, does: does[i]! }));
const buildings: YardCatalogue['buildings'] = {
  workshop: terms([18_000, 35_000, 70_000], [120, 200, 320], [{ fewerBreakdowns: 50, minutes: 60, serviceTrucks: 1 }, { fewerBreakdowns: 60, minutes: 45, serviceTrucks: 1 }, { fewerBreakdowns: 70, minutes: 30, serviceTrucks: 2 }]),
  warehouse: terms([22_000, 45_000, 90_000], [60, 120, 220], [{ earns: 26_000, loads: 1 }, { earns: 56_000, loads: 2 }, { earns: 105_000, loads: 3 }]),
  office: terms([12_000, 28_000, 60_000], [60, 120, 220], [{}, {}, { cities: 3, perLoad: 3500 }]),
  fuel: terms([15_000, 35_000, 70_000], [50, 90, 160], [{ litres: 5000, percentOff: 4, earns: 9000 }, { litres: 15_000, percentOff: 6, earns: 20_000 }, { litres: 40_000, percentOff: 8, earns: 42_000 }]),
  wash: terms([8000, 18_000, 40_000], [30, 60, 110], [{ earns: 9000 }, { earns: 19_000 }, { earns: 38_000 }]),
};
const allows = (levels: number[], stores: number) => Object.fromEntries((['workshop', 'warehouse', 'office', 'fuel', 'wash'] as BuildingKind[]).map((kind, i) => [kind, { level: levels[i] as BuildingLevel, count: kind === 'warehouse' ? stores : 1 }])) as YardCatalogue['sizes']['small']['allows'];
const catalogue: YardCatalogue = {
  sizes: {
    small: { plots: 3, truckPlaces: 4, sites: 1, allows: allows([2, 2, 2, 1, 1], 1) },
    medium: { plots: 6, truckPlaces: 12, sites: 1, allows: allows([3, 3, 3, 2, 2], 2) },
    large: { plots: 10, truckPlaces: 30, sites: 2, allows: allows([3, 3, 3, 3, 3], 6) },
  },
  buildings, billDays: 7, stop: { freeMinutes: 10, percentLater: 50 },
};

const key = 'fake-yard';
const query = new URLSearchParams(location.search);
const free = (size: YardSize): Plot[] => Array.from({ length: catalogue.sizes[size].plots }, (_, i) => ({ plot: i + 1, kind: null, level: 0, site: null }));
interface Saved { yard: Yard; spent: number }
let saved: Saved | null = JSON.parse(localStorage.getItem(key) ?? 'null');
let world: World | null = null;
let last: Record<string, unknown> | null = null;
let tell: ((m: unknown) => void) | null = null;

const start_ = (size: YardSize): Saved => ({ yard: { id: 1, city: '', size, isHome: true, growsUntil: null, isAsleep: false, plots: free(size) }, spent: 0 });
/** What is finished follows from the time. */
function now(): Saved {
  saved ??= start_((query.get('yard') ?? 'small') as YardSize);
  for (const p of saved.yard.plots) if (p.site && p.site.endsAt <= Date.now()) Object.assign(p, { level: p.site.level, site: null });
  localStorage.setItem(key, JSON.stringify(saved));
  return saved;
}
const live = (m: Record<string, unknown>) => ({ ...m, now: Date.now(), balance: Number(m.balance) - now().spent, yards: structuredClone([now().yard]) });
const tellAll = () => { if (last) tell?.({ ...last, trucks: [] }); };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function answer(path: string, init?: RequestInit): Promise<Response | null> {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  if (path === '/api/world') {
    const res = await real(path, init);
    world = (await res.clone().json()) as World;
    // For pictures: /?hour=11 shows the game at that time of the day.
    const hour = ((world.epoch + (Date.now() - world.epoch) * world.speed) / 3_600_000) % 24;
    if (query.has('hour')) world.epoch += ((hour - Number(query.get('hour'))) * 3_600_000) / (world.speed - 1);
    return json(world);
  }
  if (path === '/api/yard/catalogue') return json(catalogue);
  const [, what] = /^\/api\/yards\/1\/(build|stop)$/.exec(path) ?? [];
  if (!what) return null;
  await new Promise((r) => setTimeout(r, 250));
  const { yard } = now();
  const plot = yard.plots.find((p) => p.plot === body.plot)!;
  if (what === 'build') {
    if (plot.site || yard.plots.filter((p) => p.site).length >= catalogue.sizes[yard.size].sites) return json({ error: 'the workers are busy with another building' }, 409);
    const level = (plot.level + 1) as BuildingLevel;
    const { price, hours } = buildings[body.kind as BuildingKind][level - 1]!;
    Object.assign(plot, { kind: body.kind, site: { level, startedAt: Date.now(), endsAt: Date.now() + (hours * 3_600_000) / (world?.speed ?? 4) / quick } });
    saved!.spent += price;
    setTimeout(tellAll, plot.site!.endsAt - Date.now() + 50);
  } else {
    if (!plot.site) return json({ error: 'nothing is built there now' }, 409);
    const { price } = buildings[plot.kind!][plot.site.level - 1]!;
    const amount = Date.now() - plot.site.startedAt < 600_000 ? price : price / 2;
    saved!.spent -= amount;
    Object.assign(plot, { site: null, ...(plot.level === 0 && { kind: null }) });
    tellAll();
    return json({ amount });
  }
  tellAll();
  return json({});
}

export function start(): void {
  // For pictures and tests: another yard, such as fakeYard('medium', [{ plot: 1, kind: 'office', level: 2, site: null }])
  Object.assign(window, {
    fakeYard: (size: YardSize, plots: Plot[] = [], spent = 0) => {
      saved = { ...start_(size), spent };
      for (const p of plots) saved.yard.plots[p.plot - 1] = p;
      now();
      tellAll();
    },
  });
  window.fetch = async (input, init) => (typeof input === 'string' && input.startsWith('/api/') && await answer(input, init)) || real(input, init);
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (!String(url).endsWith('/api/live')) return;
      let listener: ((e: MessageEvent) => void) | null = null;
      tell = (m) => listener?.(new MessageEvent('message', { data: JSON.stringify(live(m as Record<string, unknown>)) }));
      Object.defineProperty(this, 'onmessage', { set: (l: typeof listener) => { listener = l; } });
      this.addEventListener('message', (e) => {
        const m = JSON.parse(e.data);
        last = { ...last, ...m };
        tell!(m);
      });
    }
  };
}
