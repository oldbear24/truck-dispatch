import { IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial } from 'three';

// Dark smoke from the funnel of a ship whose engine is broken. It rises, gets larger, and the wind takes it along.

const count = 16;
/** In seconds, from the funnel until it is gone. */
const life = 7;
const matrix = new Matrix4();

export class Puffs {
  readonly mesh = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshBasicMaterial({ color: '#4a4d50', transparent: true, opacity: 0.3, depthWrite: false }), count);
  constructor() { this.mesh.frustumCulled = false; }

  /** `from` is the funnel, and `drift` how the air goes past the ship, in metres for a second. */
  move(from: { x: number; y: number; z: number }, drift: { x: number; z: number }, seconds: number): void {
    for (let i = 0; i < count; i++) {
      const age = (((seconds / life + i / count) % 1) + 1) % 1;
      const size = (0.9 + age * 4.6) * Math.min(1, (1 - age) * 3);
      matrix.makeScale(size, size, size).setPosition(from.x + drift.x * age * life + Math.sin(i * 2.4) * age * 1.6, from.y + 15 * age ** 0.8, from.z + drift.z * age * life + Math.cos(i * 1.9) * age * 1.6);
      this.mesh.setMatrixAt(i, matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose(): void { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}
