import { CarRow } from '../car/CarPage';
import { useCar } from '../car/useCar';
import { Activity, memo, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccountCard, CodeHint } from '../account/NewCode';
import { DisasterCards, WeatherCard } from '../almanac/AlmanacCards';
import { regionOf } from '../almanac/almanac';
import type { Season } from '../almanac/calendar';
import { type Almanac, type DriverMessage, type Letter, type Me, type Truck, type Yard, getTrips, getYardsOf } from '../api';
import { BorderCards } from '../border/BorderCard';
import { Cities, useCityName, useNames } from '../cities';
import { trailerLike } from '../garage/catalogue/trailers';
import { modelOf } from '../garage/catalogue/vehicles';
import { cityOf, onlyDriving, stepsOf } from '../fleet';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { FilmCard } from '../film/FilmLinks';
import { clock } from '../format';
import { GoalsCard } from '../goals/GoalsCard';
import { useLoaded } from '../hooks/useLoaded';
import type { Market } from '../hooks/useMarket';
import { useSize } from '../hooks/useSize';
import { FirstStepCard, LetterBox } from '../letters/LetterBox';
import { firstLetter, firstStep, unreadOf } from '../letters/letters';
import { Sheet } from '../letters/Sheet';
import { useLetters } from '../letters/useLetters';
import { Link } from '../Link';
import { MailCard } from '../mail/MailCard';
import { go, leave } from '../navigation';
import { keyOf } from '../barn/api';
import { BarnCard, vehicleOf as findVehicle } from '../barn/BarnFind';
import { type Finds, findOf, inYard } from '../barn/useFinds';
import { guestsIn } from '../museum/words';
import { type Address, type FlatRoom, flatRooms } from '../address';
import type { Notes } from '../notebook';
import { NewsCard } from '../news/NewsCard';
import { FlatView, type RoomMark } from '../home/FlatView';
import { dressedHome, FlatCard, flatHome, MemoriesCard, PrivateCard, WageCard } from '../home/HomeCards';
import type { HomeLook, HomeSlot } from '../home/decor/catalogue';
import { isHomeSlot, roomName, roomOf } from '../home/rooms';
import type { OwnHome } from '../home/api';
import { useHome } from '../home/useHome';
import { WagePanel } from '../home/WagePanel';
import { inRoom, placeOf } from '../home/words';
import type { ServerNews } from '../news/useServerNews';
import { listText, tripEnds } from '../names';
import { isWithoutDriver } from '../people/crew';
import { AwayCard } from '../phone/AwayCard';
import { InstallCard } from '../phone/InstallCard';
import { PushCard } from '../phone/PushCard';
import type { Absence } from '../phone/useAway';
import { findText, loadText, standsText, truckState, whenReady } from '../text';
import { vehicleOf } from '../shop/vehicle';
import { useTrailers } from '../trailers/trailers';
import { vehicleOfTrailer } from '../trailers/look';
import { titleOf } from '../trailers/words';
import { TruckSign, VehicleName } from '../TruckSign';
import type { Free } from '../yard/framing';
import type { BuildingLevel, PlotView } from '../yard/plots';
import { hourOf } from '../yard/light';
import { northOf } from '../yard/north';
import { lightFor } from '../yard/outside';
import { ground, YardView } from '../yard/YardView';
import { type DecorSlot, decorSlots, type YardLook } from '../yard/decor/catalogue';
import { slotsIn } from '../yard/decor/rules';
import type { Company } from '../yard/models/decor';
import { DecorPanel, dressedYard } from '../yards/DecorPanel';
import { LandPanel } from '../yards/LandPanel';
import { PlotPanel } from '../yards/PlotPanel';
import type { YardKey, YardNews } from '../yards/useYardNews';
import { VisitPanel } from '../yards/VisitPanel';
import { growthOf, viewOf } from '../yards/words';
import { CallCard } from '../service/CallCard';
import { isAtHome, type Service } from '../service/service';
import { BadgeCard, feastOf } from '../diary/BadgeCard';
import { YardCard, YardNewsCard } from '../yards/YardCard';
import { Progress } from './Trucks';
import { TripLine } from './Trips';
import type { Lines } from '../lines/api';
import { CarrierRow } from '../lines/CarrierRow';
import { doingOf } from '../lines/doing';
import { areLinesComing } from '../lines/useLines';
import { dressedLand, LandCard } from '../lines/LandCard';
import { LandView } from '../lines/LandView';
import { LandPlot } from '../lines/LandPlot';
import { landSlots } from '../yard/decor/landSpots';
import { landHome, type OwnLand, ownLands } from '../lines/landWords';
import { firstLook } from '../lines/look';
import { laneOf, nameOf } from '../lines/words';
import { Trouble } from './Trouble';

interface CardsProps {
  me: Me;
  serverNews: ServerNews;
  absence: Absence;
  unreadLetters: number | null;
  /** From the drivers. Null until they are loaded. */
  mail: DriverMessage[] | null;
  /** Also those that stand in a museum. */
  fleet: Truck[];
  /** Own trains, planes and boats. Null where the server has none. */
  lines?: Lines | null;
  /** From barns. */
  finds: Finds;
  market: Market;
  /** From the live connection. A change means that a trip may have ended. */
  balance: number | null;
  now: number;
  homeCity: string;
  /** Null until it is loaded. */
  almanac: Almanac | null;
  /** Since the world began, counted from 0. */
  seasonNumber: number;
  /** The one in the picture. Null until it is loaded, and with a server that has no yards. */
  yard: Yard | null;
  yardCount: number;
  service: Service;
  yards: Yard[] | null;
  yardNews: YardNews[];
  onSeen: (yard: YardKey) => void;
  /** The own land beside a terminal, an airport or a port that is in the picture, instead of the yard. */
  own?: OwnLand | null;
}

interface Props extends Omit<CardsProps, 'yard' | 'yardCount'> {
  isShown: boolean;
  /** Only its parts for this panel count. */
  address: Address;
  /** Of all companies, for a visit. */
  everybody: Truck[];
  notes: Notes | null;
  /** Game hours for each real one. */
  speed: number;
  isPhone: boolean;
  /** Now. The weather may come a moment later. */
  season: Season;
  /** In the game, in Unix milliseconds. */
  gameTime: number;
}

/** The cards beside the yard are this wide. See .cards. */
const cardsWidth = 416;

/** The yard of the company, with what matters now beside it. The yard is kept while other panels are open, because it takes long to build. */
export const Home = memo(function Home({ isShown, isPhone, gameTime, season, address, yards, everybody, notes, speed, finds, ...cards }: Props) {
  const panel = useRef<HTMLElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const size = useSize(panel);
  const covered = useSize(column)?.height ?? 0;
  const free = useMemo((): Free | undefined => size ? {
    left: isPhone ? 0 : cardsWidth, top: 0, right: size.width, bottom: size.height - (isPhone ? covered : 0),
  } : undefined, [size, covered, isPhone]);
  /** The buttons for the rooms need some of it. */
  const freeFlat = useMemo((): Free | undefined => free && (isPhone ? { ...free, top: 32, bottom: free.bottom - 46 } : free), [free, isPhone]);
  const { fleet, homeCity, almanac, now, balance, me, yardNews, onSeen } = cards;
  const cityName = useCityName();

  // While another panel is open, the yard stays as it was.
  const last = useRef(address);
  if (isShown) last.current = address;
  const { visit, isDecor, isLand, plot: openPlot, slot } = last.current;
  const yard = yards?.find((y) => y.id === last.current.yard) ?? yards?.find((y) => y.isHome) ?? null;
  const guest = useVisit(isShown ? visit : undefined, last.current.yard);
  const visited = visit === undefined ? null : guest.yard;
  const flat = useHome(isShown, isShown && last.current.flat !== undefined);
  /** The room that is open, or nothing while a yard is there. */
  const room = flat ? last.current.flat : undefined;
  const lands = useMemo(() => ownLands(cards.lines?.lines), [cards.lines]);
  const own = visit === undefined && !room ? lands.find((o) => o.stop.id === last.current.stop && o.line.id === (last.current.line ?? o.line.id)) ?? null : null;
  // The yard takes long to build, so nobody builds it only until the lines are there.
  // Without a balance, the live connection has not said anything yet. A world without lines never gets any.
  const isComing = (flat === undefined && last.current.flat !== undefined) || visit === undefined && last.current.stop !== undefined && !cards.lines && (balance === null || areLinesComing());
  const openSpot = (!isDecor && own?.land.places.find((p) => p.place === last.current.spot)) || null;
  const [trySpot, setTrySpot] = useState<{ kind: string; level: BuildingLevel; site: null } | null>(null);
  const city = visited?.city ?? own?.stop.city ?? yard?.city ?? homeCity;
  const lat = useContext(Cities).get(city)?.lat;
  const outside = useMemo(() => ({ season, ...regionOf(almanac, city)?.today, ...northOf(lat) }), [season, almanac, city, lat]);

  const trailersHere = useTrailers();
  // The picture changes only with what one sees, and not with every answer of the server.
  const inBarn = JSON.stringify(visit === undefined && yard ? finds.list?.flatMap((f) => (f.state === 'here' && f.truckId === null && f.yard === yard.id ? [{ id: f.id, name: f.known?.name ?? 'Something under a blanket', vehicle: findVehicle(f) }] : [])) ?? [] : []);
  const fromBarn = useMemo(() => (JSON.parse(inBarn) as { id: number; name: string; vehicle: Vehicle }[]).map(({ id, name, vehicle }) => ({ id: inYard(id), number: inYard(id), kind: 'truck' as const, name, short: '?', isHome: true, vehicle, trailer: null })), [inBarn]);
  const shown = visit === undefined ? fleet : everybody;
  // It is over after a day, also when no news comes.
  const party = shown.filter((t) => feastOf(t, now)).map((t) => t.id).join();
  const feasts = useMemo(() => new Set(party.split(',').filter(Boolean).map(Number)), [party]);
  // Whoever stands in the museum is in the picture already.
  const trucks = useMemo(() => [...shown.filter((t) => !t.isShown && (visit === undefined || (t.companyId === visit && t.cityId === city))).map((t) => {
    const vehicle = { ...vehicleOf(t), ...(t.shinesUntil && t.shinesUntil > Date.now() && { dirt: 0 }) };
    // A server from before trailers says nothing, and then the yard chooses one.
    return { id: t.id, number: t.number, kind: t.type, name: t.name, isHome: t.cityId === city, vehicle, ...(feasts.has(t.id) && { feast: t.badge!.km }), ...(t.trailer !== undefined && { trailer: t.trailer && { ...trailerLike(t.trailer, vehicle), ...(t.trailerPlate && { plate: t.trailerPlate }) } }) };
  }), ...fromBarn], [shown, visit, city, feasts, fromBarn]);
  const trailers = useMemo(() => (visit === undefined ? trailersHere?.filter((t) => t.cityId === city).map((t) => ({ id: t.id, number: t.number, name: titleOf(t), vehicle: vehicleOfTrailer(t, fleet) })) : undefined), [trailersHere, fleet, city, visit]);

  const open = (visit === undefined && !isDecor && !isLand && yard?.plots.find((p) => p.plot === openPlot)) || null;
  const [preview, setPreview] = useState<PlotView | null>(null);
  const stand = cards.service.trucks.filter((t) => t.yardId === yard?.id && t.companyId === me.company.id);
  const [helpers, plates] = [stand.map((t) => (isAtHome(t, now) ? t.name : null)), stand.map((t) => t.plate ?? null)];
  // The picture changes only with the steps of a building site, not with every second.
  const views = JSON.stringify(visited?.plots.map((p) => ({ kind: p.kind, level: p.level, site: p.site, ...guestsIn(p) })) ?? yard?.plots.map((p) => (preview && p === open ? { ...preview, ...(preview.kind === p.kind && guestsIn(p)) } : { ...viewOf(p, now), ...guestsIn(p), ...(p.kind === 'workshop' && { helpers, plates }) })) ?? []);
  const plots = useMemo((): PlotView[] => (JSON.parse(views) as PlotView[]).map(({ kind, level, site, helpers, plates, guests }) => ({ kind, level, site, ...(helpers && { helpers, plates }), ...(guests && { guests }) })), [views]);

  /** What the player tries for the looks of each yard. It outlives the panel, so that nobody loses it. */
  const [drafts, setDrafts] = useState<ReadonlyMap<YardKey, YardLook>>(new Map());
  const draft = (yard && drafts.get(yard.id)) ?? yard?.look;
  const look = visit !== undefined ? visited?.look : isDecor ? draft : yard?.look;
  const paint = shown.find((t) => t.companyId === (visit ?? me.company.id) && t.type === 'truck');
  const company = useMemo((): Company => {
    // Those of its first truck, as on the map. Without one, those of the game.
    const worn = paint && vehicleOf(paint);
    const { main, second } = worn ? { ...modelOf(worn.model).paint, ...worn.paint } : { main: '#ffb81c', second: '#f4f6f7' };
    return { name: visit === undefined ? fleet[0]?.companyName ?? me.company.name : guest.name ?? '', colours: [main, second] };
  }, [paint, fleet[0]?.companyName, visit, guest.name]);

  const spots = own ? own.land.places.map((p) => ({ place: p.place, ...(trySpot && p === openSpot ? trySpot : { kind: p.kind, level: p.level, site: viewOf({ ...p, plot: 0, kind: null }, now).site }) })) : [];
  const atLand = own ? own.line.carriers.filter((c) => c.stop === own.stop.id).map((c) => ({ id: c.id, name: nameOf(own.line.kind, c), look: firstLook(own.line, c, { name: company.name, main: company.colours[0], second: company.colours[1] }, { cityName }), isInside: c.inWorks === true })) : [];
  const landDraft = own && (drafts.get(`land-${own.land.id}`) ?? own.land.look);
  /** What the player tries in the flat. */
  const [flatDraft, setFlatDraft] = useState<HomeLook | null>(null);
  const paints = useMemo(() => new Map(fleet.map((t) => [t.model as string, vehicleOf(t)] as const).map(([model, v]) => [model, { ...modelOf(v.model).paint, ...v.paint }.main])), [fleet]);
  const inFlat = useMemo(() => flat && inRoom(flat.memories, paints, company.colours[0]), [flat, paints, company]);
  const letterBox = useRef<HTMLDivElement>(null);
  const toLetters = () => { letterBox.current?.scrollIntoView({ block: 'nearest' }); letterBox.current?.querySelector('button')?.focus(); };
  const marks: RoomMark[] = flat && inFlat ? [
    ...(inFlat.letters ? [{ slot: placeOf('letters', flat.look)!, text: 'Letters', onOpen: toLetters }] : []),
    ...(inFlat.postcards && placeOf('postcards', flat.look) ? [{ slot: placeOf('postcards', flat.look)!, text: 'Postcards', onOpen: () => go({ panel: 'notebook', isCards: true }) }] : []),
    ...(inFlat.models.length && placeOf('models', flat.look) ? [{ slot: placeOf('models', flat.look)!, text: 'Small models', onOpen: () => go({ panel: 'trucks' }) }] : []),
  ] : [];
  const at = { panel: 'home', ...(yard && !yard.isHome && { yard: yard.id }) } as const;
  const news = visit === undefined && yard ? yardNews.find((n) => n.yard === yard.id && n.what === 'building') : undefined;
  // On a phone, not all of them fit.
  const row = useRef<HTMLElement>(null);
  const current = room ? 'flat' : own ? `land-${own.land.id}` : yard?.id;
  useEffect(() => { if (isShown) row.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [current, isShown]);
  const tabs = visit === undefined && yards && yards.length + lands.length + (flat ? 1 : 0) > 1;
  return (
    <section ref={panel} className={isShown ? 'panel home' : 'panel home is-resting'} aria-label="Home" data-panel="home" tabIndex={-1}>
      {/* Only one of them is there, because both have the same lamps, the same weather and the same workers. */}
      {isComing ? <div className="yard" style={{ background: ground(lightFor(hourOf(gameTime), outside)) }} /> : room && flat && inFlat ? (
        <FlatView look={isDecor ? flatDraft ?? flat.look : flat.look} memories={inFlat} room={room} gameTime={gameTime} outside={outside} free={freeFlat} isPaused={!isShown} marks={marks} openSlot={isDecor && isHomeSlot(slot) ? slot : null}
          {...(isDecor && { onSelectSlot: (s: HomeSlot) => go({ ...flatHome(roomOf(s, room)), isDecor: true, slot: s }) })} />
      ) : own ? (
        <LandView key={own.land.id} kind={own.line.kind} size={own.land.size} gameTime={gameTime} outside={outside} free={free} company={company} isPaused={!isShown} openSpot={openSpot?.place ?? null} spots={spots} standing={atLand} look={(isDecor ? landDraft : own.land.look) ?? undefined} openSlot={isDecor && slot && slot in decorSlots ? (slot as DecorSlot) : null}
          {...(isDecor && { onSelectSlot: (s: DecorSlot) => go({ ...landHome(own.stop.id, own.line.id), isDecor: true, slot: s }) })}
          onSelect={(spot) => go({ ...landHome(own.stop.id, own.line.id), ...(openSpot?.place !== spot && { spot }) })} onCarrier={(carrier) => go({ panel: 'trucks', line: own.line.id, carrier })} />
      ) : (
        <YardView gameTime={gameTime} trucks={trucks} trailers={trailers} free={free} isPaused={!isShown} dogAway={shown.filter((t) => t.hasDog && (visit === undefined || t.companyId === visit)).map((t) => t.name || 'a vehicle')[0] ?? null} isUnknown={visit === undefined ? balance === null : !visited} outside={outside} isChristmas={almanac?.isChristmas}
          yard={visited?.size ?? yard?.size} plots={plots} openPlot={open && open.plot - 1} growth={visit !== undefined ? visited?.growth : yard && growthOf(yard, now)} party={news?.what === 'building' ? Number(news.plot) - 1 : null}
          look={look} company={company} isHome={visited?.isHome ?? yard?.isHome} openSlot={isDecor && slot && slot in decorSlots ? (slot as DecorSlot) : null}
          {...(visit === undefined && {
            onSelectTrailer: (trailer: number) => go({ panel: 'trucks', trailer }), 
            onSelectTruck: (id: number) => { const find = findOf(id); go({ panel: 'trucks', ...(find === null ? { truck: id } : { find }) }); },
            onSelectPlot: (i: number) => go({ ...at, ...(open?.plot !== i + 1 && { plot: i + 1 }) }),
            ...(isDecor && { onSelectSlot: (s: DecorSlot) => go({ ...at, isDecor: true, slot: s }) }),
          })} />
      )}
      <Activity mode={isShown ? 'visible' : 'hidden'}>
        {tabs && (
          <nav ref={row} className="yard-tabs" aria-label={flat ? 'Your yards, your land and your flat' : lands.length ? 'Your yards and land' : 'Your yards'}>
            {yards.map((y) => <Link key={y.id} to={{ panel: 'home', ...(!y.isHome && { yard: y.id }), ...(isDecor && { isDecor }) }} aria-current={y === yard && !own && !room ? 'page' : undefined}>{cityName(y.city)}{yardNews.some((n) => n.yard === y.id) && <i className="dot" title="News" />}</Link>)}
            {lands.map((o) => <Link key={o.land.id} to={{ ...landHome(o.stop.id, o.line.id), ...(isDecor && { isDecor }) }} aria-current={o === own ? 'page' : undefined}>{o.stop.name}{lands.some((x) => x !== o && x.stop.id === o.stop.id) && `, ${laneOf(o.line, { city: cityName })}`}{yardNews.some((n) => n.yard === `land-${o.land.id}`) && <i className="dot" title="News" />}</Link>)}
            {flat && <Link to={{ ...flatHome(), ...(isDecor && { isDecor }) }} aria-current={room ? 'page' : undefined}>Your flat</Link>}
          </nav>
        )}
        {room && (
          <nav className={isPhone ? 'yard-tabs is-rooms is-below' : 'yard-tabs is-rooms'} style={isPhone ? { bottom: covered + 8 } : undefined} aria-label="Rooms">
            {flatRooms.map((r: FlatRoom) => <Link key={r} to={{ ...flatHome(r), ...(isDecor && { isDecor }) }} aria-current={r === room ? 'page' : undefined}>{roomName[r]}</Link>)}
          </nav>
        )}
        <div ref={column} className="cards">
          {visit !== undefined ? <Visited guest={guest} vehicles={everybody.filter((t) => t.companyId === visit && t.cityId === city && !t.isShown)} />
            : room && flat ? (
              last.current.isWage ? <WagePanel home={flat} room={room} speed={speed} />
                : isDecor ? <DecorPanel yard={dressedHome(flat, room, cityName(flat.city))} look={flatDraft ?? flat.look} onLook={setFlatDraft} slot={isHomeSlot(slot) ? slot : null} balance={flat.money} onDone={() => { setFlatDraft(null); leave(flatHome(room)); }} />
                : <FlatCards home={flat} room={room} unreadLetters={cards.unreadLetters} now={now} letterBox={letterBox} onLetters={toLetters} />)
            : isLand && yards ? <LandPanel yards={yards} lines={cards.lines?.lines} notes={notes} balance={balance} speed={speed} now={now} />
            : isDecor && own ? <DecorPanel key={`land-${own.land.id}`} yard={dressedLand(own)} look={landDraft ?? {}} onLook={(next) => setDrafts((old) => new Map(old).set(`land-${own.land.id}`, next))} slot={slot && landSlots(own.land.size).includes(slot as DecorSlot) ? (slot as DecorSlot) : null} balance={balance} onDone={() => leave(landHome(own.stop.id, own.line.id))} />
            : own && openSpot ? <LandPlot own={own} place={openSpot} balance={balance} speed={speed} now={now} onPreview={setTrySpot} />
            : isDecor && yard && !own ? <DecorPanel key={yard.id} yard={dressedYard(yard)} look={draft ?? {}} onLook={(next) => setDrafts((old) => new Map(old).set(yard.id, next))} slot={slot && slotsIn(yard.size, yard.isHome).includes(slot as DecorSlot) ? (slot as DecorSlot) : null} balance={balance} onDone={() => leave(at)} />
            : yard && open ? <PlotPanel yard={yard} plot={open} balance={balance} speed={speed} now={now} onPreview={setPreview} service={cards.service} everybody={everybody} companyId={me.company.id} />
            : <Cards {...cards} own={own} finds={finds} yards={yards} yard={yard} yardCount={yards?.length ?? 0} onSeen={onSeen} />}
        </div>
      </Activity>
    </section>
  );
}, (a, b) => !a.isShown && !b.isShown);

/** The yards of another company, and the one that is shown. */
function useVisit(company: number | undefined, yard: number | undefined) {
  const { data, error, reload } = useLoaded(() => (company === undefined ? Promise.resolve(null) : getYardsOf(company)), company ?? 'nobody');
  const [chosen, setChosen] = useState<number | null>(null);
  const yards = company === undefined ? [] : data?.yards ?? [];
  return { name: data?.name, yards, yard: yards.find((y) => y.id === chosen) ?? yards.find((y) => y.id === yard) ?? yards.find((y) => y.isHome) ?? yards[0] ?? null, error, reload, setChosen };
}

function Visited({ guest: { name, yards, yard, error, reload, setChosen }, vehicles }: { guest: ReturnType<typeof useVisit>; vehicles: readonly Truck[] }) {
  if (yard && name) return <VisitPanel name={name} yards={yards} yard={yard} vehicles={vehicles} onYard={setChosen} />;
  return (
    <section className="card details" tabIndex={-1}>
      {error ? <Trouble what="This yard" isOld={false} error={error} onRetry={reload} /> : <p className="hint" role="status">On the way there…</p>}
      <button type="button" className="quiet" onClick={() => leave({ panel: 'home' })}>Back to your yard</button>
    </section>
  );
}

/** The cards beside the own flat. Its letters are those of the first page. */
function FlatCards({ home, room, unreadLetters, now, letterBox, onLetters }: { home: OwnHome; room: FlatRoom; unreadLetters: number | null; now: number; letterBox: RefObject<HTMLDivElement | null>; onLetters: () => void }) {
  const { letters, markRead } = useLetters(unreadLetters);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = letters.find((l) => l.id === openId);
  return (
    <>
      {open && <Sheet letter={open} onClose={() => setOpenId(null)} />}
      <FlatCard home={home} room={room} />
      <WageCard home={home} room={room} now={now} />
      <MemoriesCard home={home} room={room} onLetters={onLetters} />
      <PrivateCard home={home} />
      <div ref={letterBox}>{letters.length > 0 && <LetterBox letters={letters} onOpen={(l) => { setOpenId(l.id); markRead(l); }} />}</div>
    </>
  );
}

const latest = 5;

/** What the vehicles do and what they need, and what happened lately. Each line leads to its panel. */
function Cards({ me, serverNews, unreadLetters, mail, absence, fleet: all, lines = null, finds, market, balance, now, homeCity, almanac, seasonNumber, yards, yard, yardCount, yardNews, onSeen, service, own: land = null }: CardsProps) {
  const ownCar = useCar();
  const own = lines?.lines.flatMap((line) => line.carriers.map((carrier) => ({ line, carrier, rank: doingOf(line, carrier, now).rank }))) ?? [];
  const fleet = onlyDriving(all);
  const [hasCode, setHasCode] = useState(me.hasRecoveryCode);
  const onNewCode = () => setHasCode(true);
  const cityName = useCityName();
  const names = useNames();
  const { data: trips, error, reload } = useLoaded(getTrips, balance);
  const { letters, markRead } = useLetters(unreadLetters);
  const [openId, setOpenId] = useState<string | null>(null);
  // Until the first trip is over, only one thing on this page asks for a click.
  const step = trips && firstStep({ letters, hasTrips: trips.length > 0, offers: [...market.byCity.values()].flat(), fleet });
  const open = letters.find((l) => l.id === openId);
  const openLetter = (l: Letter) => {
    setOpenId(l.id);
    markRead(l);
  };
  const closeLetter = () => {
    setOpenId(null);
    // The envelope has moved to the letters that were read, so the browser may not find the way back.
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-panel="home"]')?.focus(); });
  };
  const box = letters.length > 0 && !step && <LetterBox letters={letters} onOpen={openLetter} />;
  const hasNew = unreadOf(letters).length > 0;
  return (
    <>
      {open && <Sheet letter={open} training={step?.kind === 'training' ? step.load : undefined} onClose={closeLetter} />}
      <MailCard list={mail} now={now} />
      {yards && <CallCard service={service} yards={yards} now={now} />}
      <YardNewsCard news={yardNews.filter((n) => n.yard === (land ? `land-${land.land.id}` : yard?.id))} onSeen={onSeen} />
      <BadgeCard fleet={fleet} now={now} />
      {[...finds.list ?? [], ...finds.carriers].map((f) => <BarnCard key={keyOf(f)} find={f} now={now} />)}
      {step && <FirstStepCard step={step} first={letters.find((l) => l.id === firstLetter)} onOpen={openLetter} />}
      <NewsCard news={serverNews} />
      {!hasCode && <CodeHint me={me} onNew={onNewCode} />}
      <AwayCard absence={absence} fleet={fleet} />
      <FilmCard companyId={me.company.id} season={seasonNumber} />
      {!step && <DisasterCards almanac={almanac} />}
      {!step && <BorderCards />}
      {hasNew && box}
      <section className="card">
        <h2>Your vehicles</h2>
        <ul>
          {/* One that waits for a decision comes before everything else. */}
          {own.filter((c) => c.rank === 0).map((c) => <CarrierRow key={`c${c.carrier.id}`} line={c.line} carrier={c.carrier} now={now} />)}
          {fleet.map((t) => {
            const city = cityOf(t) ?? '';
            const offers = market.usable.get(city)?.filter((f) => f.vehicle === t.type).length ?? 0;
            return (
              <li key={t.id}>
                <Link to={{ panel: 'trucks', truck: t.id }} className="card-main">
                  <TruckSign number={t.number} type={t.type} />
                  <span className="called"><VehicleName vehicle={t} /></span>
                  <span className={isWithoutDriver(t) && !t.trip ? 'when is-bad' : 'when'}>{whenReady(t, now)}</span>
                  <span className="state">{truckState(t, now, names)}</span>
                  <span className="cargo">{t.trip ? loadText(t.trip) : standsText(t, names)}</span>
                  {t.trip && <Progress trip={t.trip} now={now} />}
                </Link>
                {stepsOf(t).length > 0 ? <p className="hint">Goes on by itself, {listText(stepsOf(t).map((l) => `to ${tripEnds(names, l).to.name} at ${clock(l.departsAt)}`))}.</p>
                  : t.at ? <Link to={{ panel: 'trucks', truck: t.id }} className="action">Give it something to do</Link>
                  : isWithoutDriver(t) && !t.trip ? <Link to={{ panel: 'trucks', truck: t.id }} className="plain">Choose a driver</Link>
                  : <Link to={{ panel: 'freight', from: city, vehicle: t.type }} className={t.trip || step ? 'plain' : 'action'}>{findText(offers, t.type, cityName(city))}</Link>}
              </li>
            );
          })}
          {ownCar?.car && <CarRow car={ownCar.car} now={now} />}
          {own.filter((c) => c.rank > 0).map((c) => <CarrierRow key={`c${c.carrier.id}`} line={c.line} carrier={c.carrier} now={now} />)}
        </ul>
      </section>
      {land && !step && <LandCard own={land} now={now} />}
      {yard && !land && !step && <YardCard yard={yard} count={yardCount} trucks={fleet.filter((t) => t.type === 'truck').length} balance={balance} now={now} />}
      {!step && <GoalsCard trigger={balance} />}
      <section className="card">
        <h2>Lately</h2>
        {error && <Trouble what="The list" isOld={trips !== null} error={error} onRetry={reload} />}
        {trips?.length === 0 && <p className="hint">No finished trips yet. Your first delivery appears here.</p>}
        {trips && trips.length > 0 && (
          <>
            <ol className="trips">{trips.slice(0, latest).map((t) => <li key={t.id}><TripLine trip={t} /></li>)}</ol>
            <Link to={{ panel: 'trips' }} className="quiet">All trips</Link>
          </>
        )}
      </section>
      <WeatherCard almanac={almanac} homeCity={homeCity} />
      {!hasNew && box}
      <AccountCard me={me} hasCode={hasCode} onNew={onNewCode} />
      <InstallCard />
      <PushCard />
    </>
  );
}
