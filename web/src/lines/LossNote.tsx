import { money, plural } from '../format';
import type { LineQuote } from './api';

/**
 * What a trip with a loss says before one pays. It forbids nothing, because an empty place at the goal can be worth it. Undefined if it earns something, and with an older server.
 * @param late So many orders come too late. If the trip would earn something without that, it is the reason.
 */
export function lossText(result: LineQuote['result'], late: number = 0): string | undefined {
  if (!result || result.earns >= 0) return undefined;
  // `moreLoads` counts with what late loads pay, so it would blame the size of the train for a delay.
  if (late > 0 && result.lateCosts === undefined) return `This trip loses ${money(-result.earns)}.`;
  if (late > 0 && result.earns + result.lateCosts! >= 0) {
    const still = result.latePays ? ` ${late === 1 ? 'It still pays' : 'They still pay'} ${money(result.latePays)} in this plan.` : '';
    return `This trip loses ${money(-result.earns)}, because ${plural(late, 'order')} ${late === 1 ? 'is' : 'are'} late.${still}`;
  }
  const more = result.moreLoads === null ? 'There is no room for enough loads like these.' : `With ${plural(result.moreLoads, 'more load')}, it would earn something.`;
  return `This trip loses ${money(-result.earns)}. ${more}`;
}

/** Directly over the button, in all three plans. */
export function LossNote({ quote }: { quote: LineQuote | null }) {
  const text = quote && !quote.why && lossText(quote.result, quote.late?.length);
  return text ? <p className="loses" role="status">{text}<small>The trucks at the goal and the wear of its parts are in it.</small></p> : null;
}
