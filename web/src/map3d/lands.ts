import { BoxGeometry, Group, type Material, Mesh, type Texture } from 'three';
import type { LandOnMap } from '../map/land';
import { createLineLand } from '../yard/models/lineLand';
import { natureOf, type Season } from '../yard/outside';
import { footprints, isLand, type LandFoot } from './footprints';
import type { Site } from './yards';

// The own sidings, hangars and berths at their real place: the same models as on the page of their line, with everything that is built there.

/** So near, in metres from the camera, one is there. */
const [seenFrom, goneFrom] = [3000, 4200];

interface Shown { key: string; group: Group }
type LandSite = Site & { kind: LandFoot };

export class Lands {
  readonly group = new Group();
  private sites = new Map<string, LandSite>();
  private shown = new Map<string, Shown>();
  list: readonly LandOnMap[] = [];

  constructor(private season: Season | undefined, private ground: Material) {}

  add(sites: readonly Site[]): void {
    for (const site of sites) if (isLand(site.kind)) this.sites.set(site.id, { ...site, kind: site.kind });
  }

  /** The middle of one, in metres in the large frame. */
  middleOf(id: string): { x: number; z: number } | null {
    const site = this.sites.get(id);
    if (!site) return null;
    const { left, right, back } = footprints[site.kind];
    const [x, z, cos, sin] = [(left + right) / 2, back / 2, Math.cos(site.turn), Math.sin(site.turn)];
    return { x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos };
  }

  /** Puts them on the land, one in each picture at most. It says whether something has changed, because that changes the shadows. */
  step(camera: { x: number; y: number; z: number }, base: { x: number; z: number }): boolean {
    let isNew = false;
    const wanted = new Set<string>();
    for (const land of this.list) {
      const site = this.sites.get(land.id);
      if (!site) continue;
      let shown = this.shown.get(land.id);
      if (Math.hypot(site.x - base.x - camera.x, site.z - base.z - camera.z, site.high - camera.y) > (shown ? goneFrom : seenFrom)) continue;
      wanted.add(land.id);
      if ((!shown || shown.key !== land.key) && !isNew) {
        isNew = true;
        if (shown) this.forget(land.id, shown);
        this.shown.set(land.id, shown = { key: land.key, group: this.build(land, site) });
        this.group.add(shown.group);
      }
      shown?.group.position.set(site.x - base.x, site.high + 0.25, site.z - base.z);
    }
    for (const [id, shown] of this.shown) if (!wanted.has(id)) { this.forget(id, shown); isNew = true; }
    return isNew;
  }

  private build({ kind, size, make }: LandOnMap, site: LandSite): Group {
    const { places, company } = make();
    const { left, right, back, front } = footprints[site.kind];
    const model = createLineLand(kind, size, places, natureOf(this.season), company);
    // The model has its middle at 0, and the ground here stays at the left end when it grows.
    model.position.x = (left + right) / 2;
    const high = Math.max(1, site.high - site.low + 2);
    const foot = new Mesh(new BoxGeometry(right - left, high, front - back), this.ground);
    foot.position.set((left + right) / 2, -high / 2 - 0.43, (front + back) / 2);
    foot.castShadow = foot.receiveShadow = true;
    const group = new Group();
    group.rotation.y = site.turn;
    group.add(model, foot);
    return group;
  }

  private forget(id: string, { group }: Shown): void {
    group.removeFromParent();
    group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      // Only the sign with the name has a picture of its own.
      const { map } = o.material as { map?: Texture | null };
      if (map?.isTexture && o.renderOrder === 1) { map.dispose(); (o.material as Material).dispose(); }
    });
    this.shown.delete(id);
  }

  dispose(): void {
    for (const [id, shown] of [...this.shown]) this.forget(id, shown);
  }
}
