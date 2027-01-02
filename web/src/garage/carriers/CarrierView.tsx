import type { Aim } from '../view/camera';
import type { CarePart } from '../catalogue/maintenance';
import { VehicleView } from '../view/VehicleView';
import { type CarrierLook, carrierParts, shownWagons } from './look';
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

/** A barge is so long that one begins at its bridge. A ship is longer, but so high that one sees nearly all of it. And a train with wagons at its locomotive. One sees the rest when one zooms out. */
const firstOf = ({ kind, model, loads, wagon }: CarrierLook): Aim | undefined =>
  (wagon ? undefined : model === 'river_old' ? undefined : kind === 'ship' ? { around: 42, above: 14, zoom: 1.3, at: [0.46, 0.5, 0.5] } : kind === 'boat' ? { around: 52, above: 15, zoom: 2.5, at: [0.2, 0.55, 0.5] } : kind === 'train' && loads?.length ? { around: 46, above: 12, zoom: 1 + Math.min(shownWagons, loads.length) * 0.55, at: [1 - 9.5 / (19.5 + Math.min(shownWagons, loads.length) * 16.2), 0.45, 0.5] } : undefined);
const words = { train: 'Locomotive', plane: 'Plane', boat: 'Boat', ship: 'Ship' } as const;

/**
 * A locomotive, a plane or a boat in 3D that the player can turn and look at closely, as the trucks in `VehicleView`. It fills its parent, which
 * needs a position and a size.
 *
 *     <CarrierView look={{ ...plainLook.train, name: 'Klára' }} names={{ motors: 'Motors' }} part={part} onSelectPart={setPart} />
 */
export function CarrierView({ look, names, part = null, onSelectPart, ...rest }: Props) {
  const known: Readonly<Record<string, CarePart>> = carrierParts[look.kind];
  const parts = Object.entries(names ?? {}).flatMap(([id, name]) => (known[id] ? [{ part: known[id], name, percent: look.condition?.[id] ?? 100 }] : []));
  const first = firstOf(look);
  const own = part === null ? undefined : known[part];
  const text = look.wagon ? 'A railway wagon' : `${words[look.kind]}${look.name ? ` ${look.name}` : ''}, ${look.registration}, of ${look.company}`;
  return (
    <VehicleView vehicle={wornAs(look)} carrier={{ look, parts, text }} part={own ? { of: 'vehicle', part: own } : null} {...(first && { first })} {...rest}
      {...(onSelectPart && names && { onSelectPart: (chosen) => onSelectPart(chosen ? Object.keys(known).find((id) => known[id] === chosen.part) ?? null : null) })} />
  );
}
