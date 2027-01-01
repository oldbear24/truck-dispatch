import type { Map as MapLibre } from 'maplibre-gl';
import { spotOf } from '../map/LineSigns';
import type { Carrier, Line } from './api';
import { heightAt } from './flight';
import { rideFacts } from './rideWords';
import { RideView } from './RideView';
import { nameOf } from './words';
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
}

/** A ride with an own train, plane or boat. */
export function CarrierRide({ map, line, carrier, quick, now, tick, onClose }: Props) {
  const spotAt = (at: number) => spotOf(carrier, line, wayOf(line.points, line.meters), at);
  const spot = spotAt(tick);
  return (
    <RideView map={map} id={carrier.id} kind={line.kind} model={carrier.model} name={nameOf(line.kind, carrier)} spotAt={spotAt} now={now} tick={tick} onClose={onClose}
      facts={rideFacts(carrier, line, tick, quick, line.kind === 'plane' ? heightAt(spot.way, spot.meters) : null)}
      fastest={line.models.find((m) => m.id === carrier.model)?.fastKmh ?? 90} isDeep={carrier.look?.extras?.includes('horn-deep') ?? false} />
  );
}
