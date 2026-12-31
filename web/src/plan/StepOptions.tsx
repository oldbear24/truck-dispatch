import type { DraftStep, Quote, Trailer, Truck } from '../api';
import { useCityName } from '../cities';
import { FuelPart } from '../fuel/FuelPart';
import { WearLine } from '../care/CarePart';
import { isFree, useTrailers } from '../trailers/trailers';
import { HeavyNote } from '../trailers/PlanParts';
import { calledIn } from '../trailers/words';
import { ServiceChoice } from '../yards/ServicePart';

type Trip = Exclude<DraftStep, { kind: 'rest' }>;

/** Where one step fills up, and whether it gets the service that is due, as in an order today. */
export function StepOptions({ truck, step, quote, speed, isBusy, onChange }: { truck: Truck; step: Trip; quote: Quote; speed: number; isBusy: boolean; onChange: (step: Trip) => void }) {
  return (
    <div className="plan-options">
      <HeavyNote quote={quote} />
      <WearLine wear={quote.wear} truck={truck} speed={speed} />
      <FuelPart quote={quote} chosen={step.fuel ?? null} isBusy={isBusy} lost={null} onChoose={(fuel) => { const { fuel: _, ...rest } = step; onChange(fuel ? { ...rest, fuel } : rest); }} />
      <ServiceChoice quote={quote} truck={truck} speed={speed} isIn={step.service ?? quote.service?.isIn ?? false} isChosen={step.service !== undefined} isBusy={isBusy} onChoose={(service) => onChange({ ...step, service })} />
    </div>
  );
}

/** Whether there is anything to choose at all. */
export const hasOptions = (quote: Quote): boolean => Boolean(quote.fuel || quote.service || quote.wear || quote.tooHeavy);

/** The free trailers of the kind that a load needs. The truck can fetch one of them first. */
export function FetchTrailer({ step, onChange }: { step: Extract<DraftStep, { kind: 'load' }>; onChange: (step: DraftStep) => void }) {
  const cityName = useCityName();
  const kind = step.load?.trailer;
  const list = (useTrailers() ?? []).filter((t: Trailer) => t.kind === kind && isFree(t) && t.cityId !== null).slice(0, 3);
  if (step.fetch || !list.length) return null;
  return <div className="buttons">{list.map((t) => <button key={t.id} type="button" className="plain" onClick={() => onChange({ ...step, fetch: t.id })}>Fetch {calledIn(t)} in {cityName(t.cityId!)} first</button>)}</div>;
}
