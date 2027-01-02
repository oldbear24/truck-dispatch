import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { isCalm } from '../motion';
import { getDealer, type Plot, type Truck, type Yard, type YardCatalogue } from '../api';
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
import type { BuildingLevel, PlotView } from '../yard/plots';
import { Asleep } from './Books';
import { backNow, orReload, stopText, useSeenAmount } from './amounts';
import { Ask, Changed } from './Ask';
import { Station } from './Station';
import { Built } from './YardCard';
import { type Ground, type GroundPlot, type GroundTerms, yardGround } from './ground';
import { type Offer, offersFor, paysBackText, siteText } from './words';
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
  /** A player with only one truck should hear of a second one before the money is gone. */
  const trucks = trucksOf(everybody, companyId);
  /** It works on while its next level is built. */
  const works = plot.level > 0 && !yard.isAsleep;
  /** Changes when one of the own vehicles can go into the museum, or cannot any more. */
  const moves = everybody.filter((t) => t.companyId === companyId).map((t) => `${t.id} ${t.cityId} ${t.isShown} ${t.next?.freightId}`).join();
  const station = works && (plot.kind === 'workshop' ? <ServiceStation yard={yard.id} {...{ service, everybody, companyId, speed, now, balance }} />
    : plot.kind === 'museum' && <MuseumStation yard={yard.id} trigger={`${plot.level} ${moves}`} />);
  return (
    <GroundPanel ground={yardGround(yard)} plot={plot} title={`Plot ${plot.plot}`} {...{ balance, speed, now, station }} onPreview={onPreview as PreviewOf}
      first={(catalogue) => !plot.kind && (trucks === 1 ? <SecondTruck catalogue={catalogue} balance={balance} /> : <NextTruck catalogue={catalogue} />)}
      tank={plot.kind === 'fuel' && yard.fuel && <Station yard={yard} fuel={yard.fuel} now={now} />} />
  );
}

type PreviewOf = (view: { kind: string; level: BuildingLevel; site: null } | null) => void;
interface GroundProps<T extends GroundTerms> {
  ground: Ground<T>;
  plot: GroundPlot;
  /** Where it is, such as "Plot 2". */
  title: string;
  balance: number | null;
  speed: number;
  now: number;
  /** The picture shows this building on the plot before it is there. */
  onPreview: PreviewOf;
  /** What one can do in this building, above everything else. */
  station?: ReactNode;
  /** An order for its tank. */
  tank?: ReactNode;
  /** Something that matters more than the first building. */
  first?: (catalogue: T) => ReactNode;
}

/** The same for a yard and for the land of a line. */
export function GroundPanel<T extends GroundTerms>({ ground, plot, title, first, station, ...more }: GroundProps<T>) {
  const { data: catalogue, error, reload } = useLoaded(ground.terms, ground.key);
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label={title}>
      <header>
        <p>{title}</p>
        <h2>{plot.kind ? ground.name(plot.kind) : 'What do you want to build?'}</h2>
        <button type="button" className="quiet" onClick={() => leave(ground.home)}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      {error && !catalogue && <Trouble what="The list of buildings" isOld={false} error={error} onRetry={reload} />}
      {catalogue && (plot.site
        ? <Site key={plot.plot} ground={ground} plot={plot} catalogue={catalogue} now={more.now} speed={more.speed} station={station} />
        : <Choice station={station} first={first?.(catalogue)} onReload={reload} key={`${plot.plot} ${plot.kind} ${plot.level}`} {...{ ground, plot, catalogue }} {...more} />)}
    </section>
  );
}

/** On a phone, what is chosen moves to the top, so that one sees what is below it. */
const show = (label: HTMLElement) => requestAnimationFrame(() => label.scrollIntoView({ block: matchMedia('(max-width: 45rem)').matches ? 'start' : 'nearest', behavior: isCalm() ? 'auto' : 'smooth' }));

const levelText = (level: number) => `Level ${level}`;

/** What can be built here. The chosen one already stands in the picture. */
interface ChoiceProps extends Omit<GroundProps<GroundTerms>, 'title' | 'first'> { catalogue: GroundTerms; first: ReactNode; /** Asks for the prices again. */ onReload: () => void }
function Choice({ ground, plot, catalogue, balance, speed, now, onPreview, station, tank, first, onReload }: ChoiceProps) {
  const { name, facts } = ground;
  const offers = offersFor(plot, ground.plots, ground.size, catalogue, balance, ground.kinds(plot), ground);
  // At the front of a land, only one kind can stand, so nobody has to choose it.
  const [kind, setKind] = useState<string | null>(plot.kind ?? (offers.length === 1 ? offers[0]!.kind : null));
  const chosen = offers.find((o) => o.kind === kind);
  /** The player can also look at the levels that come later. */
  const [shown, setShown] = useState<BuildingLevel | null>(null);
  const { run, isBusy, failure, clear } = useDecision(`build-${ground.key}-${plot.plot}`);
  useEffect(() => {
    onPreview(kind && (shown || !plot.kind) ? { kind, level: shown ?? 1, site: null } : null);
  }, [kind, shown, plot.kind, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);
  const choose = (next: string) => {
    setKind(next);
    setShown(null);
    clear();
  };
  const { old, accept } = useSeenAmount(`${chosen?.kind} ${chosen?.level}`, chosen?.terms.price ?? 0);
  const start = ({ kind, level, terms: { price } }: Offer<string>) => {
    if (old === null) return run({ kind, level, price }, (key) => orReload(ground.build(plot, kind, price, key), onReload));
    clear();
    accept();
  };
  const time = (hours: number) => duration((hours * 3_600_000) / speed);
  const terms = kind && catalogue.buildings[kind];
  const current = (shown ?? (plot.level || 1)) as BuildingLevel;
  /** What it does today, to see what another level changes. */
  const today = kind && terms && plot.level > 0 && current > plot.level ? facts(kind, plot.level as BuildingLevel, terms[plot.level - 1]!, catalogue.billDays) : null;
  const details = kind && terms && (
    <div className="plot-levels">
      <Look levels={terms.map((_, i) => (i + 1) as BuildingLevel)} now={plot.level} shown={current} onShow={(level) => setShown(level === plot.level ? null : level)} />
      <Facts lines={facts(kind, current, terms[current - 1]!, catalogue.billDays)} today={today} costs={terms[current - 1]!.costs} billDays={catalogue.billDays} speed={speed} />
      {current > plot.level + 1 && <p className="hint">{current > catalogue.sizes[ground.size].allows[kind]!.level ? `Level ${current} needs ${ground.larger}.` : `Level ${current} comes later. It begins with level ${plot.level + 1}.`}</p>}
    </div>
  );
  return (
    <>
      <div className="plot-body">
        {plot.kind ? <>{station}<Now ground={ground} plot={plot} catalogue={catalogue} />{ground.isAsleep && <Asleep />}{tank}{details}<Away ground={ground} plot={plot} now={now} /></> : (
          <>
          {first}
          <fieldset className="plot-kinds">
            <legend className="sr-only">Building</legend>
            {offers.map((o) => (
              <Fragment key={o.kind}>
                <label className={o.why ? 'is-off' : undefined}>
                  <input type="radio" name="building" checked={o.kind === kind} onChange={(e) => { choose(o.kind); show(e.currentTarget.parentElement!); }} />
                  <Icon name={ground.icon(o.kind)} />
                  <b>{name(o.kind)}</b>
                  <span className="when">{money(o.terms.price)}</span>
                  <span className="purpose">{ground.purpose(o.kind)}</span>
                </label>
                {o.kind === kind && details}
              </Fragment>
            ))}
          </fieldset>
          </>
        )}
      </div>
      {chosen && (chosen.needsLand && plot.kind ? <footer><p className="hint">Level {chosen.level} needs {ground.larger}.</p></footer> : (
        <footer className={station && !shown ? 'is-aside' : undefined}>
          {old === null ? <Failed failure={failure} /> : <Changed old={old} now={chosen.terms.price} />}
          {chosen.why && <p className="notice is-calm">{chosen.why}</p>}
          <p className="plot-deal"><span>{levelText(chosen.level)} is ready after</span> <b>{time(chosen.terms.hours)}</b></p>
          {chosen.terms.paysBackDays != null && <p className="plot-deal"><span>Pays for itself after</span> <b>{paysBackText(chosen.terms.paysBackDays, speed)}</b></p>}
          <button type="button" className="action" aria-disabled={isBusy || chosen.why !== null} onClick={() => { if (!chosen.why) start(chosen); }}>
            {isBusy ? 'One moment…' : old !== null ? 'I have seen it' : `${plot.kind ? `Build level ${chosen.level}` : `Build the ${name(chosen.kind).toLowerCase()}`} for ${money(chosen.terms.price)}`}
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
function Away({ ground, plot, now }: { ground: Ground; plot: GroundPlot; now: number }) {
  if (!plot.back) return null;
  const back = backNow(plot.back, now);
  const name = ground.name(plot.kind!).toLowerCase();
  const lost = ground.lost(plot.kind!);
  return (
    <Ask about={`tear-down-${ground.key}-${plot.plot}`} label="Tear it down" title={`Tear the ${name} down?`} submit={`Tear it down for ${money(back)}`} back={back} isQuiet action={(key) => ground.tearDown(plot, key)}>
      <p>You get {money(back)} back. The plot is free again at once.</p>
      {lost && <p>{lost}</p>}
    </Ask>
  );
}

function Now({ ground, plot, catalogue }: { ground: Ground; plot: GroundPlot; catalogue: GroundTerms }) {
  const isHighest = plot.level === catalogue.buildings[plot.kind!]?.length;
  return <p>{ground.purpose(plot.kind!)}{isHighest && ' It cannot get any better.'}</p>;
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
function Site({ ground, plot, catalogue, now, speed, station }: { ground: Ground; plot: GroundPlot; catalogue: GroundTerms; now: number; speed: number; station: ReactNode }) {
  const site = plot.site!;
  const back = backNow(site.back, now);
  const terms = catalogue.buildings[plot.kind!]?.[site.level - 1];
  return (
    <div className="plot-body">
      {station}
      <p>{siteText(plot, now)}</p>
      <div className="plot-ready">
        <span>Level {site.level} is ready</span><b>{clock(site.endsAt)}</b><span className="when">in {duration(site.endsAt - now)}</span>
        <Built site={site} now={now} />
      </div>
      {terms && <Facts lines={ground.facts(plot.kind!, site.level, terms, catalogue.billDays)} costs={terms.costs} billDays={catalogue.billDays} speed={speed} />}
      <p className="hint">{stopText(site.back, now, money, clock)}</p>
      <Ask about={`stop-${ground.key}-${plot.plot}`} decision={{ level: site.level }} label="Stop building" title="Stop building?" submit={`Stop for ${money(back)}`} back={back} action={(key) => ground.stop(plot, key)}>
        <p>You get {money(back)} back. {plot.level ? `The building stays at level ${plot.level}.` : 'The plot is free again.'}</p>
      </Ask>
    </div>
  );
}
