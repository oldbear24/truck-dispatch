import { type CataloguePart, type PartId, partOf, parts, type Slot, slots } from './parts';
import { modelOf, type Vehicle, type VehicleId } from './vehicles';

/** What is in each place of a vehicle. Empty places are missing. */
export type Fitted = Partial<Record<Slot, PartId>>;

const slotNames = Object.keys(slots) as Slot[];

/** All parts that can be put in a place of a model, whatever else is on the vehicle. */
export const partsFor = (model: VehicleId, slot: Slot): CataloguePart[] =>
  parts.filter((p) => (p.slots as readonly Slot[]).includes(slot) && (p.fits as readonly VehicleId[]).includes(model));

/** The places that a model has. */
export const slotsOf = (model: VehicleId): Slot[] => slotNames.filter((slot) => partsFor(model, slot).length > 0);

/** The parts that are on a vehicle: the standard ones, and what the player has changed. */
export function fittedOn({ model, parts: chosen }: Pick<Vehicle, 'model' | 'parts'>): Fitted {
  const fitted: Fitted = { ...modelOf(model).standard };
  for (const [slot, id] of Object.entries(chosen ?? {}) as [Slot, PartId | null | undefined][]) {
    if (id) fitted[slot] = id;
    else if (id === null) delete fitted[slot];
  }
  return fitted;
}

const isExcluded = (a: CataloguePart, b: CataloguePart) => Boolean(a.excludes?.includes(b.id) || b.excludes?.includes(a.id));

export type Problem =
  /** It is not in the catalogue, or not made for this place or model. */
  | { kind: 'does not fit'; slot: Slot; part: string }
  | { kind: 'missing'; slot: Slot }
  | { kind: 'exclude each other'; parts: [PartId, PartId] };

/** Everything that is wrong with a combination. Empty when it is allowed. */
export function problemsOf(vehicle: Pick<Vehicle, 'model' | 'parts'>): Problem[] {
  const fitted = fittedOn(vehicle);
  const problems: Problem[] = [];
  const good: CataloguePart[] = [];
  for (const [slot, id] of Object.entries(fitted) as [Slot, PartId][]) {
    const part = partsFor(vehicle.model, slot).find((p) => p.id === id);
    if (part) good.push(part);
    else problems.push({ kind: 'does not fit', slot, part: id });
  }
  for (const slot of slotsOf(vehicle.model)) if (slots[slot].isNeeded && !fitted[slot]) problems.push({ kind: 'missing', slot });
  good.forEach((a, i) => good.slice(i + 1).forEach((b) => {
    if (isExcluded(a, b)) problems.push({ kind: 'exclude each other', parts: [a.id, b.id] });
  }));
  return problems;
}

export const isAllowed = (vehicle: Pick<Vehicle, 'model' | 'parts'>) => problemsOf(vehicle).length === 0;

export interface Change {
  slot: Slot;
  from?: PartId;
  to?: PartId;
  /** Only when the player did not choose this change: the part that needs it. */
  because?: PartId;
}

/**
 * Puts a part in a place, or empties it with null. Whatever cannot stay goes back to standard, or away if the standard
 * part cannot stay either. Returns the new vehicle with everything that changes, so that a shop can show it before the
 * player agrees. Null when the part does not fit, or when a needed part would be missing.
 */
export function swap<V extends Pick<Vehicle, 'model' | 'parts'>>(vehicle: V, slot: Slot, id: PartId | null): { vehicle: V; changes: Change[] } | null {
  const { model } = vehicle;
  const before = fittedOn(vehicle);
  const after: Fitted = { ...before };
  if (id === null) {
    if (slots[slot].isNeeded) return null;
    delete after[slot];
  } else {
    const part = partsFor(model, slot).find((p) => p.id === id);
    if (!part) return null;
    after[slot] = id;
    for (const [other, otherId] of Object.entries(before) as [Slot, PartId][]) {
      if (other === slot || !isExcluded(part, partOf(otherId)!)) continue;
      const others = Object.entries(after).filter(([s]) => s !== other).map(([, p]) => partOf(p)!);
      const mayStay = (p: CataloguePart) => !others.some((o) => isExcluded(p, o));
      const standard = modelOf(model).standard[other];
      const candidates = [...(standard ? [partOf(standard)!] : []), ...(slots[other].isNeeded ? partsFor(model, other) : [])];
      const next = candidates.find(mayStay);
      if (next) after[other] = next.id;
      else if (slots[other].isNeeded) return null;
      else delete after[other];
    }
  }
  const changes = slotNames.flatMap((s): Change[] => {
    if (before[s] === after[s]) return [];
    return [{ slot: s, ...(before[s] && { from: before[s] }), ...(after[s] && { to: after[s] }), ...(s !== slot && id && { because: id }) }];
  });
  // Only what differs from standard is stored.
  const { standard } = modelOf(model);
  const chosen: Partial<Record<Slot, PartId | null>> = {};
  for (const s of slotNames) if (after[s] !== standard[s]) chosen[s] = after[s] ?? null;
  return { vehicle: { ...vehicle, parts: chosen }, changes };
}

/** The models that can pull a trailer, and the trailers. */
export const canPull = (vehicle: VehicleId, trailer: VehicleId) => modelOf(vehicle).kind === 'tractor' && modelOf(trailer).kind === 'trailer';
