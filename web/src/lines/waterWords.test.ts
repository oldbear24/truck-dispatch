import { describe, expect, it } from 'vitest';
import type { Water, WaterRisk } from './api';
import { becauseText, changeText, lastToLeave, needs, riverTexts, mostOn } from './waterWords';

const hour = 3_600_000;
const day = (n: number, more: Partial<Water> = {}): Water => ({ day: n, cm: 200, level: 'normal', mostTonnes: 840, sure: 'now', startsAt: n * 6 * hour, ...more });
const shallow = { name: 'Coswig', meters: 181_000 };
const risk = (kind: WaterRisk['kind'], chance: number, costsAtMost = 20_000, lateAtMost = 1.5 * hour): WaterRisk => ({ kind, chance, costsAtMost, lateAtMost });
const trip = { safeTonnes: 1_080, crossesAt: new Date(2027, 0, 1, 23, 30).getTime() };
const texts = (risks: WaterRisk[], tonnes = 1_100) => riverTexts(risks, { shallow }, trip, tonnes);

describe('the water of the river', () => {
  it('tells why it changes', () => {
    expect([
      becauseText({ because: 'rain', regions: ['bohemia'] }), becauseText({ because: 'rain', regions: ['bohemia', 'saxony'] }), becauseText({ because: 'melt', regions: ['saxony'] }),
      becauseText({ because: 'usual', change: 4 }), becauseText({ because: 'usual', change: -30 }), becauseText({ because: 'drought', change: -9 }), becauseText({ because: null }),
    ]).toEqual(['It rained in Bohemia the day before.', 'It rained in Bohemia and Saxony the day before.', 'Snow melted in Saxony the day before.', 'It rises to its usual level.', 'It falls to its usual level.', 'There is a drought.', '']);
    expect([changeText(215, 180), changeText(150, 180), changeText(180, 180)]).toEqual(['35 cm more than today', '30 cm less than today', 'as today']);
  });

  it('carries so many tonnes, each centimetre more', () => {
    expect([0, 720, 1_350].map((t) => needs(t, { emptyCm: 60, tonnesPerCm: 6 }))).toEqual([60, 180, 285]);
  });

  it('can be used for the next two days of the game', () => {
    expect(lastToLeave({ next: [day(1), day(2), day(3)] }, 0)).toBe(12 * hour);
    expect(lastToLeave({ next: [{ ...day(1), startsAt: undefined }] }, 5)).toBe(5);
  });
});

describe('what can happen to a boat', () => {
  it('is that the water gets too low, and the way out of it', () => {
    expect(texts([risk('shallow', 100)])[0]).toEqual({ isBad: true, text: 'The water near Coswig is too low for it. A second boat takes over what is too much. That costs up to €200 and takes up to 1 h 30 min longer. With 1,080 t, this cannot happen.' });
    expect(texts([risk('shallow', 10)], 1_000)[0]).toEqual({ isBad: false, text: 'In 10 of 100 cases, the water near Coswig is too low for it. A second boat takes over what is too much. That costs up to €200 and takes up to 1 h 30 min longer.' });
    expect(texts([risk('shallow', 0)])[0]!.text).toMatch(/^It comes past the shallow place near Coswig at .*, and the water is deep enough there\.$/);
  });

  it('is also that it cannot leave, or that its engine breaks down', () => {
    expect(texts([risk('shallow', 0), risk('lowWaterAtStart', 8, 0, 0), risk('engineTrouble', 33, 200_000)]).map((t) => t.text).slice(1)).toEqual([
      'In 8 of 100 cases, the water is too low when it leaves. Then it stays, and you get all your money back.',
      'On 33 of 100 trips, the engine breaks down. You choose what it does, and that costs up to €2,000.',
    ]);
  });
});

it('knows how much each model can carry, and with an older server the only one', () => {
  expect([mostOn({ mostTonnes: 780, most: { river_0: 400, river_2: 1_500 } }, 'river_2'), mostOn({ mostTonnes: 780, most: { river_0: 400 } }, 'river_1'), mostOn({ mostTonnes: 780 }, 'river_0')]).toEqual([1_500, 780, 780]);
});
