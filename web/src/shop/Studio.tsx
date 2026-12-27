import { type ReactNode, useDeferredValue, useId, useRef, useState } from 'react';
import { type Prices, type Truck, dressVehicle, getDealer } from '../api';
import { Failed } from '../Failed';
import { money, plural } from '../format';
import { type Aim, fittedOn, modelOf, type Paint, type PartId, partOf, partsFor, type Slot, slots, swap, type Vehicle, VehicleView } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { useKeys } from '../hooks/useKeys';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { Bill, missing } from './Bill';
import { paints } from './colours';
import { change, type Draft, shownIn, startAgain, undo } from './draft';
import { aimAt, aimAtSign, type Group, groupNames, groups, placesIn, whole } from './places';
import { usePrice } from './usePrice';
import { type Changed, changesOf, dressOf, isSame, longestName, losesPart, paintOf, sideEffect, takeBack, vehicleOf } from './vehicle';

interface Props {
  truck: Truck;
  balance: number | null;
  /** What the player has tried so far. It outlives this page, so that nobody loses it. */
  draft: Draft;
  onDraft: (d: Draft) => void;
  /** The server has it. The price is what was paid. */
  onDone: (name: string, price: number) => void;
}

/** The workshop where a vehicle gets its colours, parts and names. Everything can be tried for free. */
export function Studio({ truck, balance, draft, onDraft, onDone }: Props) {
  const { data: prices, error: noPrices, reload } = useLoaded(getDealer, undefined, true);
  const now = vehicleOf(truck);
  const vehicle = shownIn(draft, now);
  const isChanged = !isSame(now, vehicle);
  // While a colour moves, the model follows when the browser has time for it.
  const drawn = useDeferredValue(vehicle);
  const [group, setGroup] = useState<Group>('paint');
  const [aim, setAim] = useState<Aim | null>(null);
  /** What else happened with the last part. */
  const [note, setNote] = useState<string | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`look-${truck.id}`);
  const tools = useRef<HTMLElement>(null);

  const dress = dressOf(vehicle);
  const hasName = dress.name !== '';
  const { price: asked, error: noPrice, retry } = usePrice(truck.id, isChanged && hasName ? dress : null);
  const price = isChanged ? asked : 0;
  const lacks = missing(price, balance);
  const canPay = isChanged && hasName && price !== null && balance !== null && lacks === 0;

  const update = (next: Draft, text: string | null = null) => {
    if (isBusy) return;
    onDraft(next);
    setNote(text);
    clear();
  };
  const put = (next: Vehicle, about: string | null = null, text: string | null = null) => update(change(draft, now, next, about), text);
  const fit = (slot: Slot, part: PartId | null) => {
    const after = swap(vehicle, slot, part);
    if (!after) return;
    put(after.vehicle, null, sideEffect(vehicle, slot, part));
    setAim({ ...aimAt(slot) });
  };
  const goBack = () => update(undo(draft));
  const canUndo = draft.steps.length > 0;
  useKeys((e) => {
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || !canUndo) return;
    // In a text field the browser takes back letters.
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    e.preventDefault();
    goBack();
  });
  const pay = async () => {
    if (!canPay || price === null) return;
    if (await run(dress, (key) => dressVehicle(truck.id, dress, key)) !== undefined) onDone(dress.name, price);
  };

  return (
    <section className="panel studio" aria-label={`Decorate ${truck.name}`} data-panel="trucks" tabIndex={-1}>
      <div className="studio-view">
        <VehicleView vehicle={drawn} aim={aim} />
        <button type="button" className="plain with-icon way-out" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />{truck.name}</button>
        <div className="studio-steps">
          <button type="button" className="plain with-icon" aria-disabled={!canUndo} aria-keyshortcuts="Control+Z" title="Undo (Ctrl + Z)" onClick={() => { if (canUndo) goBack(); }}><Icon name="undo" />Undo</button>
          <button type="button" className="plain" aria-disabled={!isChanged} onClick={() => { if (isChanged) update(startAgain(draft, now)); }}>Back to how it was</button>
          <button type="button" className="tool" aria-label="Show all of it" title="Show all of it" onClick={() => setAim({ ...whole })}><Icon name="all" /></button>
        </div>
        <p className="studio-note" role="status">{note}</p>
      </div>
      <section ref={tools} className="details studio-tools" aria-label="What to change" tabIndex={-1}>
        <fieldset className="type-switch">
          <legend className="sr-only">What to change</legend>
          {groupNames.map((g) => (
            <label key={g}>
              <input type="radio" name="group" className="sr-only" checked={g === group} onChange={() => {
                setGroup(g);
                tools.current?.querySelector('.scroll')?.scrollTo(0, 0);
              }} />
              <span>{groups[g].name}</span>
            </label>
          ))}
        </fieldset>
        <div className="scroll" inert={isBusy}>
          {noPrices && <Trouble what="The prices" isOld={prices !== null} error={noPrices} onRetry={reload} />}
          {group === 'paint' && <Colours vehicle={vehicle} price={prices?.paint} onPaint={(key, colour, isMoving) => put({ ...vehicle, paint: { ...vehicle.paint, [key]: colour } }, isMoving ? `paint-${key}` : null)} />}
          {group === 'names' ? <Names vehicle={vehicle} onChange={(next, about) => put(next, about)} onLook={setAim} onFit={fit} />
            : placesIn(group, vehicle.model).map((slot) => <Place key={slot} slot={slot} vehicle={vehicle} now={now} prices={prices} onFit={(part) => fit(slot, part)} />)}
        </div>
        <div className="actions">
          <Failed failure={isChanged ? failure : null} />
          {noPrice && <div className="notice" role="alert"><p>{noPrice.message}</p><button type="button" className="quiet" onClick={retry}>Ask again</button></div>}
          {isChanged && !hasName && <p className="notice">Give the vehicle a name first.</p>}
          {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more. Your ideas stay here until you come back, or you take something off again.</p>}
          {isChanged ? (
            <>
              {prices && <Changes list={changesOf(now, vehicle, prices)} onTakeBack={(id) => update(change(draft, now, takeBack(now, vehicle, id)))} />}
              {losesPart(now, vehicle) && <p className="hint">What you take off is gone, and costs its price again.</p>}
              <div className="result">
                <Bill what="Price of all changes" price={hasName ? price : null} balance={balance} />
                <button type="button" className="action" aria-disabled={!canPay || isBusy} onClick={pay}>{isBusy ? 'One moment…' : price ? `Pay ${money(price)}` : 'Keep it'}</button>
              </div>
            </>
          ) : <p className="hint">Try whatever you like. You pay only when you keep it.</p>}
        </div>
      </section>
    </section>
  );
}

/** Everything that is new, with its price. Each thing can go back alone. */
function Changes({ list, onTakeBack }: { list: Changed[]; onTakeBack: (id: Changed['id']) => void }) {
  return (
    <details className="changes">
      <summary>{plural(list.length, 'change')}</summary>
      <ul>
        {list.map(({ id, text, price }) => (
          <li key={id}>
            <span>{text}</span><span>{price === null ? '' : price === 0 ? 'free' : money(price)}</span>
            <button type="button" className="tool" aria-label={`Take back: ${text}`} title="Take back" onClick={(e) => {
              // The line goes away, so the keyboard stays with the list.
              e.currentTarget.closest('details')?.querySelector('summary')?.focus();
              onTakeBack(id);
            }}><Icon name="close" /></button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const paintNames: Record<keyof Paint, string> = { main: 'Main colour', second: 'Second colour', rims: 'Wheels' };

function Colours({ vehicle, price, onPaint }: { vehicle: Vehicle; price?: number; onPaint: (key: keyof Paint, colour: string, isMoving: boolean) => void }) {
  const paint = paintOf(vehicle);
  const standard = modelOf(vehicle.model).paint;
  return (
    <>
      {price !== undefined && <p className="hint">New paint costs {money(price)}, for one colour or for all three.</p>}
      {(Object.keys(paintNames) as (keyof Paint)[]).map((key) => {
        const list = [{ name: 'As delivered', colour: standard[key] }, ...paints.filter((p) => p.colour !== standard[key])];
        const isOwn = !list.some((p) => p.colour === paint[key]);
        return (
          <fieldset key={key} className="colours">
            <legend>{paintNames[key]}</legend>
            {list.map(({ name, colour }) => (
              <label key={colour} title={name} style={{ background: colour }}>
                <input type="radio" name={`colour-${key}`} className="sr-only" checked={paint[key] === colour} onChange={() => onPaint(key, colour, false)} />
                <span className="sr-only">{name}</span>
              </label>
            ))}
            <label className={isOwn ? 'own-colour is-own' : 'own-colour'} title="Any colour" style={isOwn ? { background: paint[key] } : undefined}>
              <span className="sr-only">Any colour</span>
              <input type="color" value={paint[key]} onChange={(e) => onPaint(key, e.target.value.toLowerCase(), true)} />
            </label>
          </fieldset>
        );
      })}
    </>
  );
}

/** All parts for one place of the vehicle. */
function Place({ slot, vehicle, now, prices, onFit }: { slot: Slot; vehicle: Vehicle; now: Vehicle; prices: Prices | null; onFit: (part: PartId | null) => void }) {
  const chosen = fittedOn(vehicle)[slot] ?? null;
  const owned = fittedOn(now)[slot] ?? null;
  const textId = useId();
  const options: (PartId | null)[] = [...(slots[slot].isNeeded ? [] : [null]), ...partsFor(vehicle.model, slot).map((p) => p.id)];
  const costs = (id: PartId | null): ReactNode => {
    if (id === owned) return id === null ? null : <small>on it now</small>;
    if (id === null) return <small>free</small>;
    const price = id === modelOf(vehicle.model).standard[slot] ? 0 : prices?.parts[id];
    return price === undefined ? null : <small>{price === 0 ? 'free' : money(price)}</small>;
  };
  return (
    <fieldset className="place" aria-describedby={textId}>
      <legend>{slot === 'scheme' ? 'Pattern' : slots[slot].name}</legend>
      <div className="chips">
        {options.map((id) => (
          <label key={id ?? 'none'}>
            <input type="radio" name={`slot-${slot}`} className="sr-only" checked={id === chosen} onChange={() => onFit(id)} />
            {id === null ? 'None' : partOf(id)!.name} {costs(id)}
          </label>
        ))}
      </div>
      <p id={textId} className="hint">{chosen && partOf(chosen)!.description}</p>
    </fieldset>
  );
}

function Names({ vehicle, onChange, onLook, onFit }: { vehicle: Vehicle; onChange: (next: Vehicle, about: string) => void; onLook: (aim: Aim) => void; onFit: (slot: Slot, part: PartId) => void }) {
  const fitted = fittedOn(vehicle);
  return (
    <div className="fields">
      <label>
        Name of the vehicle
        <input value={vehicle.name ?? ''} maxLength={longestName} autoComplete="off" onChange={(e) => onChange({ ...vehicle, name: e.target.value }, 'name')} onFocus={() => { if (fitted.plate) onLook({ ...aimAt('plate') }); }} />
        <small>{fitted.plate ? 'It is on the name plate, too. Other players can read it.' : 'Other players can read it. No name plate shows it yet.'}</small>
      </label>
      {!fitted.plate && <button type="button" className="plain" onClick={() => onFit('plate', 'plate-front')}>Try a name plate</button>}
      <label>
        Text on the mudguards
        <input value={vehicle.sign ?? ''} maxLength={longestName} autoComplete="off" placeholder="TD" onChange={(e) => onChange({ ...vehicle, sign: e.target.value }, 'sign')} onFocus={() => { if (fitted.mudguards === 'flaps-sign') onLook({ ...aimAtSign }); }} />
        <small>{fitted.mudguards === 'flaps-sign' ? 'A few letters are easier to read than many.' : 'These mudguards have no place for a text.'}</small>
      </label>
      {fitted.mudguards !== 'flaps-sign' && <button type="button" className="plain" onClick={() => onFit('mudguards', 'flaps-sign')}>Try mudguards with a sign</button>}
    </div>
  );
}
