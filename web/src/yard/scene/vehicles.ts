import { Group, type Mesh } from 'three';
import { createFairyLights } from '../models/christmas';
import { freeShapes } from '../models/kit';
import { parked, solid } from '../models/materials';
import { createVehicle, freeVehicle } from '../models/vehicle';
import { type Places, samePlaces } from '../places';
import { type Measures, parking, sizeOf } from '../plan';
import type { Model, Models } from '../vehicle';
import { comingHome, leavingHome, type PartPlace, secondsIn, secondsOut } from './drive';

interface Move { id: number; place: number; way: 'in' | 'out' }

/** What has to happen so that the vehicles stand in their new places. A place is left before the next one takes it. */
export function movesBetween(before: Places, after: Places): Move[] {
  const changed = (a: Places, b: Places, way: Move['way']): Move[] => [...a].filter(([id, place]) => b.get(id) !== place).map(([id, place]) => ({ id, place, way }));
  return [...changed(before, after, 'out'), ...changed(after, before, 'in')];
}

/** Vehicles with the same key look the same and share their shapes. */
const keyOf = ({ vehicle }: Model) => JSON.stringify(vehicle);

interface Shown { key: string; parts: Group[] }

/** The vehicles of the player. One at a time drives in or out, and the others wait. */
export class Vehicles {
  readonly group = new Group();
  private shapes = new Map<string, Group[]>();
  private shown = new Map<number, Shown>();
  private models: Models = new Map();
  /** Where the vehicles stand when all of them have arrived. */
  private places: Places = new Map();
  private moves: Move[] = [];
  private seconds = 0;
  /** One string of lights for each size of vehicle, which all of them share. */
  private fairyLights = new Map<Measures, Group>();
  private isChristmas = false;

  constructor(private onParked: (places: Places) => void) {}

  get isMoving(): boolean {
    return this.moves.length > 0;
  }

  /** True after the first metre of a way. Before that, a vehicle can still wait. */
  get isUnderWay(): boolean {
    return this.seconds > 0;
  }

  /** Builds the shapes for a vehicle before they are needed, because that takes some milliseconds. */
  prepare(model: Model): void {
    const key = keyOf(model);
    if (!this.shapes.has(key)) this.shapes.set(key, createVehicle(model.vehicle));
  }

  /** Hangs lights on all vehicles, or takes them down. Returns false when they are already as they should be. */
  setChristmas(isChristmas: boolean): boolean {
    if (isChristmas === this.isChristmas) return false;
    this.isChristmas = isChristmas;
    for (const [id, { parts }] of [...this.shown]) this.repaint(id, parts);
    if (!isChristmas) this.freeFairyLights();
    return true;
  }

  private lightsFor({ vehicle }: Model): Group | undefined {
    if (!this.isChristmas) return;
    const size = sizeOf(vehicle.model);
    if (!this.fairyLights.has(size)) this.fairyLights.set(size, createFairyLights(vehicle.model));
    return this.fairyLights.get(size)!.clone();
  }

  private freeFairyLights(): void {
    for (const lights of this.fairyLights.values()) freeShapes(lights);
    this.fairyLights.clear();
  }

  /** Returns false when nothing has changed. */
  setPlaces(places: Places, models: Models, mayDrive: boolean): boolean {
    this.models = models;
    const repainted = [...this.shown].filter(([id, { key }]) => models.has(id) && keyOf(models.get(id)!) !== key);
    for (const [id, { parts }] of repainted) this.repaint(id, parts);
    if (samePlaces(places, this.places)) return repainted.length > 0;
    const next = movesBetween(this.places, places);
    this.places = places;
    // Nobody waits for a long line of vehicles, or for one that turns around in the gate.
    const isSimple = this.moves.length + next.length <= 2 && !next.some(({ id }) => this.moves.some((m) => m.id === id));
    if (mayDrive && isSimple) this.moves.push(...next);
    else this.settle();
    this.report();
    return true;
  }

  /** Puts every vehicle where it belongs, without driving. */
  settle(): void {
    this.moves = [];
    this.seconds = 0;
    for (const id of [...this.shown.keys()]) if (!this.places.has(id)) this.remove(id);
    for (const [id, place] of this.places) this.park(id, place);
    this.report();
  }

  /** Lets the first vehicle drive on. Returns the place where it has just arrived. */
  drive(seconds: number): number | undefined {
    const [move] = this.moves;
    if (!move) return;
    this.seconds += seconds;
    const { kind } = parking[move.place]!;
    const poses = (move.way === 'in' ? comingHome : leavingHome)(move.place, this.seconds);
    this.partsOf(move.id).forEach((part, i) => {
      put(part, poses[i]!);
      switchLights(part, true);
    });
    if (this.seconds < (move.way === 'in' ? secondsIn : secondsOut)[kind]) return;
    this.moves.shift();
    this.seconds = 0;
    if (move.way === 'in') this.park(move.id, move.place);
    else this.remove(move.id);
    this.report();
    return move.way === 'in' ? move.place : undefined;
  }

  dispose(): void {
    for (const parts of this.shapes.values()) freeVehicle(parts);
    this.shapes.clear();
    this.freeFairyLights();
  }

  private park(id: number, place: number): void {
    for (const part of this.partsOf(id)) {
      put(part, parking[place]!);
      switchLights(part, false);
    }
  }

  /** Tells which vehicles stand still. */
  private report(): void {
    this.onParked(new Map([...this.places].filter(([id]) => !this.moves.some((m) => m.id === id))));
  }

  private partsOf(id: number): Group[] {
    const known = this.shown.get(id);
    if (known) return known.parts;
    const model = this.models.get(id)!;
    this.prepare(model);
    const key = keyOf(model);
    const parts = this.shapes.get(key)!.map((part) => part.clone());
    const lights = this.lightsFor(model);
    if (lights) parts.at(-1)!.add(lights);
    this.shown.set(id, { key, parts });
    this.group.add(...parts);
    return parts;
  }

  /** Builds a vehicle again where it is, in its new look. */
  private repaint(id: number, old: Group[]): void {
    this.remove(id);
    this.partsOf(id).forEach((part, i) => {
      const from = old[i];
      if (!from) return;
      part.position.copy(from.position);
      part.rotation.copy(from.rotation);
      switchLights(part, (from.children[0] as Mesh).material === solid);
    });
  }

  private remove(id: number): void {
    const gone = this.shown.get(id);
    if (!gone) return;
    this.group.remove(...gone.parts);
    this.shown.delete(id);
    if ([...this.shown.values()].some(({ key }) => key === gone.key)) return;
    freeVehicle(this.shapes.get(gone.key) ?? []);
    this.shapes.delete(gone.key);
  }
}

function put(part: Group, { x, z, turn, above = 0, nod = 0 }: PartPlace): void {
  part.position.set(x, above, z);
  part.rotation.set(0, (turn * Math.PI) / 180, (nod * Math.PI) / 180);
}

/** Parked vehicles are dark at night. The first part of a model is its body, and the rest is the light around its lamps. Only fairy
 * lights and pictures, which are groups of their own, are always there. */
function switchLights(model: Group, isOn: boolean): void {
  const [body, ...glow] = model.children;
  (body as Mesh).material = isOn ? solid : parked;
  for (const part of glow) part.visible = isOn || part instanceof Group;
}
