import type { Map as MapLibre, Marker } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { Call, ServiceTruck, Truck } from '../api';
import { clock, duration, money } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { SmallPlate } from '../numbers/SmallPlate';
import type { Roads } from '../progress';
import { CallOffer } from '../service/CallOffer';
import { type Service, callTitle, doesText, jobOf, keepsOf, openCalls, positionOf, stageOf } from '../service/service';
import { ServiceSign } from '../service/ServiceSign';
import '../service/service.css';
import { isNear } from './near';
import { Pin } from './Pin';
import { PinCard } from './PinCard';

interface Props {
  map: MapLibre;
  isShown: boolean;
  service: Service;
  companyId: number;
  /** Vehicles of all companies. */
  everybody: Truck[];
  roads: Roads;
  call: Call | undefined;
  truck: ServiceTruck | undefined;
  speed: number;
  now: () => number;
  tick: number;
  onCall: (id: number) => void;
  onTruck: (id: number) => void;
  onClose: () => void;
}

/** While it helps a vehicle that is on the map, it stands beside it. */
const beside: [number, number] = [34, 12];
/** From far away, the yard lies under the sign of its city. There, a service truck stands to the left: trucks are above, the yard is below and the name is at the right. */
const aside = 36;

/** Strangers who wait for help, and all service trucks on the road. */
export function ServiceSigns({ map, isShown, service, companyId, everybody, roads, call, truck, speed, now, tick, onCall, onTruck, onClose }: Props) {
  const pins = useRef(new Map<number, Marker>());
  const away = service.trucks.filter((t) => { const job = jobOf(t, tick); return job && roads.has(job.routeId); });
  const latest = useRef({ away, roads, now });
  latest.current = { away, roads, now };
  useEffect(() => {
    if (!isShown) return;
    let frame = requestAnimationFrame(function draw() {
      frame = requestAnimationFrame(draw);
      const { away, roads, now } = latest.current;
      for (const { id, job } of away) {
        const pin = pins.current.get(id);
        if (!pin || !job) continue;
        const road = roads.get(job.routeId)!;
        const at = positionOf(job, road, now());
        pin.setLngLat(at);
        // It comes back to its road softly while it drives away.
        const far = isNear(map) ? aside : map.project(at).dist(map.project([road[0]![0], road[0]![1]]));
        pin.setOffset(job.truckId !== null && stageOf(job, now()) === 'works' ? beside : [Math.min(0, far - aside), 0]);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [map, isShown]);
  const job = truck && jobOf(truck, tick);
  const road = job && roads.get(job.routeId);
  const at = job && road && positionOf(job, road, tick);
  const isOwn = truck?.companyId === companyId;
  return (
    <>
      {openCalls(service.calls, tick).map((c) => {
        const text = `${callTitle(c)}${c.near ? `, near ${c.near}` : ''}. You keep ${money(keepsOf(c))}`;
        return (
          <Pin key={`call ${c.id}`} map={map} at={[c.lon, c.lat]} layer={c === call ? 5 : 3}>
            <button type="button" className="call-pin" data-choice={`call-${c.id}`} aria-label={text} title={text} aria-pressed={c === call} onClick={() => onCall(c.id)}><Icon name="wrench" /></button>
          </Pin>
        );
      })}
      {away.map((t) => {
        const text = `${t.companyId === companyId ? `Your service truck ${t.name}` : `Service truck ${t.name}, ${t.companyName}`}. ${doesText(t, tick, everybody, companyId)}`;
        return (
          <Pin key={t.id} map={map} at={positionOf(t.job!, roads.get(t.job!.routeId)!, tick)} layer={t.companyId === companyId ? 4 : 2} onReady={(m) => { if (m) pins.current.set(t.id, m); else pins.current.delete(t.id); }}>
            <button type="button" className="service-pin" data-choice={`service-${t.id}`} aria-label={text} title={text} aria-pressed={t.id === truck?.id} onClick={() => onTruck(t.id)}><ServiceSign isForeign={t.companyId !== companyId} /></button>
          </Pin>
        );
      })}
      {call && (
        <PinCard map={map} id={call.id} lon={call.lon} lat={call.lat} title={callTitle(call)} onClose={onClose}>
          {call.near && <p>Near {call.near}</p>}
          <CallOffer call={call} trucks={service.trucks} speed={speed} now={tick} onSent={(t) => onTruck(t.id)} />
        </PinCard>
      )}
      {truck && job && at && (
        <PinCard map={map} id={truck.id} lon={at[0]} lat={at[1]} title={isOwn ? truck.name : truck.companyName} onClose={onClose}>
          <SmallPlate plate={truck.plate} />
          <p>{doesText(truck, tick, everybody, companyId)}</p>
          <dl className="load">
            <dt>Service truck</dt><dd>{isOwn ? 'Yours' : truck.name}</dd>
            {isOwn && <><dt>Back at</dt><dd>{clock(job.backAt)}, in {duration(job.backAt - tick)}</dd></>}
            {isOwn && job.kind !== 'own' && job.pays !== null && job.costs !== null && <><dt>You keep</dt><dd>{money(job.pays - job.costs)}</dd></>}
          </dl>
          {!isOwn && <div className="card-actions"><Link to={{ panel: 'home', visit: truck.companyId, yard: truck.yardId }} className="plain">Visit the yard</Link></div>}
        </PinCard>
      )}
    </>
  );
}
