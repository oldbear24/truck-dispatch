import type { Address } from '../address';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Carrier, Line } from './api';
import { BoatPlan } from './BoatPlan';
import { ShipPlan } from './ShipPlan';
import { CarrierCare } from './CarrierCare';
import { CarrierStudio } from './CarrierStudio';
import { FlightPlan } from './FlightPlan';
import './lines.css';
import { LoadTrain } from './LoadTrain';
import { type Colours, dressOf, paintOfCarrier } from './look';
import { reloadLines } from './useLines';
import { lowName, nameOf } from './words';

interface Props { address: Address; line: Line; carrier: Carrier; company: Colours; balance: number | null; now: number; hourAt: (at: number) => number }

/** Whether a page about a carrier needs the whole panel: its studio, its care, and its loading. Everything else stands beside the list. */
export const isWhole = ({ isLook, isCare, isLoad }: Address, { trip, parts }: Carrier): boolean => !!isLook || (!!isCare && parts !== undefined) || (!!isLoad && trip === null);

export function CarrierPanel({ address, line, carrier, company, balance, now, hourAt }: Props) {
  const page: Address = { panel: 'trucks', line: line.id, carrier: carrier.id };
  const back = () => { void reloadLines(); leave(page); };
  const dress = dressOf(carrier);
  if (address.isLook && dress) return <CarrierStudio key={carrier.id} line={line} carrier={carrier} dress={dress} company={company} balance={balance} onDone={back} />;
  if (address.isCare) return <CarrierCare key={carrier.id} line={line} carrier={carrier} company={company} balance={balance} />;
  const paint = paintOfCarrier(line, carrier, company);
  return (
    <section className="panel lines-panel" aria-label={`Load ${lowName(line.kind, carrier)}`} data-panel="trucks" tabIndex={-1}>
      <div className="lines-page">
        <div className="load-page" tabIndex={-1}>
          <Link to={page} className="quiet with-icon"><Icon name="back" />{nameOf(line.kind, carrier)}</Link>
          {line.kind === 'plane' ? <FlightPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={back} />
            : line.kind === 'ship' ? <ShipPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={back} />
            : line.kind === 'boat' ? <BoatPlan key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} onPlanned={back} />
              : <LoadTrain key={carrier.id} line={line} carrier={carrier} paint={paint} now={now} hourAt={hourAt} onPlanned={back} />}
        </div>
      </div>
    </section>
  );
}
