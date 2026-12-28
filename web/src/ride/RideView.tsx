import { useEffect, useRef, useState } from 'react';
import type { Driver, RoutePoint } from '../api';
import type { Vehicle } from '../garage/catalogue/vehicles';
import { VehiclePicture } from '../garage/view/VehiclePicture';
import { useSize } from '../hooks/useSize';
import { isCalm } from '../motion';
import { recallLevel } from '../yard/device';
import type { Outside } from '../yard/outside';
import type { View } from './camera';
import type { RideScene, Status } from './scene/RideScene';
import type { GameCity } from './signs';
import './ride.css';

interface Props {
  /** The way of the truck, as the server stores it. */
  route: readonly RoutePoint[];
  /** The driving time that the truck has behind it, in milliseconds of the game. While it stands, it does not grow. */
  driven: () => number;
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
  /** The address of the folder with the heights of the land, see relief.ts. Where a file is missing, the land is flat. */
  heights?: string;
  /** The time of the year and the weather, as for the yard. */
  outside?: Outside;
  onClose: () => void;
}

/** The licence of the heights asks for exactly these words. */
const heightCredit = '© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';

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
  const [shown, setShown] = useState<'nothing' | '3d' | 'picture'>(() => (recallLevel() === 'still' ? 'picture' : 'nothing'));
  const scene = useRef<RideScene | null>(null);
  const latest = useRef({ props, view });
  latest.current = { props, view };
  const { route, vehicle, trailer = null, name, onClose } = props;
  const look = JSON.stringify([vehicle, trailer, props.driver?.face, props.driver?.age, props.outside]);

  useEffect(() => {
    if (recallLevel() === 'still') return;
    let isGone = false;
    const giveUp = () => {
      scene.current?.dispose();
      scene.current = null;
      if (!isGone) setShown('picture');
    };
    (async () => {
      const { RideScene } = await import('./scene/RideScene');
      if (isGone) return;
      const { props, view } = latest.current;
      scene.current = await RideScene.open(host.current!, {
        route: props.route, vehicle: props.vehicle, trailer: props.trailer ?? null, driver: props.driver ?? null, cities: props.cities, outside: props.outside, view, isCalm: isCalm(), map: props.map ?? `${location.origin}/tiles/region.pmtiles`, heights: props.heights ?? `${location.origin}/heights`,
        driven: () => latest.current.props.driven(), gameTime: () => latest.current.props.gameTime(), onStatus: setStatus, onLost: giveUp,
      }, () => isGone);
      scene.current?.setView(latest.current.view);
      if (scene.current) setShown('3d');
    })().catch((e) => {
      console.warn('The ride is shown without 3D.', e);
      giveUp();
    });
    return () => {
      isGone = true;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [route, look]);
  useEffect(() => scene.current?.setView(view), [view]);
  useEffect(() => { if (size) scene.current?.resize(size.width, size.height); }, [size]);

  const other: View = view === 'beside' ? 'behind' : 'beside';
  const next = status?.next[0];
  return (
    <section ref={box} className={`ride is-${shown}`} aria-label={`${name} on the road`}>
      <div ref={host} className="ride-scene" aria-hidden="true" />
      {shown === 'nothing' && <p className="ride-wait" role="status">Looking for {name} on the road …</p>}
      {shown === 'picture' && (
        <div className="ride-wait">
          <VehiclePicture vehicle={vehicle} trailer={trailer} width={320} height={190} alt="" />
          <p>{name} is on the road. This device cannot show the ride in 3D.</p>
        </div>
      )}
      {status && shown === '3d' && (
        <dl className="ride-facts">
          <div><dt>{name}</dt><dd>{status.ref && <b>{status.ref}</b>} {status.kmh} km/h</dd></div>
          {next && <div><dt>{next.name}</dt><dd>{next.km} km</dd></div>}
        </dl>
      )}
      <div className="ride-tools">
        {shown === '3d' && <button type="button" className="plain" onClick={() => setView(other)}>View from {other === 'beside' ? 'the side' : 'behind'}</button>}
        <button type="button" className="plain" onClick={onClose}>Close</button>
      </div>
      {shown === '3d' && <small className="ride-credit">Land: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>. <abbr title={heightCredit} tabIndex={0}>Heights: Copernicus</abbr></small>}
    </section>
  );
}
