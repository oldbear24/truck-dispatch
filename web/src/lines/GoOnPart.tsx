import '../board/board.css';
import '../yards/yards.css';
import { money, plural } from '../format';
import { Icon } from '../Icon';
import type { Line, LineQuote } from './api';
import { bringerOf } from './words';

/** In a plan: whether hired trucks bring the loads on from the goal by themselves. That is paid there, so it stands beside the price of the trip and not in it. */
export function GoOnPart({ line, quote, onChange }: { line: Line; quote: LineQuote | null; onChange: (isOn: boolean) => void }) {
  if (!quote?.goOn || quote.goOn.loads === 0) return null;
  const { isOn, loads, price } = quote.goOn;
  const van = bringerOf(line);
  const some = plural(loads, 'load');
  return (
    <section className="energy-part go-on" aria-label="At the goal">
      <h3><Icon name="trucks" />At the goal</h3>
      <button type="button" role="switch" aria-checked={isOn} className="plan-switch service-switch" onClick={() => onChange(!isOn)}>
        <b>Hired {van}s go on by themselves</b>
        <span>{isOn ? `They bring ${some} to the customers as soon as it is there. That costs ${money(price)} then, and it is not in the price of this trip.` : `${some.replace(/^./, (c) => c.toUpperCase())} ${loads === 1 ? 'waits' : 'wait'} in the store there until you send ${van}s. Hired ones would cost ${money(price)}.`}</span>
        <i className="lever" aria-hidden="true" />
      </button>
    </section>
  );
}
