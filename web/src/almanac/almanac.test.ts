import { describe, expect, it } from 'vitest';
import type { Almanac, Disaster } from '../api';
import { degrees, disasterIn, droughtText, forecastText, progressOf, regionOf, signIn, wantedText, weatherText } from './almanac';

const drought: Disaster = {
  id: 3, kind: 'drought', state: 'active', cities: ['berlin', 'dresden', 'magdeburg'], startsAt: 0, endsAt: null,
  goalTonnes: 1200, tonnes: 300, ownTonnes: 0, helpers: [{ company: 'Old World', tonnes: 120 }],
};
const day = { kind: 'rain', temperature: 11, snow: 0, snowfall: 0, rain: 0.6, fog: 0 } as const;
const almanac: Almanac = {
  year: 1, season: 'summer', day: 5, daysInSeason: 28, nextDayAt: 0, nextSeasonAt: 0, isChristmas: false, wanted: ['beverages', 'food'],
  regions: [{ id: 'coast', name: 'Coast', cities: ['kiel'], today: day, forecast: [] }, { id: 'saxony', name: 'Saxony', cities: ['dresden'], today: day, forecast: [] }],
  events: [drought],
};

describe('the weather in words', () => {
  it('has a real minus sign, and no minus before zero', () => {
    expect([-3.4, -0.2, 0, 21.6].map(degrees)).toEqual(['\u22123°', '0°', '0°', '22°']);
    expect(weatherText(day)).toBe('Rain, 11°');
  });

  it('says when a forecast is only a guess', () => {
    const forecast = { day: 6, season: 'summer', kind: 'storm', temperature: 24 } as const;
    expect([true, false].map((isSure) => forecastText({ ...forecast, isSure }))).toEqual(['Thunderstorm, 24°', 'Maybe thunderstorm, 24°']);
  });

  it('belongs to a region', () => {
    expect(regionOf(almanac, 'dresden')?.id).toBe('saxony');
    expect(regionOf(almanac, 'vienna')).toBeUndefined();
    expect(regionOf(null, 'dresden')).toBeUndefined();
  });

  it('names what is wanted in the season', () => {
    expect(wantedText(almanac)).toBe('More wanted in summer: beverages and food.');
    expect(wantedText({ ...almanac, wanted: [] })).toBeNull();
  });
});

describe('a drought', () => {
  const over: Disaster = { ...drought, state: 'over' };

  it('counts for its cities until it is over, and then leaves a sign', () => {
    expect([disasterIn(almanac, 'berlin')?.id, disasterIn(almanac, 'kiel'), signIn(almanac, 'berlin')]).toEqual([3, undefined, undefined]);
    const later = { ...almanac, events: [over] };
    expect([disasterIn(later, 'berlin'), signIn(later, 'berlin')?.id]).toEqual([undefined, 3]);
    expect(signIn({ ...almanac, events: [{ ...over, helpers: [] }] }, 'berlin')).toBeUndefined();
  });

  it('is announced before it starts', () => {
    expect(droughtText({ state: 'warning' }, ['Berlin', 'Dresden']).text).toContain('Soon no ship will reach Berlin and Dresden');
  });

  it('shows how far the help has come', () => {
    expect([drought, { goalTonnes: 1200, tonnes: 1500 }, { goalTonnes: 0, tonnes: 0 }].map(progressOf)).toEqual([0.25, 1, 0]);
  });
});
