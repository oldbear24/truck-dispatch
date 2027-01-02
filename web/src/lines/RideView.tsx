import type { Map as MapLibre } from 'maplibre-gl';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { landOf, renewLand } from '../map/land';
import { firstSeat, limits, type Seat } from '../map3d/seat';
import type { Line } from './api';
import { hornOf, mixOf, RideSound } from './rideSound';
import type { OnAir } from './radio';
import { RideRadio, useRadio } from './RideRadio';
import { noWait, waitOn } from './rideWait';
import type { RideFacts } from './rideWords';
import { lostText } from '../ride/Looking';
import { read, write } from '../storage';
import { placeAt, type Way } from './way';
import './ride.css';

interface Props {
  map: MapLibre;
  /** Its number, or the name of one of others on the map. */
  id: number | string;
  kind: Line['kind'];
  model: string;
  name: string;
  /** Where it is at a moment: how far on which way. */
  spotAt: (at: number) => { way: Way; meters: number };
  facts: RideFacts;
  /** The fastest that it can go, in km/h, for the sound of its engine. */
  fastest: number;
  /** A horn bought for it. */
  isDeep?: boolean;
  /** What its trip says for the radio. Null while it has none. */
  radio: OnAir | null;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onClose: () => void;
  /** The open sea, while a ship is there. Then nobody needs the land, and the map rests. */
  sea?: ((isInside: boolean, onReady: () => void) => ReactNode) | null;
  /** Over the land, such as how a ride ends. */
  children?: ReactNode;
}

const clamp = (v: number, [low, high]: readonly [number, number]) => Math.max(low, Math.min(high, v));
/** The map stays near it, because its land comes from there. In milliseconds. */
const follows = 1500;
/** So long it takes to get dark between the land and the sea. */
const fades = 420;
/** And at most so long one waits for the last piece of land. */
const mostPatience = 7000;

/** Goes along beside a train, plane or boat, in the land of the 3D map. One turns around it with the mouse or a finger, and zooms with the wheel. Who rides says what is ridden, see CarrierRide and OtherRide. */
export function RideView({ map, id, kind, model, name, spotAt, facts, fastest, isDeep = false, radio, now, tick, onClose, sea = null, children }: Props) {
  const [hasRadio, toggleRadio] = useRadio();
  const [seat, setSeat] = useState<Seat>(() => firstSeat(id, kind, model));
  /** How much of the land is there. At 1 it stays so, because what is still missing later comes by itself. */
  const [ready, setReady] = useState(0);
  /** Whether the sea is shown now. It changes behind a short dark moment, so that nothing jumps. */
  const isSea = sea !== null;
  const [isAfloat, setAfloat] = useState(isSea);
  const [isSeaThere, setSeaThere] = useState(false);
  const isThere = isAfloat ? isSeaThere : ready >= 1;
  useEffect(() => {
    if (isSea === isAfloat) return;
    const timer = window.setTimeout(() => { setSeaThere(false); setReady(0); setAfloat(isSea); }, fades);
    return () => window.clearTimeout(timer);
  }, [isSea, isAfloat]);
  const [isLost, setLost] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const isInside = seat.place === 'inside';

  const latest = useRef({ spotAt, now });
  latest.current = { spotAt, now };
  // A little ahead, so that something quick is not past its land before that is there.
  const place = useCallback(() => { const { way, meters } = latest.current.spotAt(latest.current.now() + follows); return placeAt(way, meters); }, []);

  useEffect(() => {
    map.getContainer().classList.add('is-ridden');
    return () => map.getContainer().classList.remove('is-ridden');
  }, [map]);
  // Nobody sees the map below the sea, so it does not draw either.
  useEffect(() => {
    map.getContainer().classList.toggle('is-below-sea', isAfloat);
    return () => map.getContainer().classList.remove('is-below-sea');
  }, [map, isAfloat]);
  // The map goes there first. Its land comes, and then one sees the seat.
  useEffect(() => {
    if (isLost || isAfloat) return;
    const go = () => map.jumpTo({ center: place(), zoom: 16.5 });
    go();
    const timer = window.setInterval(go, follows);
    const began = performance.now();
    let [wait, seen] = [noWait, began];
    // On a slow device nobody waits for ever for the last piece.
    const look = window.setInterval(() => {
      const land = landOf(map);
      const now = land?.ready ?? 0;
      const isLate = performance.now() - began > mostPatience && (land?.isSitting ?? false);
      setReady((old) => (old >= 1 || isLate ? 1 : now));
      if (now >= 1 || isLate) return window.clearInterval(look);
      const next = waitOn(wait, performance.now() - seen, document.hidden);
      [wait, seen] = [next, performance.now()];
      if (next.renews) renewLand(map);
      if (next.isLost) setLost(true);
    }, 120);
    box.current?.focus({ preventScroll: true });
    return () => {
      window.clearInterval(timer);
      window.clearInterval(look);
      landOf(map)?.sit(null);
    };
  }, [map, place, isLost, isAfloat]);
  // The land can come later than this page, when the map was flat before.
  useEffect(() => { if (!isAfloat) landOf(map)?.sit(seat); }, [map, seat, tick, isAfloat]);
  const onSea = useCallback(() => { setSeaThere(true); box.current?.querySelector<HTMLElement>('.sea-view')?.focus({ preventScroll: true }); }, []);

  const turn = (left: number, up: number) => setSeat((s) => ({
    ...s, turn: s.place === 'inside' ? clamp(s.turn + left, [-limits.inside.turn, limits.inside.turn]) : (s.turn + left) % 360,
    tilt: clamp(s.tilt + up, s.place === 'inside' ? limits.inside.tilt : limits.outside.tilt),
  }));
  const zoom = (times: number) => setSeat((s) => ({ ...s, zoom: clamp(s.zoom * times, limits.outside.zoom) }));
  const held = useRef(new Map<number, { x: number; y: number }>());
  const onMove = (e: PointerEvent) => {
    const before = held.current.get(e.pointerId);
    if (!before) return;
    const [x, y] = [e.clientX - before.x, e.clientY - before.y];
    const other = [...held.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const far = (p: { x: number; y: number }) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
      zoom(far({ x: e.clientX, y: e.clientY }) / far(before));
    } else turn(isInside ? x * 0.14 : -x * 0.28, isInside ? y * 0.1 : y * 0.18);
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => { if ((e.target as Element).closest('.sea-view')) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0012)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const onKey = (e: KeyboardEvent) => {
    // At sea, its own picture knows the arrow keys.
    if (e.altKey || e.ctrlKey || e.metaKey || (isAfloat && e.key !== 'Escape')) return;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => turn(isInside ? 6 : -8, 0), ArrowRight: () => turn(isInside ? -6 : 8, 0), ArrowUp: () => turn(0, 4), ArrowDown: () => turn(0, -4),
      '+': () => zoom(1.15), '-': () => zoom(1 / 1.15), Home: () => setSeat((s) => ({ ...s, turn: 0, tilt: 0, zoom: 1 })), Escape: onClose,
    };
    if (!moves[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    moves[e.key]!();
  };
  // The browser only lets a page make a sound after a click. So it begins with the button, or with the first touch when it was on before.
  const [hasSound, setHasSound] = useState(() => read('ride-sound') === 'on');
  const sound = useRef<RideSound | null>(null);
  const silence = useCallback(() => { sound.current?.close(); sound.current = null; }, []);
  useEffect(() => silence, [silence]);
  const wake = () => {
    if (sound.current) return;
    try { sound.current = new RideSound(new AudioContext()); sound.current.begin(); } catch { /* A device without sound */ }
  };
  const toggleSound = () => {
    write('ride-sound', hasSound ? 'off' : 'on');
    if (hasSound) silence(); else wake();
    setHasSound(!hasSound);
  };
  const horn = hornOf(kind, model, isDeep);
  const blow = () => { wake(); sound.current?.horn(horn); if (!hasSound) window.setTimeout(silence, 1900); };
  const drop = (e: PointerEvent) => { held.current.delete(e.pointerId); };

  const share = facts.isMoving ? Math.min(1, facts.kmh / fastest) : 0;
  useEffect(() => { if (hasSound) sound.current?.set(mixOf(kind, model, share, isInside, facts.high !== null)); }, [hasSound, share, isInside, facts.high !== null, tick]);
  return (
    <div ref={box} className="carrier-ride" role="group" tabIndex={0} aria-label={`Ride along with ${name}. The arrow keys turn the view, plus and minus zoom, Home begins again, and Escape leaves.`} onKeyDown={onKey}
      onPointerDown={(e) => { if ((e.target as Element).closest('button')) return; if (hasSound) wake(); if (isAfloat) return; held.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={onMove} onPointerUp={drop} onPointerCancel={drop} onDoubleClick={() => setSeat((s) => ({ ...s, turn: 0, tilt: 0, zoom: 1 }))}>
      {isAfloat && sea?.(isInside, onSea)}
      <div className={`ride-veil${isSea !== isAfloat || (isAfloat && !isSeaThere) ? ' is-dark' : ''}`} aria-hidden="true" />
      {!isThere && !isAfloat && (isLost
        ? <div className="carrier-ride-wait" role="alert"><p>{lostText}</p><button type="button" className="action" onClick={() => { renewLand(map); setLost(false); }}>Try again</button></div>
        : <div className="carrier-ride-wait" role="status"><p>Preparing the ride</p><progress value={ready} aria-hidden="true" /></div>)}
      {isThere && hasRadio && radio && <RideRadio on={radio} now={tick} />}
      {isThere && children}
      <div className="carrier-ride-bar">
        <div>
          <b>{name}</b>
          <span>{facts.way}</span>
        </div>
        {facts.isMoving && <p className="carrier-ride-speed"><b>{facts.kmh}</b> km/h</p>}
        {facts.high && <p className="carrier-ride-speed">{facts.high}</p>}
        <div className="carrier-ride-buttons">
          {horn.length > 0 && <button type="button" className="plain" onClick={blow}>Horn</button>}
          <button type="button" className="plain" aria-pressed={hasSound} onClick={toggleSound}>{hasSound ? 'Sound off' : 'Sound on'}</button>
          <button type="button" className="plain" aria-pressed={hasRadio} onClick={toggleRadio}>{hasRadio ? 'Radio off' : 'Radio on'}</button>
          <button type="button" className="plain" aria-pressed={isInside} onClick={() => setSeat((s) => ({ ...s, place: isInside ? 'outside' : 'inside', turn: 0, tilt: 0 }))}>{isInside ? 'From outside' : 'From inside'}</button>
          <button type="button" className="tool" aria-label="Leave" title="Leave (Escape)" onClick={onClose}><Icon name="close" /></button>
        </div>
      </div>
    </div>
  );
}
