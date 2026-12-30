import { useMemo, useState } from 'react';
import { type Care, type CareWay, getCare, type NewPart, type PartCare, planRepairs, type Quality, setCare, type Truck, type Workshop } from '../api';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { duration, money } from '../format';
import { type CarePart, careParts, type ChosenPart, type Condition, VehicleView } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { amount, Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { vehicleOf } from '../shop/vehicle';
import '../shop/shop.css';
import './care.css';
import { PartLine, StateMark, WearBar } from './Wear';
import { about, kmText, leftText, perKmText, shortName, stateName, stateOf, wayName, wayText } from './words';

interface Props { truck: Truck; balance: number | null; /** Game time per real time. */ speed: number; /** It comes from an ad, so nobody looks after it until the player chooses. */ isNew?: boolean }

/** The vehicle with its parts: how they are, what a new one costs, and who looks after them. */
export function CarePage({ truck, balance, speed, isNew = false }: Props) {
  // An arrival and each repair change it.
  const { data: care, error, reload } = useLoaded(() => getCare(truck.id), `${truck.id} ${truck.trip?.id} ${JSON.stringify(truck.own?.care)}`);
  const [part, setPart] = useState<CarePart | null>(null);
  const vehicle = useMemo(() => {
    const condition = Object.fromEntries(care?.parts.map((p) => [p.part, p.percent]) ?? []) as Condition;
    return { ...vehicleOf(truck), condition };
  }, [truck.model, truck.look, truck.name, care]);
  const isOpen = care !== null && care.way !== 'all';
  const chosen = isOpen ? care.parts.find((p) => p.part === part) : undefined;
  const choose = (p: ChosenPart | null) => setPart(p?.part ?? null);
  return (
    <section className="panel studio care" aria-label={`Care for ${truck.name}`} data-panel="trucks" tabIndex={-1}>
      <div className="studio-view">
        <VehicleView vehicle={vehicle} part={chosen ? { of: 'vehicle', part: chosen.part } : null} {...(isOpen && { onSelectPart: choose })} />
        <button type="button" className="plain with-icon way-out" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />{truck.name}</button>
        {isOpen && <p className="care-legend">{(['good', 'soon', 'worn'] as const).map((s) => <span key={s}><StateMark state={s} />{stateName[s]}</span>)}</p>}
      </div>
      <section className="details studio-tools" aria-label="Care" tabIndex={-1}>
        <div className="scroll">
          {error && <Trouble what="The condition" isOld={care !== null} error={error} onRetry={reload} />}
          {!care && !error && <p className="hint" role="status">Somebody looks under the bonnet…</p>}
          {care && (chosen ? <PartSheet key={chosen.part} care={care} chosen={chosen} truck={truck} speed={speed} onBack={() => setPart(null)} onDone={() => { setPart(null); reload(); }} /> : (
            <>
              {!isOpen && <Ways truck={truck} care={care} balance={balance} onDone={reload} />}
              {isNew && care.way === 'self' && <p className="care-new">{truck.name} is yours now, but nobody looks after it yet. Who should do that? If you change nothing, you decide each repair yourself.</p>}
              {isOpen && <details key={care.way} className="care-who" open={(isNew && care.way === 'self') || undefined}><summary>{wayName[care.way]}<small>Change</small></summary><Ways truck={truck} care={care} balance={balance} onDone={reload} /></details>}
              {isOpen && (
                <section>
                  <h3>The parts</h3>
                  <ul className="part-lines">
                    {care.parts.toSorted((a, b) => a.percent - b.percent).map((p) => <PartLine key={p.part} care={p} isChosen={false} isPlanned={care.planned?.items.some((i) => i.part === p.part) ?? false} onChoose={() => setPart(p.part)} />)}
                  </ul>
                  <p className="hint">Good parts break down less often{care.breaksLess ? `, now ${care.breaksLess}% less than usual` : ''}. Below the white line, a worn one costs fuel and breaks down more often.</p>
                </section>
              )}
              {isOpen && care.value && care.value.now !== care.value.kept && <p className="hint">Selling pays {money(care.value.now)} now. With everything done for you, it would be {money(care.value.kept)}.</p>}
              <section><Link to={{ panel: 'trucks', truck: truck.id, isBook: true }} className="plain">Open the service book</Link></section>
            </>
          ))}
        </div>
        {care?.planned && !chosen && <Planned truck={truck} care={care} planned={care.planned} speed={speed} onDone={reload} />}
      </section>
    </section>
  );
}

const ways: CareWay[] = ['all', 'rules', 'self'];

/** Who looks after the vehicle. The first one is what everybody has, and it is a good choice. */
function Ways({ truck, care, balance, onDone }: { truck: Truck; care: Care; balance: number | null; onDone: () => void }) {
  const [asks, setAsks] = useState<CareWay | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`care-${truck.id}`);
  const price = asks === 'all' ? care.toAll : 0;
  const hasOwn = care.shops.some((s) => s.id === 'own');
  const send = async () => {
    if (await run([asks, price], (key) => setCare(truck.id, asks!, price, key)) === undefined) return;
    setAsks(null);
    onDone();
  };
  return (
    <section>
      <fieldset className="care-ways">
        <legend>Who looks after {truck.name}?</legend>
        {ways.map((way) => (
          <label key={way}>
            <input type="radio" name="care-way" className="sr-only" checked={care.way === way} onChange={() => setAsks(way)} />
            <b>{wayName[way]}</b>
            <small>{wayText[way]}</small>
            <em>{perKmText(care.ways[way], way === 'all').replace(/^./, (c) => c.toUpperCase())}{way === 'rules' && hasOwn && ', with your workshop'}{way === 'self' && ', if you look in time'}</em>
          </label>
        ))}
      </fieldset>
      {care.way === 'all' && care.undo != null && <p className="hint">If you choose another way before {truck.name} leaves, its old parts come back{care.undo > 0 && `, and you get ${amount(care.undo)} back`}.</p>}
      {care.way === 'rules' && <p className="hint"><Link to={{ panel: 'trucks', isCare: true }}>Your rule is the same for all vehicles.</Link></p>}
      {asks && (
        <Confirm title={asks === 'all' ? 'Let everything be done?' : asks === 'rules' ? 'Look after it by your rule?' : 'Decide each repair yourself?'} submit={price ? `Do it for ${amount(price)}` : asks === 'rules' ? 'Use my rule' : asks === 'self' ? 'Let me decide' : 'Yes, please'} isBusy={isBusy} failure={failure} canSubmit={missing(price, balance) === 0} onSubmit={send} onClose={() => { setAsks(null); clear(); }}>
          {asks === 'all' ? (
            <>
              {care.defect && <p className="notice"><b>{careParts[care.defect.part]}: {care.defect.words}</b> This big repair has to be done first. It costs {amount(care.defect.price)}, and it is in the price below.</p>}
              <p>{price ? 'First a normal workshop brings all parts to 80%. ' : ''}From the next departure on, you pay {perKmText(care.ways.all, true)} again, and never have to think about it.</p>
              <Bill what="It costs once" price={price} balance={balance} />
            </>
          ) : (
            <p>{care.way === 'all' ? 'From the next departure on, you do not pay for maintenance by the km any more. ' : ''}{care.way === 'all' && (care.undo == null ? 'All parts begin at 80%. ' : `The old parts come back${care.undo > 0 ? `, and so do ${amount(care.undo)}` : ''}. `)}{asks === 'rules' ? 'Your rule has worn parts replaced before a trip, and each repair stands in the service book.' : 'We tell you when a part needs you, long before anything happens.'} You can go back at any time.</p>
          )}
        </Confirm>
      )}
    </section>
  );
}

const qualities: Record<Quality, string> = { original: 'Original part', cheap: 'Cheap part' };
const shopName = (id: Workshop, city: string) => (id === 'own' ? `Your workshop in ${city}` : `Workshop in ${city}`);

const priceOf = ({ jobs }: Care['shops'][number], items: NewPart[]) => items.reduce((sum, i) => sum + (jobs[i.part]?.[i.quality].price ?? 0), 0);
/** The own workshop does not come to another city, so the list waits until the vehicle leaves from there. */
const waitsFor = ({ shops }: Care, id: Workshop) => id === 'own' && shops.find((s) => s.id === 'own')?.city !== shops.find((s) => s.id === 'city')?.city;

/** One part: what it is for, how long it lasts, and what a new one costs. */
function PartSheet({ care, chosen, truck, speed, onBack, onDone }: { care: Care; chosen: PartCare; truck: Truck; speed: number; onBack: () => void; onDone: () => void }) {
  const cityName = useCityName();
  const { part, percent, kmLeft } = chosen;
  const state = stateOf(percent);
  const { planned } = care;
  const listed = planned?.items.find((i) => i.part === part);
  const [shopId, setShop] = useState<Workshop>(planned?.shop ?? (waitsFor(care, 'own') ? 'city' : 'own'));
  const [quality, setQuality] = useState<Quality>(listed?.quality ?? 'original');
  const { run, isBusy, failure } = useDecision(`repairs-${truck.id}`);
  const shop = care.shops.find((s) => s.id === shopId) ?? care.shops[0];
  const job = shop?.jobs[part];
  const words = about[part as keyof typeof about];
  const others = planned?.items.filter((i) => i.part !== part) ?? [];
  const send = async (items: NewPart[]) => {
    const price = priceOf(shop!, items);
    if (await run([shop!.id, items, price], (key) => planRepairs(truck.id, shop!.id, items, price, false, key)) !== undefined) onDone();
  };
  return (
    <section className={`part-sheet is-${state}`}>
      <button type="button" className="quiet" onClick={onBack}><Icon name="back" />All parts</button>
      <header><StateMark state={state} /><h2>{careParts[part]}</h2><b>{stateName[state]}</b></header>
      <WearBar percent={percent} />
      <p><b>{Math.round(percent)}%. {leftText(percent, kmLeft)}{state !== 'worn' && ' until it matters'}.</b></p>
      {care.defect?.part === part && <p className="notice"><b>{care.defect.words}</b> The seller has not told you. The first repair is a big one, but only once.</p>}
      {chosen.quality === 'cheap' && <p>The one in it is a cheap part.</p>}
      {words && <p>{words.does} {state === 'worn' ? 'Now it means' : 'Too worn, it means'} {words.below}.</p>}
      {percent >= 100 ? <p className="hint">This one is new.</p> : job && shop ? (
        <>
          <fieldset className="care-ways">
            <legend>A new one</legend>
            {(['original', 'cheap'] as const).map((q) => (
              <label key={q}>
                <input type="radio" name="quality" className="sr-only" checked={quality === q} onChange={() => setQuality(q)} />
                <b>{qualities[q]}</b><span>{amount(job[q].price)}</span>
                <small>Lasts about {kmText(job[q].km)}</small>
              </label>
            ))}
          </fieldset>
          {care.shops.length > 1 && (
            <fieldset className="care-ways">
              <legend>Where</legend>
              {care.shops.map((s) => (
                <label key={s.id}>
                  <input type="radio" name="shop" className="sr-only" checked={shop.id === s.id} onChange={() => setShop(s.id)} />
                  <b>{shopName(s.id, cityName(s.city))}</b><span>{amount(s.jobs[part]![quality].price)}</span>
                  <small>{s.jobs[part]!.minutes} min in the game{s.percentOff > 0 && `, ${s.percentOff}% cheaper`}</small>
                </label>
              ))}
            </fieldset>
          )}
          {care.shops.some((s) => s.id === 'city' && s.percentOff > 0) && <p className="hint">Your workshop orders the parts, so they cost less in every city.</p>}
          <Failed failure={failure} />
          <div className="buttons">
            <button type="button" className="action" aria-disabled={isBusy} onClick={() => { if (!isBusy) send([...others, { part, quality }]); }}>{isBusy ? 'One moment…' : `${listed ? 'Change the list' : 'Put it on the list'}, ${amount(job[quality].price)}`}</button>
            {listed && <button type="button" className="plain" onClick={() => send(others)}>Take it off the list</button>}
          </div>
          <p className="hint">{truck.name} gets it {waitsFor(care, shop.id) ? `when it leaves from ${cityName(shop.city)}` : 'before its next trip'}. The work takes {duration((job.minutes * 60_000) / speed)}, and the time that it stands there counts. You pay when it is done.</p>
        </>
      ) : <p className="hint">You can choose a new one when {truck.name} is on its way to a city, or stands in one.</p>}
    </section>
  );
}

/** What happens before the next departure. */
function Planned({ truck, care, planned, speed, onDone }: { truck: Truck; care: Care; planned: NonNullable<Care['planned']>; speed: number; onDone: () => void }) {
  const cityName = useCityName();
  const { run, isBusy, failure } = useDecision(`repairs-${truck.id}`);
  const shop = care.shops.find((s) => s.id === planned.shop);
  const waits = waitsFor(care, planned.shop);
  // The price of the list is the most that it costs later. A better workshop can be cheaper by now.
  const price = shop ? priceOf(shop, planned.items) : planned.price;
  const send = async (items: NewPart[], isNow: boolean) => {
    const pays = isNow ? price : 0;
    await run([planned.shop, items, isNow, pays], (key) => planRepairs(truck.id, planned.shop, items, pays, isNow, key));
    onDone();
  };
  return (
    <div className="actions">
      <p><b>{waits && shop ? `When it leaves from ${cityName(shop.city)}` : 'Before the next trip'}:</b> {listText(planned.items.map((i) => shortName[i.part]))}{shop && `, in ${planned.shop === 'own' ? 'your workshop' : `a workshop in ${cityName(shop.city)}`}`}</p>
      <dl className="bill">
        <div><dt>Together</dt><dd>{amount(planned.price)}</dd></div>
        <div><dt>Takes</dt><dd>{duration((planned.minutes * 60_000) / speed)}</dd></div>
      </dl>
      <Failed failure={failure} />
      <div className="buttons">
        {care.canNow && !waits && <button type="button" className="action" aria-disabled={isBusy} onClick={() => send(planned.items, true)}>{isBusy ? 'One moment…' : `Do it now${price === planned.price ? '' : ` for ${amount(price)}`}`}</button>}
        <button type="button" className="plain" aria-disabled={isBusy} onClick={() => send([], false)}>Clear the list</button>
      </div>
      <p className="hint">You do not have to do anything else. It is done by itself {waits ? 'then' : 'before the next trip'}.</p>
    </div>
  );
}
