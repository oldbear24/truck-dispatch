import type { Map as MapLibre } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { clock } from '../format';
import { lookOfOther } from '../map3d/others';
import { heightAt } from './flight';
import { airportOf, callOf, type Other, otherFacts, otherIn, otherName, otherWay } from './others';
import type { OnAir } from './radio';
import { RideView } from './RideView';
import { isThere, spotOfOther } from './traffic';
import { kindOf } from './words';
import type { Air } from '../map/land';
import type { LngLat } from '../map/style';
import { lineFor, wayOfLine } from './carrier';
import { isShipAtSea, type ShipNow, ShipSea } from './ShipSea';

interface Props {
  map: MapLibre;
  other: Other;
  quick: number;
  now: () => number;
  tick: number;
  /** Somebody else of the same kind, for when this one has arrived. */
  next: Other | undefined;
  onNext: (other: Other) => void;
  onClose: () => void;
  airAt: (place: LngLat) => Air;
}
const fastest = { train: 160, plane: 800, boat: 20, ship: 30 } as const;

/** A ride with one of others. It has the same views, and when it has arrived, one can go on with the next one. */
export function OtherRide({ map, other, quick, now, tick, next, onNext, onClose, airAt }: Props) {
  // After it has arrived, the traffic forgets it. The ride stays where it was until somebody decides.
  const { line, movement } = other;
  const way = wayOfLine(lineFor(line, movement.isSheltered));
  const last = movement.parts.at(-1)!.endsAt - 1;
  const spotAt = (at: number) => spotOfOther(movement, way, Math.min(at, last));
  const spot = spotAt(tick);
  const { does, arrivesAt, ...facts } = otherFacts(movement, line, Math.min(tick, last), quick, line.kind === 'plane' ? heightAt(spot.way, spot.meters) : null);
  const isOver = !isThere(movement, tick);
  const name = otherName(movement);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (isOver) button.current?.focus({ preventScroll: true }); }, [isOver]);
  const { start, goal } = otherWay(movement, line);
  const [first, end] = movement.isBack ? [line.stops[1], line.stops[0]] : line.stops;
  const airport = line.kind === 'plane' && !movement.isPlayer ? airportOf(movement, line)?.id : undefined;
  const radio: OnAir = { kind: line.kind, line: line.id, me: callOf(movement), parts: movement.parts, start, goal, from: airport ?? first.id, to: airport ?? end.id, hasFreight: movement.model !== 'passenger', seed: movement.id };
  const ship: ShipNow | null = line.kind === 'ship' ? { line, parts: movement.parts, isBack: movement.isBack, isSheltered: movement.isSheltered === true, look: lookOfOther('ship', movement.model, movement.look), loads: [], places: 0, airAt } : null;
  return (
    <RideView sea={ship && !isOver && isShipAtSea(ship, tick) ? (isInside, onReady) => <ShipSea ship={ship} tick={tick} isInside={isInside} onReady={onReady} /> : null} map={map} id={otherIn(line.id, movement.id)} kind={line.kind} model={lookOfOther(line.kind, movement.model, movement.look).model!} name={name} spotAt={spotAt} radio={radio} now={now} tick={tick} onClose={onClose}
      facts={{ ...facts, way: `${does}${arrivesAt ? `, there at ${clock(arrivesAt)}` : ''}` }} fastest={fastest[line.kind]}>
      {isOver && (
        <section className="ride-over" role="status">
          <p><b>That was the ride.</b> It has reached the end of its way here.</p>
          <div className="buttons">
            {next && <button ref={button} type="button" className="action" onClick={() => onNext(next)}>Ride with the next {kindOf[line.kind].low}</button>}
            <button ref={next ? undefined : button} type="button" className="plain" onClick={onClose}>Back to the map</button>
          </div>
        </section>
      )}
    </RideView>
  );
}
