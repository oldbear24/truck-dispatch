import type { Bay } from './spots';
import type { OnRoad } from './traffic';

/** So far to the right of its lane a car stands that somebody has left at the side of the road, in metres. */
const aside = 2.9;
/** All directions of a road, because nobody knows in which one the car came. */
const ways = Array.from({ length: 4 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);

/** Where a car stands that was left at a place: beside the nearest road, along it. Without a road, it stands where it is. */
export function roadsideAt(x: number, z: number, laneAt: (dx: number, dz: number) => OnRoad | null, heightAt: (x: number, z: number) => number | null): Bay | null {
  const roads = ways.flatMap(([dx, dz]) => laneAt(dx, dz) ?? []);
  const road = roads.reduce<OnRoad | null>((best, r) => (!best || Math.hypot(r.x - x, r.z - z) < Math.hypot(best.x - x, best.z - z) ? r : best), null);
  const [px, pz] = road ? [road.x - road.dz * aside, road.z + road.dx * aside] : [x, z];
  const y = road && !Number.isNaN(road.deck) ? road.deck : heightAt(px, pz);
  return y === null ? null : { x: px, y: y + 0.1, z: pz, turn: road ? Math.atan2(-road.dz, road.dx) : 0 };
}
