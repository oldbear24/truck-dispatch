// Only for development: answers for used trucks, barn finds and the museum, until the server has them. The page never sees `secrets`.
import type { CarePart, Condition } from '../garage/catalogue/maintenance';
import { carePartsOf } from '../garage/catalogue/maintenance';
import { modelOf, type VehicleId } from '../garage/catalogue/vehicles';
import { inventedPlate } from '../plates/plate';
import type { Ad, Findings, Line, Talk } from '../used/api';
import type { Find } from '../barn/api';
import { type RestoreStep, restoreSteps } from '../garage/catalogue/barn';
import type { Exhibit, Museum } from '../museum/api';
import { answers, heard, sellers } from './sellers';

const now = Date.now();
const hour = 3_600_000;
/** Which seller, which vehicle, its age and km, city, price, hours until the ad ends, and what is really wrong. */
const all: [seller: number, model: VehicleId, years: number, km: number, city: string, country: string, price: number, hours: number, condition: Condition, more?: Partial<Pick<Ad, 'dirt' | 'look'>>][] = [
  [0, 'regional', 9, 612_000, 'plzen', 'CZ', 14_900, 5, { gearbox: 24, brakes: 58, oil: 61, 'tyres-2': 55, body: 62 }, { dirt: 0.25 }],
  [5, 'longhaul', 6, 488_000, 'dresden', 'DE', 28_900, 3, { oil: 66, brakes: 71, 'tyres-1': 74, 'tyres-2': 68, body: 81 }, { look: { parts: { bullbar: 'bullbar-full' }, paint: { main: '#d8dcdf' }, sign: '' } }],
  [7, 'van', 10, 395_000, 'wroclaw', 'PL', 4900, 17, { body: 38, engine: 63, battery: 52, suspension: 57 }, { dirt: 0.15, look: { parts: {}, paint: { main: '#d9669a', second: '#f6e3ea' }, sign: '' } }],
  [8, 'heavy', 14, 1_140_000, 'ostrava', 'CZ', 38_500, 9, { engine: 14, oil: 31, cooling: 48, brakes: 60, body: 33 }, { dirt: 0.8 }],
  [4, 'van', 7, 274_000, 'linz', 'AT', 6200, 12, { cooling: 17, engine: 55, 'tyres-1': 44, 'tyres-2': 47, body: 64 }, { dirt: 0.4 }],
  [11, 'regional', 8, 540_000, 'bratislava', 'SK', 16_400, 21, { oil: 6, engine: 22, brakes: 66, body: 70 }, { dirt: 0.5, look: { parts: {}, paint: { main: '#3d7a58' }, sign: '' } }],
  [14, 'longhaul', 5, 420_000, 'leipzig', 'DE', 33_500, 15, { engine: 70, gearbox: 68, brakes: 62, 'tyres-1': 58, 'tyres-2': 61, suspension: 72, body: 78 }],
  [12, 'heavy', 12, 905_000, 'jihlava', 'CZ', 45_800, 7, { gearbox: 11, engine: 52, 'tyres-2': 39, 'tyres-3': 41, body: 55 }, { dirt: 0.6, look: { parts: {}, paint: { main: '#2f5f8f' }, sign: '' } }],
];
/** As in server/internal/sim/model.go: the price of a new one, its lease, and what a part costs next to one of Božena. */
const models: Partial<Record<VehicleId, { price: number; deposit?: number; payment?: number; rate: number }>> = {
  bozena: { price: 20_000, rate: 1 }, regional: { price: 48_000, deposit: 11_000, payment: 600, rate: 0.8 }, longhaul: { price: 72_000, deposit: 17_000, payment: 840, rate: 0.5 }, heavy: { price: 85_000, rate: 0.2 }, van: { price: 14_000, deposit: 3500, payment: 120, rate: 0.3 },
};
/** For Božena, and the minutes in a normal workshop. */
const costs: Partial<Record<CarePart, [price: number, minutes: number]>> = {
  engine: [1200, 240], oil: [84, 20], cooling: [150, 40], gearbox: [600, 120], brakes: [180, 40], 'tyres-1': [120, 20], 'tyres-2': [120, 20], 'tyres-3': [120, 20], battery: [100, 10], suspension: [350, 60], body: [200, 60],
};

/** The first repair of what each seller has left out, as a share of the price of a new one. Nobody gets this before the check. */
const shares: Record<number, number> = { 0: 0.065, 4: 0.06, 7: 0.09, 8: 0.12, 11: 0.1, 12: 0.05 };

const secrets = new Map(all.map(([seller, model, , , , , price, , condition], i) => [i + 1, { condition, mechanic: sellers[seller]!.mechanic, share: shares[seller] ?? 0, tone: answers[sellers[seller]!.tone], name: model, lowest: Math.round((price * (0.9 + ((i * 5) % 7) / 100)) / 50) * 50 * 100 }]));
export const ads: Ad[] = all.map(([who, model, years, km, city, country, price, hours, condition, more], i) => {
  const { name, age, headline, text } = sellers[who]!;
  const type = modelOf(model).kind === 'van' ? 'van' : 'truck';
  return {
    id: i + 1, seller: { name, age, face: 40 + who * 34 + (['Katrin', 'Renate', 'Silvia', 'Hana'].includes(name) ? 0 : 1) }, headline, text: text.replaceAll('<truck>', type), type, model,
    look: { parts: {}, paint: {}, sign: '' }, plate: inventedPlate(country, i + 5), dirt: 0.3, body: condition.body ?? 100, meters: km * 1000, years, city, price: price * 100, newPrice: (models[model]?.price ?? 0) * 100 || null,
    dealerPays: Math.round((price * 0.78) / 50) * 5000, until: now + hours * hour, check: { price: 9000, findings: null }, talk: null, ...more,
  };
});

/** What a mechanic finds, with prices for everything that is worn. */
export function findingsOf(id: number): Findings {
  const { condition, name, mechanic, share } = secrets.get(id)!;
  const { kind, axles } = modelOf(name);
  const parts = Object.fromEntries(carePartsOf(kind, axles).map((part, i) => [part, condition[part] ?? 86 + ((i * 7 + id) % 13)])) as Findings['parts'];
  const { rate, price: isNew } = models[name]!;
  return { parts, words: mechanic.part ? null : mechanic.words, repairs: (Object.entries(parts) as [CarePart, number][]).filter(([part, percent]) => percent < 60 || part === mechanic.part).map(([part]) => {
    const isBig = part === mechanic.part;
    return { part, price: isBig ? Math.round((isNew * share) / 50) * 5000 : Math.round(costs[part]![0] * rate) * 100, minutes: costs[part]![1] * (isBig ? 3 : 1), defect: isBig ? mechanic.words : null };
  }) };
}

const euros = (cents: number) => `€${(cents / 100).toLocaleString('en-GB')}`;
/** The seller answers an offer. Null only begins the talk. */
export function answerTo(ad: Ad, offer: number | null): Talk {
  const { tone, lowest } = secrets.get(ad.id)!;
  const old: Talk = ad.talk ?? { price: ad.price, offersLeft: 3, state: 'open', lines: [{ offer: null, answer: null, words: tone.greets }] };
  if (offer === null || old.state !== 'open' || old.offersLeft === 0) return old;
  const tried = 3 - old.offersLeft;
  const say = (answer: NonNullable<Line['answer']>, price: number, words: string): Talk => ({
    price, offersLeft: old.offersLeft - 1, state: answer === 'takes' ? 'agreed' : answer === 'ends' ? 'over' : 'open',
    lines: [...old.lines, { offer, answer, words: words.replace('<price>', euros(price)).replace('<offer>', euros(offer)) }],
  });
  if (offer >= old.price || offer >= lowest) return say('takes', Math.min(offer, old.price), tone.takes);
  if (offer < ad.price * 0.7) return say('ends', ad.price, tone.ends);
  const next = Math.max(lowest, Math.round((old.price * 0.55 + Math.max(offer, lowest) * 0.45) / 10_000) * 10_000);
  return old.offersLeft === 1 || next >= old.price ? say('stays', old.price, tone.stays) : say('counters', next, tone.counters[tried]!);
}

const dealer = (Object.entries(models) as [VehicleId, NonNullable<(typeof models)[VehicleId]>][]).map(([id, { price, deposit, payment }]) => ({
  id, type: modelOf(id).kind === 'van' ? 'van' : 'truck', price: price * 100, isUsed: id === 'bozena', lease: deposit && payment ? { deposit: deposit * 100, payment: payment * 100, everyDays: 7 } : null, litresPer100Km: 28, upkeepPerKm: 11,
}));

const steps: Record<RestoreStep, [price: number, hours: number]> = { body: [2400, 30], paint: [900, 12], engine: [3100, 36], cab: [1300, 16], wheels: [1100, 8] };
const openSteps = (done: readonly RestoreStep[]): Find['steps'] => restoreSteps.filter((step) => !done.includes(step)).map((step) => ({ step, price: steps[step][0] * 100, hours: steps[step][1] }));
const murmel: Find['known'] = { model: 'murmel', name: 'Murmel', plate: { country: 'CZ', text: 'TD 0055' } };
const pelikan: Find['known'] = { model: 'pelikan', name: 'Pelikan', plate: { country: 'PL', text: 'TD 0062' } };
const find = (id: number, more: Partial<Find>): Find => {
  const one: Find = {
    id, state: 'here', from: null, words: '', city: 'plzen', price: 150_000, until: null, wayHours: 12, yard: more.state === 'heard' ? null : 1, arrivesAt: null, shape: 'long', known: murmel, barn: { isCovered: true, done: [] }, steps: [], work: null, why: null, truckId: null, ...more,
  };
  return { ...one, ...(one.barn.isCovered && { known: null }), steps: one.barn.isCovered ? [] : openSteps(one.barn.done) };
};
/** 1 is only heard of, 2 is under its blanket in the yard, 3 has some steps behind it, 4 is under repair, 5 is nearly done, 6 has no workshop, and 7 came with a letter. */
export const finds: Find[] = [
  find(1, { state: 'heard', until: now + 60 * hour, from: { name: 'Marta', age: 52, face: 4 }, words: heard.driver }),
  find(2, {}),
  find(3, { barn: { done: ['body'] } }),
  find(4, { barn: { done: ['body', 'paint'] }, work: { step: 'engine', startedAt: now - 3 * hour, endsAt: now + 6 * hour } }),
  find(5, { barn: { done: ['body', 'paint', 'engine', 'cab', 'wheels'] }, truckId: 3 }),
  find(6, { barn: { done: [] }, shape: 'round', known: pelikan, why: 'You need a workshop in your yard for this.' }),
  find(7, { state: 'heard', shape: 'round', until: now + 60 * hour, city: 'jihlava', words: heard.letter }),
];

const plain = { parts: {}, paint: {}, sign: '' };
const exhibit = (id: number, name: string, model: VehicleId, adds: number, because: string[], why: string | null = null): Exhibit => (
  { id, name, model, type: modelOf(model).kind === 'van' ? 'van' : 'truck', look: plain, plate: inventedPlate('CZ', id), adds, because, why });
export const museum: Museum = {
  stands: [3, null, 4], entrance: 200, visitors: 8, costs: 11_000, billDays: 7,
  exhibits: [
    exhibit(1, 'Bo\u017eena', 'bozena', 180, ['The first truck of your company'], 'You need two other trucks that drive before she can rest'),
    exhibit(2, 'Flea', 'flea', 90, ['The first van of your company']),
    exhibit(3, 'Murmel', 'murmel', 150, ['Only a few are left, and you have repaired it']),
    exhibit(4, 'Pelikan', 'pelikan', 150, ['Only a few are left, and you have repaired it']),
    exhibit(5, 'Rosie', 'regional', 40, ['It has driven 250,000 km for you'], 'It is on the road'),
    exhibit(6, 'Olga', 'heavy', 10, ['One sees many of them on the road']),
  ],
};

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** As many as the server usually has. `?ads=1` shows fewer. */
let shownAds = 5;
export function start(): void {
  shownAds = Number(new URLSearchParams(location.search).get('ads') ?? shownAds);
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return real(input, init);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    await new Promise((r) => setTimeout(r, 200));
    if (input === '/api/used') return json(ads.slice(0, shownAds));
    if (input === '/api/dealer') return json({ models: dealer, parts: {}, paint: 0 });
    if (input === '/api/barn') return json(finds);
    const [, findId, act] = /^\/api\/barn\/(\d+)\/(\w+)$/.exec(input) ?? [];
    const f = finds.find((one) => one.id === Number(findId));
    if (f && act === 'buy') Object.assign(f, { state: 'coming', yard: 1, until: null, arrivesAt: Date.now() + 3 * hour });
    if (f && act === 'uncover') Object.assign(f, { state: 'here', barn: { done: [] }, known: f.shape === 'long' ? murmel : pelikan, steps: openSteps([]) });
    if (f && act === 'restore') f.work = { step: body.step, startedAt: Date.now(), endsAt: Date.now() + (steps[body.step as RestoreStep][1] * hour) / 4 };
    if (f) return json(f);
    if (/^\/api\/yards\/\d+\/museum$/.test(input)) return json(body ? Object.assign(museum, { stands: body.stands }) : museum);
    const [, id, what] = /^\/api\/used\/(\d+)\/(\w+)$/.exec(input) ?? [];
    const ad = ads.find((a) => a.id === Number(id));
    if (!ad) return json({ error: 'there is no such thing' }, 404);
    if (what === 'check') ad.check.findings = findingsOf(ad.id);
    if (what === 'offer') ad.talk = answerTo(ad, body.offer);
    if (what === 'buy') return json({ id: 90 + ad.id });
    return json(ad);
  };
}
