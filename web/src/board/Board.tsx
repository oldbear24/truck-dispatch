import { type ComponentProps, type Ref, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Address } from '../address';
import type { City, Freight, Order, Truck } from '../api';
import { useNames } from '../cities';
import { canFetchFor, canTake, type Fit, fitOf, type Planned } from '../fleet';
import { clock, money } from '../format';
import { goodsText } from '../freight';
import { useDispatcher } from '../hooks/useDispatcher';
import type { Market } from '../hooks/useMarket';
import { Icon } from '../Icon';
import type { Lines } from '../lines/api';
import { loadEnds } from '../names';
import { go, leave } from '../navigation';
import { useOffer, useVehicleType } from '../panels/Freight';
import { isAnytime } from '../panels/Money';
import { DayPlan } from '../plan/DayPlan';
import { draftTrigger, useKnownDrafts } from '../plan/known';
import { useDraft } from '../plan/useDraft';
import { unseenText } from '../plan/words';
import { LoadTags } from '../trailers/Tags';
import { useTrailers } from '../trailers/trailers';
import { zooms } from './axis';
import { blockOf } from './blocks';
import { BlockSheet } from './BlockSheet';
import './board.css';
import { DispatcherPart } from './DispatcherPart';
import { Loads } from './Loads';
import { OrderSheet } from './OrderSheet';
import { Legend, Timeline } from './Timeline';
import { useDrag } from './useDrag';

interface Props {
  address: Address;
  market: Market;
  fleet: Truck[];
  /** Own trains, planes and boats. Null where the server has none. */
  lines?: Lines | null;
  balance: number | null;
  isPhone: boolean;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  /** The server has accepted the order, for now or as a next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onCancelled: (truck: Truck, step: Planned) => void;
  cities: readonly City[];
  homeCity: string;
  onHired: () => void;
  onDismissed: (person: { name: string }) => void;
}

const isPossible = (fit: Fit) => canTake(fit) || canFetchFor(fit);

/** All vehicles with their plans on a time axis, and the loads that can be put there. */
export function Board(props: Props) {
  const truck = props.address.isPlan ? props.fleet.find((t) => t.id === props.address.truck) : undefined;
  return truck ? <PlanBoard key={truck.id} {...props} truck={truck} /> : <AllBoard {...props} />;
}

/** The plan for the day of one vehicle, with the loads that the company sees beside it. */
function PlanBoard({ address, market, fleet, truck, cities, homeCity, isPhone, speed, now, onCancelled }: Props & { truck: Truck }) {
  const names = useNames();
  const plan = useDraft(truck.id, draftTrigger(truck), truck.draft?.version);
  const main = useRef<HTMLDivElement>(null);
  const { drag, ghost, area, grab } = useDrag({ scrollers: () => [main.current], onDrop: (load) => plan.add([{ kind: 'load', freightId: load.id }]) });
  const end = plan.draft?.all.to ?? truck.trip?.to ?? truck.cityId;
  const has = useMemo(() => new Set(plan.items.flatMap(({ step }) => (step.kind === 'load' ? [step.freightId] : []))), [plan.items]);
  return (
    <section className="panel dispatch" aria-label="Board" data-panel="board" tabIndex={-1}>
      <Loads ref={area} address={address} market={market} fleet={fleet} vehicle={truck.type} plan={{ truck, end, has, unseen: end === null ? null : unseenText(truck, plan.items.map((i) => i.step), end, names), onTake: (load) => plan.add([{ kind: 'load', freightId: load.id }]) }} onGrab={grab} />
      <div className={drag?.over === truck.id ? 'dispatch-main is-over' : 'dispatch-main'} ref={main} data-truck={truck.id}>
        <DayPlan truck={truck} plan={plan} cities={cities} homeCity={homeCity} speed={speed} now={now} isPhone={isPhone} onCancelled={onCancelled} />
      </div>
      {drag && createPortal(<Ghost load={drag.load} ref={ghost} />, document.body)}
    </section>
  );
}

/** All vehicles. */
function AllBoard({ address, market, fleet, lines = null, balance, isPhone, speed, now, onDone, onCancelled, onHired, onDismissed }: Props) {
  const panel = useRef<HTMLElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(isPhone ? 1 : 2);
  const trailers = useTrailers();
  const office = useDispatcher(fleet, balance);
  const drafts = useKnownDrafts(fleet);
  const offer = useOffer(address.offer, market);
  const vehicle = useVehicleType(offer?.vehicle ?? address.vehicle, fleet);
  const { from } = address;
  const place = { panel: 'board', from, vehicle: address.vehicle } as const;

  const { drag, ghost, area, grab } = useDrag({
    scrollers: () => [timeline.current, isPhone ? panel.current : main.current],
    onDrop: (load, id) => {
      const truck = fleet.find((t) => t.id === id);
      if (truck && isPossible(fitOf(truck, { freight: load }, trailers))) go({ ...place, offer: load.id, truck: id });
    },
  });
  const picked = drag?.load ?? offer;
  const truck = fleet.find((t) => t.id === address.truck);
  const block = blockOf(truck, address.block);
  const isOpen = !offer || (market.byCity.get(offer.from)?.some((f) => f.id === offer.id) ?? true);
  const isLost = address.offer !== undefined && !offer && fleet.length > 0 && !market.error && [...market.visible].every((c) => market.byCity.has(c));

  const booked = useRef<number | null>(null);
  usePicking(panel, offer?.id, booked, isPhone);

  return (
    <section ref={panel} className="panel dispatch" aria-label="Board" data-panel="board" tabIndex={-1}>
      <Loads ref={area} address={address} market={market} fleet={fleet} vehicle={vehicle} onGrab={grab} />
      <div className="dispatch-main" ref={main}>
        <header className={picked ? 'dispatch-head is-picked' : 'dispatch-head'}>
          <div role="status">
            {picked ? <Picked load={picked} isDragged={drag !== null} isPossible={fleet.some((t) => isPossible(fitOf(t, { freight: picked }, trailers)))} /> : (
              <>
                <h2>Board</h2>
                <p className="hint">{isLost ? 'The load that you chose is gone. Choose another one.' : isPhone ? 'Choose a load below, and then a vehicle for it.' : 'Drag a load to a vehicle. Or click the load first, and then the vehicle.'}</p>
              </>
            )}
          </div>
          {offer && !drag && <button type="button" className="plain" onClick={() => leave(place)}>Not now</button>}
          <div className="zoom" role="group" aria-label="Time on the board">
            <button type="button" className="tool" aria-label="Show more hours" title="Show more hours" aria-disabled={zoom === 0} onClick={() => setZoom(Math.max(0, zoom - 1))}><Icon name="out" /></button>
            <button type="button" className="tool" aria-label="Show fewer hours, but larger" title="Show fewer hours, but larger" aria-disabled={zoom === zooms.length - 1} onClick={() => setZoom(Math.min(zooms.length - 1, zoom + 1))}><Icon name="in" /></button>
          </div>
        </header>
        {fleet.length === 0 ? <p className="hint" role="status">Calling your vehicles…</p> : (
          <div>
            <Timeline ref={timeline} fleet={fleet} lines={lines} drafts={drafts} now={now} perHour={zooms[zoom]!} address={address} person={office.data?.person ?? null} picked={picked} over={drag?.over ?? null} onPick={(t) => { if (offer) go({ ...place, offer: offer.id, truck: t.id }); }} />
            <Legend />
          </div>
        )}
        <DispatcherPart office={office} fleet={fleet} balance={balance} speed={speed} now={now} isPhone={isPhone} onHired={onHired} onDismissed={onDismissed} />
        {(office.data?.desks ?? 1) > 1 && <SecondDesk {...{ fleet, balance, speed, now, isPhone, onHired, onDismissed }} />}
      </div>
      {offer && truck && (
        <OrderSheet key={`${offer.id}/${truck.id}`} load={offer} truck={truck} isOpen={isOpen} speed={speed} onDone={(...done) => { booked.current = offer.id; onDone(...done); }} onRefused={market.reload} onClose={() => leave({ ...place, offer: offer.id })} />
      )}
      {truck && block && <BlockSheet key={`${truck.id}/${block.id}`} truck={truck} block={block} speed={speed} now={now} balance={balance} onCancelled={onCancelled} onClose={() => leave()} />}
      {drag && createPortal(<Ghost load={drag.load} ref={ghost} />, document.body)}
    </section>
  );
}

/** The load that looks for a vehicle, above the rows. */
function Picked({ load, isDragged, isPossible }: { load: Freight; isDragged: boolean; isPossible: boolean }) {
  const names = useNames();
  const { from, to } = loadEnds(names, load);
  return (
    <>
      <h2>{from.name} to {to.name}, {money(load.reward)}</h2>
      <p className="hint">{goodsText(load.cargo, load.tonnes)}<LoadTags load={load} />. {isAnytime(load.dueAt, Date.now()) ? 'No hurry.' : `Deliver by ${clock(load.dueAt)}.`} <b>{!isPossible ? 'None of your vehicles can take it now.' : isDragged ? 'Drop it on a vehicle.' : 'Now choose a vehicle.'}</b></p>
    </>
  );
}

/** What hangs on the pointer while a load is dragged. */
function Ghost({ load, ref }: { load: Freight; ref: Ref<HTMLDivElement> }) {
  const names = useNames();
  return <div ref={ref} className="ghost" aria-hidden="true"><p><b>{loadEnds(names, load).to.name}</b> {money(load.reward)}</p></div>;
}

/** After a load is chosen, the player goes on at the vehicles. After "Not now", at the load again, but not at one that is booked. */
function usePicking(panel: { current: HTMLElement | null }, offer: number | undefined, booked: { current: number | null }, isPhone: boolean) {
  const last = useRef(offer);
  useEffect(() => {
    const before = last.current;
    last.current = offer;
    const el = panel.current;
    if (before === offer || !el) return;
    // On a phone the loads are below the vehicles.
    if (offer !== undefined && isPhone) el.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    // A sheet in front keeps the focus.
    if (document.querySelector('dialog[open]')) return;
    const goal = offer !== undefined ? el.querySelector<HTMLElement>('.take') : before === booked.current ? null : el.querySelector<HTMLElement>(`[data-choice="offer-${before}"]`);
    (goal ?? el).focus({ preventScroll: goal === null || offer !== undefined });
  }, [offer]);
}

/** Only an office of level 2 has it. */
function SecondDesk(props: Omit<ComponentProps<typeof DispatcherPart>, 'office' | 'desk'>) {
  return <DispatcherPart {...props} desk={2} office={useDispatcher(props.fleet, props.balance, 2)} />;
}
