import { describe, expect, it } from 'vitest';
import type { Almanac, WeatherDay, WeatherKind } from '../api';
import { luckOf, skyOf } from '../sky/sky';
import { dayName, heights, middleOf, spotsOf, tints, weatherOn, windOn, windWords } from './mapWeather';

const cities = [{ id: 'prague', lon: 14.42, lat: 50.09 }, { id: 'plzen', lon: 13.38, lat: 49.75 }, { id: 'berlin', lon: 13.4, lat: 52.52 }, { id: 'lost', lon: 30, lat: 60 }];
const today = (kind: WeatherKind): WeatherDay => ({ kind, temperature: 8, snow: 0, snowfall: 0, rain: 0, fog: 0 });
const almanac = {
  season: 'autumn', airLuck: [[0.5, 0.5], [0.9, 0.1], [0.1, 0.9]],
  regions: [
    { id: 'bohemia', name: 'Bohemia', cities: ['prague', 'plzen'], today: today('rain'), forecast: [{ day: 2, season: 'autumn', kind: 'clear', temperature: 11, isSure: true }, { day: 3, season: 'winter', kind: 'snow', temperature: -2, isSure: false }] },
    { id: 'plain', name: 'North German Plain', cities: ['berlin'], today: today('storm'), forecast: [] },
  ],
} as unknown as Almanac;

describe('the weather on the map', () => {
  const spots = spotsOf(cities, almanac.regions);
  it('has a net of points around the cities, each in the region of the nearest one, and none where nobody knows the weather', () => {
    expect(spots.length).toBeGreaterThan(12);
    const near = (lon: number, lat: number) => spots.toSorted((a, b) => Math.hypot(a.at[0] - lon, a.at[1] - lat) - Math.hypot(b.at[0] - lon, b.at[1] - lat))[0]!;
    expect(near(14.4, 50).region).toBe('bohemia');
    expect(near(13.4, 52.5).region).toBe('plain');
    expect(spots.every(({ at: [lon, lat] }) => lon < 20 && lat < 54)).toBe(true);
    expect(spotsOf(cities, [])).toEqual([]);
  });

  it('takes today from today, and later days only from the forecast', () => {
    expect([...weatherOn(almanac, 0, 14, 40)].map(([id, w]) => [id, w.kind, w.temperature])).toEqual([['bohemia', 'rain', 8], ['plain', 'storm', 8]]);
    expect([...weatherOn(almanac, 2, 14, 40)].map(([id, w]) => [id, w.kind, w.temperature])).toEqual([['bohemia', 'snow', -2]]);
    // The luck of the wind belongs to the day.
    expect(windOn(weatherOn(almanac, 1, 14, 40).get('bohemia')!, 'usual').from).not.toBeCloseTo(windOn(weatherOn(almanac, 0, 14, 40).get('bohemia')!, 'usual').from);
  });

  it('has the wind of the ride, also with an older server that does not send its luck', () => {
    const old = { ...almanac, airLuck: undefined } as unknown as Almanac;
    const ride = skyOf({ kind: 'rain', season: 'autumn', luck: luckOf(40) }, 14);
    expect(weatherOn(old, 0, 14, 40).get('bohemia')!.sky.winds).toEqual(ride.winds);
  });

  it('has more wind further up, and names it in words', () => {
    const rain = weatherOn(almanac, 0, 14, 40).get('bohemia')!;
    const all = heights.map((h) => windOn(rain, h.id).kmh);
    expect(all).toEqual(all.toSorted((a, b) => a - b));
    expect([windWords({ from: 270, kmh: 34.6 }), windWords({ from: -10, kmh: 20 }), windWords({ from: 135, kmh: 20 }), windWords({ from: 90, kmh: 1 })])
      .toEqual(['35 km/h from the west', '20 km/h from the north', '20 km/h from the south-east', 'no wind']);
  });

  it('knows a colour for everything but a clear sky, the names of the days, and the middle of a region', () => {
    expect(Object.keys(tints).toSorted()).toEqual(['clouds', 'fog', 'frost', 'heat', 'rain', 'snow', 'storm']);
    expect([dayName(0), dayName(1), dayName(2)]).toEqual(['Now', 'Next day', 'Day after']);
    expect(middleOf(almanac.regions[0]!, cities)).toEqual([13.9, 49.92]);
    expect(middleOf({ cities: ['nowhere'] }, cities)).toBeNull();
  });
});
