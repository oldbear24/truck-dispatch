import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, type PointsMaterial } from 'three';
import type { Vec } from '../../garage/models/kit';
import { puffsAt } from '../smoke';

/** The smoke behind the exhausts of a tired truck. It lies on the way that the truck has driven. */
export class Smoke {
  readonly mesh: Points<BufferGeometry, PointsMaterial>;
  private readonly room: number;

  constructor(material: PointsMaterial, private outlets: readonly Vec[], private amount: number) {
    this.room = puffsAt(0, 0, 1).length * outlets.length;
    const geometry = new BufferGeometry();
    for (const [name, size] of [['position', 3], ['color', 4], ['width', 1]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(this.room * size), size).setUsage(DynamicDrawUsage));
    this.mesh = new Points(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** `place` finds a point on the way: metres in front of the truck, and to its right. `running` goes from 0 for an engine that is off to 1. */
  update(place: (ahead: number, side: number) => Vec, seconds: number, speed: number, night: number, running: number): void {
    const { position, color, width } = this.mesh.geometry.attributes as Record<'position' | 'color' | 'width', BufferAttribute>;
    const amount = this.amount * running;
    let i = 0;
    this.outlets.forEach(([x, y, z], k) => {
      for (const { behind, up, side, wide, thick } of puffsAt(seconds, speed, amount, k)) {
        const [px, py, pz] = place(x - behind, z + side * (z < 0 ? -1 : 1));
        position.setXYZ(i, px, py + y + up, pz);
        // Blue at first, and black when nearly nothing is left of the engine. It is always darker than the road, or one would not see it there.
        const tone = (0.085 - 0.06 * this.amount) * (1 - 0.85 * night);
        const blue = 1 - this.amount;
        color.setXYZW(i, tone, tone * (1.03 + 0.12 * blue), tone * (1.12 + 0.5 * blue), thick);
        width.setX(i++, wide);
      }
    });
    this.mesh.geometry.setDrawRange(0, i);
    this.mesh.visible = i > 0;
    for (const attribute of [position, color, width]) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}
