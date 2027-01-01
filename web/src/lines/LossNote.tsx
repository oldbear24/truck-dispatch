import { money, plural } from '../format';
import type { LineQuote } from './api';

/** What a trip with a loss says before one pays. It forbids nothing, because an empty place at the goal can be worth it. Undefined if it earns something, and with an older server. */
export function lossText(result: LineQuote['result']): string | undefined {
  if (!result || result.earns >= 0) return undefined;
  const more = result.moreLoads === null ? 'There is no room for enough loads like these.' : `With ${plural(result.moreLoads, 'more load')}, it would earn something.`;
  return `This trip loses ${money(-result.earns)}. ${more}`;
}

/** Directly over the button, in all three plans. */
export function LossNote({ quote }: { quote: LineQuote | null }) {
  const text = quote && !quote.why && lossText(quote.result);
  return text ? <p className="loses" role="status">{text}<small>The trucks at the goal and the wear of its parts are in it.</small></p> : null;
}
