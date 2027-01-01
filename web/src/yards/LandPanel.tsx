import { useState } from 'react';
import { getYardCatalogue, growYard, leaveYard, type Yard, type YardCatalogue } from '../api';
import { useCar } from '../car/useCar';
import { useCityName } from '../cities';
import { clock, duration, money, plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import type { Line } from '../lines/api';
import { LineLands, NewLineLand } from '../lines/LandPart';
import { ownLands } from '../lines/landWords';
import { leave } from '../navigation';
import type { Notes } from '../notebook';
import { Trouble } from '../panels/Trouble';
import { yardSizes } from '../yard/plan';
import { backNow, orReload } from './amounts';
import { Ask } from './Ask';
import { BooksPart } from './Books';
import { wayOf } from './sites';
import { sizeNames } from './words';
import { Built } from './YardCard';
import './yards.css';

interface Props {
  yards: Yard[];
  /** Of trains, planes and boats, with the land there. */
  lines?: readonly Line[];
  /** What the own vehicles have seen. Null until it is loaded. */
  notes: Notes | null;
  balance: number | null;
  /** Game hours for each real one. */
  speed: number;
  now: number;
}

/** All yards of the company: how large they are, how they grow, and land in other cities. */
export function LandPanel({ yards, lines = [], notes, balance, speed, now }: Props) {
  const { data: catalogue, error, reload } = useLoaded(() => getYardCatalogue(), 'catalogue');
  const lands = ownLands(lines);
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label="Your land">
      <header>
        <p>{plural(yards.length, 'yard')}{lands.length > 0 && ` and ${plural(lands.length, 'piece of land', 'pieces of land')}`}</p>
        <h2>Your land</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="plot-body">
        {error && !catalogue && <Trouble what="The prices for land" isOld={false} error={error} onRetry={reload} />}
        {catalogue && yards.map((yard) => <Land key={yard.id} {...{ yard, catalogue, balance, speed, now }} onReload={reload} />)}
        <LineLands lines={lines} {...{ balance, speed, now }} />
        <BooksPart yards={yards} lands={lands} billDays={catalogue?.billDays ?? 7} />
        {catalogue && <NewLand {...{ yards, notes, catalogue }} />}
        <NewLineLand lines={lines} balance={balance} />
      </div>
    </section>
  );
}

type PartProps = Pick<Props, 'balance' | 'speed' | 'now'> & { catalogue: YardCatalogue; /** Asks for the prices again. */ onReload: () => void };

function Land({ yard, catalogue, balance, speed, now, onReload }: PartProps & { yard: Yard }) {
  const city = useCityName()(yard.city);
  const { size, isHome, growsSince, growsUntil } = yard;
  const { plots, truckPlaces, grow } = catalogue.sizes[size];
  const next = yardSizes[yardSizes.indexOf(size) + 1];
  const more = next && catalogue.sizes[next];
  const isGrowing = growsUntil !== null && growsUntil > now;
  const back = backNow(yard.back, now);
  return (
    <section className="land">
      <h3><Link to={{ panel: 'home', ...(!isHome && { yard: yard.id }) }}>{city}</Link> <small>{sizeNames[size]}{isHome && ', your first yard'}</small></h3>
      <p>{plots} plots, {truckPlaces} places for trucks</p>
      {yard.site && <p className="land-place"><Link to={{ panel: 'map', yard: yard.id }} className="place-link" aria-label={`${yard.site.name}, show on the map`}><Icon name="map" />{yard.site.name}</Link><span>{wayOf(yard.site)}</span></p>}
      {isGrowing && more && (
        <div className="plot-ready">
          <span>Larger with {more.plots} plots</span><b>{clock(growsUntil)}</b><span className="when">in {duration(growsUntil - now)}</span>
          <Built site={{ startedAt: growsSince ?? now, endsAt: growsUntil }} now={now} />
        </div>
      )}
      <div className="land-ways">
        {!isGrowing && grow && more && (
          <Ask about={`grow-${yard.id}`} label={`Make it larger, ${money(grow.price)}`} title={`Make the yard in ${city} larger?`} submit={`Pay ${money(grow.price)}`} price={grow.price} balance={balance} action={(key) => orReload(growYard(yard.id, grow.price, key), onReload)}>
            <p>It gets {more.plots} plots and {more.truckPlaces} places for trucks. All buildings and all decoration stay, and everything works on.</p>
            <p>It takes {duration((grow.hours * 3_600_000) / speed)}. You cannot stop it, and the money does not come back.</p>
          </Ask>
        )}
        {yard.site && <Link to={{ panel: 'map', moves: yard.id }} className="plain">{yard.movePrice ? `Move it, ${money(yard.movePrice)}` : 'Move it for free'}</Link>}
        {yard.back && (
          <Ask about={`leave-${yard.id}`} label="Give it up" title={`Give up the yard in ${city}?`} submit={`Give it up for ${money(back)}`} back={back} isQuiet action={(key) => leaveYard(yard.id, key)}>
            <p>You get {money(back)} back for the land and its buildings. All buildings and all decoration there are gone for good.</p>
            <p>Vehicles that stand in {city} stay there.</p>
          </Ask>
        )}
      </div>
    </section>
  );
}

/** A yard in a city that somebody of the company knows. */
function NewLand({ yards, notes, catalogue }: Pick<Props, 'yards' | 'notes'> & { catalogue: YardCatalogue }) {
  const cityName = useCityName();
  const own = useCar();
  const been = own?.cities ?? [];
  const known = notes && [...new Set([...notes.keys(), ...been])].filter((city) => !yards.some((y) => y.city === city)).sort((a, b) => cityName(a).localeCompare(cityName(b)));
  const [chosen, setChosen] = useState<string | null>(null);
  const city = chosen && known?.includes(chosen) ? chosen : known?.[0];
  const { price } = catalogue.land;
  return (
    <section className="land">
      <h3>A yard in another city</h3>
      <p>A small yard with {catalogue.sizes.small.plots} plots costs {money(price)} everywhere. You can buy one where a vehicle of yours{own?.car ? ' or your own car' : ''} has been, and you choose its place on the map.</p>
      {known && !city && <p className="hint">Send a vehicle to another city first.</p>}
      {city && (
        <div className="land-ways">
          <label className="land-city"><span className="sr-only">City</span>
            <select value={city} onChange={(e) => setChosen(e.target.value)}>{known!.map((id) => <option key={id} value={id}>{cityName(id)}</option>)}</select>
          </label>
          <Link to={{ panel: 'map', landIn: city }} className="plain with-icon"><Icon name="map" />Choose a place</Link>
        </div>
      )}
    </section>
  );
}
