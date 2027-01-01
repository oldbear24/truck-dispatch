import { type CSSProperties, useEffect, useState } from 'react';
import { choiceOf } from '../address';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { type Aim, blanketPicture, type CarrierLook, CarrierView, coverPicture, firstLookAt, modelOf, oldModel, plainLook, type Vehicle, type VehicleId, VehicleView } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { useLines } from '../lines/useLines';
import { Link } from '../Link';
import { isCalm } from '../motion';
import { leave } from '../navigation';
import { Face } from '../people/Face';
import '../people/people.css';
import { Bill, missing } from '../shop/Bill';
import '../shop/shop.css';
import { useRefused } from '../used/useRefused';
import { type AnyFind, type CarrierFind, type Find, isCarrierFind, keyOf, restore, takeHome, uncover } from './api';
import './barn.css';
import { addressOf, firstLookOf, foundIn, stepsOf, stopOf, textOf } from './words';

interface Props {
  find: AnyFind;
  balance: number | null;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  /** The answer of the server, or null when it has refused something, because then it knows more than this page. */
  onChanged: (find: AnyFind | null) => void;
}

/** A blanket needs something to lie on. For the page, this is only a shape. */
const shapes = { long: 'murmel', round: 'pelikan' } as const satisfies Record<Find['shape'], VehicleId>;
export const vehicleOf = ({ shape, known, barn }: Pick<Find, 'shape' | 'known' | 'barn'>): Vehicle => (known && !barn.isCovered ? { model: known.model, name: known.name, ...(known.plate && { plate: known.plate }), barn } : { model: shapes[shape], plate: { country: '', text: '' }, barn: { isCovered: true, done: [] } });
/** What the old ones look like when they are finished. The server gives them the same colours. */
const colours = { train: { main: '#23282c', second: '#a5342a', scheme: 'plain' }, plane: { main: '#d9dfe3', second: '#2f5f8f', scheme: 'twotone' }, boat: { main: '#1f2a33', second: '#a5342a', scheme: 'plain' } } as const;
export const carrierOf = ({ type, known, barn }: Pick<CarrierFind, 'type' | 'known' | 'barn'>): CarrierLook => ({ ...plainLook[type], ...colours[type], model: oldModel[type], name: known?.name ?? '', company: '', registration: known?.sign ?? '', extras: [], find: barn });
const doneOf = (find: AnyFind): readonly string[] => find.barn.done;
/** What it is called. Only asked for when the blanket is gone. */
const calledIn = (find: AnyFind): string => find.known!.name || (isCarrierFind(find) ? firstLookOf(find)!.called : modelOf(find.known!.model).name);
const wholeLook: Aim = { ...firstLookAt, at: [0.5, 0.5, 0.5] };
const hour = 3_600_000;
/** How long the blanket flies, in milliseconds. */
const flight = 1500;
type Box = { width: number; height: number };

/** Something from a barn: first only a story, then a shape under a blanket, and then a truck that comes back to life step by step. */
export function BarnFind(props: Props) {
  const { find, onChanged } = props;
  const isCovered = !!find.barn.isCovered;
  const [step, setStep] = useState<string | null>(null);
  const [isAfter, setIsAfter] = useState(true);
  /** A picture of the blanket, which flies away over the view. */
  const [blanket, setBlanket] = useState<string | null>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  const [isNew, setIsNew] = useState(false);
  const chosen = step && !doneOf(find).includes(step) && !find.work ? step : null;
  const shown = (chosen && isAfter ? { ...find, barn: { done: [...find.barn.done, chosen] } } : find) as AnyFind;
  useEffect(() => {
    if (!blanket) return;
    const timer = setTimeout(() => setBlanket(null), flight);
    return () => clearTimeout(timer);
  }, [blanket]);
  const onUncovered = async (next: AnyFind, box: Box | null) => {
    if (!isCalm() && box) {
      setBlanket(await (isCarrierFind(find) ? coverPicture(carrierOf(find), box, firstLookAt) : blanketPicture(vehicleOf(find), box)).catch(() => null));
      setAim(wholeLook); // the picture of the blanket is made from there
    }
    setIsNew(true);
    onChanged(next);
  };
  const choose = (next: string) => {
    setStep(next);
    setIsAfter(true);
    setIsNew(false);
  };
  return (
    <section className="panel studio barn" aria-label={find.known && !isCovered ? calledIn(find) : 'Something under a blanket'} data-panel="trucks" tabIndex={-1}>
      <div className="studio-view">
        {isCarrierFind(shown) ? <CarrierView look={carrierOf(shown)} areLampsOn={false} aim={aim ?? wholeLook} /> : <VehicleView vehicle={vehicleOf(shown)} areLampsOn={false} aim={aim} />}
        {blanket && <><img src={blanket} alt="" className="blanket" />{Array.from({ length: 7 }, (_, i) => <i key={i} className="dust" style={{ '--i': i } as CSSProperties} />)}</>}
        <button type="button" className="plain with-icon way-out" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />Your vehicles</button>
        {chosen && (
          <div className="now-or-later" role="group" aria-label="What the picture shows">
            {[false, true].map((after) => <button key={String(after)} type="button" aria-pressed={after === isAfter} onClick={() => setIsAfter(after)}>{after ? 'Afterwards' : 'Now'}</button>)}
          </div>
        )}
      </div>
      <div className="studio-tools details">
        {find.state === 'heard' ? <Heard {...props} /> : isCovered || !find.known ? <Covered {...props} onUncovered={onUncovered} /> : <Restore {...props} step={chosen} isNew={isNew} onStep={choose} />}
      </div>
    </section>
  );
}

const Needs = ({ cents }: { cents: number }) => (cents > 0 ? <p className="notice">You need {money(Math.ceil(cents / 100) * 100)} more.</p> : null);

/** What somebody has told about it, or a letter. */
const Story = ({ from, words, size }: Pick<AnyFind, 'from' | 'words'> & { size: number }) => (
  from ? <div className="told"><Face face={from.face} age={from.age} size={size} /><p>{words} <span>{from.name}</span></p></div> : <p className="paper-note">{words}</p>
);

/** Somebody has seen something, and nobody knows what it is. */
function Heard({ find, balance, speed, onChanged }: Props) {
  const cityName = useCityName();
  const { run, isBusy, failure } = useDecision(`barn-${keyOf(find)}`);
  useRefused(failure, () => onChanged(null));
  const { city, price, until, wayHours } = find;
  const lines = useLines();
  const stop = isCarrierFind(find) ? stopOf(find, lines) : null;
  const lacks = missing(price, balance);
  const buy = async () => {
    if (lacks > 0 || balance === null) return;
    const next = await run(['buy', price], (key) => takeHome(find, price, key));
    if (next) onChanged(next);
  };
  return (
    <>
      <div className="scroll">
        <h2>Something under a blanket</h2>
        <Story {...find} size={64} />
        <dl className="load">
          <dt>Where</dt><dd>{isCarrierFind(find) ? foundIn[find.type] : 'In a barn near'} {cityName(city)}</dd>
          <dt>What it is</dt><dd>Nobody knows</dd>
          {until !== null && <><dt>{stop ? 'Your neighbour waits' : 'The farmer waits'}</dt><dd>until {clock(until)}</dd></>}
          <dt>{stop ? `The way to ${stop}` : 'The way to your yard'}</dt><dd>{duration((wayHours * hour) / speed)}</dd>
        </dl>
        <p className="hint">{stop ? 'Whatever it is, it does not go. The people there can repair it, step by step, and you need no yard for it.' : 'Whatever it is, it does not drive. In your own workshop, you can repair it step by step.'}</p>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        <Needs cents={lacks} />
        <div className="result">
          <Bill what={stop ? 'Your neighbour wants' : 'The farmer wants'} price={price} balance={balance} />
          <button type="button" className="action" aria-disabled={isBusy || lacks > 0 || balance === null} onClick={buy}>{isBusy ? 'One moment…' : stop ? 'Take it' : 'Take it home'}</button>
        </div>
      </div>
    </>
  );
}

function Covered({ find, now, onChanged, onUncovered }: Props & { onUncovered: (next: AnyFind, box: Box | null) => void }) {
  const { run, isBusy, failure } = useDecision(`barn-${keyOf(find)}`);
  useRefused(failure, () => onChanged(null));
  const lines = useLines();
  const stop = isCarrierFind(find) ? stopOf(find, lines) : null;
  const arrivesAt = find.state === 'coming' && find.arrivesAt !== null && find.arrivesAt > now ? find.arrivesAt : null;
  const pull = async () => {
    const view = document.querySelector('.barn .studio-view')?.getBoundingClientRect();
    const next = await run('uncover', () => uncover(find));
    if (next) onUncovered(next, view ? { width: Math.round(view.width), height: Math.round(view.height) } : null);
  };
  return (
    <>
      <div className="scroll">
        <h2>{arrivesAt ? 'It is on its way' : 'It is here'}</h2>
        <p>{arrivesAt ? stop ? 'It comes very slowly and only by night. Nobody who brings it knows what it is, either.' : 'A friend with a low-loader brings it. He drives very slowly, because he does not know what it is, either.' : stop ? `It is at ${stop}. Everybody there has stopped working and looks at the blanket. The coffee gets cold.` : 'It stands in your yard. Everybody has stopped working and looks at the blanket. Even the dog is awake.'}</p>
        {arrivesAt && <dl className="load"><dt>It arrives</dt><dd>{clock(arrivesAt)}, in {duration(arrivesAt - now)}</dd></dl>}
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!arrivesAt && <button type="button" className="action" aria-disabled={isBusy} onClick={pull}>{isBusy ? 'One, two, three…' : 'Pull the blanket away'}</button>}
      </div>
    </>
  );
}

function Restore({ find, balance, speed, now, step, isNew, onStep, onChanged }: Props & { step: string | null; isNew: boolean; onStep: (step: string) => void }) {
  const { run, isBusy, failure, clear } = useDecision(`barn-${keyOf(find)}`);
  useRefused(failure, () => onChanged(null));
  const { work, why } = find;
  const done = doneOf(find);
  const steps: CarrierFind['steps'] = find.steps;
  const all = stepsOf(find);
  const look = firstLookOf(find);
  const isCarrier = isCarrierFind(find);
  const called = calledIn(find);
  const model = isCarrier ? null : modelOf(find.known!.model).name;
  const to = isCarrier ? { panel: 'trucks' as const, ...(find.carrierId !== null && { line: find.line, carrier: find.carrierId }) } : { panel: 'trucks' as const, ...(find.truckId !== null && { truck: find.truckId }) };
  const offer = steps.find((s) => s.step === step);
  const lacks = missing(offer?.price ?? null, balance);
  const canStart = !!offer && !work && why === null && lacks === 0 && balance !== null;
  const isFinished = done.length === all.length;
  const time = (hours: number) => duration((hours * hour) / speed);
  const send = async () => {
    if (!canStart) return;
    const next = await run([offer.step, offer.price], (key) => restore(find, offer.step, offer.price, key));
    if (next) onChanged(next);
  };
  return (
    <>
      <div className="scroll">
        {done.length === 0 && look ? <div className={isNew ? 'first-look is-new' : 'first-look'}><h2>{look.called}</h2><p>{look.words}</p></div>
          : <h2>{called} {model !== null && model !== called && <small>{model}</small>}</h2>}
        {isFinished ? <p className="all-done">{isCarrier ? `It ${find.type === 'plane' ? 'flies' : 'goes'} again! It is slow and small, but customers pay more for each load that comes with it. No dealer has another one.` : 'It drives again! Give it a driver, or a place in your museum. No dealer has another one.'}</p>
          : <h3 className="step-count">{done.length === 0 ? 'Five things to repair, in any order' : `${done.length} of ${all.length} are done`}</h3>}
        <fieldset className="restore-steps">
          <legend className="sr-only">What to repair</legend>
          {all.map((id) => {
            const open = steps.find((s) => s.step === id);
            const isDone = done.includes(id);
            const isWork = work?.step === id;
            return (
              <label key={id} className={isDone ? 'is-done' : isWork ? 'is-work' : undefined}>
                <input type="radio" name="step" className="sr-only" checked={id === step} disabled={isDone || !!work || isBusy} onChange={() => { onStep(id); clear(); }} />
                <span className="mark" aria-hidden="true">{isDone ? <Icon name="done" /> : isWork ? <Icon name="wrench" /> : null}</span>
                <b>{textOf(find, id).name}</b>
                <span className="when">{isDone ? 'Done' : isWork ? `Ready ${clock(work.endsAt)}` : open && <>{money(open.price)} <small>{time(open.hours)}</small></>}</span>
                <span className="does">{textOf(find, id).does}</span>
                {isWork && <span className="progress"><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, (now - work.startedAt) / (work.endsAt - work.startedAt)))})` }} /></span>}
              </label>
            );
          })}
        </fieldset>
        {steps.length > 1 && !work && <p className="hint">Everything that is left costs {money(steps.reduce((sum, s) => sum + s.price, 0))} together.</p>}
      </div>
      {isFinished ? <div className="actions"><Link to={to} className="action">Go to {called}</Link></div> : (
        <div className="actions">
          <Failed failure={failure} />
          {why && !work && <p className="notice">{why} <Link to={{ panel: 'home' }} className="quiet">Go to the yard</Link></p>}
          {!why && !work && <Needs cents={lacks} />}
          {work ? <p>{isCarrier ? 'The people there' : 'Your mechanics'} need {duration(work.endsAt - now)} more.</p> : (
            <div className="result">
              {offer ? <Bill what="Price" price={offer.price} balance={balance} /> : <p><span>Choose what to repair first. The picture shows how it will look.</span></p>}
              <button type="button" className="action" aria-disabled={!canStart || isBusy} onClick={send}>{isBusy ? 'One moment…' : offer ? textOf(find, offer.step).start : 'Repair'}</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** In the list of vehicles: everything from a barn that does not drive yet. */
export function BarnList({ finds, chosen }: { finds: readonly AnyFind[]; /** As in `choiceOf`. */ chosen: string | null }) {
  const own = finds.filter((f) => (isCarrierFind(f) ? f.carrierId : f.truckId) === null && f.state !== 'heard');
  if (own.length === 0) return null;
  const title = own.some(isCarrierFind) ? 'Great finds' : 'From a barn';
  return (
    <section className="from-barn" aria-label={title}>
      <h3>{title}</h3>
      <ul className="fleet">
        {own.map((f) => (
          <li key={keyOf(f)}>
            <Link to={addressOf(f)} data-choice={choiceOf(addressOf(f))!} aria-current={choiceOf(addressOf(f)) === chosen || undefined}>
              <Icon name="wrench" />
              <span className="called">{f.known?.name ?? 'Something under a blanket'}</span>
              <span className="when">{f.work ? clock(f.work.endsAt) : f.arrivesAt ? clock(f.arrivesAt) : ''}</span>
              <span className="state">{f.work ? `${isCarrierFind(f) ? 'Is repaired' : 'Your mechanics repair it'}: ${textOf(f, f.work.step).name.toLowerCase()}` : f.state === 'coming' ? isCarrierFind(f) ? 'On its way, only by night' : 'On its way to your yard' : f.known ? `${f.barn.done.length} of ${stepsOf(f).length} steps are done` : 'Nobody has looked under it yet'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** On the start page, while the farmer waits or something new stands in the yard. */
export function BarnCard({ find, now }: { find: AnyFind; now: number }) {
  const { state, until, barn, arrivesAt } = find;
  if (state === 'here' && !barn.isCovered) return null;
  const isHere = state === 'here' || (state === 'coming' && arrivesAt !== null && arrivesAt <= now);
  return (
    <section className="card barn-card" tabIndex={-1}>
      <h2>{state === 'heard' ? 'Something under a blanket' : isHere ? 'It is here, under its blanket' : 'Something is on its way'}</h2>
      {state === 'heard' && <Story {...find} size={48} />}
      <div className="card-row">
        <Link to={addressOf(find)} className={isHere ? 'action' : 'plain'}>{state === 'heard' ? 'Hear more' : isHere ? 'Go and look' : 'Where is it?'}</Link>
        {state === 'heard' && until !== null && <span className="hint">{isCarrierFind(find) ? 'Your neighbour' : 'The farmer'} waits until {clock(until)}</span>}
      </div>
    </section>
  );
}
