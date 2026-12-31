import type { Address } from '../address';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Lines } from './api';
import { LoadTrain } from './LoadTrain';
import './lines.css';
import { reloadLines } from './useLines';

interface Props { address: Address; lines: Lines; paint: string; now: number }

/** The own trains, later also planes and boats: what the company does between two stops. */
export function LinesPanel({ address, lines, paint, now }: Props) {
  const line = lines.lines.find((l) => l.id === address.line) ?? lines.lines[0];
  const carrier = line?.carriers.find((c) => c.id === address.carrier);
  return (
    <section className="panel lines-panel" aria-label="Lines" data-panel="lines" tabIndex={-1}>
      {line && carrier && (
        <div className="details" tabIndex={-1}>
          <Link to={{ panel: 'lines', line: line.id }} className="quiet with-icon"><Icon name="back" />Back to the line</Link>
          <LoadTrain line={line} carrier={carrier} paint={paint} now={now} onPlanned={() => { void reloadLines(); leave({ panel: 'lines', line: line.id }); }} />
        </div>
      )}
    </section>
  );
}
