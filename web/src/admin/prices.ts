import { exactMoney } from '../format';
import { inEuros, parseEuros } from './amount';
import type { Price } from './api';

export const priceText: Record<string, { name: string; about: string }> = {
  fuelPerLitre: { name: 'Fuel', about: 'The usual price. Every fuel station is a little above or below it. A truck needs 30 litres for 100 km.' },
  fuelGermany: { name: 'Fuel in Germany', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  fuelCzechia: { name: 'Fuel in Czechia', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  fuelPoland: { name: 'Fuel in Poland', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  fuelAustria: { name: 'Fuel in Austria', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  fuelSlovakia: { name: 'Fuel in Slovakia', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  fuelFinland: { name: 'Fuel in Finland', about: 'In percent of the fuel price above. 100 % is the same, and 110 % is a tenth more.' },
  tollPerKm: { name: 'Tolls', about: 'For each km of a trip.' },
  wagePerHour: { name: 'Wages', about: 'For each paid hour of the driver.' },
  upkeepPerKm: { name: 'Maintenance', about: 'For each km of a trip.' },
  yardPrices: { name: 'Prices for yards', about: 'Land, larger yards, buildings and moving. 100 % is the usual price.' },
  yardCosts: { name: 'Costs of buildings', about: 'What all buildings cost every 7 game days. 100 % is usual.' },
  yardEarnings: { name: 'Earnings of buildings', about: 'What warehouses, fuel stations and truck washes bring. 100 % is usual.' },
  callPay: { name: 'Pay for calls', about: 'What strangers pay for the help of a service truck. They always pay at least what the drive costs.' },
  freightPay: { name: 'Pay for freight', about: 'What customers pay for new loads, compared with usual.' },
};

/** What belongs together stands together. New ones of the server come last. */
export function inOrder(prices: Price[]): Price[] {
  const names = Object.keys(priceText);
  const at = ({ name }: Price) => (names.includes(name) ? names.indexOf(name) : names.length);
  return prices.toSorted((a, b) => at(a) - at(b));
}

export const nameOf = (name: string) => priceText[name]?.name ?? name;

const isMoney = (unit: string) => unit.startsWith('cents ');

/** "€1.50 per litre" or "100 %" */
export function priceWith(unit: string, value: number): string {
  if (isMoney(unit)) return `${exactMoney(value)} ${unit.slice('cents '.length)}`;
  return unit === 'percent' ? `${value} %` : `${value} ${unit}`;
}

/** The unit beside the field. */
export const unitOf = (unit: string) => (isMoney(unit) ? `€ ${unit.slice('cents '.length)}` : unit === 'percent' ? '%' : unit);

export const inField = ({ unit }: Price, value: number) => (isMoney(unit) ? inEuros(value) : String(value));

/** What was written into a field. Null if it is not possible. */
export function fromField({ unit, min, max }: Price, text: string): number | null {
  const value = isMoney(unit) ? parseEuros(text) : /^\d{1,9}$/.test(text.trim()) ? Number(text) : null;
  return value !== null && value >= min && value <= max ? value : null;
}

/** What the fields would change, by name. Null goes back to the usual value, also if a later version has another one. */
export function changesOf(prices: Price[], fields: Record<string, string>): Record<string, number | null> {
  const changes: Record<string, number | null> = {};
  for (const p of prices) {
    const text = fields[p.name];
    const value = text === undefined ? null : fromField(p, text);
    if (value !== null && value !== p.value) changes[p.name] = value === p.default ? null : value;
  }
  return changes;
}
