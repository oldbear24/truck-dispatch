import { type CSSProperties, type KeyboardEvent, memo, type MouseEvent, type PointerEvent, type RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSize } from '../hooks/useSize';
import { recallLevel } from './device';
import { bedFor } from './dog';
import { dogOutline, type Free, frameAround, frameFor, frameForPlot, limitTurn, nearness, type Outline, plotOutline, project, signSpot, turned, vehicleOutline } from './framing';
import { css, hourOf, type Light } from './light';
import { lightFor, type Outside, outsideText, weatherOf } from './outside';
import { dogName, dogText, homeText, park, type Places, samePlaces, waiting, waitingText } from './places';
import { feastText } from './feast';
import { type Bed, beds, kinds, plans, type YardPlan, type YardSize } from './plan';
import { type DecorSlot, decorSlots, type YardLook } from './decor/catalogue';
import { lookOf, slotsIn } from './decor/rules';
import { viewOf } from './decor/spots';
import type { Company } from './models/decor';
import { craneHeight, heightOf, highOf, type PlotView, plotText, type SiteStep } from './plots';
import { Still, stillDog, stillField, stillOutline, stillSign } from './Still';
import { useGlide } from './useGlide';
import { useScene } from './useScene';
import { apart, modelsOf, nameOf, type Parked, sizeOf, withTrailers, type YardTrailer, type YardVehicle } from './vehicle';
import './yard.css';

interface Props {
  /** The time in the game in milliseconds, as its clock shows it. */
  gameTime: number;
  /** All trucks and vans of the player. */
  trucks: readonly YardVehicle[];
  /** The trailers that stand in the home city without a truck. Those that a truck pulls belong to the truck. */
  trailers?: readonly YardTrailer[];
  /** The part of the yard that nothing covers, in pixels from its top left corner. All of it when it is missing. */
  free?: Free;
  /** Set this while the yard is hidden. Nothing is drawn then, and it is back at once afterwards. */
  isPaused?: boolean;
  /** Nobody knows yet who is there, so nothing is said about it. */
  isUnknown?: boolean;
  /** The time of the year and the weather. Without it, the yard looks like on a clear day in spring or summer. */
  outside?: Outside;
  isChristmas?: boolean;
  /** The vehicle with which the dog rides along. Then his kennel is empty. */
  dogAway?: string | null;
  /** The player can give the dog another name. */
  dog?: string;
  onSelectTruck?: (id: number) => void;
  onSelectTrailer?: (id: number) => void;
  /** How far the yard has grown. */
  yard?: YardSize;
  /** What stands on its plots. Without it, the plots stay empty and nobody can choose them. */
  plots?: readonly PlotView[];
  /** The plot that is open in the page, counted from 0. The camera goes there, and it has a mark on the ground. */
  openPlot?: number | null;
  onSelectPlot?: (plot: number) => void;
  /** How far the new land beside the yard is, while it grows. */
  growth?: SiteStep | null;
  /** The plot where a building has just been finished. The workers are glad when this changes. */
  party?: number | null;
  /** What the player has put into the yard for its looks. */
  look?: YardLook;
  company?: Company;
  /** The dog lives only in the first yard. */
  isHome?: boolean;
  /** Set this while the player decorates. Every place then has a button instead of the plots, and the camera goes to the open one. */
  onSelectSlot?: (slot: DecorSlot) => void;
  openSlot?: DecorSlot | null;
}

/**
 * The player's yard in 3D, with the light of the game clock, the vehicles that are at home, and the dog. It fills its
 * parent, which needs a position and a size. Keep it mounted and pause it while something else is shown.
 *
 *     <YardView gameTime={gameTime} trucks={trucks} free={free} isPaused={panel !== 'home'} onSelectTruck={showTruck} />
 *
 * A vehicle needs only an id, a number and whether it is at home. It can also say what it is and how it looks:
 *
 *     { id: 7, number: 4, isHome: true, kind: 'van', name: 'Flea', vehicle: { model: 'flea', paint: { main: '#5f9fc4' } } }
 *
 * A truck can pull any trailer, or null for none. Trailers without a truck are a list of their own:
 *
 *     { id: 1, number: 1, isHome: true, vehicle: { model: 'regional' }, trailer: { model: 'tipper', cargo: 'sand' } }
 *     trailers={[{ id: 3, number: 2, vehicle: trailerLike('reefer', truck) }]}
 *
 * The time of the year is one more property, such as outside={{ season: 'winter', snow: 0.8, snowfall: 0.3 }}.
 */
export const YardView = memo(Yard, (old, now) => old.isPaused === true && now.isPaused === true);

/** Half the width of the longest sign with some air around it, in pixels. */
const signRoom = 48;

const none: readonly YardTrailer[] = [];
const noPlots: readonly PlotView[] = [];
const nothing: YardLook = {};
const nobody: Company = { name: '', colours: ['#ffb81c', '#f4f6f7'] };
/** Metres of new land that the picture shows beside a yard that grows. */
const landShown = 15;

const steps: Record<string, { around: number; above: number }> = {
  ArrowLeft: { around: 6, above: 0 }, ArrowRight: { around: -6, above: 0 }, ArrowUp: { around: 0, above: 3 }, ArrowDown: { around: 0, above: -3 },
};

function Yard({ gameTime, trucks, trailers = none, free, isPaused = false, isUnknown = false, outside, isChristmas = false, dog = dogName, dogAway = null, onSelectTruck, onSelectTrailer, yard = 'small', plots = noPlots, openPlot = null, onSelectPlot, growth = null, party = null, look = nothing, company = nobody, isHome = true, onSelectSlot, openSlot = null }: Props) {
  const plan = plans[yard];
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const measured = useSize(box);
  const size = measured?.width && measured.height ? measured : null;
  const isHidden = useSyncExternalStore(onVisibility, () => document.hidden);
  const light = lightFor(hourOf(gameTime), outside);
  const weather = weatherOf(outside);
  const season = outside?.season;

  const kept = useRef<Places>(new Map());
  const keptIn = useRef<YardPlan>(plan);
  if (keptIn.current !== plan) [keptIn.current, kept.current] = [plan, new Map()]; // its places have other numbers
  const all = useMemo(() => withTrailers(trucks, trailers), [trucks, trailers]);
  const parkedNow = park(kept.current, all, plan);
  if (!samePlaces(parkedNow, kept.current)) kept.current = parkedNow;
  const places = kept.current;
  const models = useMemo(() => modelsOf(all), [all]);
  const lastBed = useRef<Bed>(undefined);
  const bed = lastBed.current = bedFor(light.lamps, lastBed.current);

  const { turn, isHeld, handlers } = useTurn(box);
  const { left = 0, top = 0, right = size?.width ?? 0, bottom = size?.height ?? 0 } = free ?? {};
  const marked = openPlot !== null && openPlot < plots.length ? openPlot : null;
  const openView = marked === null ? null : plots[marked]!;
  const openHigh = openView && (!openView.kind ? 5 : openView.site ? craneHeight(openView.kind, openView.site.level) : heightOf(openView.kind, openView.level || 1));
  const base = useMemo(() => {
    if (!size) return null;
    const area = { left, top, right, bottom };
    const view = openSlot && viewOf(openSlot, plan.size);
    if (view) return frameAround(size, area, view.at, view.wide, view.wide * 0.6, view.high);
    return marked === null || !openHigh ? frameFor(size, area, plan, growth ? landShown : 0) : frameForPlot(size, area, plan.plots[marked]!, openHigh);
  }, [size, left, top, right, bottom, plan, marked, openHigh, openSlot, growth !== null]);
  const goal = useMemo(() => base && turned(base, turn), [base, turn]);
  const frame = useGlide(goal, `${yard} ${marked} ${openSlot}`, recallLevel(yard) !== 'still');

  /** Who can be clicked now. Those who move cannot. */
  const [still, setStill] = useState<{ places: Places; bed: Bed | null }>({ places, bed });
  const { shown, pet } = useScene({ host, picture: size && frame && { plan, plots, marked, growth, party, look, company, isHome, isDogAway: dogAway !== null, size, frame, light, places, models, bed, season, isChristmas, weather }, yard, isActive: !isPaused && !isHidden, onStill: setStill });
  const is3d = shown === '3d';
  const area: Free = { left, top, right, bottom };
  const isReady = size && frame && shown !== 'nothing';
  /** The drawing has only the places of a small yard. */
  const drawn = is3d || yard === 'small' ? places : park(new Map(), all, plans.small);
  const marks = isReady
    ? all.flatMap((vehicle) => {
      const place = drawn.get(vehicle.id);
      const [onSelect, id] = vehicle.kind === 'trailer' ? [onSelectTrailer, apart(vehicle.id)] : [onSelectTruck, vehicle.id];
      if (!onSelect || place === undefined || (is3d && still.places.get(vehicle.id) !== place)) return []; // away, or still driving
      const measures = sizeOf(models.get(vehicle.id)!);
      return { vehicle, onSelect: () => onSelect(id), near: is3d ? nearness(frame, plan.parking[place]!) : 0,
        // Vans are short, so their names would cover each other on a small screen.
        ...(is3d ? vehicleOutline(frame, size, plan.parking[place]!, measures, vehicle.kind !== 'van' ? 0 : place % 2 ? 0.8 : -0.8) : stillOutline(area, place, measures)) };
    })
    : [];
  const signs = isReady
    ? kinds.flatMap((kind) => {
      const count = waiting(all, drawn, kind);
      if (!count) return [];
      const [x, y] = is3d ? signSpot(frame, size, kind, plan) : stillSign(area, kind);
      return { kind, count, at: [Math.max(left + signRoom, Math.min(x, right - signRoom)), y] as const }; // never cut off at the edge
    })
    : [];
  const taken = lookOf(look, yard, isHome);
  const dogBed = is3d ? still.bed : bed;
  const slots = isReady && is3d && onSelectSlot
    ? slotsIn(yard, isHome).flatMap((slot) => {
      const view = viewOf(slot, yard);
      return view ? { slot, at: project(frame, size, [view.at.x, slot === 'sign' || slot === 'gate' || slot === 'flags' ? 3 : 0.6, view.at.z]) } : [];
    })
    : [];
  const fields = isReady && onSelectPlot && !onSelectSlot
    ? plots.map((plot, i) => ({ i, text: plotText(i, plot), near: is3d ? nearness(frame, plan.plots[i]!) : 0, ...(is3d ? plotOutline(frame, size, plan.plots[i]!, highOf(plot)) : stillField(area, i, plot)) }))
    : [];

  return (
    <div ref={box} className={`yard is-${shown}${isHeld ? ' is-held' : ''}`} style={{ background: ground(light) }}
      {...(is3d && { role: 'group', 'aria-label': 'Your yard. The arrow keys turn the view.', tabIndex: 0, ...handlers })}>
      <div ref={host} className="yard-scene" aria-hidden="true" />
      {size && !is3d && <Still free={area} size={size} light={light} places={drawn} models={models} bed={bed} season={season} isChristmas={isChristmas} weather={weather} plots={plots} marked={marked} colours={company.colours} wall={look.wall} hasKennel={isHome} hasDog={isHome && dogAway === null} isFinal={shown === 'still'} />}
      <p className="sr-only">{!isUnknown && homeText(all, drawn)} {all.filter(({ id, feast }) => feast && drawn.has(id)).map((v) => feastText(nameOf(v), v.feast!)).join(' ')} {isHome && dogText(dog, bed, dogAway)} {outsideText(outside, isChristmas)}</p>
      {signs.map(({ kind, count, at: [x, y] }) => <p key={kind} className="yard-sign" aria-hidden="true" style={{ left: x, top: y }}>{waitingText(count, kind)}</p>)}
      {isReady && dogBed && isHome && dogAway === null && !onSelectSlot && <DogMark place={is3d ? dogOutline(frame, size, beds[dogBed]) : stillDog(area, dogBed)} dog={dog} onPet={pet} />}
      {fields.map(({ i, text, near, ...place }) => <PlotMark key={i} text={text} near={near} isOpen={i === marked} onSelect={() => onSelectPlot!(i)} {...place} />)}
      {slots.map(({ slot, at: [x, y] }) => (
        <button key={slot} type="button" className={taken[slot] ? 'yard-spot is-taken' : 'yard-spot'} aria-label={decorSlots[slot].name} aria-pressed={slot === openSlot} style={{ left: x, top: y }} onClick={() => onSelectSlot!(slot)} />
      ))}
      {!onSelectSlot && marks.map((mark) => <VehicleMark key={mark.vehicle.id} {...mark} />)}
    </div>
  );
}

/** The player can turn the view a little, by dragging or with the arrow keys. */
export function useTurn(box: RefObject<HTMLDivElement | null>) {
  const [turn, setTurn] = useState({ around: 0, above: 0 });
  const [grip, setGrip] = useState<{ x: number; y: number; turn: typeof turn } | null>(null);
  const isTurning = useRef(false);
  const onMove = (e: PointerEvent) => {
    if (!grip) return;
    if (!e.buttons) return setGrip(null); // released outside of the yard
    const [x, y] = [e.clientX - grip.x, e.clientY - grip.y];
    if (!isTurning.current && Math.hypot(x, y) < 5) return;
    isTurning.current = true;
    box.current!.setPointerCapture(e.pointerId);
    setTurn(limitTurn({ around: grip.turn.around + x * 0.12, above: grip.turn.above + y * 0.08 }));
  };
  return {
    turn, isHeld: grip !== null,
    handlers: {
      onPointerDown: (e: PointerEvent) => { if (e.button === 0) { isTurning.current = false; setGrip({ x: e.clientX, y: e.clientY, turn }); } },
      onPointerMove: onMove, onPointerUp: () => setGrip(null), onPointerCancel: () => setGrip(null),
      // The end of a drag is not a click on the truck below it. A click with the keyboard has no detail.
      onClickCapture: (e: MouseEvent) => { if (isTurning.current && e.detail > 0) e.stopPropagation(); },
      onKeyDown: (e: KeyboardEvent) => {
        const step = steps[e.key];
        if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        setTurn((t) => limitTurn({ around: t.around + step.around, above: t.above + step.above }));
      },
    },
  };
}

/** The area of a thing in the yard, around the point `name` above it. */
function areaOf({ outline, name: [x, y] }: Outline): CSSProperties {
  const [left, top] = [Math.min(...outline.map((s) => s[0])), Math.min(...outline.map((s) => s[1]))];
  return {
    left: left - x, top: top - y, width: Math.max(...outline.map((s) => s[0])) - left, height: Math.max(...outline.map((s) => s[1])) - top,
    clipPath: `polygon(${outline.map((s) => `${(s[0] - left).toFixed(1)}px ${(s[1] - top).toFixed(1)}px`).join(', ')})`,
  };
}

/** A vehicle or a trailer that can be chosen. The button has its shape on the screen, and a name that appears above it. */
function VehicleMark({ vehicle, near, onSelect, ...place }: Outline & { vehicle: Parked; near: number; onSelect: () => void }) {
  const name = nameOf(vehicle);
  return (
    <button type="button" className="yard-mark" aria-label={name} style={{ left: place.name[0], top: place.name[1], '--near': near } as CSSProperties} onClick={onSelect}>
      <i style={areaOf(place)} />
      <span><span className="long">{name}</span><span className="short">{vehicle.short ?? (vehicle.kind === 'trailer' ? `T${vehicle.number}` : vehicle.number)}</span></span>
    </button>
  );
}

/** A plot with what stands on it. */
export function PlotMark({ text, near, isOpen, onSelect, ...place }: Outline & { text: string; near: number; isOpen: boolean; onSelect: () => void }) {
  return (
    <button type="button" className={isOpen ? 'yard-mark yard-plot is-open' : 'yard-mark yard-plot'} aria-label={text} aria-pressed={isOpen} style={{ left: place.name[0], top: place.name[1], '--near': near } as CSSProperties} onClick={onSelect}>
      <i style={areaOf(place)} />
      <span>{text}</span>
    </button>
  );
}

/** The dog. After a click he wags his tail, and words say so for everybody who cannot see it or wants less movement. */
function DogMark({ place, dog, onPet }: { place: Outline; dog: string; onPet: () => void }) {
  const [isGlad, setIsGlad] = useState(false);
  useEffect(() => {
    if (!isGlad) return;
    const timer = setTimeout(() => setIsGlad(false), 2500);
    return () => clearTimeout(timer);
  }, [isGlad]);
  const glad = `${dog} wags his tail`;
  return (
    <>
      <button type="button" className={isGlad ? 'yard-mark yard-dog is-glad' : 'yard-mark yard-dog'} aria-label={`${dog}, the dog`} style={{ left: place.name[0], top: place.name[1] }}
        onClick={() => { setIsGlad(true); onPet(); }}>
        <i style={areaOf(place)} />
        <span>{isGlad ? glad : dog}</span>
      </button>
      <span role="status" className="sr-only">{isGlad && `${glad}.`}</span>
    </>
  );
}

export const ground = ({ sky, horizon, above }: Light) =>
  `linear-gradient(${css(sky)}, ${css(horizon)} 45%, ${css(above, [0.2, 0.25, 0.3], 0.7)} 60%)`;

export function onVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
