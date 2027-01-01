import { BoxGeometry, Group, type Material, Mesh, type Object3D } from 'three';
import { Model } from '../garage/models/model';
import type { YardOnLand } from '../map/land';
import { createPlots } from '../yard/models/plots';
import { createYard } from '../yard/models/yard';
import { natureOf, type Season } from '../yard/outside';
import { park } from '../yard/places';
import { middleOfTrailer, middleOfTruck, plans } from '../yard/plan';
import { modelsOf } from '../yard/vehicle';
import type { FootKind } from './footprints';

// The yards of the game at their real place: the same models as on the page Home, with their buildings and with the vehicles that are at home.

/** Where a yard or another place stands, in metres in the large frame. */
export interface Site { id: string; kind: FootKind; x: number; z: number; turn: number; high: number; low: number; /** From its front to the rails or to the middle of the river, in metres. */ out?: number }

/** So near, in metres from the camera, a yard is there. */
const [seenFrom, goneFrom, mostParked] = [2600, 3600, 14];

interface Shown { key: string; group: Group; models: Model[]; /** Where each vehicle stands, seen from the yard. */ stands: Map<number, { x: number; z: number }> }

export const yardId = (id: number): string => `yard ${id}`;

export class Yards {
  readonly group = new Group();
  private sites = new Map<string, Site>();
  private shown = new Map<number, Shown>();
  list: readonly YardOnLand[] = [];

  constructor(private season: Season | undefined, private ground: Material) {}

  add(sites: readonly Site[]): void {
    for (const site of sites) if (site.kind.startsWith('yard-')) this.sites.set(site.id, site);
  }

  /** The middle of a yard, in metres in the large frame. */
  middleOf(id: number): { x: number; z: number } | null {
    const [site, yard] = [this.sites.get(yardId(id)), this.list.find((y) => y.id === id)];
    if (!site || !yard) return null;
    const { left, back } = plans[yard.size];
    const [x, z, cos, sin] = [(24 + left) / 2, (17.5 + back) / 2, Math.cos(site.turn), Math.sin(site.turn)];
    return { x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos };
  }

  isAtHome(id: number): boolean {
    return this.list.some((y) => y.vehicles.includes(id));
  }
  /** Where a vehicle stands, in metres in the large frame. */
  standOf(id: number): { x: number; z: number } | null {
    const yard = this.list.find((y) => y.vehicles.includes(id));
    const site = yard && this.sites.get(yardId(yard.id));
    const stand = yard && this.shown.get(yard.id)?.stands.get(id);
    if (!site || !stand) return null;
    const [cos, sin] = [Math.cos(site.turn), Math.sin(site.turn)];
    return { x: site.x + stand.x * cos + stand.z * sin, z: site.z - stand.x * sin + stand.z * cos };
  }

  /** Puts them on the land. Only one yard is made in each picture, because that takes some time. */
  step(camera: { x: number; y: number; z: number }, base: { x: number; z: number }, lamps: number): void {
    let isBusy = false;
    const wanted = new Set<number>();
    for (const yard of this.list) {
      const site = this.sites.get(yardId(yard.id));
      if (!site) continue;
      const far = Math.hypot(site.x - base.x - camera.x, site.z - base.z - camera.z, site.high - camera.y);
      let shown = this.shown.get(yard.id);
      if (far > (shown ? goneFrom : seenFrom)) continue;
      wanted.add(yard.id);
      if ((!shown || shown.key !== yard.key) && !isBusy) {
        isBusy = true;
        if (shown) this.forget(yard.id, shown);
        shown = this.build(yard, site);
        this.shown.set(yard.id, shown);
        this.group.add(shown.group);
      }
      if (!shown) continue;
      shown.group.position.set(site.x - base.x, site.high + 0.25, site.z - base.z);
      for (const model of shown.models) model.setLamps(lamps * 0.25);
    }
    for (const [id, shown] of this.shown) if (!wanted.has(id)) this.forget(id, shown);
  }

  private build(yard: YardOnLand, site: Site): Shown {
    const { plots, dress, parked } = yard.make();
    const plan = plans[yard.size];
    const nature = natureOf(this.season);
    const group = new Group();
    group.rotation.y = site.turn;
    group.add(createYard(plan, nature, dress), createPlots(plan, plan.plots.map((_, i) => plots[i] ?? { kind: null, level: 0, site: null }), nature));
    // On a slope, it stands on a foot of concrete.
    const [wide, deep, high] = [24 - plan.left, 17.5 - plan.back, Math.max(1, site.high - site.low + 2)];
    const foot = new Mesh(new BoxGeometry(wide, high, deep), this.ground);
    foot.position.set((24 + plan.left) / 2, -high / 2 - 0.42, (17.5 + plan.back) / 2);
    group.add(foot);
    const models: Model[] = [];
    const stands: Shown['stands'] = new Map();
    const looks = modelsOf(parked);
    for (const [id, place] of park(new Map(), parked, plan)) {
      const spot = plan.parking[place];
      const look = looks.get(id);
      if (!spot || !look || models.length >= mostParked) continue;
      const stand = new Group();
      const parts = [Model.of(look.vehicle), ...(look.trailer ? [Model.of(look.trailer, null, true)] : [])];
      stand.add(...parts.map((m) => m.group));
      const turn = (spot.turn * Math.PI) / 180;
      const ahead = look.kind === 'truck' && look.trailer ? middleOfTruck : look.kind === 'trailer' ? middleOfTrailer : 0;
      stand.position.set(spot.x + Math.cos(turn) * ahead, 0, spot.z - Math.sin(turn) * ahead);
      stand.rotation.y = turn;
      stands.set(id, { x: stand.position.x, z: stand.position.z });
      group.add(stand);
      models.push(...parts);
    }
    group.traverse((o: Object3D) => { if (o instanceof Mesh) { o.castShadow = true; o.receiveShadow = true; } });
    return { key: yard.key, group, models, stands };
  }

  private forget(id: number, { group, models }: Shown): void {
    group.removeFromParent();
    const own = new Set(models.map((m) => m.group as Object3D));
    for (const model of models) model.dispose();
    group.traverse((o: Object3D) => { if (o instanceof Mesh && ![...own].some((g) => g === o.parent)) o.geometry.dispose(); });
    this.shown.delete(id);
  }

  dispose(): void {
    for (const [id, shown] of this.shown) this.forget(id, shown);
  }
}
