import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { isCalm } from '../motion';
import { build, getDealer, getYardCatalogue, type Plot, stopBuilding, tearDown, type Truck, type Yard, type YardCatalogue } from '../api';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import type { Service } from '../service/service';
import { MuseumStation } from '../museum/Museum';
import { ServiceStation } from '../service/ServiceStation';
import { about, dueNow, realTime } from '../shop/words';
import { type BuildingKind, type BuildingLevel, buildingNames, type PlotView } from '../yard/plots';
import { Asleep } from './Books';
import { backNow, orReload, stopText, useSeenAmount } from './amounts';
import { Ask, Changed } from './Ask';
import { Station } from './Station';
import { Built } from './YardCard';
import { factsOf, type Offer, offersFor, paysBackText, purposes, siteText } from './words';
import './yards.css';

interface Props {
  yard: Yard;
  plot: Plot;
  balance: number | null;
  /** Game hours for each real one. */
  speed: number;
  now: number;
  /** The picture shows this building on the plot before it is there. */
  onPreview: (view: PlotView | null) => void;
  service: Service;
  /** Vehicles of all companies. */
  everybody: Truck[];
  companyId: number;
}

/** One plot: what stands there, what happens there, and what can be built. */
export function PlotPanel({ yard, plot, balance, speed, now, onPreview, service, everybody, companyId }: Props) {
  const { data: catalogue, error, reload } = useLoaded(() => getYardCatalogue(yard.id), yard.id);
  const state = plot.site ? 'site' : plot.kind ? 'building' : 'free';
  /** A player with only one truck should hear of a second one before the money is gone. */
  const trucks = trucksOf(everybody, companyId);
  const first = !plot.kind && catalogue && (trucks === 1 ? <SecondTruck catalogue={catalogue} balance={balance} /> : <NextTruck catalogue={catalogue} />);
  /** It works on while its next level is built. */
  const works = plot.level > 0 && !yard.isAsleep;
  /** Changes when one of the own vehicles can go into the museum, or cannot any more. */
  const moves = everybody.filter((t) => t.companyId === companyId).map((t) => `${t.id} ${t.cityId} ${t.isShown} ${t.next?.freightId}`).join();
  const station = works && (plot.kind === 'workshop' ? <ServiceStation yard={yard.id} {...{ service, everybody, companyId, speed, now, balance }} />
    : plot.kind === 'museum' && <MuseumStation yard={yard.id} trigger={`${plot.level} ${moves}`} />);
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label={`Plot ${plot.plot}`}>
      <header>
        <p>Plot {plot.plot}</p>
        <h2>{plot.kind ? buildingNames[plot.kind] : 'What do you want to build?'}</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home', ...(!yard.isHome && { yard: yard.id }) })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      {error && !catalogue && <Trouble what="The list of buildings" isOld={false} error={error} onRetry={reload} />}
      {catalogue && (state === 'site'
        ? <Site key={plot.plot} yard={yard} plot={plot} catalogue={catalogue} now={now} speed={speed} station={station} />
        : <Choice station={station} first={first} onReload={reload} key={`${plot.plot} ${plot.kind} ${plot.level}`} {...{ yard, plot, catalogue, balance, speed, now, onPreview }} />)}
    </section>
  );
}

/** On a phone, what is chosen moves to the top, so that one sees what is below it. */
const show = (label: HTMLElement) => requestAnimationFrame(() => label.scrollIntoView({ block: matchMedia('(max-width: 45rem)').matches ? 'start' : 'nearest', behavior: isCalm() ? 'auto' : 'smooth' }));

const levelText = (level: number) => `Level ${level}`;

/** What can be built here. The chosen one already stands in the picture. */
function Choice({ yard, plot, catalogue, balance, speed, now, onPreview, station, first, onReload }: Omit<Props, 'service' | 'everybody' | 'companyId'> & { catalogue: YardCatalogue; station: ReactNode; first: ReactNode; /** Asks for the prices again. */ onReload: () => void }) {
  const offers = offersFor(plot, yard.plots, yard.size, catalogue, balance);
  const [kind, setKind] = useState<BuildingKind | null>(plot.kind);
  const chosen = offers.find((o) => o.kind === kind);
  /** The player can also look at the levels that come later. */
  const [shown, setShown] = useState<BuildingLevel | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`build-${yard.id}-${plot.plot}`);
  useEffect(() => {
    onPreview(kind && (shown || !plot.kind) ? { kind, level: shown ?? 1, site: null } : null);
  }, [kind, shown, plot.kind, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);
  const choose = (next: BuildingKind) => {
    setKind(next);
    setShown(null);
    clear();
  };
  const { old, accept } = useSeenAmount(`${chosen?.kind} ${chosen?.level}`, chosen?.terms.price ?? 0);
  const start = ({ kind, level, terms: { price } }: Offer) => {
    if (old === null) return run({ kind, level, price }, (key) => orReload(build(yard.id, plot.plot, kind, price, key), onReload));
    clear();
    accept();
  };
  const time = (hours: number) => duration((hours * 3_600_000) / speed);
  const terms = kind && catalogue.buildings[kind];
  const current = (shown ?? (plot.level || 1)) as BuildingLevel;
  /** What it does today, to see what another level changes. */
  const today = kind && terms && plot.level > 0 && current > plot.level ? factsOf(kind, plot.level as BuildingLevel, terms[plot.level - 1]!, catalogue.billDays) : null;
  const details = kind && terms && (
    <div className="plot-levels">
      <Look levels={terms.map((_, i) => (i + 1) as BuildingLevel)} now={plot.level} shown={current} onShow={(level) => setShown(level === plot.level ? null : level)} />
      <Facts lines={factsOf(kind, current, terms[current - 1]!, catalogue.billDays)} today={today} costs={terms[current - 1]!.costs} billDays={catalogue.billDays} speed={speed} />
      {current > plot.level + 1 && <p className="hint">{current > catalogue.sizes[yard.size].allows[kind].level ? `Level ${current} needs a larger yard.` : `Level ${current} comes later. It begins with level ${plot.level + 1}.`}</p>}
    </div>
  );
  return (
    <>
      <div className="plot-body">
        {plot.kind ? <>{station}<Now plot={plot} catalogue={catalogue} />{yard.isAsleep && <Asleep />}{plot.kind === 'fuel' && yard.fuel && <Station yard={yard} fuel={yard.fuel} now={now} />}{details}<Away yard={yard} plot={plot} now={now} /></> : (
          <>
          {first}
          <fieldset className="plot-kinds">
            <legend className="sr-only">Building</legend>
            {offers.map((o) => (
              <Fragment key={o.kind}>
                <label className={o.why ? 'is-off' : undefined}>
                  <input type="radio" name="building" checked={o.kind === kind} onChange={(e) => { choose(o.kind); show(e.currentTarget.parentElement!); }} />
                  <Icon name={o.kind} />
                  <b>{buildingNames[o.kind]}</b>
                  <span className="when">{money(o.terms.price)}</span>
                  <span className="purpose">{purposes[o.kind]}</span>
                </label>
                {o.kind === kind && details}
              </Fragment>
            ))}
          </fieldset>
          </>
        )}
      </div>
      {chosen && (chosen.needsLand && plot.kind ? <footer><p className="hint">Level {chosen.level} needs a larger yard.</p></footer> : (
        <footer className={station && !shown ? 'is-aside' : undefined}>
          {old === null ? <Failed failure={failure} /> : <Changed old={old} now={chosen.terms.price} />}
          {chosen.why && <p className="notice is-calm">{chosen.why}</p>}
          <p className="plot-deal"><span>{levelText(chosen.level)} is ready after</span> <b>{time(chosen.terms.hours)}</b></p>
          {chosen.terms.paysBackDays != null && <p className="plot-deal"><span>Pays for itself after</span> <b>{paysBackText(chosen.terms.paysBackDays, speed)}</b></p>}
          <button type="button" className="action" aria-disabled={isBusy || chosen.why !== null} onClick={() => { if (!chosen.why) start(chosen); }}>
            {isBusy ? 'One moment…' : old !== null ? 'I have seen it' : `${plot.kind ? `Build level ${chosen.level}` : `Build the ${buildingNames[chosen.kind].toLowerCase()}`} for ${money(chosen.terms.price)}`}
          </button>
        </footer>
      ))}
    </>
  );
}

/** Vans do not count: they earn much less. */
export const trucksOf = (everybody: readonly Truck[], companyId: number) => everybody.filter((t) => t.companyId === companyId && t.type === 'truck').length;

/** The money of the first days is enough for a building, but not for a truck, and a truck brings much more. */
function SecondTruck({ catalogue: { nextTruck, billDays }, balance }: { catalogue: YardCatalogue; balance: number | null }) {
  const { data } = useLoaded(getDealer, 'dealer', true);
  const prices = data?.models.flatMap((m) => (m.type === 'truck' && m.lease ? dueNow(m, 'lease') : [])) ?? [];
  return <SecondTruckText price={nextTruck?.price ?? (prices.length ? Math.min(...prices) : null)} brings={nextTruck?.brings ?? null} billDays={billDays} balance={balance} />;
}

interface SecondProps { /** To lease the cheapest one, or null when nobody knows. */ price: number | null; /** In so many game days. Null in the first days, when there is too little to say. */ brings: number | null; billDays: number; balance: number | null }
export function SecondTruckText({ price, brings, billDays, balance }: SecondProps) {
  const missing = price === null ? 0 : price - (balance ?? 0);
  return (
    <p className="notice is-calm next-truck">Get a second truck first. {brings ? `It brings you about ${money(brings)} every ${billDays} game days, which is much more than a building.` : 'It brings much more than a building.'}{price !== null && ` You can lease one with ${money(price)}${missing > 0 ? `, so you need ${money(Math.ceil(missing / 100) * 100)} more` : ''}.`} <Link to={{ panel: 'trucks', isDealer: true }}>Look at the trucks</Link></p>
  );
}

/** For a player who thinks about a building: one more truck is a way to use the money, too. */
export function NextTruck({ catalogue: { nextTruck, billDays } }: { catalogue: Pick<YardCatalogue, 'nextTruck' | 'billDays'> }) {
  if (!nextTruck || nextTruck.brings <= 0) return null;
  return <p className="hint next-truck">One more truck brings you about {money(nextTruck.brings)} every {billDays} game days. <Link to={{ panel: 'trucks', isDealer: true }}>Lease one from {money(nextTruck.price)}</Link></p>;
}

/** The way to get rid of a building. */
function Away({ yard, plot, now }: { yard: Yard; plot: Plot; now: number }) {
  if (!plot.back) return null;
  const back = backNow(plot.back, now);
  const name = buildingNames[plot.kind!].toLowerCase();
  return (
    <Ask about={`tear-down-${yard.id}-${plot.plot}`} label="Tear it down" title={`Tear the ${name} down?`} submit={`Tear it down for ${money(back)}`} back={back} isQuiet action={(key) => tearDown(yard.id, plot.plot, key)}>
      <p>You get {money(back)} back. The plot is free again at once.</p>
      {plot.kind === 'fuel' && <p>The fuel in its tank is gone. You have not paid for it.</p>}
    </Ask>
  );
}

function Now({ plot, catalogue }: { plot: Plot; catalogue: YardCatalogue }) {
  const isHighest = plot.level === catalogue.buildings[plot.kind!].length;
  return <p>{purposes[plot.kind!]}{isHighest && ' It cannot get any better.'}</p>;
}

/** Switches the picture between the levels. */
function Look({ levels, now, shown, onShow }: { levels: BuildingLevel[]; now: number; shown: BuildingLevel; onShow: (level: BuildingLevel) => void }) {
  return (
    <div className="plot-look" role="group" aria-label="Look at a level">
      {levels.map((level) => (
        <button key={level} type="button" aria-pressed={level === shown} onClick={() => onShow(level)}>{levelText(level)}{level === now && <small> now</small>}</button>
      ))}
    </div>
  );
}

/** What a level does. `today` holds the same lines of the level that stands there, and what is not among them gets better. */
function Facts({ lines, today = null, costs, billDays, speed }: { lines: string[]; today?: string[] | null; costs: number; billDays: number; /** Game hours for each real one. */ speed: number }): ReactNode {
  return (
    <ul className="plot-facts">
      {lines.map((line) => <li key={line} className={today && !today.includes(line) ? 'is-better' : undefined}>{line}{today && !today.includes(line) && <span className="better">Better</span>}</li>)}
      <li className="is-cost">Costs {money(costs)} every {billDays} game days, which are {about(realTime(billDays, speed))}</li>
    </ul>
  );
}

/** A building site: how far it is, when it is finished, and the way back. */
function Site({ yard, plot, catalogue, now, speed, station }: { yard: Yard; plot: Plot; catalogue: YardCatalogue; now: number; speed: number; station: ReactNode }) {
  const site = plot.site!;
  const back = backNow(site.back, now);
  return (
    <div className="plot-body">
      {station}
      <p>{siteText(plot, now)}</p>
      <div className="plot-ready">
        <span>Level {site.level} is ready</span><b>{clock(site.endsAt)}</b><span className="when">in {duration(site.endsAt - now)}</span>
        <Built site={site} now={now} />
      </div>
      <Facts lines={factsOf(plot.kind!, site.level, catalogue.buildings[plot.kind!][site.level - 1]!, catalogue.billDays)} costs={catalogue.buildings[plot.kind!][site.level - 1]!.costs} billDays={catalogue.billDays} speed={speed} />
      <p className="hint">{stopText(site.back, now, money, clock)}</p>
      <Ask about={`stop-${yard.id}-${plot.plot}`} decision={{ level: site.level }} label="Stop building" title="Stop building?" submit={`Stop for ${money(back)}`} back={back} action={(key) => stopBuilding(yard.id, plot.plot, key)}>
        <p>You get {money(back)} back. {plot.level ? `The building stays at level ${plot.level}.` : 'The plot is free again.'}</p>
      </Ask>
    </div>
  );
}
