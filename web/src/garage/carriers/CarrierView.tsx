import type { Aim } from '../view/camera';
import type { CarePart } from '../catalogue/maintenance';
import { VehicleView } from '../view/VehicleView';
import { type CarrierLook, carrierParts } from './look';
import { wornAs } from './worn';

interface Props {
  look: CarrierLook;
  /** What the parts are called, in the order in which one goes through them. Without it, no part can be chosen. */
  names?: Readonly<Record<string, string>>;
  /** The part that is chosen now, in the words of `carrierParts`. */
  part?: string | null;
  onSelectPart?: (part: string | null) => void;
  isPaused?: boolean;
  areLampsOn?: boolean;
  aim?: Aim | null;
  isInPage?: boolean;
}

/** A boat is so long that one begins at its bridge, and sees the rest when one zooms out or goes along it. */
const firsts: Partial<Record<CarrierLook['kind'], Aim>> = { boat: { around: 52, above: 15, zoom: 2.5, at: [0.2, 0.55, 0.5] } };
const words = { train: 'Locomotive', plane: 'Plane', boat: 'Boat' } as const;

/**
 * A locomotive, a plane or a boat in 3D that the player can turn and look at closely, as the trucks in `VehicleView`. It fills its parent, which
 * needs a position and a size.
 *
 *     <CarrierView look={{ ...plainLook.train, name: 'Klára' }} names={{ motors: 'Motors' }} part={part} onSelectPart={setPart} />
 */
export function CarrierView({ look, names, part = null, onSelectPart, ...rest }: Props) {
  const known: Readonly<Record<string, CarePart>> = carrierParts[look.kind];
  const parts = Object.entries(names ?? {}).flatMap(([id, name]) => (known[id] ? [{ part: known[id], name, percent: look.condition?.[id] ?? 100 }] : []));
  const own = part === null ? undefined : known[part];
  const text = `${words[look.kind]}${look.name ? ` ${look.name}` : ''}, ${look.registration}, of ${look.company}`;
  return (
    <VehicleView vehicle={wornAs(look)} carrier={{ look, parts, text }} part={own ? { of: 'vehicle', part: own } : null} {...(firsts[look.kind] && { first: firsts[look.kind]! })} {...rest}
      {...(onSelectPart && names && { onSelectPart: (chosen) => onSelectPart(chosen ? Object.keys(known).find((id) => known[id] === chosen.part) ?? null : null) })} />
  );
}
