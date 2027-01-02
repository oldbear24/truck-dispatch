import { weatherName } from '../almanac/almanac';
import type { WeatherKind } from '../api';
import { clock, duration, money } from '../format';
import type { ClosedRunway, FlightQuote, LineQuote, Outlook, Risk } from './api';

/** How sure a forecast is. In the game, one learns this also from the almanac. */
const sureText: Record<Outlook['sure'], string> = { now: 'This is sure.', tomorrow: 'This is right on 9 of 10 days.', later: 'This is right on 6 of 10 days.' };
export const outlookText = ({ kind, sure }: Outlook): { name: string; sure: string } => ({ name: weatherName[kind as WeatherKind] ?? kind, sure: sureText[sure] });

const badWeather = { fog: 'fog', storm: 'a thunderstorm' } as const;
/** What keeps a plane from landing at its goal, first the more likely one. Null if nothing does. */
export function troubleAtGoal({ risks }: Pick<FlightQuote, 'risks'>): (Risk & { kind: 'fog' | 'storm' }) | null {
  const found = risks.filter((r): r is Risk & { kind: 'fog' | 'storm' } => (r.kind === 'fog' || r.kind === 'storm') && r.chance > 0);
  return found.sort((a, b) => b.chance - a.chance)[0] ?? null;
}

/** Of 100 flights like this, so many land at the goal: all in which the bad weather does not come, and some of the others. */
export const landsOf = ({ chance, lands }: Pick<Risk, 'chance' | 'lands'>): number => Math.round(100 - (chance * (100 - (lands ?? 0))) / 100);

/** `other` is where it lands if it cannot land at its goal. */
export interface Cities { start: string; goal: string; other: string }

/** What can happen on this flight, in plain words. The worst comes first, and the numbers are all from the server. */
export function riskTexts(quote: Pick<FlightQuote, 'risks' | 'fuel'>, { start, goal, other }: Cities): { text: string; isBad: boolean }[] {
  const { risks, fuel } = quote;
  const texts: { text: string; isBad: boolean }[] = [];
  const atStart = risks.find((r) => r.kind === 'stormAtStart');
  if (atStart?.chance) {
    texts.push({ isBad: atStart.chance >= 50, text: `${atStart.chance === 100 ? `There is a thunderstorm in ${start} then, so it cannot take off.` : `In ${atStart.chance} of 100 cases, a thunderstorm in ${start} keeps it on the ground.`} The trip is cancelled then, and you get all your money back.` });
  }
  const trouble = troubleAtGoal(quote);
  const waits = fuel.waitsMs >= 60_000 ? `With this fuel, it can wait ${duration(fuel.waitsMs)} over ${goal}.` : `With this fuel, it cannot wait over ${goal}.`;
  if (trouble) {
    const [what, lands] = [badWeather[trouble.kind], trouble.lands ?? 0];
    const comes = trouble.chance === 100 ? '' : ` In ${trouble.chance} of 100 cases, there is ${what}.`;
    const then = trouble.chance === 100 ? `In this ${trouble.kind === 'fog' ? 'fog' : 'thunderstorm'}, it` : 'Then it';
    const costs = `which costs up to ${money(trouble.costsAtMost)} more`;
    texts.push({
      isBad: landsOf(trouble) < 50,
      text: `${waits}${comes} ${lands === 100 ? `${then} always lands there, up to ${duration(trouble.lateAtMost)} late.` : lands === 0 ? `${then} cannot land there and ${other === start ? 'flies back' : 'goes'} to ${other}, ${costs}.` : `${then} lands there in ${lands} of 100 flights, otherwise in ${other}, ${costs}.`}`,
    });
  } else {
    texts.push({ isBad: false, text: `The weather lets it land in ${goal} at once.${fuel.waitsMs >= 60_000 ? ' It does not need more fuel than the least.' : ''}` });
  }
  const fire = risks.find((r) => r.kind === 'engineFire');
  if (fire?.chance) texts.push({ isBad: false, text: `On ${fire.chance} of 100 flights, an engine catches fire. Nobody gets hurt, and you choose what it does. That costs up to ${money(fire.costsAtMost)}.` });
  // What is likely and bad stands first, and a small chance does not shout.
  return [...texts.filter((t) => t.isBad), ...texts.filter((t) => !t.isBad)];
}

/** Why nobody uses a runway. */
const closedBecause: Record<string, string> = { maintenance: 'because of maintenance', broken: 'because a broken plane stands on it', snow: 'because its snow is being cleared' };
/** @param hasOther The airport has another runway, so nobody has to fly somewhere else. */
export function closedText({ name, kind, startsAt, endsAt }: Pick<ClosedRunway, 'name' | 'kind' | 'startsAt' | 'endsAt'>, city: string, hasOther: boolean, now: number): string {
  const when = startsAt <= now ? `is closed until ${clock(endsAt)}` : `is closed from ${clock(startsAt)} to ${clock(endsAt)}`;
  const why = closedBecause[kind] ? ` ${closedBecause[kind]}` : '';
  return hasOther ? `Runway ${name} in ${city} ${when}${why}. All planes use the other one.` : `The airport of ${city} ${when}${why}. It has only one runway.`;
}
/** What it means for a flight if the airport for emergencies is closed. Undefined if that is not so. */
export function flyBackText({ elsewhere, closedRunways }: Pick<LineQuote, 'elsewhere' | 'closedRunways'>, alternate: string | undefined, { start, goal }: Cities, closedCity: string): string | undefined {
  if (!alternate || !elsewhere || elsewhere === alternate || !closedRunways?.some((c) => c.stop === alternate)) return undefined;
  return `${closedCity} is closed then. If the plane cannot land in ${goal}, it flies back to ${start}. So it needs more fuel and can carry less.`;
}

const nice = [1, 2, 5, 10, 15, 20, 30, 60];
/** Three longer times to wait, in real minutes, that fit into the tank. */
export function waitChoices({ leastKg, kgPerMinute }: { leastKg: number; kgPerMinute: number }, tankKg: number): number[] {
  const most = (tankKg - leastKg) / kgPerMinute;
  const step = nice.findLast((n) => n * 3 <= most) ?? 1;
  return [1, 2, 3].map((n) => n * step).filter((m) => m <= most);
}
