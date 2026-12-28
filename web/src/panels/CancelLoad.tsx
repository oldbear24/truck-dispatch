import type { MouseEvent } from 'react';
import { cancelNext, type NextLoad, type Truck } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { nextLoads } from '../fleet';
import { useDecision } from '../hooks/useDecision';
import { listText, tripEnds } from '../names';
import { cancelText } from '../text';

interface Props {
  truck: Truck;
  load: NextLoad;
  /** The truck is as it was before. */
  onCancelled: (truck: Truck, load: NextLoad) => void;
}

/** Gives a next load back. The price is on the button, and the loads that go with it stand above. */
export function CancelLoad({ truck, load, onCancelled }: Props) {
  const names = useNames();
  const { run, isBusy, failure } = useDecision(`next-of-${truck.id}`);
  const all = nextLoads(truck);
  const after = all.slice(all.findIndex((l) => l.freightId === load.freightId) + 1);
  const fee = load.cancelFee ?? 0;
  const cancel = async (e: MouseEvent) => {
    // The button goes away with the load, so the keyboard stays with the truck.
    e.currentTarget.closest<HTMLElement>('.details')?.focus();
    if (await run([load.freightId, fee], () => cancelNext(truck.id, load.freightId, fee)) !== undefined) onCancelled(truck, load);
  };
  return (
    <div className="cancel-load">
      {after.length > 0 && <p className="hint">The load to {listText(after.map((l) => tripEnds(names, l).to.name))} starts where this one ends, so it is cancelled, too.</p>}
      <button type="button" className="plain" aria-disabled={isBusy} onClick={cancel}>{isBusy ? 'One moment…' : cancelText(1 + after.length, fee)}</button>
      <Failed failure={failure} />
    </div>
  );
}
