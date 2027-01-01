import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FlatRoom } from '../address';
import { type Level, levelAfter, recallLevel, rememberLevel } from '../garage/view/device';
import { useSize } from '../hooks/useSize';
import { type Free, project, turned } from '../yard/framing';
import { useGlide } from '../yard/useGlide';
import { useTurn } from '../yard/YardView';
import '../yard/yard.css';
import type { HomeLook, HomeSlot, Memories } from './decor/catalogue';
import type { Outside } from '../yard/outside';
import { hourOf } from '../yard/light';
import { daylightAt } from './daylight';
import { type Box, frameForRoom, frameForThing, homeRules, roomName, roomOf } from './rooms';
import type { Boxes, FlatScene } from './scene/FlatScene';
import './home.css';

/** Something in the room that one can open, such as the letters. It stands where the thing in this place is. */
export interface RoomMark { slot: HomeSlot; text: string; onOpen: () => void }
interface Props {
  look: HomeLook;
  memories: Memories;
  room: FlatRoom;
  /** For the light behind the windows. */
  gameTime: number;
  outside?: Outside;
  /** The part of the picture that nothing covers. */
  free?: Free;
  isPaused?: boolean;
  /** While the player decorates, every place has a button, and the camera goes to the open one. */
  onSelectSlot?: (slot: HomeSlot) => void;
  openSlot?: HomeSlot | null;
  marks?: readonly RoomMark[];
}

/** Half the width of the longest mark with some air, in pixels. */
const markRoom = 64;
/** The tabs are in the upper right corner, two rows on a PC and one on a phone. A mark is never below them. */
const highOf = (x: number, { left, right }: { left: number; right: number }, width: number) => (x + markRoom < right - 210 && x - markRoom > left ? 60 : width < 720 ? 92 : 134);
const key = 'truck-dispatch-home-3d';
const keyOf = (slot: HomeSlot, room: FlatRoom) => `${slot} ${room}`;

/** What stands in a room, for those who cannot see it. */
export function roomText(look: HomeLook, room: FlatRoom): string {
  const all = homeRules.fill(look, homeRules.names);
  const things = homeRules.names.filter((slot) => [room, 'both'].includes((homeRules.places[slot] as { room?: string }).room!)).flatMap((slot) => homeRules.itemOf(all[slot] ?? '')?.name ?? []);
  return `${roomName[room]}: ${things.join(', ')}.`;
}

type Shown = 'nothing' | '3d' | 'still';
type Kit = typeof import('./scene/FlatScene');

/** The own flat, open at the front as a doll's house. It takes the place of the yard while it is open, with the same camera and the same buttons. */
export function FlatView({ look, memories, room, gameTime, outside, free, isPaused = false, onSelectSlot, openSlot = null, marks = [] }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const measured = useSize(box);
  const size = measured?.width && measured.height ? measured : null;
  const { turn, isHeld, handlers } = useTurn(box);
  const { left = 0, top = 0, right = size?.width ?? 0, bottom = size?.height ?? 0 } = free ?? {};

  const [level, setLevel] = useState<Level>(() => (recallLevel() === 'still' ? 'still' : recallLevel(Date.now(), key) ?? 'full'));
  const [kit, setKit] = useState<Kit | null>(null);
  const [isReady, setIsReady] = useState(false);
  const scene = useRef<FlatScene | null>(null);

  const light = daylightAt(hourOf(gameTime), outside);
  const lit = useMemo(() => light, [light.sky.join(), light.day]);

  // A parent may pass new objects with the same things every time.
  const seen = JSON.stringify([look, memories]);
  const things = useMemo(() => JSON.parse(seen) as [HomeLook, Memories], [seen]);
  const boxes: Boxes | null = useMemo(() => kit?.boxesOf(...things) ?? null, [kit, things]);

  useEffect(() => {
    if (isPaused || kit) return;
    let isGone = false;
    import('./scene/FlatScene').then((made) => { if (!isGone) setKit(made); }, (e) => console.warn('The flat cannot be shown.', e));
    return () => { isGone = true; };
  }, [isPaused, kit]);
  useEffect(() => {
    if (!kit || level === 'still') return;
    try {
      const made = new kit.FlatScene(level, () => { console.warn('The flat is shown as a drawing: the graphics card has dropped the picture.'); setLevel('still'); });
      scene.current = made;
      host.current!.append(made.canvas);
      setIsReady(true);
      return () => { scene.current = null; setIsReady(false); made.dispose(); };
    } catch (e) {
      console.warn('The flat is shown as a drawing.', e);
      setLevel('still');
    }
  }, [kit, level]);

  const open = openSlot && boxes?.get(keyOf(openSlot, roomOf(openSlot, room)));
  const openKey = open && JSON.stringify(open);
  const base = useMemo(() => {
    if (!size) return null;
    const area = { left, top, right, bottom };
    return openKey ? frameForThing(size, area, JSON.parse(openKey) as Box, room) : frameForRoom(size, area, room);
  }, [size, left, top, right, bottom, room, openKey]);
  const goal = useMemo(() => base && turned(base, turn), [base, turn]);
  const frame = useGlide(goal, `${room} ${openSlot}`, level !== 'still');

  const shape = useMemo(() => (kit && level === 'still' ? kit.shapeOf(...things, lit) : null), [kit, level, things, lit]);
  useEffect(() => () => shape?.dispose(), [shape]);
  useLayoutEffect(() => { if (isReady) scene.current?.furnish(...things, lit); }, [isReady, things, lit]);

  const wasMeasured = useRef(recallLevel(Date.now(), key) !== null);
  useEffect(() => {
    if (!isReady || !frame || !size || wasMeasured.current || document.hidden || isPaused || level === 'still') return;
    wasMeasured.current = true;
    const next = levelAfter(level, scene.current!.measure(frame, size));
    if (next === level) return rememberLevel(level, key);
    wasMeasured.current = false;
    if (next === 'still') rememberLevel(next, key);
    setLevel(next);
  }, [isReady, frame !== null, size, level, isPaused]);

  // One new picture when something has changed, and never more than one in a frame
  useLayoutEffect(() => {
    if (!frame || !size || isPaused) return;
    const next = requestAnimationFrame(() => {
      if (shape && still.current) kit!.paintShape(still.current, shape, frame, size, lit.day);
      else scene.current?.draw(frame, size);
    });
    return () => cancelAnimationFrame(next);
  }, [frame, size, isPaused, isReady, things, lit, shape, kit]);

  const shown: Shown = shape ? 'still' : isReady ? '3d' : 'nothing';
  const taken = homeRules.fill(look, homeRules.names);
  const spotOf = (slot: HomeSlot, isAbove = false): [number, number] | null => {
    const at = boxes?.get(keyOf(slot, roomOf(slot, room)));
    return at && frame && size ? project(frame, size, at.min.map((v, i) => (isAbove && i === 1 ? at.max[1] : (v + at.max[i]!) / 2)) as [number, number, number]) : null;
  };
  const isHere = (slot: HomeSlot) => roomOf(slot, room) === room;
  return (
    <div ref={box} className={`yard flat-view is-${shown}${isHeld ? ' is-held' : ''}`} {...(shown !== 'nothing' && { role: 'group', 'aria-label': 'Your flat. The arrow keys turn the view.', tabIndex: 0, ...handlers })}>
      <div ref={host} className="yard-scene" aria-hidden="true" />
      {level === 'still' && <canvas ref={still} className="yard-still" aria-hidden="true" />}
      <p className="sr-only">{roomText(look, room)}</p>
      {onSelectSlot && homeRules.names.filter(isHere).map((slot) => {
        const at = spotOf(slot);
        return at && <button key={slot} type="button" className={taken[slot] ? 'yard-spot is-taken' : 'yard-spot'} aria-label={homeRules.places[slot].name} aria-pressed={slot === openSlot} style={{ left: at[0], top: at[1] }} onClick={() => onSelectSlot(slot)} />;
      })}
      {!onSelectSlot && marks.filter((m) => isHere(m.slot)).map(({ slot, text, onOpen }) => {
        const at = spotOf(slot, true);
        return at && <button key={text} type="button" className="flat-mark" style={{ left: Math.max(left + markRoom, Math.min(at[0], right - markRoom)), top: Math.max(top + highOf(at[0], { left, right }, size!.width), at[1]) }} onClick={onOpen}>{text}</button>;
      })}
    </div>
  );
}
