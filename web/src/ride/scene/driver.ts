import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshLambertMaterial, Quaternion, SphereGeometry, Vector3 } from 'three';
import type { Kit } from '../../garage/models/kit';
import { faceLook, type FaceLook, type Hair, tone } from '../../people/faces';
import { type MechanicPose, strides } from '../helper';
import { join } from './shapes';

// The driver behind the wheel. The colours, the hair and what is on the head are those of the portrait that the game draws for the
// same number, see people/faces.ts, so one recognises the own people.

export interface Person { face: number; age: number }

type Part = [shape: BufferGeometry, colour: string];
type Vec = [number, number, number];

const box = (x: number, y: number, z: number, at: Vec) => new BoxGeometry(x, y, z).translate(...at);
const ball = (x: number, y: number, z: number, at: Vec, detail = 1) => new IcosahedronGeometry(0.5, detail).scale(x, y, z).translate(...at);

/** A round bar between two points, for an arm or a leg. */
function limb(from: Vec, to: Vec, thick: number, thin: number): BufferGeometry {
  const [a, b] = [new Vector3(...from), new Vector3(...to)];
  const way = b.clone().sub(a);
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), way.clone().normalize());
  return new CylinderGeometry(thin, thick, way.length(), 6).applyQuaternion(turn).translate(...a.add(b).multiplyScalar(0.5).toArray());
}

/** Half a ball over the head, with its lower edge at a height. Hair, caps and beanies begin as one. */
const cap = (x: number, y: number, z: number, at: Vec, share = 0.5) => new SphereGeometry(0.5, 9, 4, 0, Math.PI * 2, 0, Math.PI * share).scale(x, y, z).translate(...at);

const [wide, high, deep] = [0.175, 0.25, 0.205];
const outlines: Record<FaceLook['outline'], [width: number, chin: number]> = { narrow: [0.93, 0.62], round: [1.04, 0.78], square: [1.02, 0.95], heart: [1.02, 0.5] };

/** Hair that hangs or stands out, besides the part over the head. */
const more: Partial<Record<Hair, (hair: string) => Part[]>> = {
  bob: (hair) => [[box(0.13, 0.17, 0.215, [-0.045, -0.015, 0]), hair]],
  long: (hair) => [[box(0.11, 0.33, 0.21, [-0.065, -0.09, 0]), hair]],
  curls: (hair) => [[ball(0.29, 0.27, 0.29, [-0.035, 0.055, 0], 0), hair], [ball(0.2, 0.22, 0.26, [-0.07, -0.05, 0], 0), hair]],
  bun: (hair) => [[ball(0.1, 0.1, 0.1, [-0.07, 0.17, 0], 0), hair]],
  tail: (hair) => [[new ConeGeometry(0.04, 0.26, 5).rotateX(Math.PI).rotateZ(-0.35).translate(-0.15, -0.03, 0), hair]],
  waves: (hair) => [[box(0.11, 0.17, 0.2, [-0.06, -0.01, 0]), hair]],
};

/** The head around its middle. It looks along X. */
function createHead(look: FaceLook): BufferGeometry {
  const { skin, hairColour: hair, jacket, shirt } = look;
  const [width, chin] = outlines[look.outline];
  const dark = tone(skin, -0.16);
  const skull = new SphereGeometry(0.5, 10, 7).scale(deep, high, wide * width);
  // The outline of the portrait: a narrow chin, or a square one.
  const at = skull.getAttribute('position');
  for (let i = 0; i < at.count; i++) if (at.getY(i) < -0.03) at.setZ(i, at.getZ(i) * (chin + (1 - chin) * (1 + (at.getY(i) + 0.03) / 0.095)));
  const parts: Part[] = [
    [skull, skin], [new CylinderGeometry(0.052, 0.062, 0.14, 7).translate(-0.02, -0.16, 0), dark],
    [new ConeGeometry(0.02, 0.055, 4).rotateZ(-0.35).translate(0.107, -0.005, 0), dark],
    [box(0.01, 0.01, 0.055, [0.094, -0.066, 0]), look.beard === 'full' ? '#f0c1ab' : tone(skin, -0.5)],
  ];
  for (const side of [1, -1]) {
    parts.push(
      [box(0.012, 0.026, 0.034, [0.094, 0.026, side * 0.038]), '#fbf7f1'], [box(0.012, 0.023, 0.017, [0.098, 0.025, side * 0.038]), '#231c1a'],
      [box(0.014, 0.01, 0.042, [0.097, 0.055, side * 0.038]), tone(hair, -0.15)], [ball(0.045, 0.062, 0.024, [-0.005, 0, side * wide * width * 0.5], 0), dark],
    );
    if (look.hasEarrings) parts.push([ball(0.018, 0.018, 0.018, [0, -0.04, side * wide * 0.53], 0), '#f2cf6b']);
    if (look.hasGlasses) parts.push([box(0.006, 0.042, 0.004, [0.106, 0.025, side * 0.06]), '#20262c'], [box(0.006, 0.005, 0.05, [0.106, 0.047, side * 0.036]), '#20262c'], [box(0.006, 0.005, 0.05, [0.106, 0.004, side * 0.036]), '#20262c'], [box(0.1, 0.005, 0.004, [0.05, 0.03, side * 0.093]), '#20262c']);
  }
  if (look.beard === 'full') parts.push([ball(0.17, 0.13, 0.165 * width, [0.022, -0.083, 0]), hair]);
  if (look.beard === 'stubble') parts.push([ball(0.172, 0.11, 0.155 * width, [0.014, -0.078, 0]), tone(skin, -0.24)]);
  if (look.beard === 'moustache') parts.push([box(0.022, 0.018, 0.075, [0.098, -0.047, 0]), hair]);

  if (look.hair === 'bald') parts.push([box(0.1, 0.07, wide * width + 0.012, [-0.06, 0.0, 0]), hair]);
  else {
    const isShort = look.hair === 'crew' || look.hair === 'pixie';
    const over = cap(deep + (isShort ? 0.02 : 0.045), high + (isShort ? 0.03 : 0.06), wide * width + (isShort ? 0.02 : 0.04), [-0.014, 0.008, 0], 0.46);
    parts.push([over.rotateZ(0.32), hair], ...(more[look.hair]?.(tone(hair, -0.1)) ?? []));
    if (look.hair === 'swept' || look.hair === 'parted') parts.push([box(0.12, 0.035, 0.13, [0.035, 0.128, look.hair === 'parted' ? 0.02 : 0]), tone(hair, 0.12)]);
  }
  if (look.onHead === 'cap') {
    parts.push([cap(deep + 0.06, high + 0.09, wide * width + 0.06, [-0.006, 0.035, 0]), jacket], [box(0.115, 0.012, 0.14, [0.145, 0.044, 0]), tone(jacket, -0.3)], [box(0.012, 0.045, 0.06, [0.118, 0.1, 0]).rotateZ(0.16), shirt]);
  } else if (look.onHead === 'beanie') {
    parts.push([cap(deep + 0.06, high + 0.12, wide * width + 0.06, [-0.012, 0.035, 0]), shirt], [new CylinderGeometry(0.5, 0.5, 0.045, 9).scale(deep + 0.075, 1, wide * width + 0.075).translate(-0.012, 0.052, 0), tone(jacket, -0.08)]);
  }
  return join(parts);
}

/** The body around the seat, with both hands on the steering wheel. */
function createBody({ jacket, shirt, skin }: FaceLook, wheel: Vec): BufferGeometry {
  const trousers = '#36424f';
  const parts: Part[] = [
    [new CylinderGeometry(0.2, 0.16, 0.5, 8).scale(0.72, 1, 1.05).rotateZ(0.08).translate(-0.06, 0.29, 0), jacket],
    [ball(0.27, 0.18, 0.46, [-0.09, 0.51, 0], 0), jacket], [box(0.05, 0.2, 0.09, [0.058, 0.44, 0]), shirt], [box(0.12, 0.05, 0.17, [-0.055, 0.59, 0]), tone(jacket, 0.2)],
  ];
  for (const side of [1, -1]) {
    // On the rim, at ten to two
    const hand: Vec = [wheel[0] + 0.03, wheel[1] + 0.08, wheel[2] + side * 0.205];
    const elbow: Vec = [0.14, 0.13, side * 0.3];
    parts.push(
      [limb([-0.08, 0.5, side * 0.2], elbow, 0.065, 0.052), tone(jacket, -0.08)], [limb(elbow, hand, 0.052, 0.038), jacket], [ball(0.085, 0.075, 0.07, hand, 0), skin],
      [limb([0, 0.06, side * 0.1], [0.42, 0.1, side * 0.13], 0.09, 0.07), trousers], [limb([0.42, 0.1, side * 0.13], [0.52, -0.34, side * 0.12], 0.065, 0.05), trousers],
    );
  }
  return join(parts);
}

/** The same person beside the truck, with a cup of coffee. */
export class Walker {
  readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly parts: Mesh[];

  constructor({ face, age }: Person) {
    const look = faceLook(face, age);
    const { jacket, shirt, skin } = look;
    const trousers = '#36424f';
    const parts: Part[] = [
      ...[0.1, -0.1].flatMap((z): Part[] => [[limb([0, 0.9, z], [0.01, 0.06, z * 1.15], 0.09, 0.06), trousers], [box(0.27, 0.09, 0.11, [0.05, 0.045, z * 1.15]), '#23292f']]),
      [new CylinderGeometry(0.2, 0.16, 0.56, 8).scale(0.72, 1, 1.05).translate(0, 1.16, 0), jacket], [ball(0.27, 0.18, 0.46, [0, 1.42, 0], 0), jacket], [box(0.05, 0.2, 0.09, [0.12, 1.34, 0]), shirt],
      [limb([0, 1.4, 0.22], [0.02, 1.12, 0.31], 0.062, 0.05), jacket], [limb([0.02, 1.12, 0.31], [0.08, 0.9, 0.27], 0.05, 0.04), jacket], [ball(0.08, 0.09, 0.07, [0.09, 0.86, 0.27], 0), skin],
      [limb([0, 1.4, -0.22], [0.1, 1.14, -0.29], 0.062, 0.05), tone(jacket, -0.08)], [limb([0.1, 1.14, -0.29], [0.3, 1.24, -0.16], 0.05, 0.04), jacket], [ball(0.08, 0.08, 0.07, [0.33, 1.25, -0.15], 0), skin],
      [new CylinderGeometry(0.045, 0.036, 0.12, 7).translate(0.36, 1.31, -0.15), '#f1efe6'],
    ];
    const head = new Mesh(createHead(look), this.material);
    head.position.set(0.02, 1.68, 0);
    head.scale.setScalar(1.12);
    this.parts = [new Mesh(join(parts), this.material), head];
    this.group.add(...this.parts);
    this.group.visible = false;
  }

  move(seconds: number): void {
    this.parts[1]!.rotation.y = 0.5 * Math.sin(seconds * 0.31) * Math.sin(seconds * 0.17 + 1);
    this.parts[1]!.rotation.z = -0.05 + 0.05 * Math.sin(seconds * 0.9);
  }

  dispose(): void {
    for (const { geometry } of this.parts) geometry.dispose();
    this.material.dispose();
  }
}

/** The mechanic of a service truck. He walks, gets down on one knee, and works. */
export class Mechanic {
  readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly upper = new Group();
  private readonly head: Mesh;
  private readonly arms: { shoulder: Group; elbow: Group }[];
  private readonly legs: { hip: Group; knee: Group }[];
  private readonly shapes: BufferGeometry[] = [];

  /** `overall` is the colour of the company. */
  constructor({ face, age }: Person, overall: string) {
    const look: FaceLook = { ...faceLook(face, age), onHead: 'cap', jacket: overall };
    const { skin } = look;
    const [vest, stripe, boot] = ['#f0801c', '#eef2d0', '#23292f'];
    const mesh = (parts: Part[], at: Vec, into: Group) => {
      const one = new Mesh(join(parts), this.material);
      this.shapes.push(one.geometry);
      one.position.set(...at);
      into.add(one);
      return one;
    };
    const joint = (at: Vec, into: Group) => {
      const one = new Group();
      one.position.set(...at);
      into.add(one);
      return one;
    };
    this.upper.position.y = 0.9;
    this.group.add(this.upper);
    mesh([
      [new CylinderGeometry(0.2, 0.165, 0.56, 8).scale(0.74, 1, 1.05).translate(0, 0.27, 0), vest], [ball(0.28, 0.18, 0.46, [0, 0.52, 0], 0), vest],
      [new CylinderGeometry(0.187, 0.178, 0.055, 8).scale(0.77, 1, 1.07).translate(0, 0.16, 0), stripe], [new CylinderGeometry(0.2, 0.194, 0.055, 8).scale(0.77, 1, 1.07).translate(0, 0.36, 0), stripe],
      [new CylinderGeometry(0.168, 0.15, 0.12, 8).scale(0.8, 1, 1.05).translate(0, -0.02, 0), overall],
    ], [0, 0, 0], this.upper);
    this.head = mesh([], [0.02, 0.78, 0], this.upper);
    this.shapes.pop()!.dispose();
    this.head.geometry = createHead(look);
    this.shapes.push(this.head.geometry);
    this.head.scale.setScalar(1.12);
    this.arms = [1, -1].map((side) => {
      const shoulder = joint([0, 0.5, side * 0.23], this.upper);
      mesh([[limb([0, 0, 0], [0, -0.29, side * 0.03], 0.062, 0.05), overall]], [0, 0, 0], shoulder);
      const elbow = joint([0, -0.29, side * 0.03], shoulder);
      mesh([[limb([0, 0, 0], [0, -0.24, 0], 0.05, 0.04), overall], [ball(0.085, 0.1, 0.075, [0, -0.28, 0], 0), skin]], [0, 0, 0], elbow);
      return { shoulder, elbow };
    });
    this.legs = [1, -1].map((side) => {
      const hip = joint([0, 0.9, side * 0.1], this.group);
      mesh([[limb([0, 0.02, 0], [0, -0.43, 0], 0.092, 0.07), overall]], [0, 0, 0], hip);
      const knee = joint([0, -0.43, 0], hip);
      mesh([[limb([0, 0.02, 0], [0, -0.4, 0], 0.07, 0.055), overall], [box(0.27, 0.09, 0.11, [0.05, -0.425, 0]), boot], [new CylinderGeometry(0.064, 0.062, 0.05, 6).translate(0, -0.22, 0), stripe]], [0, 0, 0], knee);
      return { hip, knee };
    });
  }

  /** `low` goes from 0 for standing to 1 for one knee on the ground. */
  move({ doing, low, walked }: Pick<MechanicPose, 'doing' | 'low' | 'walked'>, seconds: number): void {
    const isWalking = doing === 'walk';
    const stride = isWalking ? Math.sin(walked * strides) : 0;
    const [turns, looks] = [Math.sin(seconds * 3.1), Math.sin(seconds * 0.43)];
    const down = 0.46 * low;
    this.upper.position.y = 0.9 - down + (isWalking ? 0.02 * Math.abs(Math.cos(walked * strides)) : 0);
    // He bends over his work, and looks up from time to time.
    const bent = isWalking ? 0.05 : 0.32 + 0.12 * (1 - low);
    this.upper.rotation.z = -bent;
    this.upper.rotation.y = isWalking ? 0.08 * stride : 0.06 * looks;
    this.head.rotation.z = isWalking ? 0 : 0.1 - 0.16 * Math.max(0, looks);
    this.head.rotation.y = isWalking ? 0 : 0.35 * Math.max(0, looks - 0.4);
    this.legs.forEach(({ hip, knee }, i) => {
      const way = i ? -stride : stride;
      hip.position.y = 0.9 - down;
      // The front leg stands bent, and the other knee is on the ground.
      hip.rotation.z = isWalking ? 0.42 * way : (i ? 0.05 : 1.42) * low;
      knee.rotation.z = isWalking ? -0.5 * Math.max(0, -way) - 0.06 : (i ? -1.5 : -1.42) * low;
    });
    this.arms.forEach(({ shoulder, elbow }, i) => {
      const way = i ? stride : -stride;
      shoulder.rotation.z = isWalking ? 0.4 * way : bent + 0.75 + (i ? 0.1 * turns : -0.06 * turns);
      elbow.rotation.z = isWalking ? 0.25 + 0.15 * way : 0.55 + (i ? 0.28 * turns : 0.05 * turns);
    });
  }

  dispose(): void {
    for (const shape of this.shapes) shape.dispose();
    this.material.dispose();
  }
}

/** How far the driver sits in front of the back of the seat, so that the arms are bent. */
const forward = 0.13;

/** Somebody at the wheel. He belongs to the ride and not to the vehicle, so nobody sits in a parked one. */
export class Driver {
  readonly group = new Group();
  private readonly glow = { value: 0 };
  private readonly material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly head: Mesh;
  private readonly body: Mesh;
  private readonly height: number;

  constructor({ face, age }: Person, { seat, wheel }: NonNullable<Kit['cockpit']>) {
    const look = faceLook(face, age);
    // At night, the light of the dashboard falls on the driver.
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uGlow = this.glow;
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * uGlow;');
    };
    this.body = new Mesh(createBody(look, [wheel[0] - seat[0] - forward, wheel[1] - seat[1], wheel[2] - seat[2]]), this.material);
    this.head = new Mesh(createHead(look), this.material);
    this.head.position.set(-0.03, 0.76, 0);
    this.head.scale.setScalar(1.14); // one has to recognise it from far away
    this.group.position.set(seat[0] + forward, seat[1], seat[2]);
    this.height = seat[1];
    this.group.add(this.body, this.head);
  }

  /** Looks at the road, and now and then into a mirror. The seat has springs. */
  move(seconds: number): void {
    const glance = (every: number, long: number, offset: number) => {
      const t = ((seconds + offset) % every) / long;
      return t < 1 ? Math.sin(t * Math.PI) ** 0.6 : 0;
    };
    this.head.rotation.y = 0.05 * Math.sin(seconds * 0.7) + 0.75 * glance(17, 1.3, 4) - 0.8 * glance(29, 1.5, 11);
    this.head.rotation.z = 0.02 * Math.sin(seconds * 1.9);
    this.body.rotation.z = 0.006 * Math.sin(seconds * 2.3);
    this.group.position.y = this.height + 0.012 * Math.sin(seconds * 2.6);
  }

  setLamps(amount: number): void {
    this.glow.value = 0.05 + 0.2 * amount;
  }

  dispose(): void {
    for (const { geometry } of [this.head, this.body]) geometry.dispose();
    this.material.dispose();
  }
}
