import type { FuelBuy, FuelPlace, TripFuel } from '../api';
import { clock, exactMoney, money } from '../format';
import { stopText } from '../road/stops';

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
/** "340 l" */
export const litres = (n: number) => `${whole.format(n)}\u00a0l`;
/** "€1.42/l" */
export const perLitre = (cents: number) => `${exactMoney(cents)}/l`;

type CityName = (id: string) => string;
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const ownStation = 'your fuel station';
export const hereStation = 'the station where it stands now';
/** "the station in Prague", "your fuel station", "a fuel station near Nossen" */
export const placeText = ({ at, city, stop }: Pick<FuelPlace, 'at' | 'city' | 'stop'>, cityName: CityName): string =>
  (stop ? stopText(stop) : at === 'yard' ? ownStation : at === 'here' ? hereStation : city !== null ? `the station in ${cityName(city)}` : 'a fuel station');

/** Against the usual price: "saves €37", "costs €12 more than usual". Less than half a euro is nothing. */
export function savesText(cents: number): string {
  if (Math.abs(cents) < 50) return 'the usual price';
  return cents > 0 ? `saves ${money(cents)}` : `costs ${money(-cents)} more than usual`;
}

/** Nothing to think about: no stop, and in the end there is still a tenth of the tank, which is the reserve of the plan. */
export const isCalm = ({ stop, extra, end, tank }: Pick<TripFuel, 'stop' | 'extra' | 'end' | 'tank'>): boolean => !stop && !extra && end >= tank / 10;

/** The whole plan in one line, for somebody who does not want to think about it. */
export function planText(fuel: Pick<TripFuel, 'stop' | 'extra' | 'start' | 'end' | 'tank'>, buy: Pick<FuelBuy, 'saves'> | undefined, cityName: CityName): string {
  const { stop, extra, start, end } = fuel;
  if (isCalm(fuel)) return `No fuel stop. The tank is enough: ${litres(start)} before and ${litres(end)} after this trip.`;
  if (!stop) return extra ? 'No fuel stop.' : 'No fuel stop. The tank is enough for this trip.';
  return `Fills up at ${placeText(stop, cityName)}: ${litres(stop.litres)} for ${perLitre(stop.price)}${buy ? `, ${savesText(buy.saves)}` : ''}.`;
}

/** Where and when a trip fills up, before and after that. */
export const refuelText = (stop: NonNullable<TripFuel['stop']>, at: { startsAt: number; endsAt: number } | undefined, now: number, cityName: CityName): string =>
  `${at && now >= at.endsAt ? 'Filled up' : at && now >= at.startsAt ? 'Fills up now' : 'Fills up'} at ${placeText(stop, cityName)}${at && now < at.startsAt ? `, ${clock(at.startsAt)}` : ''}: ${litres(stop.litres)} for ${perLitre(stop.price)}.`;

/** What the tank does not have room for on a very long trip. Null for almost all of them. */
export const extraText = ({ extra }: Pick<TripFuel, 'extra'>): string | null =>
  (extra ? `The fuel is not enough for the whole way. The driver has to buy ${litres(extra.litres)} more on the road, for ${perLitre(extra.price)}. That is expensive.` : null);

/** Since yesterday, with a sign that does not need a colour. */
export function changeText(cents: number): { sign: string; short: string; long: string } {
  if (cents === 0) return { sign: '=', short: 'same', long: 'the same as yesterday' };
  const n = Math.abs(cents);
  return { sign: cents > 0 ? '▲' : '▼', short: `${n} ct`, long: `${n} ${n === 1 ? 'cent' : 'cents'} ${cents > 0 ? 'more' : 'less'} than yesterday` };
}

/** Against the usual price, for one place. */
export function levelText(price: number, usual: number): string {
  const percent = Math.round((price / usual - 1) * 100);
  return percent === 0 ? 'about the usual price' : `${Math.abs(percent)} % ${percent < 0 ? 'below' : 'above'} the usual price`;
}
