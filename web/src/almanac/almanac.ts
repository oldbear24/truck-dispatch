import type { Almanac, Disaster, Forecast, Region, WeatherKind } from '../api';
import { cargoName } from '../freight';
import type { IconName } from '../Icon';
import { list } from '../phone/away';
import { seasonName } from './calendar';

export const weatherName: Record<WeatherKind, string> = {
  clear: 'Clear', clouds: 'Clouds', rain: 'Rain', storm: 'Thunderstorm', heat: 'Heat', fog: 'Fog', frost: 'Frost', snow: 'Snow',
};
export const weatherIcon: Record<WeatherKind, IconName> = {
  clear: 'sun', clouds: 'clouds', rain: 'rain', storm: 'storm', heat: 'heat', fog: 'fog', frost: 'frost', snow: 'snow',
};

/** "−3°" */
export const degrees = (t: number) => `${Math.round(t) || 0}°`.replace('-', '\u2212');

/** "Rain, 11°" */
export const weatherText = ({ kind, temperature }: { kind: WeatherKind; temperature: number }) => `${weatherName[kind]}, ${degrees(temperature)}`;

export const regionOf = (almanac: Almanac | null, city: string): Region | undefined => almanac?.regions.find((r) => r.cities.includes(city));

/** How to call the days of a forecast. The game day is only six hours long, so these are not the days of the player. */
export const forecastDay = (index: number) => (index === 0 ? 'Next day' : 'Day after');

/** Nobody can be sure about the second day, and the page says so. */
export const forecastText = (f: Forecast) => (f.isSure ? weatherText(f) : `Maybe ${weatherText(f).toLowerCase()}`);

/** "Wanted in spring: timber and building material" */
export const wantedText = ({ season, wanted }: Pick<Almanac, 'season' | 'wanted'>) =>
  (wanted.length ? `More wanted in ${seasonName[season].toLowerCase()}: ${list(wanted.map((id) => cargoName(id).toLowerCase()))}.` : null);

/** The disaster that a city has now. The one that is over left only a sign there. */
export const disasterIn = (almanac: Almanac | null, city: string): Disaster | undefined => almanac?.events.find((e) => e.cities.includes(city) && e.state !== 'over');
export const signIn = (almanac: Almanac | null, city: string): Disaster | undefined => almanac?.events.find((e) => e.cities.includes(city) && e.state === 'over' && e.helpers.length > 0);

/** What happens in a drought, in a few words. The names of the cities are in their order. */
export function droughtText({ state }: Pick<Disaster, 'state'>, cities: string[]): { title: string; text: string } {
  const where = list(cities);
  switch (state) {
    case 'warning': return { title: 'Low water ahead', text: `The rivers are falling. Soon no ship will reach ${where}, and everything has to go by truck.` };
    case 'active': return { title: 'Drought on the rivers', text: `Ships cannot sail, so ${where} send many more loads by truck. If all companies help, it is over sooner.` };
    case 'recovery': return { title: 'The water is back', text: `The first ships sail again in ${where}. The last loads still go by truck.` };
    case 'over': return { title: 'The drought is over', text: `Ships sail again in ${where}.` };
  }
}

/** From 0 to 1. */
export const progressOf = ({ tonnes, goalTonnes }: Pick<Disaster, 'tonnes' | 'goalTonnes'>) => (goalTonnes > 0 ? Math.min(1, tonnes / goalTonnes) : 0);
