import { Activity, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Admin } from './admin/Admin';
import { type Address, type PanelId, choiceOf, panels } from './address';
import { type Me, type Order, Refused, type Truck, type World, cancelNext, getTrip, signOut } from './api';
import type { Arrival } from './arrivals';
import { Balance } from './Balance';
import { Bar } from './Bar';
import { useCityName, usePlaceName } from './cities';
import { isAtLoad, placeOf } from './fleet';
import { money, roundChange } from './format';
import { GameClock } from './GameClock';
import { useKeys } from './hooks/useKeys';
import { useLive } from './hooks/useLive';
import { useMarket } from './hooks/useMarket';
import { useMedia } from './hooks/useMedia';
import { useMessages } from './hooks/useMessages';
import { useNews } from './hooks/useNews';
import { useNotebook } from './hooks/useNotebook';
import { Messages } from './Messages';
import { currentAddress, go, leave, useAddress } from './navigation';
import { useServerNews } from './news/useServerNews';
import { isFirstVisit } from './notebook';
import { Bank } from './panels/Bank';
import { Freight } from './panels/Freight';
import { Home } from './panels/Home';
import { MapPanel } from './panels/MapPanel';
import { Notebook } from './panels/Notebook';
import { Trips } from './panels/Trips';
import { Trucks } from './panels/Trucks';
import { forgetDevice } from './phone/push';
import { UpdateOffer } from './phone/UpdateOffer';
import { useAway } from './phone/useAway';
import { gameTime } from './progress';
import { panelName } from './text';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The company: a bar with switches, and one panel at a time. */
export function Game({ world, me, onLeave }: { world: World; me: Me; onLeave: (how: 'signedOut' | 'ended') => void }) {
  const cityName = useCityName();
  const placeName = usePlaceName();
  const isPhone = useMedia('(max-width: 45rem)');
  const wanted = useAddress();
  // An old link can lead to a city that this world does not have.
  const address = useMemo((): Address => {
    if (wanted.panel === 'admin' && !me.admin) return { panel: 'home' };
    return wanted.city === undefined || world.cities.some((c) => c.id === wanted.city) ? wanted : { panel: wanted.panel };
  }, [wanted, world, me]);
  const all = useMemo((): PanelId[] => (me.admin ? [...panels, 'admin'] : [...panels]), [me]);
  const { panel } = address;
  useFocus(address);
  useEffect(() => { document.title = `${panelName[panel]} – Truck Dispatch`; }, [panel]);
  useEffect(() => () => { document.title = 'Truck Dispatch'; }, []);

  // What the server tells
  const { messages, say, drop } = useMessages();
  const { news, add } = useNews(panel);
  const onArrival = async ({ trip, truck }: Arrival) => {
    const isPaid = trip.cargo !== null;
    const isNew = notebook.notes !== null && isFirstVisit(notebook.notes, trip);
    if (isNew) add('notebook', 1);
    add('trips', 1);
    add('bank', isPaid ? 2 : 1); // the pay and the costs are two lines
    // Without a report the player still learns that the truck is there.
    const result = await getTrip(trip.id).catch(() => null);
    const city = cityName(trip.to);
    const place = placeName(placeOf(truck));
    say({
      truck: truck.id, title: isPaid ? `Delivered to ${city}` : `Arrived in ${city}`, ...(result && { amount: roundChange(result.profit) }),
      detail: [
        result?.late && `It was late, so the customer paid ${money(result.penalty)} less.`,
        isNew && `First visit to ${city}. It is in your notebook now.`,
        truck.trip ? `Truck ${truck.number} goes on to ${cityName(truck.trip.to)}.` : `Truck ${truck.number} is ready for the next load${place === null ? '' : `, at ${place}`}.`,
      ].filter(Boolean).join(' '),
      links: [
        ...(truck.trip ? [] : [{ text: `Find freight in ${city}`, to: { panel: 'freight', from: trip.to } as const }]),
        { text: 'Trip report', to: { panel: 'trips', trip: trip.id } },
      ],
    });
  };
  const { trucks, fleet, balance, isOnline, now, tick } = useLive({ world, companyId: me.company.id, onArrival, onSignedOut: () => onLeave('ended') });
  const market = useMarket(fleet, tick);
  const notebook = useNotebook(fleet);
  const serverNews = useServerNews(me.company.id, fleet);
  const absence = useAway();

  const onDone = (order: Order, truck: Truck, isNext: boolean) => {
    const { id, number } = truck;
    const elsewhere = 'freight' in order && !isAtLoad(truck, order) ? placeName(order.freight.fromPlace) : null;
    const first = elsewhere === null ? '' : ` It fetches the load at ${elsewhere} first.`;
    const choice = 'to' in order ? `city-${order.to}` : `offer-${order.freight.id}`;
    // The player may have gone elsewhere while the server was thinking.
    if (currentAddress().panel === 'freight' && choiceOf(currentAddress()) === choice) leave({ panel: 'freight' });
    // A truck that sets out changes the visible cities, and useMarket follows it. Asking before
    // the page knows that would show the city that it has just left as empty.
    if (isNext) market.reload();
    const links = [{ text: `Show truck ${number}`, to: { panel: 'trucks', truck: id } as const }];
    if (!('freight' in order)) say({ truck: id, title: `Truck ${number} drives to ${cityName(order.to)}`, detail: 'It is empty, so nobody pays for this trip.', links });
    else if (isNext) say({ truck: id, title: `Truck ${number} has a next load`, detail: `It goes on to ${cityName(order.freight.to)} by itself, right after this trip.${first}`, links });
    else say({ truck: id, title: `Truck ${number} is off to ${cityName(order.freight.to)}`, detail: `The freight pays ${money(order.freight.reward)} on delivery.${first}`, links });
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

  useKeys((e) => {
    const number = e.altKey && !e.ctrlKey ? /^Digit([1-9])$/.exec(e.code)?.[1] : undefined;
    const chosen = number && all[Number(number) - 1];
    if (chosen) go({ panel: chosen });
    else if (e.key === 'Escape' && choiceOf(address) !== null) leave();
    else return;
    e.preventDefault();
  });

  // The map and the yard take long to build, so they rest in their own way, see there. Neither is there before it is needed.
  const [hasMap, setHasMap] = useState(false);
  const [hasHome, setHasHome] = useState(false);
  if (panel === 'map' && !hasMap) setHasMap(true);
  if (panel === 'home' && !hasHome) setHasHome(true);
  const time = gameTime(world, tick);
  const content: Partial<Record<PanelId, ReactNode>> = {
    freight: <Freight address={address} market={market} notes={notebook.notes} cities={world.cities} fleet={fleet} speed={world.speed} onDone={onDone} />,
    trucks: <Trucks fleet={fleet} market={market} chosen={address.truck} isPhone={isPhone} speed={world.speed} now={tick} onCancelNext={cancel} />,
    trips: <Trips chosen={address.trip} isPhone={isPhone} balance={balance} speed={world.speed} />,
    bank: <Bank balance={balance} />,
    notebook: <Notebook notebook={notebook} chosen={address.city} isPhone={isPhone} cities={world.cities} market={market} fleet={fleet} />,
    ...(me.admin && { admin: <Admin address={address} me={me} world={world} now={tick} /> }),
  };

  return (
    <div className="layout">
      <Bar panels={all} current={panel} news={{ ...news, home: panel === 'home' ? 0 : serverNews.unread.length }} isPhone={isPhone}
        before={<><h1>{fleet[0]?.companyName ?? me.company.name}</h1>{balance === null ? <p className="balance">…</p> : <Balance cents={balance} />}</>}
        after={<GameClock time={time} />}
        onSignOut={() => signOut().then(() => { forgetDevice(); go({ panel: 'home' }); onLeave('signedOut'); }, (e) => say({ truck: 0, title: 'You are still signed in', detail: message(e), isBad: true }))} />
      <main className="stage">
        {hasMap && (
          <MapPanel isShown={panel === 'map'} address={address} cities={world.cities} trucks={trucks} fleet={fleet} companyId={me.company.id} market={market} notes={notebook.notes}
            isPhone={isPhone} now={now} tick={tick} />
        )}
        {hasHome && (
          <Home isShown={panel === 'home'} homeCity={me.company.homeCity} me={me} serverNews={serverNews} absence={absence} fleet={fleet} market={market} balance={balance} isPhone={isPhone} now={tick} gameTime={time} />
        )}
        {all.map((id) => id in content && <Resting key={id} isShown={id === panel}>{content[id]}</Resting>)}
        <div className="strip">
          <div role="status">
            {!isOnline && <p className="notice">Connection lost. Trucks keep driving while the page reconnects.</p>}
            <UpdateOffer isOnline={isOnline} />
          </div>
          <Messages list={messages} onDone={drop} />
        </div>
      </main>
    </div>
  );
}

/** Keeps a panel that was open before as the player left it. Until it is shown again it is not drawn, and its timers are off. */
function Resting({ isShown, children }: { isShown: boolean; children: ReactNode }) {
  const last = useRef<ReactNode>(null);
  if (isShown) last.current = children;
  return last.current && <Activity mode={isShown ? 'visible' : 'hidden'}>{last.current}</Activity>;
}

/** After each step the keyboard goes on where the player looks: in the details, or in the list at what was chosen before. */
function useFocus(address: Address) {
  const last = useRef(address);
  useEffect(() => {
    const before = last.current;
    last.current = address;
    const [choice, left] = [choiceOf(address), choiceOf(before)];
    if (before.panel === address.panel && choice === left) return;
    // The switch for the trucks of others can close a card, and keeps the focus.
    const active = document.activeElement;
    if (choice === null && active?.closest('.map-tools')) return;
    const panel = document.querySelector<HTMLElement>(`[data-panel="${address.panel}"]`);
    const goal = choice !== null ? '.details' : before.panel === address.panel ? `[data-choice="${left}"]` : null;
    ((goal && panel?.querySelector<HTMLElement>(goal)) || panel)?.focus({ preventScroll: choice !== null || goal === null });
  }, [address]);
}
