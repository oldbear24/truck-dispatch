import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Driver, RoutePoint } from '../api';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { VehiclePicture } from '../garage/view/VehiclePicture';
import { Broken } from '../Guard';
import { useSize } from '../hooks/useSize';
import { isCalm } from '../motion';
import { brokenText, waitsText } from '../road/causes';
import { recallLevel } from '../yard/device';
import type { Outside } from '../yard/outside';
import type { View } from './camera';
import type { Sticker } from './finds';
import { FoundWord, type Tapped, useTap } from './Found';
import { lostText, Looking } from './Looking';
import { shorter } from './path';
import type { RideScene, Status } from './scene/RideScene';
import type { GameCity, OpenedBorder } from './signs';
import { turnText, useTurning } from './turning';
import type { RideStage } from './stages';
import './ride.css';

interface Props {
  /** The way of the truck, as the server stores it. */
  route: readonly RoutePoint[];
  /** What the truck does on this way, in the order of time. `planOf` in stages.ts makes both from a trip. With them, one sees what stands at the road. */
  stages?: readonly RideStage[];
  /** The time of the server in Unix milliseconds, on the same clock as the stages. */
  now?: () => number;
  /** How much faster the game is than reality. */
  speed?: number;
  /** Without stages: the driving time that the truck has behind it, in milliseconds of the game. While it stands, it does not grow. */
  driven?: () => number;
  /** The time in the game in milliseconds, which decides about the light. */
  gameTime: () => number;
  vehicle: Vehicle;
  trailer?: Vehicle | null;
  /** Who drives, as the server knows the person. Without a driver, the seat is empty. */
  driver?: Pick<Driver, 'face' | 'age'> | null;
  /** Such as Božena or "Truck 3". */
  name: string;
  /** All cities of the game. The signs name those that the road comes by, and harbours stand at their ports. */
  cities: readonly GameCity[];
  /** The address of the map. */
  map?: string;
  /** The address of the folder with the heights of the land, see relief.ts. Where a file is missing, the land goes on from its nearest edge. */
  heights?: string;
  /** The time of the year and the weather, as for the yard. */
  outside?: Outside;
  /** What the truck does, in the words of the game. Without it, the ride says it itself. */
  state?: string;
  /** The small map, for the size of this view, and the button that switches it. */
  chart?: { isOn: boolean; onSwitch: () => void; draw: (size: { width: number; height: number }) => ReactNode };
  /** The vehicle of another company. */
  isOther?: boolean;
  /** Borders that the companies of this world have opened together. */
  borders?: readonly OpenedBorder[];
  /** The player has tapped something for the album. Tells whether it is new there. Without this, a tap does nothing. */
  onFound?: (sticker: Sticker) => Promise<boolean>;
  onClose: () => void;
}

/** The licence of the heights asks for exactly these words. */
const heightCredit = '© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';

/** The scene is large, so a page can load it before it knows the road. */
export const loadScene = () => import('./scene/RideScene');

/** What a truck does that stands, after its name. */
function doingText({ kind, cause, isTooHeavy }: RideStage): string {
  switch (kind) {
    case 'break': return 'takes a break';
    case 'rest': return 'rests';
    case 'trouble': return `waits ${waitsText(cause)}`;
    case 'repair': return `has ${brokenText(cause)}`;
    case 'check': return isTooHeavy ? 'is too heavy' : 'is on the scale';
    case 'loading': return 'is loading';
    case 'unloading': return 'is unloading';
    case 'swap': return 'changes the trailer';
    case 'refuel': return 'fills up';
    case 'service': return 'is in the workshop';
    default: return 'waits';
  }
}

/** Everything for which the scene has to be built again. A page may work out the same way again and again, and the weather changes on the way. */
export const startOf = ({ route, vehicle, driver, outside }: Pick<Props, 'route' | 'vehicle' | 'driver' | 'outside'>) =>
  JSON.stringify([route.length, route[0], route.at(-1), vehicle, driver?.face, driver?.age, outside?.season]);

/** What one sees, and for which start that is. */
interface Opened { start: string; shown: '3d' | 'picture' | 'lost' }
/** While something else is built, the last picture says nothing any more. */
export const shownOf = (opened: Opened | null, start: string) => (opened?.start === start ? opened.shown : 'nothing');

/**
 * A truck on its way in 3D, through the real places on the map. It fills its parent, which needs a position and a size. Load it
 * with `lazy`, because everything that it needs is only for those who open it.
 */
export function RideView(props: Props) {
  const box = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const [view, setView] = useState<View>('beside');
  const [status, setStatus] = useState<Status | null>(null);
  const [isStill] = useState(() => recallLevel() === 'still');
  const [opened, setOpened] = useState<Opened | null>(null);
  const scene = useRef<RideScene | null>(null);
  const latest = useRef({ props, view });
  latest.current = { props, view };
  const { vehicle, trailer = null, name, state, chart, onClose } = props;
  const start = startOf(props);
  const shown = isStill ? 'picture' : shownOf(opened, start);

  useEffect(() => {
    if (recallLevel() === 'still') return;
    let isGone = false;
    const giveUp = () => {
      scene.current?.dispose();
      scene.current = null;
      if (!isGone) setOpened({ start, shown: 'picture' });
    };
    (async () => {
      const loaded = await loadScene().catch(() => null);
      if (isGone) return;
      if (!loaded) return setOpened({ start, shown: 'lost' });
      const { RideScene } = loaded;
      const { props, view } = latest.current;
      scene.current = await RideScene.open(host.current!, {
        route: props.route, vehicle: props.vehicle, trailer: props.trailer ?? null, driver: props.driver ?? null, cities: props.cities, outside: props.outside, view, isOther: props.isOther ?? false, borders: props.borders ?? [], isCalm: isCalm(), map: props.map ?? `${location.origin}/tiles/region.pmtiles`, heights: props.heights ?? `${location.origin}/heights`,
        plan: { ...(props.stages && { stages: () => latest.current.props.stages ?? [] }), ...(props.driven && { driven: () => latest.current.props.driven?.() ?? 0 }) }, speed: props.speed ?? shorter, now: () => latest.current.props.now?.() ?? Date.now(), gameTime: () => latest.current.props.gameTime(), onStatus: setStatus, onLost: giveUp,
      }, () => isGone);
      scene.current?.setView(latest.current.view);
      scene.current?.setTrailer(latest.current.props.trailer ?? null);
      scene.current?.setOutside(latest.current.props.outside);
      if (scene.current) setOpened({ start, shown: '3d' });
    })().catch((e) => {
      console.warn('The ride is shown without 3D.', e);
      giveUp();
    });
    return () => {
      isGone = true;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [start]);
  useEffect(() => scene.current?.setView(view), [view]);
  useEffect(() => scene.current?.setTrailer(trailer), [JSON.stringify(trailer)]);
  useEffect(() => scene.current?.setOutside(props.outside), [JSON.stringify(props.outside)]);
  useEffect(() => { if (size) scene.current?.resize(size.width, size.height); }, [size]);

  const views: View[] = ['beside', 'behind', 'bird', ...(vehicle.dog ? ['dog' as const] : [])];
  // A narrow screen has room for one button, which goes through all views.
  const others = size && size.width < 640 ? [views[(views.indexOf(view) + 1) % views.length]!] : views.filter((v) => v !== view);
  const next = status?.next[0];
  const isAbove = view === 'bird' && shown === '3d';
  const { hands, hasTurned } = useTurning((right, down, times) => scene.current?.turn(right, down, times), isAbove, host);
  const [found, setFound] = useState<Tapped | null>(null);
  const taps = useTap(async (x, y) => {
    const { onFound } = latest.current.props;
    const what = onFound && scene.current?.tap(x, y);
    if (!what) return;
    const id = performance.now();
    setFound({ ...what, isNew: false, id });
    if (await onFound(what.sticker)) setFound((f) => (f?.id === id ? { ...f, isNew: true } : f));
  });
  return (
    <section ref={box} className={`ride is-${shown}`} aria-label={`${name} on the road`}>
      <div ref={host} className={`ride-scene${isAbove ? ' is-turning' : ''}`} {...taps} {...(isAbove ? { ...hands, tabIndex: 0, role: 'group', 'aria-label': turnText } : { 'aria-hidden': true })} />
      {isAbove && !hasTurned && <p className="ride-hint">{turnText}</p>}
      {found && size && shown === '3d' && <FoundWord key={found.id} found={found} width={size.width} onGone={(id) => setFound((f) => (f?.id === id ? null : f))} />}
      {shown === 'nothing' && <Looking name={name} />}
      {shown === 'lost' && <Broken text={lostText} onClose={onClose} />}
      {shown === 'picture' && (
        <div className="ride-wait">
          <VehiclePicture vehicle={vehicle} trailer={trailer} width={320} height={190} alt="" />
          <p>{name} is on the road. This device cannot show the ride in 3D.</p>
        </div>
      )}
      <div className="ride-top">
        {status && shown === '3d' && (
          <dl className="ride-facts">
            <div><dt>{name}</dt><dd>{status.ref && <b>{status.ref}</b>} {status.stop && !state ? doingText(status.stop) : `${status.kmh} km/h`}</dd></div>
            {next && <div><dt>{next.name}</dt><dd>{next.km} km</dd></div>}
          </dl>
        )}
        {state && <p className="ride-state" role="status">{state}</p>}
      </div>
      {chart?.isOn && size && shown === '3d' && chart.draw(size)}
      <div className="ride-tools">
        {shown === '3d' && chart && <button type="button" className="plain" aria-pressed={chart.isOn} onClick={chart.onSwitch}>Map</button>}
        {shown === '3d' && others.map((v) => <button key={v} type="button" className="plain" onClick={() => setView(v)}>{v === 'dog' ? 'Look at Colleague' : `View from ${v === 'beside' ? 'the side' : v === 'bird' ? 'above' : 'behind'}`}</button>)}
        {shown !== 'lost' && <button type="button" className="plain" onClick={onClose}>Close</button>}
      </div>
      {shown === '3d' && <small className="ride-credit">Land: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. <abbr title={heightCredit} tabIndex={0}>Heights: Copernicus</abbr></small>}
    </section>
  );
}
