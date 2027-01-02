import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WeatherKind } from '../api';
import { skyOf } from '../sky/sky';
import { type AirPiece, bestText, climbOf, hasIce, heightAt, heightText, helpOf, shareOf, skyText, sureOf, windText } from './side';
import { SideView } from './SideView';

const piece = (kind: WeatherKind, fromMeters: number, toMeters: number, temperature = 10): AirPiece => {
  const { layers, winds } = skyOf({ kind, season: 'autumn' }, 13);
  return { fromMeters, toMeters, at: 0, region: kind, kind, temperature, sure: 'now', freezesAt: Math.max(0, (temperature / 6.5) * 1000), layers: [...layers], ground: winds.ground, middle: winds.middle, high: winds.high, storm: kind === 'storm' };
};

describe('a flight from the side', () => {
  it('climbs, stays at its height and comes down, also on a short flight', () => {
    for (const whole of [40_000, 250_000, 700_000]) for (const high of [1000, 3000, 7000]) {
      const [up, down] = climbOf(high, whole);
      expect(up + down).toBeLessThan(whole);
      expect(heightAt(0, high, whole)).toBe(0);
      expect(heightAt(whole, high, whole)).toBe(0);
      expect(heightAt((up + whole - down) / 2, high, whole)).toBeCloseTo(high);
    }
  });

  it('gives low heights more room, and never leaves the picture', () => {
    expect(shareOf(0)).toBe(0);
    expect(shareOf(20_000)).toBe(1);
    expect(shareOf(1000)).toBeGreaterThan(1000 / 9800);
    expect(shareOf(3000)).toBeLessThan(shareOf(7000));
  });

  it('knows whether the wind helps', () => {
    const west = { ground: { from: 270, kmh: 20 }, middle: { from: 270, kmh: 40 }, high: { from: 270, kmh: 70 } };
    expect(helpOf(west, 3000, 90)).toBeCloseTo(40);
    expect(helpOf(west, 3000, 270)).toBeCloseTo(-40);
    expect(helpOf(west, 3000, 0)).toBeCloseTo(0);
    expect(helpOf(west, 7000, 90)).toBeGreaterThan(40);
    expect(windText(40)).toBe('40 km/h of wind from behind');
    expect(windText(-12.4)).toBe('12 km/h of wind from the front');
    expect(windText(1)).toBe('No wind along the way');
  });

  it('has ice only in flat clouds where it is a little colder than zero', () => {
    const rain = piece('rain', 0, 1000, 7);
    expect(hasIce(rain, 1000)).toBe(false);
    expect(hasIce(rain, 3000)).toBe(true);
    expect(hasIce(rain, 7000)).toBe(false);
    expect(hasIce(piece('clear', 0, 1000, 7), 3000)).toBe(false);
    expect(hasIce(piece('snow', 0, 1000, -30), 7000)).toBe(false);
  });

  it('says why a height is the best one', () => {
    expect(bestText('High', 'wind')).toBe('Best on this flight: high, because of the wind.');
    expect(bestText('Usual', 'same')).toBe('The usual height is right for this flight.');
  });

  it('says the height, the wind and the ice of a choice', () => {
    expect(heightText({ high: 7000, wind: -24.2, iceMeters: 0 })).toBe('7,000 m high, 24 km/h of wind from the front.');
    expect(heightText({ high: 1000, wind: 0.4, iceMeters: 120_400 })).toBe('1,000 m high, no wind along the way, ice for 120 km.');
  });

  it('says the sky in words, and how sure it is', () => {
    expect(skyText([{ kind: 'heat', temperature: 30 }, { kind: 'storm', temperature: 18.4 }])).toBe('Heat, 30°, then Thunderstorm, 18°');
    expect(sureOf([{ sure: 'now' }, { sure: 'now' }])).toBeUndefined();
    expect(sureOf([{ sure: 'now' }, { sure: 'tomorrow' }])).toContain('9 of 10');
    expect(sureOf([{ sure: 'later' }, { sure: 'tomorrow' }])).toContain('6 of 10');
  });

  it('draws every weather, and marks only the chosen height', () => {
    const kinds: WeatherKind[] = ['clear', 'clouds', 'rain', 'storm', 'heat', 'fog', 'frost', 'snow'];
    const html = renderToStaticMarkup(<SideView air={kinds.map((k, i) => piece(k, i * 90_000, (i + 1) * 90_000, 4))} heights={[{ id: 'low', high: 1000 }, { id: 'usual', high: 3000 }, { id: 'high', high: 7000 }]} chosen="usual" course={90} start="Prague" goal="Vienna" />);
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
    expect(html.match(/class="flies is-chosen"/g)).toHaveLength(1);
    expect(html).toContain('3,000 m');
    expect(html).toContain('The sky from Prague to Vienna: Clear, 4°, then Clouds, 4°');
    for (const part of ['is-heap', 'is-flat', 'is-stratus', 'is-tower', 'is-cirrus', 'is-snowfall', 'bolt']) expect(html).toContain(part);
    // A way without any metres has no picture either, and it must not break the plan.
    expect(renderToStaticMarkup(<SideView air={[piece('rain', 0, 0)]} heights={[{ id: 'usual', high: 3000 }]} chosen="usual" course={0} start="" goal="" />)).toBe('');
    expect(renderToStaticMarkup(<SideView air={[]} heights={[]} chosen="usual" course={0} start="" goal="" />)).toBe('');
  });
});
