import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Me, type Order, Refused, type Truck, type World, cancelNext, getTrip, signOut } from './api';
import { Bank } from './apps/Bank';
import { Freight, type Place } from './apps/Freight';
import { Notebook } from './apps/Notebook';
import { Plan, type Planned, type PlannedRoad } from './apps/Plan';
import { Trips } from './apps/Trips';
import { Trucks } from './apps/Trucks';
import type { Arrival } from './arrivals';
import { Balance } from './Balance';
import { useCityName } from './cities';
import { type App, Dock } from './desk/Dock';
import { Icon, type IconName } from './desk/Icon';
import { Menu } from './desk/Menu';
import { useDesk } from './desk/useDesk';
import { sheetShare, Window } from './desk/Window';
import { type Area, type Desk, type Side, close, focus, freeArea, inFront, minimiseOthers, open, tidyUp } from './desk/windows';
import { bestTruck, canTake, fitOf, trucksOnMap } from './fleet';
import { money, plural, roundChange } from './format';
import { GameClock } from './GameClock';
import { Ghost, useCarry } from './hooks/useCarry';
import { useKeys } from './hooks/useKeys';
import { type Look, useLight } from './hooks/useLight';
import { useLive } from './hooks/useLive';
import { useMarket } from './hooks/useMarket';
import { useMedia } from './hooks/useMedia';
import { useMessages } from './hooks/useMessages';
import { useNews } from './hooks/useNews';
import { useNotebook } from './hooks/useNotebook';
import { useSwitch } from './hooks/useSwitch';
import { type CityMark, CitySigns } from './map/CitySigns';
import { type Camera, MapView, type View } from './map/MapView';
import { type Note, Traffic } from './map/Traffic';
import { TruckCard } from './map/TruckCard';
import { Messages } from './Messages';
import { isFirstVisit } from './notebook';
import { drivenAt, positionOn } from './progress';
import { fitText } from './text';

const apps: App[] = [
  { id: 'freight', name: 'Freight', icon: 'freight' },
  { id: 'trucks', name: 'Trucks', icon: 'trucks' },
  { id: 'trips', name: 'Trips', icon: 'trips' },
  { id: 'bank', name: 'Bank', icon: 'bank' },
  { id: 'notebook', name: 'Notebook', icon: 'notebook' },
];
const names: Record<string, string> = { ...Object.fromEntries(apps.map((a) => [a.id, a.name])), plan: 'Trip plan' };

const sizes = {
  freight: { width: 400, height: 640 },
  trucks: { width: 380, height: 420 },
  trips: { width: 380, height: 560 },
  bank: { width: 380, height: 460 },
  notebook: { width: 380, height: 560 },
  plan: { width: 400, height: 660 },
};
/** A plan is about a truck, so the trucks stay in sight. */
const spared = { plan: ['trucks'] };

const firstDesk = (area: Area) => focus(open(open([], 'freight', sizes.freight, area), 'trucks', sizes.trucks, area), 'freight');
/** A plan is for one offer, so it is not opened again after a reload. */
const start = (stored: Desk | null, area: Area) => (stored ? close(stored, 'plan') : firstDesk(area));

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const dockSwitch = (id: string) => find(`[data-app="${id}"]`);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The desktop of a company: the map, the bar and the windows. */
export function Game({ world, me, onLeave }: { world: World; me: Me; onLeave: () => void }) {
  const cityName = useCityName();
  const isPhone = useMedia('(max-width: 45rem)');
  const camera = useRef<Camera>(null);
  const { messages, say, drop } = useMessages();

  const [planned, setPlanned] = useState<Planned | null>(null);
  const plannedOffer = planned && 'freight' in planned.order ? planned.order.freight : null;
  /** The plan has no switch in the bar. It comes from the button that opened it, and goes back there. */
  const planHome = useRef('');
  const home = useCallback((id: string) => (id === 'plan' && planHome.current ? find(planHome.current) ?? dockSwitch('freight') : dockSwitch(id)), []);
  const { surface, area, desk, call, act, show, hide } = useDesk({ key: `truck-dispatch-desk-${me.company.id}`, sizes, spared, start, isPhone, home });
  const [snapHint, setSnapHint] = useState<Side | null>(null);
  const isOpen = (id: string) => desk.some((w) => w.id === id && w.state === 'open');
  const front = inFront(desk)?.id;

  // What the server tells
  const { news, add } = useNews(isOpen);
  const [report, setReport] = useState<number | null>(null);
  const onArrival = async ({ trip, truck }: Arrival) => {
    const isPaid = trip.cargo !== null;
    const isNew = notebook.notes !== null && isFirstVisit(notebook.notes, trip);
    if (isNew) add('notebook', 1);
    add('trips', 1);
    add('bank', isPaid ? 2 : 1); // the pay and the costs are two lines
    // Without a report the player still learns that the truck is there.
    const result = await getTrip(trip.id).catch(() => null);
    const city = cityName(trip.to);
    say({
      truck: truck.id, title: isPaid ? `Delivered to ${city}` : `Arrived in ${city}`, ...(result && { amount: roundChange(result.profit) }),
      detail: [
        result?.late && `It was late, so the customer paid ${money(result.penalty)} less.`,
        isNew && `First visit to ${city}. It is in your notebook now.`,
        truck.trip ? `Truck ${truck.number} goes on to ${cityName(truck.trip.to)}.` : `Truck ${truck.number} is ready for the next load.`,
      ].filter(Boolean).join(' '),
      actions: [
        ...(truck.trip ? [] : [{ text: `Find freight in ${city}`, run: () => findFreight(trip.to) }]),
        { text: 'Trip report', run: () => { setReport(trip.id); show('trips'); } },
      ],
    });
  };
  const { trucks, fleet, balance, isOnline, now, tick } = useLive({ world, companyId: me.company.id, onArrival, onSignedOut: onLeave });
  const market = useMarket(fleet, tick);
  const notebook = useNotebook(fleet);

  // Freight and plans
  const [place, setPlace] = useState<Place>('all');
  const findFreight = (city: string) => {
    setPlace(city);
    show('freight');
  };
  // A city that the last truck has left has nothing to show any more.
  const seen = useRef(market.visible);
  useEffect(() => {
    if (seen.current.has(place) && !market.visible.has(place)) setPlace('all');
    seen.current = market.visible;
  }, [market.visible, place]);
  const [planRoad, setPlanRoad] = useState<PlannedRoad | null>(null);
  const openPlan = (order: Order, truckId = bestTruck(fleet, order)?.id) => {
    if (truckId === undefined) return;
    planHome.current = 'to' in order ? `[data-empty="${order.to}"]` : `[data-offer="${order.freight.id}"]`;
    setPlanned({ order, truckId });
    show('plan');
  };
  const planTruck = planned && isOpen('plan') ? fleet.find((t) => t.id === planned.truckId) : undefined;
  const plan = planTruck ? planned : null;
  const onDone = (order: Order, { id, number }: Truck, isNext: boolean) => {
    planHome.current = '[data-app="trucks"]'; // the offer disappears
    hide('plan', 'close');
    // A truck that sets out changes the visible cities, and useMarket follows it. Asking before
    // the page knows that would show the city that it has just left as empty.
    if (isNext) market.reload();
    if (!('freight' in order)) say({ truck: id, title: `Truck ${number} drives to ${cityName(order.to)}`, detail: 'It is empty, so nobody pays for this trip.' });
    else if (isNext) say({ truck: id, title: `Truck ${number} has a next load`, detail: `It goes on to ${cityName(order.freight.to)} by itself, right after this trip.` });
    else say({ truck: id, title: `Truck ${number} is off to ${cityName(order.freight.to)}`, detail: `The freight pays ${money(order.freight.reward)} on delivery.` });
  };
  const cancel = async ({ id, number, next }: Truck) => {
    try {
      await cancelNext(id);
      market.reload();
      say({ truck: id, title: `Truck ${number} has no next load now`, detail: `The load to ${cityName(next!.to)} is back on the market if its offer is still open.` });
      return true;
    } catch (e) {
      say({ truck: id, title: e instanceof Refused ? 'Too late to cancel' : 'The load is not cancelled', detail: message(e), isBad: true });
      return false;
    }
  };

  // Dragging a load onto a truck
  const [pointed, setPointed] = useState<Look | null>(null);
  const { carried, ghost, carry } = useCarry((freight, truckId) => {
    setPointed(null);
    if (truckId !== null) openPlan({ freight }, truckId);
  });
  const notes = useMemo(() => carried && new Map(fleet.map((t): [number, Note] => {
    const fit = fitOf(t, carried);
    return [t.id, { text: fitText(fit, t, cityName), canTake: canTake(fit) }];
  })), [carried, fleet, cityName]);

  const planLook = useMemo((): Look | null => {
    if (!plan || !planTruck) return null;
    if ('to' in plan.order) return { from: planTruck.cityId, to: plan.order.to, routeId: null, ...planRoad };
    const { from, to, meters, routeId } = plan.order.freight;
    return { from, to, meters, routeId, ...planRoad };
  }, [plan, planTruck, planRoad]);
  const hasSheet = isPhone && front !== undefined;
  const [arranged, setArranged] = useState(0);
  const arrange = (change: Parameters<typeof act>[0]) => {
    act(change);
    setArranged((n) => n + 1);
  };
  const [hasRivals, showRivals] = useSwitch(`truck-dispatch-rivals-${me.company.id}`);
  const onMap = useMemo(() => trucksOnMap(trucks, me.company.id, hasRivals), [trucks, me.company.id, hasRivals]);
  const { lit, roads } = useLight({ trucks: onMap, carried: carried?.freight ?? null, pointed, planned: planLook, camera, layout: `${hasSheet}/${arranged}` });

  // The truck on the map that shows its card
  const [selected, setSelected] = useState<number | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);
  const cardOpener = useRef<Element | null>(null);
  const truck = onMap.find((t) => t.id === selected);
  // On a phone there is no room for a card next to a sheet or at the edge of the map.
  useEffect(() => { if (hasSheet) { setSelected(null); setIsFollowing(false); } }, [hasSheet]);
  const select = (id: number, goThere = isPhone) => {
    if (id !== selected) cardOpener.current = document.activeElement;
    setSelected(id);
    setIsFollowing(false);
    if (isPhone) act((d) => minimiseOthers(d));
    const { trip, cityId } = trucks.find((t) => t.id === id)!;
    const road = trip && roads.get(trip.routeId);
    const city = world.cities.find((c) => c.id === (trip?.from ?? cityId));
    if (goThere && road) camera.current?.goTo(positionOn(road, drivenAt(trip.segments, now())));
    else if (goThere && city) camera.current?.goTo([city.lon, city.lat]);
  };
  const closeCard = () => {
    const hadFocus = find('.truck-card')?.contains(document.activeElement);
    setSelected(null);
    setIsFollowing(false);
    if (hadFocus) (cardOpener.current as HTMLElement | null)?.focus();
  };

  const toggleRivals = () => {
    if (hasRivals && truck && truck.companyId !== me.company.id) closeCard();
    showRivals(!hasRivals);
  };

  const dismiss = async (id: string, how: 'close' | 'minimise') => {
    await hide(id, how);
    if (id === 'trips' && how === 'close') setReport(null);
    // On a phone the plan covers the list that it came from, so the list comes back.
    if (isPhone && id === 'plan') show('freight');
  };
  useKeys((e) => {
    if (e.key === 'Escape') {
      const inside = document.activeElement?.closest<HTMLElement>('[data-window]')?.dataset.window;
      if (inside) dismiss(inside, 'close');
      else if (selected !== null) closeCard();
      else if (front) dismiss(front, 'close');
      else return;
    } else if (e.key === 'F6') {
      const stops = [...document.querySelectorAll<HTMLElement>('.window:not([hidden]), .map-area, .switches')];
      const at = stops.findIndex((k) => k.contains(document.activeElement));
      const next = stops.at(e.shiftKey ? Math.max(at, 0) - 1 : (at + 1) % stops.length)!;
      (next.matches('.window') ? next : next.querySelector<HTMLElement>('canvas, button'))?.focus();
    } else if (e.altKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code) && apps[Number(e.code.slice(5)) - 1]) show(apps[Number(e.code.slice(5)) - 1]!.id);
    else return;
    e.preventDefault();
  });

  const free = useMemo((): View => {
    if (!area) return { left: 0, top: 0, right: 0, bottom: 0 };
    if (!isPhone) return { ...freeArea(desk, area), top: 0, bottom: area.height };
    return { left: 0, top: 0, right: area.width, bottom: area.height * (inFront(desk) ? 1 - sheetShare : 1) };
  }, [desk, area, isPhone]);
  const marks = useMemo(() => new Map([...market.visible].map((c): [string, CityMark] => {
    const offers = market.byCity.get(c)?.length;
    return [c, offers ? { offers, label: plural(offers, 'offer') } : { label: 'one of your trucks is here or on its way' }];
  })), [market.visible, market.byCity]);

  const content: Record<string, ReactNode> = {
    freight: (
      <Freight market={market} notes={notebook.notes} cities={world.cities} fleet={fleet} place={place} onPlace={setPlace} planned={plan ? plannedOffer?.id ?? null : null}
        onLight={setPointed} onOpen={(freight) => openPlan({ freight })} onCarry={carry} onDriveEmpty={(t, to) => openPlan({ to }, t.id)} />
    ),
    trucks: (
      <Trucks fleet={fleet} market={market} selected={selected} speed={world.speed} now={tick} notes={notes} over={carried?.over ?? null}
        onSelect={(id) => select(id, true)} onFindFreight={findFreight} onCancelNext={cancel} />
    ),
    trips: <Trips shown={report} onShow={setReport} balance={balance} speed={world.speed} />,
    bank: <Bank balance={balance} />,
    notebook: <Notebook notebook={notebook} cities={world.cities} onLight={setPointed} onOpen={findFreight} />,
    plan: plan && planTruck && (
      <Plan key={'to' in plan.order ? plan.order.to : plan.order.freight.id} order={plan.order} truck={planTruck} fleet={fleet} notes={notebook.notes} speed={world.speed}
        isOpen={!plannedOffer || (market.byCity.get(plannedOffer.from)?.some((f) => f.id === plannedOffer.id) ?? true)}
        paid={'to' in plan.order && planTruck.cityId ? market.byCity.get(planTruck.cityId)?.filter((f) => f.to === planLook?.to) ?? [] : []}
        onPlan={setPlanned} onRoad={setPlanRoad} onDone={onDone} onRefused={market.reload}
        onOtherFreight={async () => { await hide('plan', 'close'); show('freight'); }} onShowTrucks={() => show('trucks')} />
    ),
  };

  return (
    <div className="layout">
      <main ref={surface} className={`desktop${carried ? ' is-carrying' : ''}`}
        style={{ '--free-left': `${free.left}px`, '--free-right': `${(area?.width ?? 0) - free.right}px`, '--free-bottom': `${(area?.height ?? 0) - free.bottom}px` } as CSSProperties}>
        {area && desk.filter((w) => w.state !== 'closed').toSorted((a, b) => a.id.localeCompare(b.id)).map((w) => (
          <Window key={w.id} win={w} area={isPhone ? null : area} title={names[w.id]!} icon={w.id as IconName} layer={desk.indexOf(w) + 1} isFront={w.id === front}
            call={call?.id === w.id ? call : null} home={home} canMinimise={w.id !== 'plan'} act={act} onHide={dismiss} onSnapHint={setSnapHint}>
            {content[w.id]}
          </Window>
        ))}
        <MapView ref={camera} cities={world.cities} free={free} className={lit ? 'has-lit-road' : ''} onMoved={() => setIsFollowing(false)}
          tools={(
            <button type="button" className="tool map-switch" aria-label="Trucks of other companies" aria-pressed={hasRivals}
              title={`Trucks of other companies: ${hasRivals ? 'shown' : 'hidden'}`} onClick={toggleRivals}><Icon name={hasRivals ? 'rivals' : 'noRivals'} /></button>
          )}>
          {(map) => (
            <>
              <CitySigns map={map} cities={world.cities} marks={marks} unmarked="freight not visible" lit={lit} onSelect={findFreight} />
              <Traffic map={map} trucks={onMap} companyId={me.company.id} roads={roads} lit={lit?.routeId ?? null} selected={selected} isFollowing={isFollowing}
                notes={notes} over={carried?.over ?? null} free={free} now={now} onSelect={select}
                card={truck && (
                  <TruckCard key={truck.id} truck={truck} isMine={truck.companyId === me.company.id} now={tick} isFollowing={isFollowing}
                    onFollow={setIsFollowing} onFindFreight={findFreight} onClose={closeCard} />
                )} />
            </>
          )}
        </MapView>
        <div className="strip is-top" role="status">
          {!isOnline && <p className="notice">Connection lost. Trucks keep driving while the page reconnects.</p>}
        </div>
        <div className="strip is-bottom"><Messages list={messages} onDone={drop} /></div>
        {snapHint && <div className={`snap-hint is-${snapHint}`} />}
      </main>
      <Dock apps={apps} desk={desk} news={news} onChoose={(id) => (front === id ? hide(id, 'minimise') : show(id))}
        before={<><h1>{me.company.name}</h1>{balance === null ? <p className="balance">…</p> : <Balance cents={balance} />}</>}
        after={(
          <>
            <GameClock world={world} now={tick} />
            <Menu label="Windows and keys" icon="tidy" className="windows-menu">
              {(done) => (
                <>
                  <button type="button" onClick={() => { arrange(tidyUp); done(); }}>Tidy up windows</button>
                  <button type="button" onClick={() => { arrange((d) => minimiseOthers(d)); done(); }}>Show only the map</button>
                  <dl className="keys">
                    <dt>Alt + 1 to {apps.length}</dt><dd>Open an app</dd>
                    <dt>F6</dt><dd>Next window</dd>
                    <dt>Escape</dt><dd>Close</dd>
                  </dl>
                </>
              )}
            </Menu>
            <button type="button" className="plain sign-out"
              onClick={() => signOut().then(onLeave, (e) => say({ truck: 0, title: 'You are still signed in', detail: message(e), isBad: true }))}>Sign out</button>
          </>
        )} />
      {carried && (
        <Ghost ref={ghost} freight={carried.freight} hint={carried.over === null ? 'Drop it on a truck' : `Plan with truck ${fleet.find((t) => t.id === carried.over)?.number}`} />
      )}
    </div>
  );
}
