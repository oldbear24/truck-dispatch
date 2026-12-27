import { Group, type Mesh } from 'three';
import { freeShapes } from '../models/kit';
import { parked, solid } from '../models/materials';
import { createTractor } from '../models/tractor';
import { createTrailer } from '../models/trailer';
import { type Places, samePlaces } from '../places';
import { type Place, truckPlaces } from '../plan';
import { comingHome, leavingHome, secondsIn, secondsOut } from './drive';

const paint = '#ffab1a';

interface Move { id: number; place: number; way: 'in' | 'out' }

/** What has to happen so that the trucks stand in their new places. A place is left before the next truck takes it. */
export function movesBetween(before: Places, after: Places): Move[] {
  const changed = (a: Places, b: Places, way: Move['way']): Move[] => [...a].filter(([id, place]) => b.get(id) !== place).map(([id, place]) => ({ id, place, way }));
  return [...changed(before, after, 'out'), ...changed(after, before, 'in')];
}

/** The trucks of the player. One at a time drives in or out, and the others wait. */
export class Trucks {
  readonly group = new Group();
  private models: Group[] = [];
  private shown = new Map<number, [tractor: Group, trailer: Group]>();
  /** Where the trucks stand when all of them have arrived. */
  private places: Places = new Map();
  private moves: Move[] = [];
  private seconds = 0;

  constructor(private onParked: (places: Places) => void) {}

  build(): Group {
    this.models = [createTractor(paint), createTrailer(paint)];
    return this.group;
  }

  get isMoving(): boolean {
    return this.moves.length > 0;
  }

  /** Returns false when nothing has changed. */
  setPlaces(places: Places, mayDrive: boolean): boolean {
    if (samePlaces(places, this.places)) return false;
    const next = movesBetween(this.places, places);
    this.places = places;
    // Nobody waits for a long line of trucks, or for one that turns around in the gate.
    const isSimple = this.moves.length + next.length <= 2 && !next.some(({ id }) => this.moves.some((m) => m.id === id));
    if (mayDrive && isSimple) this.moves.push(...next);
    else this.settle();
    this.report();
    return true;
  }

  /** Puts every truck where it belongs, without driving. */
  settle(): void {
    this.moves = [];
    this.seconds = 0;
    for (const id of [...this.shown.keys()]) if (!this.places.has(id)) this.remove(id);
    for (const [id, place] of this.places) this.park(id, place);
    this.report();
  }

  /** Lets the first truck drive on. */
  drive(seconds: number): void {
    const [move] = this.moves;
    if (!move) return;
    this.seconds += seconds;
    const place = truckPlaces[move.place]!;
    const { tractor, trailer } = (move.way === 'in' ? comingHome : leavingHome)(place, this.seconds);
    const parts = this.partsOf(move.id);
    put(parts[0], tractor);
    put(parts[1], trailer);
    for (const part of parts) switchLights(part, true);
    if (this.seconds < (move.way === 'in' ? secondsIn : secondsOut)) return;
    this.moves.shift();
    this.seconds = 0;
    if (move.way === 'in') this.park(move.id, move.place);
    else this.remove(move.id);
    this.report();
  }

  dispose(): void {
    for (const model of this.models) freeShapes(model);
  }

  private park(id: number, place: number): void {
    for (const part of this.partsOf(id)) {
      put(part, truckPlaces[place]!);
      switchLights(part, false);
    }
  }

  /** Tells which trucks stand still. */
  private report(): void {
    this.onParked(new Map([...this.places].filter(([id]) => !this.moves.some((m) => m.id === id))));
  }

  /** All trucks share the shapes of the first one. */
  private partsOf(id: number): [Group, Group] {
    let parts = this.shown.get(id);
    if (!parts) {
      parts = [this.models[0]!.clone(), this.models[1]!.clone()];
      this.shown.set(id, parts);
      this.group.add(...parts);
    }
    return parts;
  }

  private remove(id: number): void {
    this.group.remove(...(this.shown.get(id) ?? []));
    this.shown.delete(id);
  }
}

function put(part: Group, { x, z, turn }: Place): void {
  part.position.set(x, 0, z);
  part.rotation.y = (turn * Math.PI) / 180;
}

/** Parked trucks are dark at night. The first part of a model is its body, and the rest is the light around its lamps. */
function switchLights(model: Group, isOn: boolean): void {
  const [body, ...glow] = model.children as Mesh[];
  body!.material = isOn ? solid : parked;
  for (const part of glow) part.visible = isOn;
}
