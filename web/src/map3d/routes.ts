import { Group } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { LngLat } from '../map/style';

// The roads of the game over the land: those of the own trucks, of the chosen one and of an offer. They are as wide as on the flat map.

const looks: Record<string, { colour: string; wide: number; opacity: number; order: number }> = {
  driven: { colour: '--amber-lit', wide: 5, opacity: 0.8, order: 1 }, own: { colour: '--route', wide: 3.5, opacity: 0.6, order: 2 }, behind: { colour: '--worn', wide: 5, opacity: 0.95, order: 3 },
  ferry: { colour: '#9fd3e4', wide: 2.5, opacity: 0.6, order: 1 },
  deep: { colour: '#4da3ff', wide: 6, opacity: 0.95, order: 4 }, just: { colour: '#ffc53d', wide: 6, opacity: 0.95, order: 4 }, shallow: { colour: '#ff6b52', wide: 7, opacity: 1, order: 5 },
  car: { colour: '--amber', wide: 6, opacity: 0.95, order: 4 }, ahead: { colour: '--route', wide: 6, opacity: 0.95, order: 4 }, lit: { colour: '#ffffff', wide: 6, opacity: 1, order: 5 },
};
/** They lie so many metres above the land, and so far away from the middle of the picture there are none. */
const [above, reach] = [7, 45_000];
/** Between two points of a road, there may be a hill. */
const longest = 140;
/** So near to the middle of the picture, in metres, a line lies exactly on its road, with a corner every so many metres. */
const [exact, fine] = [3200, 26];

interface Line { points: readonly LngLat[][]; mesh: LineSegments2 }

export class Routes {
  readonly group = new Group();
  private lines = new Map<string, Line>();

  draw(kind: string, points: readonly LngLat[][]): void {
    const look = looks[kind];
    if (!look) return;
    let line = this.lines.get(kind);
    if (!line) {
      const colour = look.colour.startsWith('--') ? getComputedStyle(document.documentElement).getPropertyValue(look.colour).trim() || '#ffffff' : look.colour;
      const mesh = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color: colour, linewidth: look.wide, transparent: look.opacity < 1, opacity: look.opacity, fog: false }));
      mesh.renderOrder = look.order;
      mesh.frustumCulled = false;
      this.lines.set(kind, line = { points, mesh });
      this.group.add(mesh);
    }
    line.points = points;
  }

  /** From near by, they lie almost on the road. From far away, a hill must not hide them. */
  lower(far: number): void {
    this.group.position.y = Math.min(above, 0.35 + far * 0.0035) - above;
  }

  /** Lays all roads on the land around the middle of the picture. */
  lay(toLand: (at: readonly [number, number]) => { x: number; z: number }, heightAt: (x: number, z: number) => number | null, base: { x: number; z: number }, middle: { x: number; z: number }, laneAt: (x: number, z: number, dx: number, dz: number, last: object | null) => { x: number; z: number; deck: number; road: object } | null): void {
    for (const { points, mesh } of this.lines.values()) {
      const list: number[] = [];
      for (const road of points) {
        let last: { x: number; y: number; z: number } | null = null;
        let from: { x: number; z: number } | null = null;
        let lane: object | null = null;
        for (const at of road) {
          const to = toLand(at);
          const isFar = Math.hypot(to.x - middle.x, to.z - middle.z) > reach;
          const long: number = from ? Math.hypot(to.x - from.x, to.z - from.z) : 0;
          const isNear = from !== null && Math.hypot((to.x + from.x) / 2 - middle.x, (to.z + from.z) / 2 - middle.z) < exact + long / 2;
          const count: number = from && !isFar ? Math.max(1, Math.ceil(long / (isNear ? fine : longest))) : 1;
          for (let k = 1; k <= count; k++) {
            let [x, z]: [number, number] = from ? [from.x + ((to.x - from.x) * k) / count, from.z + ((to.z - from.z) * k) / count] : [to.x, to.z];
            const place: ReturnType<typeof laneAt> = from && isNear && long > 0.5 ? laneAt(x, z, (to.x - from.x) / long, (to.z - from.z) / long, lane) : null;
            lane = place?.road ?? null;
            if (place) [x, z] = [place.x, place.z];
            const y = isFar ? null : place && !Number.isNaN(place.deck) ? place.deck : heightAt(x, z);
            const next = y === null ? null : { x: x - base.x, y: y + above, z: z - base.z };
            if (last && next) list.push(last.x, last.y, last.z, next.x, next.y, next.z);
            last = next;
          }
          from = to;
        }
      }
      mesh.visible = list.length > 0;
      if (!list.length) continue;
      mesh.geometry.dispose();
      mesh.geometry = new LineSegmentsGeometry().setPositions(list);
    }
  }

  dispose(): void {
    for (const { mesh } of this.lines.values()) { mesh.geometry.dispose(); mesh.material.dispose(); }
  }
}
