import { type ReactNode, useState } from 'react';
import { getYardCatalogue, growYard, leaveYard, type Yard, type YardCatalogue } from '../api';
import { useCityName } from '../cities';
import { clock, duration, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import type { Notes } from '../notebook';
import { Trouble } from '../panels/Trouble';
import { missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { yardSizes } from '../yard/plan';
import { BooksPart } from './Books';
import { wayOf } from './sites';
import { sizeNames, worthOf } from './words';
import { Built } from './YardCard';
import './yards.css';

interface Props {
  yards: Yard[];
  /** What the own vehicles have seen. Null until it is loaded. */
  notes: Notes | null;
  balance: number | null;
  /** Game hours for each real one. */
  speed: number;
  now: number;
}

/** All yards of the company: how large they are, how they grow, and land in other cities. */
export function LandPanel({ yards, notes, balance, speed, now }: Props) {
  const { data: catalogue, error, reload } = useLoaded(getYardCatalogue, 'catalogue');
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label="Your land">
      <header>
        <p>{plural(yards.length, 'yard')}</p>
        <h2>Your land</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="plot-body">
        {error && !catalogue && <Trouble what="The prices for land" isOld={false} error={error} onRetry={reload} />}
        {catalogue && yards.map((yard) => <Land key={yard.id} {...{ yard, catalogue, balance, speed, now }} />)}
        <BooksPart yards={yards} billDays={catalogue?.billDays ?? 7} />
        {catalogue && <NewLand {...{ yards, notes, catalogue }} />}
      </div>
    </section>
  );
}

type PartProps = Pick<Props, 'balance' | 'speed' | 'now'> & { catalogue: YardCatalogue };

function Land({ yard, catalogue, balance, speed, now }: PartProps & { yard: Yard }) {
  const city = useCityName()(yard.city);
  const { size, isHome, growsSince, growsUntil } = yard;
  const { plots, truckPlaces, grow } = catalogue.sizes[size];
  const next = yardSizes[yardSizes.indexOf(size) + 1];
  const more = next && catalogue.sizes[next];
  const isGrowing = growsUntil !== null && growsUntil > now;
  const worth = Math.round((worthOf(yard, catalogue) * catalogue.land.percentBack) / 100);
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
          <Ask about={`grow-${yard.id}`} label={`Make it larger, ${money(grow.price)}`} title={`Make the yard in ${city} larger?`} submit={`Pay ${money(grow.price)}`} price={grow.price} balance={balance} action={(key) => growYard(yard.id, key)}>
            <p>It gets {more.plots} plots and {more.truckPlaces} places for trucks. All buildings and all decoration stay, and everything works on.</p>
            <p>It takes {duration((grow.hours * 3_600_000) / speed)}. You cannot stop it, and the money does not come back.</p>
          </Ask>
        )}
        {yard.site && <Link to={{ panel: 'map', moves: yard.id }} className="plain">{yard.movePrice ? `Move it, ${money(yard.movePrice)}` : 'Move it for free'}</Link>}
        {!isHome && (
          <Ask about={`leave-${yard.id}`} label="Give it up" title={`Give up the yard in ${city}?`} submit={`Give it up for ${money(worth)}`} isQuiet action={(key) => leaveYard(yard.id, key)}>
            <p>You get {money(worth)}, which is {catalogue.land.percentBack}% of what you paid for the land and its buildings. All buildings and all decoration there are gone for good.</p>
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
  const known = notes && [...notes.keys()].filter((city) => !yards.some((y) => y.city === city)).sort((a, b) => cityName(a).localeCompare(cityName(b)));
  const [chosen, setChosen] = useState<string | null>(null);
  const city = chosen && known?.includes(chosen) ? chosen : known?.[0];
  const { price } = catalogue.land;
  return (
    <section className="land">
      <h3>A yard in another city</h3>
      <p>A small yard with {catalogue.sizes.small.plots} plots costs {money(price)} everywhere. You can buy one where a vehicle of yours has been, and you choose its place on the map.</p>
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

interface AskProps {
  about: string;
  /** What is decided, if there is more than one way. */
  decision?: unknown;
  label: string;
  title: string;
  submit: string;
  price?: number;
  balance?: number | null;
  isQuiet?: boolean;
  /** The one thing to do here. */
  isMain?: boolean;
  action: (key: string) => Promise<unknown>;
  children: ReactNode;
}

/** A button that first says what happens. */
export function Ask({ about, decision = about, label, title, submit, price = 0, balance = null, isQuiet, isMain, action, children }: AskProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(about);
  const lacks = price > 0 ? missing(price, balance) : 0;
  const go = async () => {
    if (await run(decision, action) !== undefined) setIsOpen(false);
  };
  return (
    <>
      <button type="button" className={isMain ? 'action' : isQuiet ? 'quiet' : 'plain'} onClick={() => setIsOpen(true)}>{label}</button>
      {isOpen && (
        <Confirm title={title} submit={submit} isBusy={isBusy} failure={failure} canSubmit={lacks === 0} onSubmit={go} onClose={() => { setIsOpen(false); clear(); }}>
          {children}
          {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        </Confirm>
      )}
    </>
  );
}
