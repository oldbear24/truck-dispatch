const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayAndTime = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const gameTimeOfDay = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const dateAndTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const euro = { style: 'currency', currency: 'EUR', signDisplay: 'negative' } as const;
const wholeEuros = new Intl.NumberFormat('en-GB', { ...euro, maximumFractionDigits: 0 });
const exactEuros = new Intl.NumberFormat('en-GB', euro);
const signedEuros = new Intl.NumberFormat('en-GB', { ...euro, signDisplay: 'exceptZero' });
const signedWhole = new Intl.NumberFormat('en-GB', { ...euro, signDisplay: 'exceptZero', maximumFractionDigits: 0 });

/** Local time of day, with the weekday when it is not today. */
export function clock(t: number): string {
  const today = new Date().toDateString() === new Date(t).toDateString();
  return (today ? time : dayAndTime).format(t);
}

/** For moments that can be weeks ago. */
export function past(t: number): string {
  const today = new Date().toDateString() === new Date(t).toDateString();
  return today ? `Today, ${time.format(t)}` : dateAndTime.format(t);
}

/** Time of day in the game. */
export const gameHour = (t: number) => gameTimeOfDay.format(t);

export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'under 1 min';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
}

export const kilometres = (meters: number) => `${whole.format(meters / 1000)} km`;
/** The way of a ship is not in the kilometres, so 23 km to Helsinki would sound too good. */
export const roadText = (meters: number, hasFerry: boolean) => `${kilometres(meters)}${hasFerry ? ' and a ferry' : ''}`;

/** Tonnes for reading. Small loads are in kilograms. */
export const weight = (tonnes: number) => (tonnes < 1 ? `${Math.round(tonnes * 1000)} kg` : `${tonnes} t`);

const minus = (s: string) => s.replace('-', '\u2212');

/** Cents as whole euros, for reading at a glance. */
export const money = (cents: number) => minus(wholeEuros.format(cents / 100));

/** Cents in full, where the reader may add up the numbers. */
export const exactMoney = (cents: number) => minus(exactEuros.format(cents / 100));

/** Pay per kilometre, in cents. */
export const perKm = (cents: number) => `${exactMoney(cents)}/km`;

/** The same with a plus for gains. */
export const moneyChange = (cents: number) => minus(signedEuros.format(cents / 100));
export const roundChange = (cents: number) => minus(signedWhole.format(cents / 100));

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
