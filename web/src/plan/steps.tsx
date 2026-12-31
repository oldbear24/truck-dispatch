import { type FormEvent, type MouseEvent, useState } from 'react';
import { cancelNext, cancelStep, type NextLoad, setRest, type Truck } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { type Planned, stepsOf } from '../fleet';
import { clock } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { listText, tripEnds } from '../names';
import { cancelText } from '../text';
import './plan.css';
import { feeText } from './fees';
import { WhenField } from './WhenField';

/** The same load as before the plan for the day, for everything that only knows loads. */
export const loadOf = (s: Planned): NextLoad | null => (s.kind === 'load' ? (s as NextLoad) : null);

/** Gives a next step back, and all after it. The price is on the button, and what goes with it stands above. */
export function CancelStep({ truck, step, onCancelled }: { truck: Truck; step: Planned; /** The truck is as it was before. */ onCancelled: (truck: Truck, step: Planned) => void }) {
  const names = useNames();
  const { run, isBusy, failure } = useDecision(`next-of-${truck.id}`);
  const all = stepsOf(truck);
  const after = all.slice(all.findIndex((s) => isSame(s, step)) + 1);
  const fee = step.cancelFee ?? 0;
  const goalsOf = (kind: Planned['kind']) => after.filter((s) => s.kind === kind).map((s) => tripEnds(names, s).to.name);
  const [loads, drives] = [goalsOf('load'), goalsOf('drive')];
  const why = feeText(step, (id) => { const s = all.find((x) => x.freightId === id); return s ? tripEnds(names, s).to.name : 'another city'; });
  const cancel = async (e: MouseEvent) => {
    // The button goes away with the step, so the keyboard stays with the truck.
    e.currentTarget.closest<HTMLElement>('.details')?.focus();
    const id = step.step;
    if (await run([id ?? step.freightId, fee], () => (id ? cancelStep(truck.id, id, fee) : cancelNext(truck.id, step.freightId, fee))) !== undefined) onCancelled(truck, step);
  };
  return (
    <div className="cancel-load">
      {loads.length > 0 && <p className="hint">The load to {listText(loads)} starts where this one ends, so it is cancelled, too.</p>}
      {drives.length > 0 && <p className="hint">The empty drive to {listText(drives)} comes after it, so it goes, too.</p>}
      {why && <p className="hint">{why}</p>}
      <button type="button" className="plain" aria-disabled={isBusy} onClick={cancel}>{isBusy ? 'One moment…' : cancelText([step, ...after].filter((s) => s.kind === 'load').length, fee)}</button>
      <Failed failure={failure} />
    </div>
  );
}

/** Only a step from a server with the plan for the day has an id. */
export const isSame = (a: Planned, b: Planned) => (a.step && b.step ? a.step === b.step : a.freightId === b.freightId);

/** The rest of the driver before a booked step, with another end or without any. That is free. */
export function RestBefore({ truck, step, canAdd = false }: { truck: Truck; step: Planned; /** Only in the plan. Elsewhere, a step without a rest looks as it always did. */ canAdd?: boolean }) {
  const { run, isBusy, failure } = useDecision(`rest-of-${truck.id}`);
  const [isOpen, setOpen] = useState(false);
  const [until, setUntil] = useState(step.restsUntil ?? step.departsAt);
  if (!step.step || (step.restsUntil === null && !canAdd)) return null;
  const change = async (to: number | null) => {
    if (await run([step.step, to], (key) => setRest(truck.id, step.step!, to, key)) !== undefined) setOpen(false);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void change(until); };
  return (
    <div className="rest-before">
      {step.restsUntil !== null && <p><Icon name="hold" /> Rests before it, until <b>{clock(step.restsUntil)}</b>.</p>}
      {isOpen ? (
        <form onSubmit={submit}>
          <WhenField label="Rest until" value={until} onChange={setUntil} />
          <button type="submit" className="plain" aria-disabled={isBusy}>{isBusy ? 'One moment…' : 'Save'}</button>
          <button type="button" className="quiet" onClick={() => setOpen(false)}>Not now</button>
        </form>
      ) : (
        <div className="buttons">
          <button type="button" className="plain" onClick={() => { setUntil(step.restsUntil ?? step.departsAt); setOpen(true); }}>{step.restsUntil === null ? 'Rest before it' : 'Change the rest'}</button>
          {step.restsUntil !== null && <button type="button" className="plain" aria-disabled={isBusy} onClick={() => change(null)}>End the rest</button>}
        </div>
      )}
      <Failed failure={failure} />
    </div>
  );
}
