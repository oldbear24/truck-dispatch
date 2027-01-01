import type { LoadFee, Fees } from '../api';
import { clock, money, plural } from '../format';
import { listText } from '../names';

const why = 'because you gave a load back less than 24 hours ago';
const loadsTo = (goals: string[]) => `The ${goals.length === 1 ? 'load' : 'loads'} to ${listText(goals)}`;

/**
 * Why giving loads back costs what the button says. Null if there is nothing to explain.
 * @param goalOf The name of the city where a load goes.
 */
export function feeText({ cancelFees: fees = [], feeFallsAt, feeFallsTo }: Fees, goalOf: (freightId: number) => string): string | null {
  const [first] = fees;
  if (!first || fees.every((f) => f.fee === 0)) return null;
  const isAgain = fees.some((f) => f.why === 'later');
  const isOne = fees.length === 1;
  if (isOne && !isAgain) return null;
  const parts: string[] = [];
  if (fees.every((f) => f.fee === first.fee)) {
    parts.push(isOne ? `This costs ${money(first.fee)}, ${why}.` : `${plural(fees.length, 'load')} go back, ${money(first.fee)} each${isAgain ? `, ${why}` : ''}.`);
  } else {
    const goals = (some: LoadFee[]) => some.map((f) => goalOf(f.freightId));
    const each = (n: number) => (n === 1 ? '' : ' each');
    const [old, now] = [fees.filter((f) => f.why === 'old'), fees.filter((f) => f.why !== 'old')];
    parts.push(`${plural(fees.length, 'load')} go back.`);
    if (now.length) parts.push(`${loadsTo(goals(now))} ${now.length === 1 ? 'costs' : 'cost'} ${money(now[0]!.fee)}${each(now.length)}${isAgain ? `, ${why}` : ''}.`);
    // Loads from before the update can have different prices, and very old ones have none.
    for (const price of new Set(old.map((f) => f.fee))) {
      const same = old.filter((f) => f.fee === price);
      const isMany = same.length > 1;
      parts.push(price === 0 ? `${loadsTo(goals(same))} ${isMany ? 'cost' : 'costs'} nothing.` : `${loadsTo(goals(same))} still ${isMany ? 'have their' : 'has its'} old price, ${money(price)}${each(same.length)}.`);
    }
  }
  if (feeFallsAt != null && feeFallsTo != null) parts.push(`From ${clock(feeFallsAt)}, it is ${money(feeFallsTo)}${isOne ? '' : ' each'} again.`);
  return parts.join(' ');
}
