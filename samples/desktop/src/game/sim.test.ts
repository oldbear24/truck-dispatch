import { expect, it } from 'vitest';
import { type Sample, advance, bestTruck, deliverNow, epoch, fitOf, newSample, player, quoteFor, send, visibleCities } from './sim';
import { cities, roadBetween } from './world';

const minute = 60_000;
const hour = 60 * minute;
const mine = (s: Sample) => s.trucks.filter((t) => t.companyId === player.id);
const seconds = (n: number) => n * 1000 * 300;

it('starts with a full market and a delivery within the first minute', () => {
  const s = newSample(epoch);
  expect(s.offers.length).toBe(36);
  expect(mine(s)).toHaveLength(3);
  expect(Math.min(...mine(s).flatMap((t) => t.trip?.arrivesAt ?? []))).toBeLessThan(epoch + seconds(60));
  expect(s.trucks.every((t) => !t.trip || t.trip.departedAt < epoch)).toBe(true);
  expect(new Set(s.news.map((n) => n.id)).size).toBe(s.news.length);
});

it('changes nothing until something is due', () => {
  const s = newSample(epoch);
  expect(advance(s, epoch + minute)).toBe(s);
});

it('keeps the bank statement and the market right for a long time', () => {
  let s = newSample(epoch);
  for (let h = 0; h < 400; h++) s = advance(s, epoch + h * hour);
  expect(s.transactions.reduce((sum, t) => sum + t.amount, 0)).toBe(s.balance);
  expect(s.transactions[0]!.balance).toBe(s.balance);
  expect(s.offers.length).toBeGreaterThanOrEqual(30);
  expect(s.offers.length).toBeLessThanOrEqual(40);
});

it('pays what the plan promised, then starts the next load', () => {
  const old = newSample(epoch);
  const truck = mine(old).find((t) => t.cityId)!;
  const offer = old.offers.find((f) => f.from === truck.cityId)!;
  const quote = quoteFor(offer.from, offer.to, epoch, offer);
  let s = send(old, truck.id, offer, epoch);
  expect(s.offers).not.toContainEqual(offer);

  const next = s.offers.find((f) => f.from === offer.to && f.expiresAt > quote.arrivesAt)!;
  expect(fitOf(s.trucks.find((t) => t.id === truck.id)!, next)).toEqual({ kind: 'next', from: quote.arrivesAt });
  s = send(s, truck.id, next, epoch);
  s = advance(s, quote.arrivesAt);
  const line = s.news.find((n) => n.kind === 'delivered' && n.truck === truck.number)!;
  expect(line.amount).toBe(quote.profit);
  expect(s.trucks.find((t) => t.id === truck.id)!.trip?.freight?.id).toBe(next.id);
});

it('can deliver at once', () => {
  const old = newSample(epoch);
  const s = deliverNow(old, epoch + minute);
  expect(s.balance).not.toBe(old.balance);
  expect(mine(s).filter((t) => t.trip)).toHaveLength(1);
});

it('chooses a truck that is already there', () => {
  const s = newSample(epoch);
  const offer = s.offers.find((f) => f.from === 'prague')!;
  expect(bestTruck(mine(s), offer).cityId).toBe('prague');
});

it('shows the freight of cities where the player has a truck or sends one', () => {
  const s = newSample(epoch);
  expect([...visibleCities(mine(s))].sort()).toEqual(['berlin', 'kiel', 'prague']);
  const away = send(s, mine(s).find((t) => t.cityId)!.id, { to: 'leipzig' }, epoch);
  expect([...visibleCities(mine(away))].sort()).toEqual(['berlin', 'kiel', 'leipzig']);
});

it('writes every arrival of an own truck into the notebook', () => {
  const old = newSample(epoch);
  const s = deliverNow(old, epoch);
  expect(s.visits).toHaveLength(old.visits.length + 1);
  expect(s.visits[0]).toMatchObject({ city: 'kiel', loads: s.offers.filter((f) => f.from === 'kiel').length });
});

it('draws the same road in both directions', () => {
  for (const a of cities) {
    for (const b of cities) {
      if (a === b) continue;
      const there = roadBetween(a.id, b.id);
      expect(there.points[0]!.slice(0, 2)).toEqual([a.lon, a.lat].map((n) => expect.closeTo(n)));
      expect(there.meters).toBe(roadBetween(b.id, a.id).meters);
    }
  }
});
