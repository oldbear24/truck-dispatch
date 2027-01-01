import { BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, DoubleSide, DynamicDrawUsage, Group, type Material, Mesh, MeshBasicMaterial } from 'three';
import { join } from '../ride/scene/shapes';
import { seenSize } from './faraway';

// Jets with their white trails, and small private planes in low circles. Simple models for now. Far away they are larger than in reality, or one would not see them.

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
/** Both fly towards X. */
const jetShape = () => join([[box(34, 3.6, 3.6, 0, 0), '#ffffff'], [new ConeGeometry(1.8, 5, 6).toNonIndexed().rotateZ(-Math.PI / 2).translate(19.5, 0, 0), '#ffffff'], [box(6, 0.5, 34, -1, -0.8), '#d6dadd'], [box(3.4, 0.4, 12, -15, 0.6), '#d6dadd'], [box(4, 6.5, 0.5, -15, 3.6), '#2f6fb8'], [box(4, 1.7, 1.7, 1, -2, 6), '#8d9499'], [box(4, 1.7, 1.7, 1, -2, -6), '#8d9499']]);
const smallShape = () => join([[box(7.2, 1.2, 1.15, 0, 0), '#ffffff'], [box(1.4, 0.16, 10.8, 0.7, 0.85), '#c2352b'], [box(0.9, 0.12, 3.4, -3.2, 0.2), '#c2352b'], [box(1, 1.3, 0.14, -3.2, 0.8), '#c2352b'], [box(1.8, 0.6, 1.05, 0.5, 0.7), '#27323c'], [box(0.12, 2, 0.24, 3.75, 0), '#3a4046']]);

interface Jet { x: number; z: number; y: number; dx: number; dz: number; trail: { x: number; z: number }[]; since: number; mesh: Mesh; cloud: Mesh<BufferGeometry, MeshBasicMaterial>; shadow: Mesh }
interface Small { cx: number; cz: number; wide: number; at: number; way: 1 | -1; mesh: Mesh; shadow: Mesh }
/** Points of a trail, and the metres between them. */
const [points, apart] = [70, 150];
const [jetSpeed, smallSpeed, low] = [230, 48, 330];
/** Up to so many metres from the camera they have their real size, and then they are at most so many times as large. */
const [jetSeen, smallSeen] = [[2600, 3.4], [900, 2.4]] as const;

export class Planes {
  readonly group = new Group();
  private jets: Jet[] = [];
  private smalls: Small[] = [];
  private white = new Color('#ffffff');

  constructor(skin: Material, jets: number, smalls: number) {
    const dark = new MeshBasicMaterial({ color: '#141a10', transparent: true, opacity: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const add = (shape: BufferGeometry, material: Material) => { const mesh = new Mesh(shape, material); mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; this.group.add(mesh); return mesh; };
    const [jet, small] = [jetShape(), smallShape()];
    for (let i = 0; i < jets; i++) {
      const shape = new BufferGeometry();
      shape.setAttribute('position', new BufferAttribute(new Float32Array(points * 6), 3).setUsage(DynamicDrawUsage));
      shape.setAttribute('color', new BufferAttribute(new Float32Array(points * 8), 4).setUsage(DynamicDrawUsage));
      shape.setIndex(Array.from({ length: points - 1 }, (_, k) => [k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2]).flat());
      const cloud = new Mesh(shape, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }));
      cloud.frustumCulled = false;
      this.group.add(cloud);
      // Far away from everything, so that it gets its first place in the first picture.
      this.jets.push({ x: 1e9, z: 0, y: 2500 + i * 420, dx: 1, dz: 0, trail: [], since: Infinity, mesh: add(jet, skin), cloud, shadow: add(jet, dark) });
    }
    for (let i = 0; i < smalls; i++) this.smalls.push({ cx: 0, cz: 0, wide: 0, at: 0, way: 1, mesh: add(small, skin), shadow: add(small, dark) });
  }

  step(seconds: number, quick: number, middle: { x: number; z: number }, reach: number, heightAt: (x: number, z: number) => number | null, base: { x: number; z: number }, light: number, /** Metres towards the camera for each metre of height, so that something high up is in the middle of the picture. */ lean: { x: number; z: number }, /** The camera, seen from `base`. */ eye: { x: number; y: number; z: number }): void {
    const sizeAt = (x: number, y: number, z: number, [real, most]: readonly [number, number]) => seenSize(Math.hypot(x - base.x - eye.x, y - eye.y, z - base.z - eye.z), real, most);
    const put = (mesh: Mesh, x: number, y: number, z: number, dx: number, dz: number, size: number, bank = 0, isFlat = false) => {
      const [c, s] = [Math.cos(bank) * size, Math.sin(bank) * size];
      mesh.matrix.set(dx * size, dz * s, -dz * c, x - base.x, 0, isFlat ? 0.001 : c, isFlat ? 0 : s, y, dz * size, -dx * s, dx * c, z - base.z, 0, 0, 0, 1);
      mesh.matrixWorldNeedsUpdate = true;
    };
    const around = Math.max(9000, reach);
    for (const jet of this.jets) {
      if (Math.hypot(jet.x - middle.x, jet.z - middle.z) > around * 1.5) {
        // A new one comes from the edge, and its way leads near the middle. Its trail is there already.
        const [from, to] = [Math.random() * 7, (Math.random() - 0.5) * 0.9];
        const aim = from + Math.PI + to;
        const start = around * (0.2 + 1.1 * Math.random());
        const high = Math.min(jet.y, around * 0.45);
        [jet.x, jet.z, jet.dx, jet.dz] = [middle.x + lean.x * high + Math.cos(from) * start, middle.z + lean.z * high + Math.sin(from) * start, Math.cos(aim), Math.sin(aim)];
        jet.trail = Array.from({ length: points }, (_, k) => ({ x: jet.x - jet.dx * k * apart, z: jet.z - jet.dz * k * apart }));
      }
      jet.x += jet.dx * jetSpeed * quick * seconds;
      jet.z += jet.dz * jetSpeed * quick * seconds;
      if (Math.hypot(jet.x - jet.trail[0]!.x, jet.z - jet.trail[0]!.z) > apart) { jet.trail.pop(); jet.trail.unshift({ x: jet.x, z: jet.z }); }
      const size = sizeAt(jet.x, jet.y, jet.z, jetSeen);
      put(jet.mesh, jet.x, jet.y, jet.z, jet.dx, jet.dz, size);
      const land = heightAt(jet.x, jet.z);
      jet.shadow.visible = land !== null && light > 0.4;
      if (land !== null) put(jet.shadow, jet.x + jet.y * 0.5, land + 4, jet.z, jet.dx, jet.dz, size, 0, true);
      const [position, tint] = [jet.cloud.geometry.getAttribute('position') as BufferAttribute, jet.cloud.geometry.getAttribute('color') as BufferAttribute];
      jet.trail.forEach(({ x, z }, k) => {
        const old = k / points;
        const wide = 2.6 * size + 75 * old;
        const [px, pz] = k ? [x, z] : [jet.x - jet.dx * 18 * size, jet.z - jet.dz * 18 * size];
        for (const side of [0, 1]) {
          position.setXYZ(k * 2 + side, px - base.x - jet.dz * wide * (side - 0.5) * 2, jet.y, pz - base.z + jet.dx * wide * (side - 0.5) * 2);
          tint.setXYZW(k * 2 + side, this.white.r * light, this.white.g * light, this.white.b * light, 0.85 * (1 - old) ** 1.3);
        }
      });
      position.needsUpdate = tint.needsUpdate = true;
    }
    for (const small of this.smalls) {
      if (!small.wide || Math.hypot(small.cx - middle.x, small.cz - middle.z) > around * 0.75) {
        const [turn, far] = [Math.random() * 7, 700 + Math.random() * Math.min(5000, around * 0.4)];
        Object.assign(small, { cx: middle.x + Math.cos(turn) * far, cz: middle.z + Math.sin(turn) * far, wide: 700 + 1300 * Math.random(), at: Math.random() * 7, way: Math.random() < 0.5 ? 1 : -1 });
      }
      small.at += (small.way * smallSpeed * quick * seconds) / small.wide;
      const [x, z] = [small.cx + Math.cos(small.at) * small.wide, small.cz + Math.sin(small.at) * small.wide * 0.6];
      const [ux, uz] = [-Math.sin(small.at) * small.way, Math.cos(small.at) * 0.6 * small.way];
      const long = Math.hypot(ux, uz) || 1;
      const land = heightAt(x, z);
      small.mesh.visible = small.shadow.visible = land !== null;
      if (land === null) continue;
      const size = sizeAt(x, land + low, z, smallSeen);
      put(small.mesh, x, land + low, z, ux / long, uz / long, size, 0.32 * small.way);
      put(small.shadow, x + low * 0.6, (heightAt(x + low * 0.6, z) ?? land) + 1.5, z, ux / long, uz / long, size, 0, true);
    }
  }
}
