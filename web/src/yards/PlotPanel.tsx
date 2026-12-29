import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { isCalm } from '../motion';
import { build, getYardCatalogue, type Plot, stopBuilding, type Yard, type YardCatalogue } from '../api';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { Confirm } from '../shop/Confirm';
import { type BuildingKind, type BuildingLevel, buildingNames, type PlotView } from '../yard/plots';
import { Built } from './YardCard';
import { factsOf, type Offer, offersFor, purposes, siteText } from './words';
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
}

/** One plot: what stands there, what happens there, and what can be built. */
export function PlotPanel({ yard, plot, balance, speed, now, onPreview }: Props) {
  const { data: catalogue, error, reload } = useLoaded(getYardCatalogue, 'catalogue');
  const state = plot.site ? 'site' : plot.kind ? 'building' : 'free';
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label={`Plot ${plot.plot}`}>
      <header>
        <p>Plot {plot.plot}</p>
        <h2>{plot.kind ? buildingNames[plot.kind] : 'What do you want to build?'}</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home' })}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      {error && !catalogue && <Trouble what="The list of buildings" isOld={false} error={error} onRetry={reload} />}
      {catalogue && (state === 'site'
        ? <Site key={plot.plot} yard={yard} plot={plot} catalogue={catalogue} now={now} />
        : <Choice key={`${plot.plot} ${plot.kind} ${plot.level}`} {...{ yard, plot, catalogue, balance, speed, onPreview }} />)}
    </section>
  );
}

/** On a phone, what is chosen moves to the top, so that one sees what is below it. */
const show = (label: HTMLElement) => requestAnimationFrame(() => label.scrollIntoView({ block: matchMedia('(max-width: 45rem)').matches ? 'start' : 'nearest', behavior: isCalm() ? 'auto' : 'smooth' }));

const levelText = (level: number) => `Level ${level}`;

/** What can be built here. The chosen one already stands in the picture. */
function Choice({ yard, plot, catalogue, balance, speed, onPreview }: Omit<Props, 'now'> & { catalogue: YardCatalogue }) {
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
  const start = ({ kind, level }: Offer) => run({ kind, level }, (key) => build(yard.id, plot.plot, kind, key));
  const time = (hours: number) => duration((hours * 3_600_000) / speed);
  const terms = kind && catalogue.buildings[kind];
  const current = (shown ?? chosen?.level ?? plot.level) as BuildingLevel;
  const details = kind && terms && (
    <div className="plot-levels">
      <Look levels={terms.map((_, i) => (i + 1) as BuildingLevel)} now={plot.level} shown={shown ?? (plot.kind ? (plot.level as BuildingLevel) : 1)} onShow={(level) => setShown(level === plot.level ? null : level)} />
      <Facts lines={factsOf(kind, current, terms[current - 1]!, catalogue.billDays)} costs={terms[current - 1]!.costs} billDays={catalogue.billDays} />
      {current > plot.level + 1 && <p className="hint">{current > catalogue.sizes[yard.size].allows[kind].level ? `Level ${current} needs a larger yard.` : `Level ${current} comes later. It begins with level ${plot.level + 1}.`}</p>}
    </div>
  );
  return (
    <>
      <div className="plot-body">
        {plot.kind ? <><Now plot={plot} catalogue={catalogue} />{details}</> : (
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
        )}
      </div>
      {chosen && (
        <footer>
          <Failed failure={failure} />
          {chosen.why && <p className="notice is-calm">{chosen.why}</p>}
          <p className="plot-deal"><span>{levelText(chosen.level)} is ready after</span> <b>{time(chosen.terms.hours)}</b></p>
          <button type="button" className="action" aria-disabled={isBusy || chosen.why !== null} onClick={() => { if (!chosen.why) start(chosen); }}>
            {isBusy ? 'One moment…' : `${plot.kind ? `Build level ${chosen.level}` : `Build the ${buildingNames[chosen.kind].toLowerCase()}`} for ${money(chosen.terms.price)}`}
          </button>
        </footer>
      )}
    </>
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

function Facts({ lines, costs, billDays }: { lines: string[]; costs: number; billDays: number }): ReactNode {
  return (
    <ul className="plot-facts">
      {lines.map((line) => <li key={line}>{line}</li>)}
      <li className="is-cost">Costs {money(costs)} every {billDays} game days</li>
    </ul>
  );
}

/** A building site: how far it is, when it is finished, and the way back. */
function Site({ yard, plot, catalogue, now }: { yard: Yard; plot: Plot; catalogue: YardCatalogue; now: number }) {
  const site = plot.site!;
  const { price } = catalogue.buildings[plot.kind!][site.level - 1]!;
  const { freeMinutes, percentLater } = catalogue.stop;
  const freeUntil = site.startedAt + freeMinutes * 60_000;
  const back = now < freeUntil ? price : Math.round((price * percentLater) / 100);
  const [isAsking, setIsAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(`stop-${yard.id}-${plot.plot}`);
  const stop = async () => {
    if (await run({ level: site.level }, (key) => stopBuilding(yard.id, plot.plot, key))) setIsAsking(false);
  };
  return (
    <div className="plot-body">
      <p>{siteText(plot, now)}</p>
      <div className="plot-ready">
        <span>Level {site.level} is ready</span><b>{clock(site.endsAt)}</b><span className="when">in {duration(site.endsAt - now)}</span>
        <Built site={site} now={now} />
      </div>
      <Facts lines={factsOf(plot.kind!, site.level, catalogue.buildings[plot.kind!][site.level - 1]!, catalogue.billDays)} costs={catalogue.buildings[plot.kind!][site.level - 1]!.costs} billDays={catalogue.billDays} />
      <p className="hint">{now < freeUntil ? `If you stop until ${clock(freeUntil)}, you get all of the money back.` : `If you stop now, you get ${money(back)} back.`}</p>
      <button type="button" className="plain" onClick={() => setIsAsking(true)}>Stop building</button>
      {isAsking && (
        <Confirm title="Stop building?" submit="Stop building" isBusy={isBusy} failure={failure} onSubmit={stop} onClose={() => { setIsAsking(false); clear(); }}>
          <p>You get {money(back)} of {money(price)} back. {plot.level ? `The building stays at level ${plot.level}.` : 'The plot is free again.'}</p>
        </Confirm>
      )}
    </div>
  );
}
