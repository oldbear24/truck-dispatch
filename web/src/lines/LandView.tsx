import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CarrierLook } from '../garage/carriers/look';
import { useSize } from '../hooks/useSize';
import { recallLevel } from '../yard/device';
import { type Free, frameAround, frameForLand, nearness, project, turned, vehicleOutline } from '../yard/framing';
import { type DecorSlot, decorSlots, type YardLook } from '../yard/decor/catalogue';
import { landSlotName, landSlots, landViewOf } from '../yard/decor/landSpots';
import { carrierSize, cornersOfLand, landKindOf, type LandPlaceView, landOrder, type LandPlaces, landYards, roomOf, sitesOf, standsFor } from '../yard/landPlan';
import { hourOf } from '../yard/light';
import type { Company } from '../yard/models/decor';
import { lightFor, type Outside, outsideText, weatherOf } from '../yard/outside';
import type { YardSize } from '../yard/plan';
import type { Still } from '../yard/scene/YardScene';
import { useGlide } from '../yard/useGlide';
import { useScene } from '../yard/useScene';
import { ground, onVisibility, PlotMark, useTurn } from '../yard/YardView';
import '../yard/yard.css';
import type { Line } from './api';
import { LandPicture, type SpotView, stillCarrier, stillSpot } from './LandPicture';
import { landBuilding, spotName } from './landWords';

export interface AtLand { id: number; name: string; look: CarrierLook; /** In the own works. */ isInside: boolean }
interface Props {
  kind: Line['kind'];
  size: YardSize;
  spots: readonly SpotView[];
  openSpot: string | null;
  onSelect: (place: string) => void;
  /** The own carriers that stand at this stop. */
  standing: readonly AtLand[];
  onCarrier: (id: number) => void;
  company: Company;
  gameTime: number;
  outside?: Outside;
  /** The part that nothing covers. */
  free?: Free;
  isPaused?: boolean;
  look?: YardLook;
  /** While the player decorates, every spot has a button instead of the places, and the camera goes to the open one. */
  onSelectSlot?: (slot: DecorSlot) => void;
  openSlot?: DecorSlot | null;
}

const nobody: Still['places'] = new Map();
const noModels = new Map();
const nothing: YardLook = {};
const free0: LandPlaceView = { kind: null, level: 0, site: null };

/** "Place for the gantry crane, free", or "Plot 2, Goods shed, level 1" */
export function spotText(kind: Line['kind'], s: SpotView): string {
  const name = s.kind && landBuilding(kind, s.kind);
  const isOwnPlace = s.place === s.kind;
  return [!isOwnPlace && spotName(kind, s.place), name ?? 'free', name && s.level > 0 && `level ${s.level}`, s.site && (s.level ? `building level ${s.site.level}` : 'building site')].filter(Boolean).join(', ');
}

/** The land of a line in 3D, with the light and the weather of a yard. It takes the place of the yard while the land is open. */
export function LandView({ kind: lineKind, size: landSize, spots, openSpot, onSelect, standing, onCarrier, company, gameTime, outside, free, isPaused = false, look = nothing, onSelectSlot, openSlot = null }: Props) {
  const kind = landKindOf(lineKind);
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const measured = useSize(box);
  const size = measured?.width && measured.height ? measured : null;
  const isHidden = useSyncExternalStore(onVisibility, () => document.hidden);
  const light = lightFor(hourOf(gameTime), outside);
  const weather = weatherOf(outside);
  const plan = landYards[landSize];
  const { turn, isHeld, handlers } = useTurn(box);
  const { left = 0, top = 0, right = size?.width ?? 0, bottom = size?.height ?? 0 } = free ?? {};
  const area: Free = { left, top, right, bottom };

  // The places change only with what one sees there.
  const seen = JSON.stringify(spots);
  const { places, sites } = useMemo(() => {
    const of = (place: string): LandPlaceView => { const s = (JSON.parse(seen) as SpotView[]).find((p) => p.place === place); return s ? ({ kind: s.kind, level: s.level, site: s.site } as LandPlaceView) : free0; };
    const all: LandPlaces = { crane: of('crane'), works: of('works'), plots: plan.plots.slice(2).map((_, i) => of(String(i + 1))) };
    return { places: all, sites: sitesOf(all) };
  }, [seen, plan]);
  const looks = JSON.stringify(standing.map(({ id, look, isInside }) => ({ id, look, isInside })));
  const land = useMemo(() => ({ kind, places, carriers: JSON.parse(looks) as { id: number; look: CarrierLook; isInside: boolean }[] }), [kind, places, looks]);

  const order = landOrder(plan.plots.length - 2);
  const marked = openSpot === null ? -1 : order.indexOf(openSpot);
  const base = useMemo(() => {
    if (!size) return null;
    const part = { left, top, right, bottom };
    const view = openSlot && landViewOf(openSlot, landSize);
    if (view) return frameAround(size, part, view.at, view.wide, view.wide * 0.6, view.high);
    if (marked < 0) return frameForLand(size, part, cornersOfLand(kind, landSize));
    const { wide, deep, high } = roomOf(order[marked]!);
    return frameAround(size, part, plan.plots[marked]!, wide, deep, high);
  }, [size, left, top, right, bottom, kind, landSize, marked, openSlot]);
  const goal = useMemo(() => base && turned(base, turn), [base, turn]);
  const frame = useGlide(goal, `${kind} ${landSize} ${marked} ${openSlot}`, recallLevel(landSize) !== 'still');
  const [, setStill] = useState<Still | null>(null);
  const { shown } = useScene({
    host, yard: landSize, isActive: !isPaused && !isHidden, onStill: setStill,
    picture: size && frame && { plan, plots: sites, marked: marked < 0 ? null : marked, growth: null, party: null, look, company, isHome: false, isDogAway: true, land, size, frame, light, places: nobody, models: noModels, bed: 'kennel', season: outside?.season, isChristmas: false, weather },
  });
  const is3d = shown === '3d';
  const isReady = size && frame && shown !== 'nothing';
  const stands = standsFor(kind, landSize, standing);
  const outdoors = standing.filter((c) => !c.isInside);

  return (
    <div ref={box} className={`yard is-${shown}${isHeld ? ' is-held' : ''}`} style={{ background: ground(light) }}
      {...(is3d && { role: 'group', 'aria-label': 'Your land. The arrow keys turn the view.', tabIndex: 0, ...handlers })}>
      <div ref={host} className="yard-scene" aria-hidden="true" />
      {size && !is3d && <LandPicture kind={kind} spots={spots} openSpot={openSpot} standing={standing.map(({ id, look: { main, second }, isInside }) => ({ id, main, second, isInside }))} colours={company.colours} light={light} weather={weather} area={area} size={size} />}
      <p className="sr-only">{standing.map((c) => `${c.name} ${c.isInside ? 'stands in your own works' : 'stands here'}.`).join(' ')} {outsideText(outside, false)}</p>
      {isReady && is3d && onSelectSlot && landSlots(landSize).map((slot) => {
        const view = landViewOf(slot, landSize);
        if (!view) return null;
        const [x, y] = project(frame, size, [view.at.x, slot === 'sign' || slot === 'flags' ? 3 : 0.6, view.at.z]);
        return <button key={slot} type="button" className={look[slot] ? 'yard-spot is-taken' : 'yard-spot'} aria-label={landSlotName(slot) ?? decorSlots[slot].name} aria-pressed={slot === openSlot} style={{ left: x, top: y }} onClick={() => onSelectSlot(slot)} />;
      })}
      {isReady && !onSelectSlot && spots.map((s) => {
        const i = order.indexOf(s.place);
        if (i < 0) return null; // a newer server knows more places
        const [at, room] = [plan.plots[i]!, roomOf(s.place)];
        const outline = is3d ? vehicleOutline(frame, size, { ...at, kind: 'truck' }, { x: room.wide / 2, y: s.kind ? room.high : 2.8, z: room.deep / 2 }) : stillSpot(kind, spots, s, area);
        return <PlotMark key={s.place} text={spotText(kind, s)} near={is3d ? nearness(frame, at) : i < 2 ? 2 : 1} isOpen={s.place === openSpot} onSelect={() => onSelect(s.place)} {...outline} />;
      })}
      {isReady && !onSelectSlot && standing.map((c, i) => {
        const outline = is3d ? vehicleOutline(frame, size, { ...stands[i]!, kind: 'truck' }, carrierSize[kind]) : c.isInside ? null : stillCarrier(kind, outdoors.indexOf(c), area);
        return outline && <PlotMark key={c.id} text={c.name} near={is3d ? nearness(frame, stands[i]!) + 20 : 3} isOpen={false} onSelect={() => onCarrier(c.id)} {...outline} />;
      })}
    </div>
  );
}
