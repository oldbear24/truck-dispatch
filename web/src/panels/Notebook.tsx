import { Fragment, useState } from 'react';
import type { City, CityNotes, GreatRoad, Truck } from '../api';
import { Seen as SeenSights, SeenLink, useSights } from '../car/Seen';
import { CardsLink, Wall } from '../cards/Wall';
import { Thanked } from '../cb/Thanked';
import { useCityName } from '../cities';
import { Album, AlbumLink, useAlbum } from '../collections/Album';
import { Board, BoardLink } from '../collections/Board';
import { useGreatRoads } from '../collections/greatRoads';
import { past, perKm, plural } from '../format';
import { cargoName } from '../freight';
import { Prices, PricesLink } from '../fuel/Prices';
import type { Market } from '../hooks/useMarket';
import type { Notebook as Book } from '../hooks/useNotebook';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { type NoteSorting, type Notes, loadsSeen, longNote, sortNotes, trailerNotes } from '../notebook';
import { useRoadMap } from '../roads/roadMap';
import { Roads, RoadsLink } from '../roads/Roads';
import { SendTruck } from './Freight';
import { Split } from './Split';
import { Trouble } from './Trouble';

interface Props {
  notebook: Book;
  /** The city in the address. A large screen shows the first one until the player chooses. */
  chosen?: string;
  /** The fuel prices of all cities are open instead of a city. */
  isFuel: boolean;
  /** The postcards are open, or one of them. */
  isCards?: boolean;
  card?: string;
  /** How much of the roads the company has driven. */
  isRoads?: boolean;
  /** The badges of great roads, and the album of what one finds on the way. */
  isBadges?: boolean;
  isAlbum?: boolean;
  /** What the owner has seen with the small car. */
  isSeen?: boolean;
  greatRoads?: readonly GreatRoad[];
  isPhone: boolean;
  /** The server has a CB radio. */
  hasCb: boolean;
  cities: City[];
  market: Market;
  fleet: Truck[];
}

/** What the player's own vehicles have seen. Cities that nobody has visited are only counted. */
export function Notebook({ notebook: { notes, error, reload }, chosen, isFuel, isCards = false, card, isRoads = false, isBadges = false, isAlbum = false, isSeen = false, greatRoads = [], isPhone, hasCb, cities, market, fleet }: Props) {
  const cityName = useCityName();
  const roads = useRoadMap(fleet);
  const won = useGreatRoads(fleet);
  const album = useAlbum();
  const sights = useSights();
  const isPage = isFuel || isCards || isRoads || isBadges || isAlbum || isSeen;
  const [sorting, setSorting] = useState<NoteSorting>('lastVisit');
  const left = notes ? cities.filter((c) => !notes.has(c.id)).length : 0;
  const sorted = notes ? sortNotes(notes.values(), sorting, cityName) : [];
  const shown = isPage ? undefined : chosen !== undefined ? notes?.get(chosen) : isPhone ? undefined : sorted[0];
  const list = (
    <>
      <CardsLink isOpen={isCards} />
      <RoadsLink isOpen={isRoads} roads={roads} />
      <BoardLink isOpen={isBadges} roads={greatRoads} won={won} />
      <AlbumLink isOpen={isAlbum} album={album} />
      <SeenLink isOpen={isSeen} sights={sights} />
      <PricesLink isOpen={isFuel} />
      {hasCb && <Thanked />}
      {error && <Trouble what="The notebook" isOld={notes !== null} error={error} onRetry={reload} />}
      {!notes && !error && <p className="hint" role="status">Opening the notebook…</p>}
      {notes && (
        <div className="filters">
          <p>{left > 0 ? `${plural(left, 'city', 'cities')} left to discover` : 'You have visited every city'}</p>
          {notes.size > 1 && (
            <label>
              Sort by{' '}
              <select value={sorting} onChange={(e) => setSorting(e.target.value as NoteSorting)}>
                <option value="lastVisit">last visit</option>
                <option value="averagePay">average pay</option>
                <option value="name">name</option>
              </select>
            </label>
          )}
        </div>
      )}
      {notes?.size === 0 && <p className="hint">Your notebook is empty. When a truck or a van arrives in another city, it writes down which truck loads it finds there. Earlier trips are not in it.</p>}
      {sorted.length > 0 && (
        <>
          <p className="hint">These are the truck loads that you found on arrival. By now it can be different. Van loads are alike in every city.</p>
          <ul className="notebook">
            {sorted.map((n) => (
              <li key={n.city}>
                <Link to={{ panel: 'notebook', city: n.city }} data-choice={`city-${n.city}`} aria-current={n === shown || undefined}>
                  <span className="place"><b>{cityName(n.city)}</b> {n.averagePay !== null && <b><small>about</small> {perKm(n.averagePay)}</b>}</span>
                  <span><span>{plural(n.visits, 'visit')}, {loadsSeen(n)}</span> {n.bestPay !== null && <small>best {perKm(n.bestPay)}</small>}</span>
                  <span><small>{n.topCargo !== null && `Most often ${cargoName(n.topCargo).toLowerCase()}`}</small> <small>Last visit: {past(n.lastVisitAt)}</small></span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
  return (
    <Split id="notebook" list={list} about={isSeen ? 'Seen with your car' : isBadges ? 'Great roads' : isAlbum ? 'Album of the road' : isCards ? 'Postcards' : isRoads ? 'Your roads' : isFuel ? 'Fuel prices' : shown ? cityName(shown.city) : 'City'} isChosen={isPage || chosen !== undefined} back={isPage ? 'Notebook' : 'All cities'}>
      {isSeen ? <SeenSights sights={sights} /> : isBadges ? <Board roads={greatRoads} won={won} fleet={fleet} /> : isAlbum ? <Album album={album} /> : isCards ? <Wall card={card} /> : isRoads ? <Roads roads={roads} fleet={fleet} /> : isFuel ? <Prices fleet={fleet} /> : shown ? <Page note={shown} market={market} fleet={fleet} /> : chosen !== undefined && notes && (
        <div className="scroll"><h2>{cityName(chosen)}</h2><Seen city={chosen} notes={notes} /></div>
      )}
    </Split>
  );
}

/** Everything about one city, and what the player can do with it. */
function Page({ note: n, market, fleet }: { note: CityNotes } & Pick<Props, 'market' | 'fleet'>) {
  const cityName = useCityName();
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <div className="sign">
          <h2>{cityName(n.city)}</h2>
          <p className="detail">{plural(n.visits, 'visit')}, the last one: {past(n.lastVisitAt)}</p>
        </div>
      </div>
      <div className="plan-facts">
        <h3>Truck loads that you found there</h3>
        <dl className="load">
          <dt>Loads</dt><dd>{loadsSeen(n)}</dd>
          {n.averagePay !== null && <><dt>Average pay</dt><dd>about {perKm(n.averagePay)}</dd></>}
          {n.bestPay !== null && <><dt>Best pay</dt><dd>{perKm(n.bestPay)}</dd></>}
          {n.topCargo !== null && <><dt>Most often</dt><dd>{cargoName(n.topCargo)}</dd></>}
        </dl>
        {trailerNotes(n).length > 0 && (
          <>
            <h3>Loads for special trailers</h3>
            <p className="hint">They are not in the numbers above.</p>
            <dl className="load">{trailerNotes(n).map((t) => <Fragment key={t.kind}><dt>{t.name}</dt><dd>{t.text}</dd></Fragment>)}</dl>
          </>
        )}
      </div>
      <div className="plan-side">
        <h3>And now?</h3>
        {market.visible.has(n.city) ? (
          <>
            <p>One of your vehicles is there or on its way, so you can see the freight.</p>
            <Link to={{ panel: 'freight', from: n.city }} className="plain">Show the freight in {cityName(n.city)}</Link>
          </>
        ) : <SendTruck city={n.city} fleet={fleet} />}
        <Link to={{ panel: 'map', city: n.city }} className="quiet">Show {cityName(n.city)} on the map</Link>
      </div>
    </div>
  );
}

/** The notes about one city, where the player decides whether to go there. */
export function Seen({ city, notes }: { city: string; notes: Notes }) {
  const name = useCityName()(city);
  const n = notes.get(city);
  return (
    <section className="seen" aria-label={`${name} in your notebook`}>
      <Icon name="notebook" />
      {n ? (
        <>
          <h3>Truck loads that you found in {name}</h3>
          <p>{longNote(n)}</p>
          <p className="more">
            Last visit: {past(n.lastVisitAt)}.{n.bestPay !== null && n.topCargo !== null && ` Best pay ${perKm(n.bestPay)}, most often ${cargoName(n.topCargo).toLowerCase()}.`}
          </p>
        </>
      ) : (
        <>
          <h3>Never visited</h3>
          <p className="more">Your notebook has nothing about {name} yet.</p>
        </>
      )}
    </section>
  );
}
