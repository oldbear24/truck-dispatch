import { type CSSProperties, memo, type PointerEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSize } from '../hooks/useSize';
import { type Free, type Spot, frameFor, limitTurn, truckOutline, turned } from './framing';
import { css, hourOf, lightAt } from './light';
import { homeText, park, type Places, samePlaces, type YardTruck } from './places';
import { truckPlaces } from './plan';
import { Still, stillOutline } from './Still';
import { useScene } from './useScene';
import './yard.css';

interface Props {
  /** The time in the game in milliseconds, as its clock shows it. */
  gameTime: number;
  /** All trucks of the player. */
  trucks: readonly YardTruck[];
  /** The part of the yard that nothing covers, in pixels from its top left corner. All of it when it is missing. */
  free?: Free;
  /** Set this while the yard is hidden. Nothing is drawn then, and it is back at once afterwards. */
  isPaused?: boolean;
  onSelectTruck?: (id: number) => void;
}

/**
 * The player's yard in 3D, with the light of the game clock and the trucks that are at home. It fills its parent, which
 * needs a position and a size. Keep it mounted and pause it while something else is shown.
 *
 *     <YardView gameTime={gameTime} trucks={trucks} free={free} isPaused={panel !== 'home'} onSelectTruck={showTruck} />
 */
export const YardView = memo(Yard, (old, now) => old.isPaused === true && now.isPaused === true);

const steps: Record<string, { around: number; above: number }> = {
  ArrowLeft: { around: 6, above: 0 }, ArrowRight: { around: -6, above: 0 }, ArrowUp: { around: 0, above: 3 }, ArrowDown: { around: 0, above: -3 },
};

function Yard({ gameTime, trucks, free, isPaused = false, onSelectTruck }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const measured = useSize(box);
  const size = measured?.width && measured.height ? measured : null;
  const isHidden = useSyncExternalStore(onVisibility, () => document.hidden);
  const light = lightAt(hourOf(gameTime));

  const kept = useRef<Places>(new Map());
  const parkedNow = park(kept.current, trucks);
  if (!samePlaces(parkedNow, kept.current)) kept.current = parkedNow;
  const places = kept.current;

  // The player can turn the view a little, by dragging or with the arrow keys.
  const [turn, setTurn] = useState({ around: 0, above: 0 });
  const [grip, setGrip] = useState<{ x: number; y: number; turn: typeof turn } | null>(null);
  const isTurning = useRef(false);
  const { left = 0, top = 0, right = size?.width ?? 0, bottom = size?.height ?? 0 } = free ?? {};
  const base = useMemo(() => size && frameFor(size, { left, top, right, bottom }), [size, left, top, right, bottom]);
  const frame = useMemo(() => base && turned(base, turn), [base, turn]);

  const [standing, setStanding] = useState<Places>(places);
  const shown = useScene({ host, picture: size && frame && { size, frame, light, places }, isActive: !isPaused && !isHidden, onParked: setStanding });
  const marks = size && frame && onSelectTruck && shown !== 'nothing'
    ? trucks.flatMap(({ id, number }) => {
      const place = places.get(id);
      if (place === undefined || (shown === '3d' && standing.get(id) !== place)) return []; // away, or still driving
      return { id, number, ...(shown === '3d' ? truckOutline(frame, size, truckPlaces[place]!) : stillOutline({ left, top, right, bottom }, place)) };
    })
    : [];

  const onMove = (e: PointerEvent) => {
    if (!grip) return;
    if (!e.buttons) return setGrip(null); // released outside of the yard
    const [x, y] = [e.clientX - grip.x, e.clientY - grip.y];
    if (!isTurning.current && Math.hypot(x, y) < 5) return;
    isTurning.current = true;
    box.current!.setPointerCapture(e.pointerId);
    setTurn(limitTurn({ around: grip.turn.around + x * 0.12, above: grip.turn.above + y * 0.08 }));
  };
  const canTurn = shown === '3d';

  return (
    <div ref={box} className={`yard is-${shown}${grip ? ' is-held' : ''}`} style={{ background: ground(light) }}
      {...(canTurn && {
        role: 'group', 'aria-label': 'Your yard. The arrow keys turn the view.', tabIndex: 0,
        onPointerDown: (e) => { if (e.button === 0) { isTurning.current = false; setGrip({ x: e.clientX, y: e.clientY, turn }); } },
        onPointerMove: onMove, onPointerUp: () => setGrip(null), onPointerCancel: () => setGrip(null),
        // The end of a drag is not a click on the truck below it. A click with the keyboard has no detail.
        onClickCapture: (e) => { if (isTurning.current && e.detail > 0) e.stopPropagation(); },
        onKeyDown: (e) => {
          const step = steps[e.key];
          if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          setTurn((t) => limitTurn({ around: t.around + step.around, above: t.above + step.above }));
        },
      })}>
      <div ref={host} className="yard-scene" aria-hidden="true" />
      {size && shown !== '3d' && <Still free={{ left, top, right, bottom }} size={size} light={light} places={places} />}
      <p className="sr-only">{homeText(trucks)}</p>
      {marks.map(({ id, number, outline, name }) => (
        <TruckMark key={id} number={number} outline={outline} name={name} onSelect={() => onSelectTruck!(id)} />
      ))}
    </div>
  );
}

/** A truck that can be chosen. The button has its shape on the screen, and a name that appears above it. */
function TruckMark({ number, outline, name: [x, y], onSelect }: { number: number; outline: Spot[]; name: Spot; onSelect: () => void }) {
  const [left, top] = [Math.min(...outline.map((s) => s[0])), Math.min(...outline.map((s) => s[1]))];
  const area: CSSProperties = {
    left: left - x, top: top - y, width: Math.max(...outline.map((s) => s[0])) - left, height: Math.max(...outline.map((s) => s[1])) - top,
    clipPath: `polygon(${outline.map((s) => `${(s[0] - left).toFixed(1)}px ${(s[1] - top).toFixed(1)}px`).join(', ')})`,
  };
  return (
    <button type="button" className="yard-truck" aria-label={`Truck ${number}`} style={{ left: x, top: y }} onClick={onSelect}>
      <i style={area} />
      <span><span>Truck </span>{number}</span>
    </button>
  );
}

const ground = ({ sky, horizon, above }: ReturnType<typeof lightAt>) =>
  `linear-gradient(${css(sky)}, ${css(horizon)} 45%, ${css(above, [0.2, 0.25, 0.3], 0.7)} 60%)`;

function onVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
