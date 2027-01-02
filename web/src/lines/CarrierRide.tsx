import type { Map as MapLibre } from 'maplibre-gl';
import { spotOf } from '../map/LineSigns';
import type { Carrier, Line } from './api';
import { heightAt } from './flight';
import type { OnAir } from './radio';
import { rideFacts } from './rideWords';
import { RideView } from './RideView';
import { nameOf, stopName } from './words';
import type { Air } from '../map/land';
import type { LngLat } from '../map/style';
import { wagonsOf } from './carrier';
import { type Colours, firstLook } from './look';
import { isShipAtSea, type ShipNow, ShipSea } from './ShipSea';
import { wayOf } from './way';

interface Props {
  map: MapLibre;
  line: Line;
  carrier: Carrier;
  /** How many times quicker than in real life the game goes. */
  quick: number;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onClose: () => void;
  /** The light and the weather at a place, for the open sea. */
  airAt: (place: LngLat) => Air;
  company: Colours;
}

/** A ride with an own train, plane or boat. */
export function CarrierRide({ map, line, carrier, quick, now, tick, onClose, airAt, company }: Props) {
  const spotAt = (at: number) => spotOf(carrier, line, wayOf(line.points, line.meters), at);
  const spot = spotAt(tick);
  const { trip } = carrier;
  const goal = trip && (trip.endsAt ?? trip.to);
  const radio: OnAir | null = trip && { kind: line.kind, line: line.id, me: nameOf(line.kind, carrier), parts: trip.parts, start: stopName(line, trip.from), goal: stopName(line, goal), from: trip.from, to: goal ?? trip.to, hold: trip.hold ?? null, emergency: trip.emergency ?? null, seed: `${trip.id}` };
  const model = line.models.find((m) => m.id === carrier.model);
  const ship: ShipNow | null = line.kind === 'ship' && trip ? {
    line, parts: trip.parts, isBack: trip.from === line.stops[1].id, isSheltered: trip.way === 'sheltered', look: { ...firstLook(line, carrier, company), loads: wagonsOf(carrier, line) }, loads: trip.loads.map(() => ({ cargo: '', isComing: false })), places: model?.maxLoads ?? 0, emergency: trip.emergency, airAt,
  } : null;
  return (
    <RideView sea={ship && isShipAtSea(ship, tick) ? (isInside, onReady) => <ShipSea ship={ship} tick={tick} isInside={isInside} onReady={onReady} /> : null} map={map} id={carrier.id} kind={line.kind} model={carrier.model} name={nameOf(line.kind, carrier)} spotAt={spotAt} radio={radio} now={now} tick={tick} onClose={onClose}
      facts={rideFacts(carrier, line, tick, quick, line.kind === 'plane' ? heightAt(spot.way, spot.meters) : null)}
      fastest={model?.fastKmh ?? 90} isDeep={carrier.look?.extras?.includes('horn-deep') ?? false} />
  );
}
