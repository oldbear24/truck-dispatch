import { describe, expect, it } from 'vitest';
import type { LogEntry } from './api';
import { lineOf, merge } from './logText';

const names = {
  city: (id: string) => id.charAt(0).toUpperCase() + id.slice(1),
  place: (id: string) => `the port of ${id.split('-')[0]}`,
  units: { fuelPerLitre: 'cents per litre', freightPay: 'percent' },
};
const entry = (action: string, subject: string, before: unknown, after: unknown, more: Partial<LogEntry> = {}): LogEntry =>
  ({ id: 1, at: 0, admin: 'David', action, subject, before, after, reason: '', spoiler: false, ...more });
const tell = (...a: Parameters<typeof entry>) => lineOf(entry(...a), names);

describe('the log', () => {
  it('tells what happened to a player', () => {
    expect(tell('password', 'anna', null, null).what).toBe('David gave anna a new password.');
    expect(tell('lock', 'anna', { locked: false }, { locked: true, reason: 'Rude' }).what).toBe('David locked anna.');
    expect(tell('lock', 'anna', { locked: true, reason: 'Rude' }, { locked: true, reason: 'Ruder' }))
      .toEqual({ what: 'David changed the reason why anna is locked.', more: ['Before: Rude'], spoilers: [] });
    expect(tell('unlock', 'anna', { locked: true, reason: 'Rude' }, { locked: false }).more).toEqual(['The lock was for: Rude']);
    expect(tell('rename', 'Anna Trans', { name: 'Anna Trans' }, { name: 'Anna and Sons' }).what).toBe('David renamed the company Anna Trans to Anna and Sons.');
  });

  it('says who got money and who lost some', () => {
    expect(tell('money', 'Anna Trans', { balance: 1_000_000 }, { amount: 25_050, balance: 1_025_050 }))
      .toEqual({ what: 'David gave Anna Trans €250.50.', more: ['Balance before: €10,000.00, after: €10,250.50'], spoilers: [] });
    expect(tell('money', 'Anna Trans', { balance: 0 }, { amount: -100, balance: -100 }).what).toBe('David took €1.00 from Anna Trans.');
  });

  it('tells which stop an admin has closed or opened', () => {
    expect(tell('start_closure', 'no_diesel', null, { near: 'Nossen', hours: 6 })).toEqual({ what: 'David closed a stop near Nossen: No diesel.', more: ['It stays closed for 6 game hours'], spoilers: [] });
    expect(tell('end_closure', '17', { near: 'Nossen', reason: 'power_cut' }, null)).toEqual({ what: 'David opened the stop near Nossen again.', more: ['It was closed: Power cut'], spoilers: [] });
  });

  it('keeps the loads of a moved truck apart as spoilers', () => {
    const load = { freightId: 4, from: 'kiel', to: 'brno', cargo: 'car_parts', reward: 120_000 };
    expect(tell('move_truck', 'truck 1 of Anna Trans', { city: 'kiel', place: 'kiel-east', trip: null, next: null }, { city: 'berlin', place: 'berlin-west' }))
      .toEqual({ what: 'David moved truck 1 of Anna Trans to Berlin, the port of berlin.', more: ['It stood in Kiel, the port of kiel.'], spoilers: [] });
    const line = tell('move_truck', 'truck 1 of Anna Trans', { city: null, place: null, trip: { to: 'brno', load }, next: load }, { city: 'berlin' }, { spoiler: true });
    expect(line.more).toEqual(['It was on a trip to Brno, which is over.', 'Its next load is cancelled.']);
    const both = tell('move_truck', 'truck 1 of Anna Trans', { city: null, place: null, trip: { to: 'brno', load }, next: load, afterNext: load }, { city: 'berlin' }, { spoiler: true });
    expect(both.more).toEqual(['It was on a trip to Brno, which is over.', 'Its two next loads are cancelled.']);
    expect(line.spoilers).toEqual(['Lost load: Kiel to Brno, Car parts, pays €1,200.00', 'Cancelled load: Kiel to Brno, Car parts, pays €1,200.00']);
  });

  it('tells about trouble on the road', () => {
    expect(tell('start_trouble', 'jam', null, { city: 'kiel', near: 'Bordesholm', hours: 2, delayMinutes: 30 }))
      .toEqual({ what: 'David put trouble on the road near Bordesholm: Traffic jam.', more: ['It lasts 2 game hours', 'Each vehicle waits 30 game minutes'], spoilers: [] });
    expect(tell('end_trouble', '4', { kind: 'fallen_tree', near: 'Bordesholm' }, { id: 4 }).what).toBe('David ended the trouble near Bordesholm: Fallen tree.');
  });

  it('does not say which load was removed until somebody asks', () => {
    const line = tell('remove_freight', 'kiel to brno', { from: 'kiel', to: 'brno', cargo: 'food', tonnes: 12, reward: 50_000 }, null, { spoiler: true });
    expect(line.what).toBe('David took a load off the market.');
    expect(line.spoilers).toEqual(['Kiel to Brno, Food, 12 t, pays €500.00']);
  });

  it('shows prices with their units', () => {
    expect(tell('prices', 'all companies', { fuelPerLitre: 150, freightPay: 100 }, { fuelPerLitre: 180, freightPay: 120 }))
      .toEqual({ what: 'David changed 2 prices.', more: ['Fuel: €1.50 per litre → €1.80 per litre', 'Pay for freight: 100 % → 120 %'], spoilers: [] });
    expect(tell('prices', 'all companies', { fuelPerLitre: 150 }, { fuelPerLitre: 180 }).what).toBe('David changed the price "Fuel".');
  });

  it('keeps the words that were taken from a vehicle', () => {
    const [before, after] = [{ name: 'Rude', look: { parts: {}, paint: {}, sign: 'Very rude' } }, { name: 'Vltan Rovina', look: { parts: {}, paint: {}, sign: '' } }];
    expect(tell('reset_vehicle', 'truck 3 of Anna Trans', before, after)).toEqual({ what: 'David reset truck 3 of Anna Trans.', more: ['Name before: Rude, after: Vltan Rovina', 'Removed text: Very rude'], spoilers: [] });
    expect(tell('reset_vehicle', 'truck 3 of Anna Trans', after, after).more).toEqual([]);
  });

  it('tells about events, but not when they end', () => {
    const event = { id: 1, state: 'active', startsAt: 0, endsAt: null, goalTonnes: 600, tonnes: 48 };
    expect(tell('start_event', 'drought', null, { ...event, hasWarning: false, days: null })).toEqual({ what: 'David started a drought.', more: [], spoilers: [] });
    const known = tell('start_event', 'drought', null, { ...event, hasWarning: true, days: 9 }, { spoiler: true });
    expect([known.what, known.spoilers]).toEqual(['David started a drought, one game day after a warning.', ['It lasts 9 game days']]);
    const moved = tell('end_event', 'drought', event, { ...event, endsAt: 5_000 }, { spoiler: true });
    expect([moved.what, moved.more, moved.spoilers.length]).toEqual(['David chose another end for the drought.', [], 1]);
    expect(tell('stop_event', 'drought', event, event).more).toEqual(['48 of 600 tonnes had been delivered.']);
    expect(tell('stop_event', 'drought', { ...event, state: 'warning' }, event).more).toEqual(['There was only a warning, so it never came.']);
  });

  it('survives entries that it does not know', () => {
    expect(tell('storm', 'the north', null, 7).what).toContain('"storm" with the north');
    expect(tell('money', 'Anna Trans', null, null).what).toBe('David gave Anna Trans an unknown amount.');
    expect(tell('move_truck', 'truck 1', null, null).what).toContain('truck 1');
  });

  it('puts pages together without repeating an entry', () => {
    const at = (id: number) => entry('password', 'anna', null, null, { id });
    expect(merge([at(5), at(4)], [at(4), at(2), at(3)]).map((e) => e.id)).toEqual([5, 4, 3, 2]);
  });
});
