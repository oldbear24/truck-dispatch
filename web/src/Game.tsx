import { Activity, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Admin } from './admin/Admin';
import { type Address, type PanelId, choiceOf, formatAddress, panels } from './address';
import { type Driver, type Me, type Order, type Place, type Trailer, type Truck, type World, getTrip, getTrips, signOut } from './api';
import { calendarAt, seasonNumberAt } from './almanac/calendar';
import { useAlmanac } from './almanac/useAlmanac';
import type { Arrival } from './arrivals';
import { Balance } from './Balance';
import { Bar } from './Bar';
import { Board } from './board/Board';
import { isSpecial } from './cards/special';
import { Borders, useKnownBorders } from './border/borders';
import { PostcardsOf } from './cards/postcards';
import { Nearby, Places, useNames } from './cities';
import { FilmScreen } from './film/FilmScreen';
import { useFinds } from './barn/useFinds';
import { onlyDriving, type Planned, whereabouts } from './fleet';
import { ClosureNews, Fuel } from './fuel/fuel';
import { useClosures } from './fuel/useClosures';
import { useFuelPrices } from './fuel/useFuelPrices';
import { GameClock } from './GameClock';
import { BrokenPanel, Guard } from './Guard';
import { arrivedText, assignedText, cancelledText, dismissedText, dispatcherText, dressedText, goneText, goneTrailerText, hiredText, isFirstDelivery, newTrailerText, newVehicleText, orderedText, stoppedText } from './happenings';
import { isGivenUp } from './legs';
import { forgetDecisions } from './hooks/useDecision';
import { useKeys } from './hooks/useKeys';
import { useLive } from './hooks/useLive';
import { useMarket } from './hooks/useMarket';
import { useMedia } from './hooks/useMedia';
import { useMessages } from './hooks/useMessages';
import { useNews } from './hooks/useNews';
import { useNotebook } from './hooks/useNotebook';
import { usePeople } from './hooks/usePeople';
import { MailDrawer } from './mail/MailDrawer';
import { MailButton } from './mail/MailLink';
import { useMail } from './mail/useMail';
import { newMessageText } from './mail/words';
import { Messages } from './Messages';
import { currentAddress, go, leave, useAddress, renewAddress } from './navigation';
import { useServerNews } from './news/useServerNews';
import { isFirstVisit } from './notebook';
import { Bank } from './panels/Bank';
import { Freight } from './panels/Freight';
import { Home } from './panels/Home';
import { MapPanel } from './panels/MapPanel';
import { Notebook } from './panels/Notebook';
import { Trips } from './panels/Trips';
import { Trucks } from './panels/Trucks';
import { People } from './people/People';
import { forgetDevice } from './phone/push';
import { withChecks } from './road/avoided';
import { UpdateOffer } from './phone/UpdateOffer';
import { useAway } from './phone/useAway';
import { forgetDrafts } from './plan/known';
import { gameTime } from './progress';
import { panelName } from './text';
import { newCarrierText } from './lines/dealerWords';
import { unread } from './lines/crewWords';
import { useCrew } from './lines/useCrew';
import { forgetCar } from './car/useCar';
import { forgetHome } from './home/useHome';
import { forgetLines, linesChanged, reloadLines, useLines } from './lines/useLines';
import { lineNews, questions } from './lines/words';
import { hourOf } from './yard/light';
import { coloursOfCompany } from './panels/landYards';
import { Trailers } from './trailers/trailers';
import { callsToAnswer } from './service/service';
import { useYardNews, type YardKey } from './yards/useYardNews';
import { grownOf, landHome, ownLands } from './lines/landWords';
import { newsText } from './yards/words';

const nobody: Driver[] = [];
/** So often the page asks whether a special place has a new load, in milliseconds. */
const looksForLoads = 5 * 60_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The company: a bar with switches, and one panel at a time. */
export function Game({ world, me, onLeave }: { world: World; me: Me; onLeave: (how: 'signedOut' | 'ended') => void }) {
  const names = useNames();
  const isPhone = useMedia('(max-width: 45rem)');
  const wanted = useAddress();
  /** Until the live connection says something, an address about them stays. */
  const [hasLines, setHasLines] = useState(true);
  // An old link can lead to a city that this world does not have.
  const address = useMemo((): Address => {
    // A server without trains, planes and boats has nothing behind their addresses.
    if (!hasLines && (wanted.line !== undefined || wanted.carrier !== undefined)) return { panel: wanted.panel, isMessages: wanted.isMessages };
    if (wanted.panel === 'admin' && !me.admin) return { panel: 'home', isMessages: wanted.isMessages };
    return wanted.city === undefined || world.cities.some((c) => c.id === wanted.city) || (wanted.isEmpty && isSpecial(wanted.city)) ? wanted : { panel: wanted.panel, isMessages: wanted.isMessages };
  }, [wanted, world, me, hasLines]);
  // Only a server with own trains has this panel.
  const lines = useLines();
  const all = useMemo((): PanelId[] => [...panels, ...(me.admin ? ['admin' as const] : [])], [me]);
  const { panel } = address;
  // The airports are only places where somebody can have a plane, so the world does not know them.
  const places = useContext(Places);
  const allPlaces = useMemo(() => (lines ? new Map([...places, ...lines.lines.flatMap((l) => l.stops.filter((x) => !places.has(x.place)).map((x): [string, Place] => [x.place, { id: x.place, name: x.name, kind: 'airport', lon: x.at[0], lat: x.at[1] }]))]) : places), [places, lines]);
  const title = panelName[panel];
  useEffect(() => { document.title = `${title} – Truck Dispatch`; }, [title]);
  useFocus(address);
  useEffect(renewAddress, [wanted]);
  useEffect(() => () => { document.title = 'Truck Dispatch'; }, []);
  useEffect(() => () => { forgetDecisions(); forgetDrafts(); forgetLines(); forgetCar(); forgetHome(); }, []);

  // What the server tells
  const { messages, say, drop } = useMessages();
  const { news, add } = useNews(panel);
  /** Those on trains, planes and boats. Nobody asks for them without one. */
  const { crew: crews } = useCrew();
  const onArrival = async ({ trip, truck }: Arrival) => {
    if (truck.at) {
      // With a load, the trip goes on later.
      if (!truck.at.load) { add('trips', 1); add('bank', 1); }
      say(stoppedText(truck, names));
      return;
    }
    const isPaid = trip.cargo !== null;
    const isFirst = notebook.notes !== null && isFirstVisit(notebook.notes, trip);
    if (isFirst) add('notebook', 1);
    add('trips', 1);
    add('bank', isPaid ? 2 : 1); // the pay and the costs are two lines
    // Without a report the player still learns that the vehicle is there.
    const report = await getTrip(trip.id).catch(() => null);
    const isFirstEver = isPaid && !isGivenUp(trip) && isFirstDelivery(await getTrips().catch(() => []), trip.id);
    say(arrivedText({ trip, truck, report, isFirst, isFirstEver }, names));
  };
  const { trucks, fleet: vehicles, drop: dropVehicle, trailers, dropTrailer, yards, yardMap, serviceTrucks, calls, balance, unreadLetters, troubles, radio, cb, closures, messageCount, lineNews: lineNumber, isOnline, now, tick } = useLive({ world, companyId: me.company.id, onArrival, onSignedOut: () => onLeave('ended') });
  const mail = useMail({ count: messageCount, fleet: vehicles, now: tick, onNew: (m) => { if (!currentAddress().isMessages) say(newMessageText(m)); } });
  /** The own vehicles, which also know why they take another road. */
  const fleet = useMemo(() => vehicles.map((t): Truck => {
    const segments = t.trip && withChecks(t.trip.segments, { truckId: t.id, departedAt: t.trip.departedAt }, mail.list);
    return segments && segments !== t.trip!.segments ? { ...t, trip: { ...t.trip!, segments } } : t;
  }), [vehicles, mail.list]);
  useEffect(() => { linesChanged(lineNumber); if (balance !== null) setHasLines(lineNumber !== null); }, [lineNumber, balance !== null]);
  const oldLines = useRef(lines);
  useEffect(() => {
    if (oldLines.current && lines) lineNews(oldLines.current.lines, lines.lines).forEach(say);
    oldLines.current = lines;
  }, [lines]);
  const grown = useMemo(() => yards && [...yards, ...ownLands(lines?.lines).map(grownOf)], [yards, lines]);
  const yardNews = useYardNews(grown);
  const homeOf = (id: YardKey): Address => {
    const land = ownLands(lines?.lines).find((o) => grownOf(o).id === id);
    return land ? landHome(land.stop.id, land.line.id) : { panel: 'home', ...(typeof id === 'number' && !yards?.find((y) => y.id === id)?.isHome && { yard: id }) };
  };
  // On Home, the workers say it themselves.
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const n of yardNews.news) {
      const text = `${n.yard} ${newsText(n)}`;
      if (told.current.has(text)) continue;
      told.current.add(text);
      if (currentAddress().panel !== 'home') say({ truck: 0, title: newsText(n), detail: n.place ? `At ${n.place}` : `In your yard in ${names.city(n.city)}`, isParty: true, links: [{ text: 'Have a look', to: homeOf(n.yard) }] });
    }
  }, [yardNews.news]);
  const { borders } = useKnownBorders();
  const closed = useClosures(closures, tick);
  const service = useMemo(() => ({ trucks: serviceTrucks, calls }), [serviceTrucks, calls]);
  const fuel = useFuelPrices(fleet.some((t) => t.fuel), tick);
  /** Without those in a museum, of the own company and of all. */
  const driving = useMemo(() => onlyDriving(fleet), [fleet]);
  const onRoad = useMemo(() => onlyDriving(trucks), [trucks]);
  const finds = useFinds(tick, lines);
  const market = useMarket(driving, trailers, tick);
  // The loads that wait for an own truck are on the market, too, but the market does not know when there are new ones.
  const forTrucks = lines?.lines.flatMap((l) => l.orders.flatMap((o) => o.items.flatMap((i) => i.freightId ?? []))).join();
  useEffect(() => { if (forTrucks !== undefined) market.reload(); }, [forTrucks]);
  const notebook = useNotebook(driving);
  const crew = usePeople(fleet);
  const serverNews = useServerNews(me.company.id, fleet);
  const absence = useAway();
  const time = gameTime(world, tick);
  const almanac = useAlmanac(world, time);
  const hourAt = useCallback((at: number) => hourOf(gameTime(world, at)), [world]);
  const gameTimeAt = useCallback((at: number) => gameTime(world, at), [world]);

  const onDone = (order: Order, truck: Truck, isNext: boolean) => {
    const choice = 'to' in order ? `city-${order.to}` : `offer-${order.freight.id}`;
    // The player may have gone elsewhere while the server was thinking.
    const here = currentAddress();
    if (choiceOf(here) === choice) {
      if (here.panel === 'freight') leave({ panel: 'freight', vehicle: truck.type });
      if (here.panel === 'board') leave({ panel: 'board', from: here.from, vehicle: here.vehicle });
    }
    // A truck that sets out changes the visible cities, and useMarket follows it. Asking before
    // the page knows that would show the city that it has just left as empty.
    if (isNext) market.reload();
    say(orderedText(order, truck, isNext, names));
  };
  const onCancelled = (truck: Truck, load: Planned) => {
    const { panel, block } = currentAddress();
    if (panel === 'board' && block === load.freightId) leave();
    market.reload();
    say(cancelledText(truck, load, names));
  };

  const onHired = (driver: { id: number; name: string }) => {
    if (currentAddress().panel === 'people') leave({ panel: 'people', driver: driver.id });
    say(hiredText(driver, fleet));
  };
  const onGone = (truck: Truck, how: 'sold' | 'returned', amount: number) => {
    leave({ panel: 'trucks' });
    dropVehicle(truck.id);
    say(goneText(truck, how, amount));
  };

  const onTrailerGone = (trailer: Trailer, how: 'sold' | 'returned', amount: number, isOther: boolean) => {
    leave({ panel: 'trucks' });
    // If another one went instead, only the server knows which.
    if (!isOther) dropTrailer(trailer.id);
    say(goneTrailerText(trailer, how, amount, isOther));
  };

  useKeys((e) => {
    const number = e.altKey && !e.ctrlKey ? /^Digit(\d)$/.exec(e.code)?.[1] : undefined;
    const chosen = number && all[(Number(number) || 10) - 1];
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
  const company = { ...coloursOfCompany(fleet), name: fleet[0]?.companyName ?? me.company.name };
  const content: Partial<Record<PanelId, ReactNode>> = {
    freight: <Freight address={address} market={market} notes={notebook.notes} cities={world.cities} fleet={driving} speed={world.speed} onDone={onDone} lines={lines} now={tick} />,
    board: <Board lines={lines} cities={world.cities} homeCity={me.company.homeCity} address={address} market={market} fleet={driving} balance={balance} isPhone={isPhone} speed={world.speed} now={tick} onDone={onDone} onCancelled={onCancelled}
      onHired={() => say(dispatcherText)} onDismissed={(person) => say(dismissedText(person))} />,
    trucks: <Trucks lines={lines} company={company} hourAt={hourAt} onSay={say} greatRoads={world.greatRoads} fleet={fleet} yards={yards} finds={finds} market={market} address={address} isPhone={isPhone} balance={balance} crew={crew} speed={world.speed} now={tick} homeCity={me.company.homeCity} onCancelled={onCancelled} onGone={onGone} onTrailerGone={onTrailerGone}
      onNewCarrier={async ({ id, name, stop }, model, how) => {
        // Its page needs the newest lines, or it would not know it.
        await reloadLines();
        leave({ panel: 'trucks', line: model.line, carrier: id });
        const line = lines?.lines.find((l) => l.id === model.line);
        if (line) say(newCarrierText(line, id, name, stop, model, how));
      }}
      onNewTrailer={(id, trailer, how) => { leave({ panel: 'trucks', trailer: id }); say(newTrailerText(id, trailer, how)); }}
      onNew={(vehicle, model, how) => { leave({ panel: 'trucks', truck: vehicle.id }); say(newVehicleText(vehicle, model, how)); }}
      onUsedCarrier={async ({ id, line }) => { await reloadLines(); leave({ panel: 'trucks', line, carrier: id, isCare: true }); }}
      onUsed={(vehicle) => leave({ panel: 'trucks', truck: vehicle.id, isCare: true })}
      onDressed={(truck, name, price) => { leave({ panel: 'trucks', truck: truck.id }); say(dressedText(truck, name, price)); }}
      onDriver={(truck, driver) => say(assignedText(truck, driver))} />,
    people: <People lines={lines} member={address.member} job={address.job} chosen={address.driver} isInterview={address.isInterview === true} isPhone={isPhone} crew={crew} fleet={fleet} balance={balance} speed={world.speed} now={tick}
      onHired={onHired} onAssigned={(driver, truck) => say(assignedText(truck, driver))} onDismissed={(driver) => { leave({ panel: 'people' }); crew.reload(); say(dismissedText(driver)); }} />,
    trips: address.film !== undefined
      ? <FilmScreen key={address.film} season={address.film} world={world} company={me.company} isPhone={isPhone} />
      : <Trips messages={mail.list} fleet={fleet} chosen={address.trip} isRecords={address.isRecords === true} isPhone={isPhone} balance={balance} speed={world.speed} />,
    bank: <Bank balance={balance} />,
    notebook: <Notebook hasCb={cb !== null} notebook={notebook} chosen={address.city} isFuel={address.isFuel === true} isCards={address.isCards === true} card={address.card} isRoads={address.isRoads === true} isBadges={address.isBadges === true} isAlbum={address.isAlbum === true} isSeen={address.isSeen === true} greatRoads={world.greatRoads} isPhone={isPhone} cities={world.cities} market={market} fleet={driving} />,
    ...(me.admin && { admin: <Admin address={address} me={me} world={world} now={tick} /> }),
  };

  // A mistake in one panel leaves the bar and all others as they are.
  const guarded = (id: PanelId, content: ReactNode) => <Guard key={id} at={id === panel ? formatAddress(address) : null} instead={<BrokenPanel id={id} name={panelName[id]} />}>{content}</Guard>;

  return (
    <Places value={allPlaces}><Nearby value={mail.near}><Trailers value={trailers}><Fuel value={fuel}><ClosureNews value={closures}><Borders value={borders}><PostcardsOf world={world} trigger={`${whereabouts(driving)} ${messageCount?.unread} ${Math.floor(tick / looksForLoads)}`}>
      <div className="layout">
        <Bar panels={all} current={panel} news={{ ...news, people: panel === 'people' ? 0 : (news.people ?? 0) + unread(crews), trucks: (news.trucks ?? 0) + (lines ? questions(lines.lines).length : 0), home: panel === 'home' ? 0 : serverNews.unread.length + (unreadLetters ?? 0) + callsToAnswer(service, tick) }} isPhone={isPhone}
          before={<><h1>{fleet[0]?.companyName ?? me.company.name}</h1>{balance === null ? <p className="balance">…</p> : <Balance cents={balance} />}</>}
          after={<><MailButton open={mail.open} unread={mail.unread} /><GameClock time={time} day={calendarAt(world, time)} /></>}
          onSignOut={() => signOut().then(() => { forgetDevice(); go({ panel: 'home' }); onLeave('signedOut'); }, (e) => say({ truck: 0, title: 'You are still signed in', detail: message(e), isBad: true }))} />
        <main className="stage">
          {hasMap && guarded('map',
            <MapPanel isShown={panel === 'map'} address={address} cities={world.cities} greatRoads={world.greatRoads} trucks={onRoad} fleet={driving} companyId={me.company.id} homeCity={me.company.homeCity} yards={yards} yardMap={yardMap} service={service} balance={balance} market={market} notes={notebook.notes} almanac={almanac} troubles={troubles} closed={closed} radio={radio} cb={cb} crew={crew.data?.drivers ?? nobody} season={calendarAt(world, time).season} gameTimeAt={gameTimeAt}
              isPhone={isPhone} speed={world.speed} now={now} tick={tick} />,
          )}
          {hasHome && guarded('home',
            <Home lines={lines} isShown={panel === 'home'} finds={finds} address={address} yards={yards} service={service} everybody={trucks} notes={notebook.notes} yardNews={yardNews.news} onSeen={yardNews.look} speed={world.speed} homeCity={me.company.homeCity} me={me} serverNews={serverNews} unreadLetters={unreadLetters} mail={mail.list} absence={absence} fleet={fleet} market={market} balance={balance} isPhone={isPhone} now={tick} gameTime={time} season={calendarAt(world, time).season} seasonNumber={seasonNumberAt(world, time)} almanac={almanac} />,
          )}
          {all.map((id) => id in content && guarded(id, <Resting isShown={id === panel}>{content[id]}</Resting>))}
          <div className="strip">
            <div role="status">
              {!isOnline && <p className="notice">Connection lost. Your vehicles keep driving while the page reconnects.</p>}
              <UpdateOffer isOnline={isOnline} />
            </div>
            <Messages list={messages} onDone={drop} />
          </div>
        </main>
        {address.isMessages && <MailDrawer mail={mail} fleet={fleet} companyName={(id) => trucks.find((t) => t.companyId === id)?.companyName} now={tick} onClose={() => leave({ ...currentAddress(), isMessages: undefined })} />}
      </div>
    </PostcardsOf></Borders></ClosureNews></Fuel></Trailers></Nearby></Places>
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
    // From a load to a vehicle and back: the board knows the way itself.
    if (before.panel === 'board' && address.panel === 'board') return;
    // The switch for the trucks of others can close a card, and keeps the focus.
    const active = document.activeElement;
    if (choice === null && active?.closest('.map-tools')) return;
    const panel = document.querySelector<HTMLElement>(`[data-panel="${address.panel}"]`);
    const goal = choice !== null ? '.details' : before.panel === address.panel ? `[data-choice="${left}"]` : null;
    // On a phone the list of models covers the details.
    const found = goal && panel?.querySelector<HTMLElement>(goal);
    (found && found.getClientRects().length > 0 ? found : panel)?.focus({ preventScroll: choice !== null || goal === null });
  }, [address]);
}
