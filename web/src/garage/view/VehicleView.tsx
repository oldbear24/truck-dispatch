import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSize } from '../../hooks/useSize';
import { isCalm } from '../../motion';
import { careAt, careIndex, type CarePart, careParts, carePartsOf, conditionOf, insideParts } from '../catalogue/maintenance';
import { modelOf, type Vehicle } from '../catalogue/vehicles';
import type { Vec } from '../models/kit';
import { type Aim, type Box, limitLook, spotIn, type Look, lookAtPart, project, type Size, start, turnTo } from './camera';
import { type Level, levelAfter, recallLevel, rememberLevel, sharpness } from './device';
import type { Stage } from './Stage';
import './view.css';
import type { CarrierLook } from '../carriers/look';
import { partText, vehicleText } from './words';

/** A part of the vehicle or of its trailer. */
export interface ChosenPart { of: 'vehicle' | 'trailer'; part: CarePart }

interface Props {
  vehicle: Vehicle;
  /** It is shown behind a truck that can pull it. */
  trailer?: Vehicle | null;
  /** A locomotive, a plane or a boat instead of the vehicle, see CarrierView. Its parts have names of their own. */
  carrier?: { look: CarrierLook; parts: readonly { part: CarePart; name: string; percent: number }[]; text: string } | null;
  /** The part that is chosen now. The view turns to it, and looks through the paint if it is inside. */
  part?: ChosenPart | null;
  /** Called with null when the player clicks beside the vehicle. Without it no part can be chosen. */
  onSelectPart?: (part: ChosenPart | null) => void;
  /** Set this while the view is hidden. Nothing is drawn then. */
  isPaused?: boolean;
  areLampsOn?: boolean;
  /** The view turns there whenever this changes. Afterwards the player can turn it as always. */
  aim?: Aim | null;
  /** How it looks at first, instead of the usual look at all of it. */
  first?: Aim;
  /** The view is in the middle of a page that scrolls, so the wheel belongs to the page. */
  isInPage?: boolean;
}

const steps: Record<string, (look: Look) => Look> = {
  ArrowLeft: (l) => ({ ...l, around: l.around - 12 }), ArrowRight: (l) => ({ ...l, around: l.around + 12 }),
  ArrowUp: (l) => ({ ...l, above: l.above + 6 }), ArrowDown: (l) => ({ ...l, above: l.above - 6 }),
  '+': (l) => ({ ...l, zoom: l.zoom * 1.2 }), '=': (l) => ({ ...l, zoom: l.zoom * 1.2 }), '-': (l) => ({ ...l, zoom: l.zoom / 1.2 }),
  Home: () => start,
};
/** Milliseconds for the way to a chosen part. */
const travel = 420;
const partAt = (index: number | null): ChosenPart | null => {
  const found = index === null ? undefined : careAt(index);
  return found ? { of: found.unit ? 'trailer' : 'vehicle', part: found.part } : null;
};
const indexOf = ({ of, part }: ChosenPart) => careIndex(part, of === 'trailer' ? 1 : 0);
const idOf = ({ of, part }: ChosenPart) => `${of === 'trailer' ? 1 : 0}:${part}`;

/** Most parts are on both sides, so their marks are always on the side that one sees. `isSoft` lets them move over slowly. */
function facing(id: string, [x, y, z]: Vec, { around }: Look, isSoft = false): Vec {
  if (id.endsWith('battery')) return [x, y, z];
  const side = Math.sin((around * Math.PI) / 180);
  return [x, y, z * (isSoft ? Math.min(1, Math.max(-1, side * 1.6)) : side < 0 ? -1 : 1)];
}

/** What a scene has to know, whether it is drawn by the graphics card or not. */
interface Scene { box: Box; anchors: ReadonlyMap<string, Vec>; stage: Stage | null; paint: (look: Look, size: Size, focus: Vec | null) => void }

/**
 * One vehicle in 3D that the player can turn and look at closely. It fills its parent, which needs a position and a size.
 *
 *     <VehicleView vehicle={{ model: 'bozena', name: 'Božena' }} part={part} onSelectPart={setPart} isPaused={!isOpen} />
 */
export function VehicleView({ vehicle, trailer = null, carrier = null, part = null, onSelectPart, isPaused = false, areLampsOn = true, aim = null, first, isInPage = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const flat = useRef<HTMLCanvasElement>(null);
  const marks = useRef(new Map<string, HTMLButtonElement>());
  const measured = useSize(box);
  const size = measured?.width && measured.height ? measured : null;

  const [level, setLevel] = useState<Level>(() => recallLevel() ?? 'full');
  const [scene, setScene] = useState<Scene | null>(null);
  const [look, setLook] = useState<Look>(first ?? start);
  /** The part that the camera comes near to. It stays the same after the choice is taken back. */
  const [focusId, setFocusId] = useState<string | null>(null);
  /** The same for a place that is not a part. */
  const [spot, setSpot] = useState<Vec | null>(null);
  const [hot, setHot] = useState<ChosenPart | null>(null);
  const [isHeld, setIsHeld] = useState(false);

  // A parent may pass a new object with the same vehicle every time.
  const key = JSON.stringify([vehicle, trailer, carrier?.look]);
  const shown = useMemo(() => ({ vehicle, trailer, look: carrier?.look }), [key]);
  const stage = useRef<Stage | null>(null);
  const [isReady, setIsReady] = useState(false);

  const close = useCallback(() => {
    const { current } = stage;
    stage.current = null;
    current?.dispose();
    current?.renderer.domElement.remove();
    setIsReady(false);
    setScene(null);
  }, []);

  // The stage with its light is made once.
  useEffect(() => {
    if (level === 'still' || stage.current || isPaused) return;
    let isGone = false;
    const giveUp = (e?: unknown) => {
      if (isGone) return;
      if (e) console.warn('The vehicle is shown without 3D.', e);
      close();
      setLevel('still');
    };
    import('./Stage').then(({ Stage }) => {
      if (isGone) return;
      // A page that is left only hides, and its stage goes. A canvas can never get a second one, so each stage brings its own.
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      const made = new Stage(canvas, level === 'light');
      stage.current = made;
      box.current!.prepend(canvas);
      canvas.addEventListener('webglcontextlost', () => { if (stage.current === made) giveUp(); }, { once: true });
      setIsReady(true);
    }).catch(giveUp);
    return () => { isGone = true; };
  }, [level, isPaused, close]);
  useEffect(() => close, [close]);

  // A new model when the vehicle changes
  useEffect(() => {
    if (isPaused) return;
    let isGone = false;
    if (level !== 'still') {
      const { current } = stage;
      if (!isReady || !current) return;
      const make = async () => {
        const made = shown.look && (await import('../carriers/build')).createCarrier(shown.look);
        if (isGone || !stage.current) return made?.dispose();
        if (made) current.put(made);
        else current.show(shown.vehicle, shown.trailer);
        setScene({ box: current.box, anchors: current.model!.anchors, stage: current, paint: (l, _, f) => current.draw({ look: l, focus: f }) });
      };
      // Texts on the vehicle use the font of the page.
      document.fonts.load('700 20px "Sofia Sans Semi Condensed Variable"', 'Až').then(make, make);
    } else {
      Promise.all([import('../models/flatModel'), import('./flat'), shown.look && import('../carriers/build')]).then(([{ createFlatModel, flatOf }, { paintFlat }, own]) => {
        if (isGone) return;
        const { shape, box: around, anchors } = own && shown.look ? flatOf(own.buildCarrier(shown.look, true)) : createFlatModel(shown.vehicle, shown.trailer);
        setScene({ box: around, anchors, stage: null, paint: (l, s) => { if (flat.current) paintFlat(flat.current, shape, l, s); } });
      }).catch((e) => console.warn('The vehicle cannot be shown.', e));
    }
    return () => { isGone = true; };
  }, [shown, isReady, level, isPaused]);

  // The first pictures show how fast the device is.
  const wasMeasured = useRef(recallLevel() !== null);
  useEffect(() => {
    if (!scene?.stage || !size || wasMeasured.current || document.hidden || level === 'still') return;
    wasMeasured.current = true;
    const { stage: current } = scene;
    current.resize(size, sharpness(size, devicePixelRatio, level));
    const next = levelAfter(level, Array.from({ length: 5 }, () => current.measure({ look: start })).slice(1));
    if (next === level) return rememberLevel(level);
    wasMeasured.current = false;
    close();
    if (next === 'still') rememberLevel(next);
    setLevel(next);
  }, [scene, size, level, close]);

  const focusAt = focusId ? scene?.anchors.get(focusId) : undefined;
  const focus = useMemo(() => spot ?? (focusAt ? facing(focusId!, focusAt, look, true) : null), [spot, focusId, focusAt, look]);

  // One new picture when something has changed, and never more than one in a frame
  const isInside = [part, hot].some((p) => p && insideParts.has(p.part));
  useLayoutEffect(() => {
    if (!scene || !size || isPaused) return;
    const frame = requestAnimationFrame(() => {
      const { stage: current } = scene;
      if (current) {
        if (!current.model || current !== stage.current) return;
        current.resize(size, sharpness(size, devicePixelRatio, level));
        current.model.setLamps(areLampsOn ? 1 : 0);
        current.model.highlight(hot && indexOf(hot), part && indexOf(part), isInside);
      }
      scene.paint(look, size, current ? focus : null);
      for (const [id, button] of marks.current) {
        const anchor = scene.anchors.get(id);
        if (!anchor) continue;
        const [x, y] = project(facing(id, anchor, look), look, scene.box, size, current ? focus : null);
        button.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        button.hidden = x < 0 || y < 0 || x > size.width || y > size.height;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [scene, size, look, focus, hot, part, isInside, isPaused, areLampsOn, level]);

  // Turns to a chosen part.
  const way = useRef(0);
  const stop = useCallback(() => cancelAnimationFrame(way.current), []);
  const partId = part && idOf(part);
  const lookNow = useRef(look);
  lookNow.current = look;
  const travelTo = useCallback((to: Look, isSmooth: boolean) => {
    stop();
    const from = lookNow.current;
    if (isCalm() || !isSmooth) return setLook(to);
    const around = turnTo(from.around, to.around);
    const begin = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - begin) / travel));
      const eased = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * eased;
      setLook(limitLook({ around: mix(from.around, around), above: mix(from.above, to.above), zoom: mix(from.zoom, to.zoom) }));
      if (t < 1) way.current = requestAnimationFrame(step);
    };
    way.current = requestAnimationFrame(step);
  }, [stop]);
  useEffect(() => {
    const anchor = partId && scene?.anchors.get(partId);
    if (!anchor || !scene) return;
    const from = lookNow.current;
    setSpot(null);
    setFocusId(partId!);
    travelTo(limitLook({ ...lookAtPart(from, facing(partId!, anchor, from), scene.box), zoom: Math.max(from.zoom, 1.45) }), scene.stage !== null);
    return stop;
  }, [partId, scene, stop, travelTo]);
  // A very long one begins at a place that one should see first.
  const begins = useRef(first);
  useEffect(() => {
    if (!scene || !begins.current) return;
    setSpot(spotIn(scene.box, begins.current.at));
    begins.current = undefined;
  }, [scene]);
  const sceneNow = useRef(scene);
  sceneNow.current = scene;
  useEffect(() => {
    const { current } = sceneNow;
    if (!aim || !current) return;
    setFocusId(null);
    setSpot(spotIn(current.box, aim.at));
    travelTo(limitLook(aim), current.stage !== null);
    return stop;
  }, [aim, stop, travelTo]);

  const move = useCallback((change: (look: Look) => Look) => {
    stop();
    setLook((l) => limitLook(change(l)));
  }, [stop]);

  // The wheel has to be stopped here, or the page would scroll, too.
  useEffect(() => {
    if (isInPage) return;
    const el = box.current!;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey && !e.deltaY) return;
      e.preventDefault();
      move((l) => ({ ...l, zoom: l.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [move, isInPage]);

  // One finger or the mouse turns, two fingers zoom.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const isDrag = useRef(false);
  const pressedAt = useRef({ x: 0, y: 0 });
  const canChoose = onSelectPart !== undefined;
  const pick = (e: PointerEvent): ChosenPart | null => {
    if (!scene?.stage) return null;
    const { left, top } = box.current!.getBoundingClientRect();
    const found = partAt(scene.stage.pick(e.clientX - left, e.clientY - top));
    return found && scene.anchors.has(idOf(found)) ? found : null;
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (!fingers.current.size) {
      isDrag.current = false;
      pressedAt.current = { x: e.clientX, y: e.clientY };
    }
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setIsHeld(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const { current: held } = fingers;
    const before = held.get(e.pointerId);
    if (!before) {
      if (e.pointerType !== 'mouse' || !canChoose || (e.target as Element).closest('button')) return;
      const next = pick(e);
      if ((next && idOf(next)) !== (hot && idOf(hot))) setHot(next);
      return;
    }
    if (!isDrag.current && Math.hypot(e.clientX - pressedAt.current.x, e.clientY - pressedAt.current.y) < 5 && held.size < 2) return;
    isDrag.current = true;
    box.current!.setPointerCapture(e.pointerId);
    const others = [...held].filter(([id]) => id !== e.pointerId).map(([, at]) => at);
    held.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [other] = others;
    if (other) {
      const far = (p: { x: number; y: number }) => Math.max(10, Math.hypot(p.x - other.x, p.y - other.y));
      const factor = far({ x: e.clientX, y: e.clientY }) / far(before);
      return move((l) => ({ ...l, zoom: l.zoom * factor }));
    }
    const [x, y] = [e.clientX - before.x, e.clientY - before.y];
    move((l) => ({ ...l, around: l.around + (x * 0.4) / Math.sqrt(l.zoom), above: l.above + (y * 0.25) / Math.sqrt(l.zoom) }));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId);
    if (!fingers.current.size) setIsHeld(false);
    if (e.type === 'pointerup' && e.button === 0 && !isDrag.current && canChoose && !(e.target as Element).closest('button')) onSelectPart(pick(e));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && part && canChoose) {
      e.stopPropagation();
      return onSelectPart(null);
    }
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    if (e.key === 'Home') {
      setFocusId(null);
      setSpot(null);
    }
    move(step);
  };

  const parts = carrier ? (canChoose ? carrier.parts.map(({ part: p, name, percent }) => ({ chosen: { of: 'vehicle' as const, part: p }, percent, name, text: `${name}, ${Math.round(percent)} percent` })) : []) : ([['vehicle', vehicle], ['trailer', trailer]] as const).flatMap(([of, unit]) => {
    if (!unit || !canChoose) return [];
    const { kind, axles } = modelOf(unit.model);
    return carePartsOf(kind, axles).map((p) => ({ chosen: { of, part: p }, percent: conditionOf(unit.condition, p), name: careParts[p], text: `${of === 'trailer' ? 'Trailer: ' : ''}${partText(unit, p)}` }));
  });
  const text = carrier?.text ?? vehicleText(vehicle, trailer);

  return (
    <div ref={box} className={`vehicle-view is-${level}${scene ? ' is-ready' : ''}${isHeld ? ' is-held' : ''}${hot ? ' is-hot' : ''}`} role="group" tabIndex={0}
      aria-label="Vehicle. The arrow keys turn it, plus and minus zoom, and Home shows all of it again."
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setHot(null)} onKeyDown={onKey}>
      {level === 'still' && <canvas ref={flat} aria-hidden="true" />}
      <p className="sr-only">{text}</p>
      {parts.length > 0 && (
        <ul className="vehicle-parts" aria-label="Parts">
          {parts.map(({ chosen, percent, name: word, text: name }) => {
            const id = idOf(chosen);
            const isChosen = id === partId;
            return (
              <li key={id}>
                <button type="button" ref={(el) => { if (el) marks.current.set(id, el); else marks.current.delete(id); }}
                  className={`vehicle-part${percent < 30 ? ' is-low' : percent < 40 ? ' is-worn' : ''}${hot && idOf(hot) === id ? ' is-hot' : ''}`} aria-pressed={isChosen} aria-label={name}
                  onClick={() => onSelectPart!(isChosen ? null : chosen)} onPointerEnter={() => setHot(chosen)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(chosen)} onBlur={() => setHot(null)}>
                  <span>{word} <b>{Math.round(percent)} %</b></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
