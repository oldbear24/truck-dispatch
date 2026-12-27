import { type CSSProperties, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bank } from './apps/Bank';
import { Freight, type Place } from './apps/Freight';
import { News } from './apps/News';
import { Notebook } from './apps/Notebook';
import { Plan } from './apps/Plan';
import { Trucks } from './apps/Trucks';
import { Balance } from './Balance';
import { type App as AppEntry, Dock } from './desk/Dock';
import type { IconName } from './desk/Icon';
import { Menu } from './desk/Menu';
import { track } from './desk/pointer';
import { forget, useDesk } from './desk/useDesk';
import { sheetShare, Window } from './desk/Window';
import { type Area, type Desk, type Side, close, focus, freeArea, inFront, minimiseOthers, open, tidyUp } from './desk/windows';
import { gameClock, money, roundChange } from './game/format';
import { pagesOf } from './game/notebook';
import { bestTruck, deliverNow, fitOf, player, send, visibleCities } from './game/sim';
import { fitText } from './game/text';
import type { Freight as Offer, Truck } from './game/types';
import { useSample } from './game/useSample';
import { cities, cityName, cityOf, positionOf } from './game/world';
import { type Camera, MapView, type Note, type View } from './map/MapView';
import { TruckCard } from './map/TruckCard';
import { type Message, Messages } from './Messages';
import { useMedia } from './useMedia';

const apps: AppEntry[] = [
  { id: 'freight', name: 'Freight', icon: 'freight' },
  { id: 'trucks', name: 'Trucks', icon: 'trucks' },
  { id: 'bank', name: 'Bank', icon: 'bank' },
  { id: 'news', name: 'News', icon: 'news' },
  { id: 'notebook', name: 'Notebook', icon: 'notebook' },
  { id: 'workshop', name: 'Workshop', icon: 'workshop', isLater: true },
  { id: 'depot', name: 'Depot', icon: 'depot', isLater: true },
  { id: 'messages', name: 'Messages', icon: 'messages', isLater: true },
];
const names: Record<string, string> = { ...Object.fromEntries(apps.map((a) => [a.id, a.name])), plan: 'Trip plan' };

const sizes = {
  freight: { width: 400, height: 640 },
  trucks: { width: 380, height: 384 },
  bank: { width: 380, height: 460 },
  news: { width: 380, height: 420 },
  notebook: { width: 380, height: 420 },
  plan: { width: 400, height: 660 },
};
const deskKey = 'truck-dispatch-sample-desk';

const firstDesk = (area: Area) => focus(open(open([], 'freight', sizes.freight, area), 'trucks', sizes.trucks, area), 'freight');
/** A plan is for one offer, so it is not opened again after a reload. */
const start = (stored: Desk | null, area: Area) => (stored ? close(stored, 'plan') : firstDesk(area));

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const dockSwitch = (id: string) => find(`[data-app="${id}"]`);

export function App() {
  const [round, setRound] = useState(0);
  return <Game key={round} onRestart={() => { forget(deskKey); setRound(round + 1); }} />;
}

function Game({ onRestart }: { onRestart: () => void }) {
  const { sample, tick, now, change } = useSample();
  const isPhone = useMedia('(max-width: 45rem)');
  const camera = useRef<Camera>(null);

  const [planned, setPlanned] = useState<{ freight: Offer; truckId: number } | null>(null);
  const plannedId = useRef<number | undefined>(undefined);
  plannedId.current = planned?.freight.id;
  const home = useCallback((id: string) => (id === 'plan' ? find(`[data-offer="${plannedId.current}"]`) ?? dockSwitch('freight') : dockSwitch(id)), []);
  const { surface, area, desk, call, act, show, hide } = useDesk({ key: deskKey, sizes, start, isPhone, home });
  const [snapHint, setSnapHint] = useState<Side | null>(null);
  const isOpen = (id: string) => desk.some((w) => w.id === id && w.state === 'open');
  const front = inFront(desk)?.id;

  const fleet = useMemo(() => sample.trucks.filter((t) => t.companyId === player.id), [sample.trucks]);
  // The real server must not send offers that the player cannot see.
  const { offers, waiting } = useMemo(() => {
    const waiting = new Map([...visibleCities(fleet)].map((c) => [c, 0]));
    const offers = sample.offers.filter((f) => waiting.has(f.from));
    for (const f of offers) waiting.set(f.from, waiting.get(f.from)! + 1);
    return { offers, waiting };
  }, [sample.offers, fleet]);
  const pages = useMemo(() => pagesOf(sample.visits), [sample.visits]);

  // Freight and plans
  const [place, setPlace] = useState<Place>('all');
  const [pointed, setPointed] = useState<Offer | null>(null);
  const plan = planned && isOpen('plan') ? planned : null;
  const findFreight = (city: Place) => {
    setPlace(city);
    show('freight');
  };
  const openPlan = (freight: Offer, truckId = bestTruck(fleet, freight).id) => {
    setPlanned({ freight, truckId });
    show('plan');
  };
  const driveEmpty = (truck: Truck, to: string) => {
    change((s, t) => send(s, truck.id, { to }, t));
    say({ truck: truck.number, title: `Truck ${truck.number} drives to ${cityName(to)}`, detail: 'It is empty, so nobody pays for this trip.' });
  };
  const planId = plan?.freight.id;
  useEffect(() => {
    if (plan) camera.current?.showRoad(plan.freight.from, plan.freight.to);
    else camera.current?.settle();
  }, [planId]);
  // The map moves only for a player who stays on an offer that is out of sight.
  useEffect(() => {
    if (!pointed) return;
    const timer = setTimeout(() => camera.current?.revealRoad(pointed.from, pointed.to), 400);
    return () => clearTimeout(timer);
  }, [pointed]);

  // Dragging a load onto a truck
  const [carried, setCarried] = useState<{ freight: Offer; over: number | null } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const putGhost = () => { if (ghost.current) ghost.current.style.translate = `${pointer.current.x}px ${pointer.current.y}px`; };
  useLayoutEffect(putGhost, [carried]);
  const carry = (freight: Offer, e: PointerEvent) => {
    let over: number | null = null;
    track(e, {
      start: () => setCarried({ freight, over }),
      move: (_, at) => {
        pointer.current = at;
        putGhost();
        const id = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-truck]')?.dataset.truck;
        const found = id ? Number(id) : null;
        if (found === over) return;
        over = found;
        setCarried({ freight, over });
      },
      end: (_, isDropped) => {
        setCarried(null);
        setPointed(null);
        if (isDropped && over !== null) openPlan(freight, over);
      },
    });
  };
  const notes = useMemo(() => carried && new Map(fleet.map((t): [number, Note] => {
    const fit = fitOf(t, carried.freight);
    return [t.id, { text: fitText(fit, carried.freight), canTake: fit.kind === 'now' || fit.kind === 'next' }];
  })), [carried, fleet]);

  // The truck on the map that shows its card
  const [selected, setSelected] = useState<number | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);
  const cardOpener = useRef<Element | null>(null);
  const select = (id: number, goThere: boolean) => {
    if (id !== selected) cardOpener.current = document.activeElement;
    setSelected(id);
    setIsFollowing(false);
    if (isPhone) act((d) => minimiseOthers(d));
    if (goThere) camera.current?.goTo(positionOf(sample.trucks.find((t) => t.id === id)!, now()));
  };
  const closeCard = () => {
    const hadFocus = find('.truck-card')?.contains(document.activeElement);
    setSelected(null);
    setIsFollowing(false);
    if (hadFocus) (cardOpener.current as HTMLElement | null)?.focus();
  };
  const truck = sample.trucks.find((t) => t.id === selected);

  // Messages about the player's own trucks
  const [messages, setMessages] = useState<Message[]>([]);
  const lastMessage = useRef(0);
  const say = useCallback((m: Omit<Message, 'id'>) => {
    const id = ++lastMessage.current;
    setMessages((old) => [{ ...m, id }, ...old.filter((k) => k.truck !== m.truck)].slice(0, 2));
  }, []);
  const drop = useCallback((id: number) => setMessages((old) => old.filter((m) => m.id !== id)), []);
  const lastNews = useRef(sample.news[0]?.id ?? 0);
  useEffect(() => {
    const arrivals = sample.news.filter((n) => n.id > lastNews.current && n.companyId === player.id && n.amount !== null);
    lastNews.current = sample.news[0]?.id ?? 0;
    for (const n of arrivals.reverse()) {
      const next = fleet.find((t) => t.number === n.truck)?.trip;
      const city = cityName(n.city);
      say({
        truck: n.truck!, title: n.kind === 'delivered' ? `Delivered to ${city}` : `Arrived in ${city}`, amount: roundChange(n.amount!),
        detail: next ? `Truck ${n.truck} goes on to ${cityName(next.to)}.` : `Truck ${n.truck} is ready for the next load.`,
        ...(!next && { action: { text: `Find freight in ${city}`, run: () => findFreight(n.city) } }),
      });
    }
  }, [sample.news]);

  // The numbers on the switches: what came since the app was last open
  const newest = {
    trucks: sample.news.find((n) => n.companyId === player.id && n.amount !== null)?.id ?? 0,
    bank: sample.transactions[0]?.id ?? 0,
    news: sample.news[0]?.id ?? 0,
  };
  const [seen, setSeen] = useState(newest);
  const [hasTrucks, hasBank, hasNews] = [isOpen('trucks'), isOpen('bank'), isOpen('news')];
  useEffect(() => {
    setSeen((old) => ({ trucks: hasTrucks ? newest.trucks : old.trucks, bank: hasBank ? newest.bank : old.bank, news: hasNews ? newest.news : old.news }));
  }, [hasTrucks, hasBank, hasNews, newest.trucks, newest.bank, newest.news]);
  const counts = {
    trucks: hasTrucks ? 0 : sample.news.filter((n) => n.id > seen.trucks && n.companyId === player.id && n.amount !== null).length,
    bank: hasBank ? 0 : sample.transactions.filter((t) => t.id > seen.bank).length,
    news: hasNews ? 0 : sample.news.filter((n) => n.id > seen.news).length,
  };

  const choose = (id: string) => (front === id ? hide(id, 'minimise') : show(id));
  /** On a phone the plan covers the list that it came from, so the list comes back. */
  const dismiss = async (id: string, how: 'close' | 'minimise') => {
    await hide(id, how);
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
    } else if (e.altKey && !e.ctrlKey && /^Digit[1-5]$/.test(e.code)) show(apps[Number(e.code.slice(5)) - 1]!.id);
    else return;
    e.preventDefault();
  });

  const free = useMemo((): View => {
    if (!area) return { left: 0, top: 0, right: 0, bottom: 0 };
    if (!isPhone) return { ...freeArea(desk, area), top: 0, bottom: area.height };
    return { left: 0, top: 0, right: area.width, bottom: area.height * (inFront(desk) ? 1 - sheetShare : 1) };
  }, [desk, area, isPhone]);
  const hasSheet = isPhone && front !== undefined;
  useEffect(() => { if (isPhone && planId === undefined) camera.current?.settle(); }, [isPhone, hasSheet, planId]);

  const showCity = (id: string) => {
    const { lon, lat } = cityOf(id);
    camera.current?.goTo([lon, lat]);
  };
  const lit = carried?.freight ?? pointed ?? plan?.freight ?? null;
  const planTruck = plan && fleet.find((t) => t.id === plan.truckId);
  const content: Record<string, React.ReactNode> = {
    freight: (
      <Freight offers={offers} trucks={fleet} pages={pages} now={tick} place={place} onPlace={setPlace} planned={planId ?? null}
        onLight={setPointed} onOpen={openPlan} onCarry={carry} onDriveEmpty={driveEmpty} />
    ),
    trucks: (
      <Trucks trucks={fleet} offers={waiting} selected={selected} now={tick} notes={notes} over={carried?.over ?? null} onSelect={(id) => select(id, true)} onFindFreight={findFreight} />
    ),
    bank: <Bank balance={sample.balance} transactions={sample.transactions} />,
    news: <News items={sample.news} onShow={(n) => showCity(n.city)} />,
    notebook: <Notebook pages={pages} onShow={showCity} />,
    plan: plan && planTruck && (
      <Plan freight={plan.freight} isOpen={offers.some((f) => f.id === plan.freight.id)} trucks={fleet} truck={planTruck} now={tick}
        onTruck={(truckId) => setPlanned({ ...plan, truckId })} onOtherFreight={() => { hide('plan', 'close'); show('freight'); }}
        onSend={() => {
          change((s, t) => send(s, planTruck.id, plan.freight, t));
          hide('plan', 'close');
          const city = cityName(plan.freight.to);
          say(planTruck.cityId
            ? { truck: planTruck.number, title: `Truck ${planTruck.number} is off to ${city}`, detail: `The freight pays ${money(plan.freight.reward)} on delivery.` }
            : { truck: planTruck.number, title: `Truck ${planTruck.number} has a next load`, detail: `It goes on to ${city} right after this trip.` });
        }}
        onDriveEmpty={(to) => {
          driveEmpty(planTruck, to);
          hide('plan', 'close');
        }} />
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
        <MapView ref={camera} cities={cities} trucks={sample.trucks} companyId={player.id} offers={waiting} lit={lit} selected={selected}
          isFollowing={isFollowing} onFollowEnd={() => setIsFollowing(false)} notes={notes} over={carried?.over ?? null} free={free} now={now}
          onSelectTruck={(id) => select(id, false)} onSelectCity={findFreight}
          card={truck && (
            <TruckCard key={truck.id} truck={truck} isMine={truck.companyId === player.id} now={tick} isFollowing={isFollowing}
              onFollow={setIsFollowing} onFindFreight={findFreight} onClose={closeCard} />
          )} />
        <div className="strip is-top">
          <aside className="sample-bar" aria-label="Sample controls">
            <p>Sample<span> with example data</span></p>
            <button type="button" className="plain" disabled={!fleet.some((t) => t.trip)} onClick={() => change(deliverNow)}>Deliver now</button>
            <button type="button" className="plain" onClick={onRestart}>Start again</button>
          </aside>
        </div>
        <div className="strip is-bottom"><Messages list={messages} onDone={drop} /></div>
        {snapHint && <div className={`snap-hint is-${snapHint}`} />}
      </main>
      <Dock apps={apps} desk={desk} news={counts} onChoose={choose}
        before={<><h1>{player.name}</h1><Balance cents={sample.balance} /></>}
        after={(
          <>
            <p className="game-time"><span className="sr-only">Game time </span>{gameClock(tick)}</p>
            <Menu label="Windows" icon="tidy" className="windows-menu">
              {(done) => (
                <>
                  <button type="button" onClick={() => { act(tidyUp); done(); }}>Tidy up windows</button>
                  <button type="button" onClick={() => { act((d) => minimiseOthers(d)); done(); }}>Show only the map</button>
                  <dl className="keys">
                    <dt>Alt + 1 to 5</dt><dd>Open an app</dd>
                    <dt>F6</dt><dd>Next window</dd>
                    <dt>Escape</dt><dd>Close</dd>
                  </dl>
                </>
              )}
            </Menu>
          </>
        )} />
      {carried && (
        <div ref={ghost} className="ghost" aria-hidden="true">
          <p><b>{cityName(carried.freight.to)}</b> {money(carried.freight.reward)}</p>
          <small>{carried.over === null ? 'Drop it on a truck' : `Plan with truck ${fleet.find((t) => t.id === carried.over)?.number}`}</small>
        </div>
      )}
    </div>
  );
}

function useKeys(onKey: (e: KeyboardEvent) => void): void {
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => { if (!e.defaultPrevented) latest.current(e); };
    addEventListener('keydown', listen);
    return () => removeEventListener('keydown', listen);
  }, []);
}
