import type { Group } from 'three';
import { type FlatRoom, flatRooms } from '../../address';
import { type HomeLook, type HomeSlot, type Memories, type ThingId } from '../decor/catalogue';
import { type Box, homeRules, walls } from '../rooms';
import { createPart } from './flat';

/** The part of a model that is in a room, or null if there is nothing of it. */
function boxIn(group: Group, room: FlatRoom): Box | null {
  const box: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const [left, right] = walls[room];
  group.updateMatrixWorld(true);
  group.traverse((part) => {
    const { geometry, material } = part as { geometry?: import('three').BufferGeometry; material?: import('three').Material };
    if (!geometry || material?.transparent) return;
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const p = [position.getX(i), position.getY(i), position.getZ(i)] as const;
      if (p[0] < left - 0.05 || p[0] > right + 0.05) continue;
      p.forEach((v, k) => { box.min[k] = Math.min(box.min[k]!, v); box.max[k] = Math.max(box.max[k]!, v); });
    }
  });
  return box.min[0] === Infinity ? null : box;
}

export type Boxes = ReadonlyMap<string, Box>;
export const boxKey = (slot: HomeSlot, room: FlatRoom) => `${slot} ${room}`;
/**
 * Where everything is in the flat. They come from the models, so nobody has to write them down a second time. An empty place has those of the first thing
 * that fits there. What has no model of its own, such as the floor, is missing.
 */
export function boxesOf(look: HomeLook, memories: Memories): Boxes {
  const boxes = new Map<string, Box>();
  for (const slot of homeRules.names) {
    const id: ThingId | undefined = look[slot] ?? homeRules.standardFor(slot) ?? homeRules.itemsFor(slot)[0]?.id;
    if (!id) continue;
    const part = createPart(slot, id, memories);
    for (const room of flatRooms) {
      const box = boxIn(part, room);
      if (box) boxes.set(boxKey(slot, room), box);
    }
    part.traverse((o) => { (o as { geometry?: import('three').BufferGeometry }).geometry?.dispose(); });
  }
  return boxes;
}
