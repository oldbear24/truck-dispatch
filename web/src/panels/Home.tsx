import { Activity, memo, useMemo, useRef, useState } from 'react';
import { AccountCard, CodeHint } from '../account/NewCode';
import { DisasterCards, WeatherCard } from '../almanac/AlmanacCards';
import { regionOf } from '../almanac/almanac';
import type { Season } from '../almanac/calendar';
import { type Almanac, type DriverMessage, type Letter, type Me, type Truck, type Yard, getTrips } from '../api';
import { useCityName, useNames, usePlaceName } from '../cities';
import { trailerLike } from '../garage/catalogue/trailers';
import { cityOf, nextLoads } from '../fleet';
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
import { go } from '../navigation';
import { NewsCard } from '../news/NewsCard';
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
import type { PlotView } from '../yard/plots';
import { YardView } from '../yard/YardView';
import { PlotPanel } from '../yards/PlotPanel';
import { viewOf } from '../yards/words';
import { YardCard } from '../yards/YardCard';
import { Progress } from './Trucks';
import { TripLine } from './Trips';
import { Trouble } from './Trouble';

interface CardsProps {
  me: Me;
  serverNews: ServerNews;
  absence: Absence;
  unreadLetters: number | null;
  /** From the drivers. Null until they are loaded. */
  mail: DriverMessage[] | null;
  fleet: Truck[];
  market: Market;
  /** From the live connection. A change means that a trip may have ended. */
  balance: number | null;
  now: number;
  homeCity: string;
  /** Null until it is loaded. */
  almanac: Almanac | null;
  /** Since the world began, counted from 0. */
  seasonNumber: number;
  /** The one in the home city. Null until it is loaded, and with a server that has no yards. */
  yard: Yard | null;
}

interface Props extends CardsProps {
  isShown: boolean;
  /** The plot whose panel is open, counted from 1. */
  openPlot: number | null;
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
export const Home = memo(function Home({ isShown, isPhone, gameTime, season, openPlot, speed, ...cards }: Props) {
  const panel = useRef<HTMLElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const size = useSize(panel);
  const covered = useSize(column)?.height ?? 0;
  const free = useMemo((): Free | undefined => size ? {
    left: isPhone ? 0 : cardsWidth, top: 0, right: size.width, bottom: size.height - (isPhone ? covered : 0),
  } : undefined, [size, covered, isPhone]);
  const { fleet, homeCity, almanac } = cards;
  const outside = useMemo(() => ({ season, ...regionOf(almanac, homeCity)?.today }), [season, almanac, homeCity]);
  const own = useTrailers();
  const trucks = useMemo(() => fleet.map((t) => {
    const vehicle = vehicleOf(t);
    // A server from before trailers says nothing, and then the yard chooses one.
    return { id: t.id, number: t.number, kind: t.type, name: t.name, isHome: t.cityId === homeCity, vehicle, ...(t.trailer !== undefined && { trailer: t.trailer && trailerLike(t.trailer, vehicle) }) };
  }), [fleet, homeCity]);
  const trailers = useMemo(() => own?.filter((t) => t.cityId === homeCity).map((t) => ({ id: t.id, number: t.number, name: titleOf(t), vehicle: vehicleOfTrailer(t, fleet) })), [own, fleet, homeCity]);
  const { yard, now, balance } = cards;
  const open = yard?.plots.find((p) => p.plot === openPlot) ?? null;
  const [preview, setPreview] = useState<PlotView | null>(null);
  // The picture changes only with the steps of a building site, not with every second.
  const views = JSON.stringify(yard?.plots.map((p) => (preview && p === open ? preview : viewOf(p, now))) ?? []);
  const plots = useMemo((): PlotView[] => JSON.parse(views), [views]);
  return (
    <section ref={panel} className={isShown ? 'panel home' : 'panel home is-resting'} aria-label="Home" data-panel="home" tabIndex={-1}>
      <YardView gameTime={gameTime} trucks={trucks} trailers={trailers} onSelectTrailer={(trailer) => go({ panel: 'trucks', trailer })} free={free} isPaused={!isShown} outside={outside} isChristmas={almanac?.isChristmas} yard={yard?.size} plots={plots} openPlot={open && open.plot - 1}
        onSelectPlot={(i) => go({ panel: 'home', ...(open?.plot !== i + 1 && { plot: i + 1 }) })} onSelectTruck={(truck) => go({ panel: 'trucks', truck })} />
      <Activity mode={isShown ? 'visible' : 'hidden'}>
        <div ref={column} className="cards">{yard && open ? <PlotPanel yard={yard} plot={open} balance={balance} speed={speed} now={now} onPreview={setPreview} /> : <Cards {...cards} />}</div>
      </Activity>
    </section>
  );
}, (a, b) => !a.isShown && !b.isShown);

const latest = 5;

/** What the vehicles do and what they need, and what happened lately. Each line leads to its panel. */
function Cards({ me, serverNews, unreadLetters, mail, absence, fleet, market, balance, now, homeCity, almanac, seasonNumber, yard }: CardsProps) {
  const [hasCode, setHasCode] = useState(me.hasRecoveryCode);
  const onNewCode = () => setHasCode(true);
  const cityName = useCityName();
  const names = useNames();
  const placeName = usePlaceName();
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
      {step && <FirstStepCard step={step} first={letters.find((l) => l.id === firstLetter)} onOpen={openLetter} />}
      <NewsCard news={serverNews} />
      {!hasCode && <CodeHint me={me} onNew={onNewCode} />}
      <AwayCard absence={absence} fleet={fleet} />
      <FilmCard companyId={me.company.id} season={seasonNumber} />
      {!step && <DisasterCards almanac={almanac} />}
      {hasNew && box}
      <section className="card">
        <h2>Your vehicles</h2>
        <ul>
          {fleet.map((t) => {
            const city = cityOf(t)!;
            const offers = market.usable.get(city)?.filter((f) => f.vehicle === t.type).length ?? 0;
            return (
              <li key={t.id}>
                <Link to={{ panel: 'trucks', truck: t.id }} className="card-main">
                  <TruckSign number={t.number} type={t.type} />
                  <span className="called"><VehicleName vehicle={t} /></span>
                  <span className={isWithoutDriver(t) && !t.trip ? 'when is-bad' : 'when'}>{whenReady(t, now)}</span>
                  <span className="state">{truckState(t, now, names)}</span>
                  <span className="cargo">{t.trip ? loadText(t.trip) : standsText(t, placeName)}</span>
                  {t.trip && <Progress trip={t.trip} now={now} />}
                </Link>
                {t.next ? <p className="hint">Goes on by itself, {listText(nextLoads(t).map((l) => `to ${tripEnds(names, l).to.name} at ${clock(l.departsAt)}`))}.</p>
                  : isWithoutDriver(t) && !t.trip ? <Link to={{ panel: 'trucks', truck: t.id }} className="plain">Choose a driver</Link>
                  : <Link to={{ panel: 'freight', from: city, vehicle: t.type }} className={t.trip || step ? 'plain' : 'action'}>{findText(offers, t.type, cityName(city))}</Link>}
              </li>
            );
          })}
        </ul>
      </section>
      {yard && !step && <YardCard yard={yard} now={now} />}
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
