import { AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, Points, Quaternion, ShaderMaterial, SphereGeometry, Vector2, Vector3, Vector4 } from 'three';
import type { Light } from '../../yard/light';
import { blows, type CloudKind, coverOf, type Sky } from '../../sky/sky';
import { chance } from '../path';
import { type Air, discOf, type Flash } from '../weather';

// The sky of a ride: its colours, the sun or the moon, stars, clouds and a flash far away. Everything lies behind the land, so a mountain
// always hides it.

/** How many there are, on a large screen and on a phone. */
const counts = { large: { clouds: 44, stars: 520, towers: 5 }, small: { clouds: 20, stars: 260, towers: 3 } };
/** Metres: the clouds fill a square around the truck, and come in again on the other side. */
const field = 3400;

/** Heaps of a flat cover, seen from straight above: how thick it is at a place, from 0 to 1. */
export const puffs = /* glsl */ `
    float luck(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float waves(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(luck(i), luck(i + vec2(1.0, 0.0)), f.x), mix(luck(i + vec2(0.0, 1.0)), luck(i + 1.0), f.x), f.y);
    }
    float puffs(vec2 p) { return waves(p) * 0.52 + waves(p * 2.13 + 7.3) * 0.3 + waves(p * 4.37 + 3.1) * 0.18; }`;

const skyShader = {
  vertexShader: /* glsl */ `
    varying vec3 vWay;
    void main() {
      vWay = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uSky;
    uniform vec3 uHorizon;
    uniform vec3 uGlow;
    uniform vec3 uDisc;
    uniform vec3 uLit;
    uniform float uDusk;
    uniform float uShine;
    uniform float uMoon;
    uniform float uPhase;
    uniform vec3 uFlash;
    uniform vec3 uSheets; // how much there is of the low cover, of the one that rains, and of the thin one high up
    uniform vec4 uBlown;  // how far the low and the high ones have gone
    uniform vec2 uTo;     // where the wind high up goes
    uniform vec3 uWhite;
    uniform vec3 uGrey;
    uniform vec4 uMist; // its colour, and how much of it there is around the eye
    varying vec3 vWay;
    ${puffs}
    void main() {
      vec3 way = normalize(vWay);
      float high = max(way.y, 0.0);
      vec3 colour = mix(uHorizon, uSky, smoothstep(0.0, 0.42, high));
      float near = max(dot(way, uDisc), 0.0);
      // In the evening the sky is warm where the sun goes down, and violet on the other side.
      float side = 0.5 + 0.5 * dot(normalize(way.xz + 1e-5), normalize(uDisc.xz + 1e-5));
      colour = mix(colour, uGlow, uDusk * exp(-high * 5.5) * (0.2 + 0.8 * side * side));
      colour = mix(colour, vec3(0.36, 0.22, 0.42), uDusk * 0.42 * smoothstep(0.06, 0.24, high) * (1.0 - smoothstep(0.3, 0.75, high)) * (1.0 - 0.5 * side));
      if (uShine > 0.0) {
        float wide = uMoon > 0.5 ? 0.024 : 0.031;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uDisc));
        vec2 at = vec2(dot(way, right), dot(way, cross(uDisc, right))) / wide;
        float disc = near > 0.0 ? 1.0 - smoothstep(0.94, 1.06, length(at)) : 0.0;
        // The dark part of the moon is only the sky.
        if (uMoon > 0.5) disc *= smoothstep(0.94, 1.06, length(at - vec2(uPhase, 0.0)) / 1.02);
        colour += uLit * uShine * (pow(near, uMoon > 0.5 ? 900.0 : 260.0) * 0.22 + pow(near, uMoon > 0.5 ? 60.0 : 18.0) * 0.12);
        colour = mix(colour, uLit, disc * uShine);
      }
      // The covers are flat and far above, so they get narrow towards the horizon, and lost in the air there.
      vec2 at = way.xz / (high + 0.09);
      float there = smoothstep(0.015, 0.16, high);
      float toLight = pow(near, 5.0);
      if (uSheets.z > 0.0) {
        vec2 p = vec2(dot(at, uTo), dot(at, vec2(-uTo.y, uTo.x))) + uBlown.zw;
        float thin = waves(vec2(p.x * 0.32, p.y * 1.9 + waves(p * 0.7) * 1.4)) * 0.62 + waves(vec2(p.x * 0.9, p.y * 5.2)) * 0.38;
        colour = mix(colour, mix(uWhite, uLit, 0.25 * toLight), smoothstep(0.86 - 0.62 * uSheets.z, 1.06 - 0.3 * uSheets.z, thin) * 0.62 * there);
      }
      if (uSheets.y > 0.0) {
        float thick = puffs(at * 0.42 + uBlown.xy * 0.6);
        vec3 grey = mix(uGrey * 0.92, mix(uGrey, uWhite, 0.5), thick * 0.75 + 0.18 * toLight);
        colour = mix(colour, grey, smoothstep(1.0 - 1.1 * uSheets.y, 1.25 - uSheets.y, thick + 0.25) * mix(0.55, 1.0, there));
      }
      if (uSheets.x > 0.0) {
        vec2 p = at * vec2(1.75, 2.15) + uBlown.xy * 1.9;
        float thick = puffs(p) * 0.78 + puffs(p * 0.31 + 5.0) * 0.22, edge = 1.0 - uSheets.x;
        float covered = smoothstep(edge * 0.66 + 0.18, edge * 0.66 + 0.27, thick);
        // Thin edges let the light through, and the thick middle is grey from below.
        vec3 white = mix(uWhite, uLit, 0.35 * toLight);
        colour = mix(colour, mix(white, uGrey, smoothstep(edge * 0.66 + 0.24, edge * 0.66 + 0.5, thick) * 0.92), covered * there);
      }
      colour += vec3(0.5, 0.55, 0.75) * uFlash.z * pow(max(dot(normalize(way.xz + 1e-5), uFlash.xy), 0.0), 5.0) * exp(-high * 3.0);
      gl_FragColor = vec4(mix(colour, uMist.rgb, uMist.a), 1.0);
      #include <colorspace_fragment>
    }`,
};

/** A cloud with a flat lower side, one metre wide. */
export function cloudShape(): BufferGeometry {
  const blobs = [[0, 0.1, 0, 0.3, 1], [0.27, 0.05, 0.06, 0.22, 1], [-0.27, 0.04, -0.03, 0.21, 0], [0.09, 0.05, 0.2, 0.19, 0], [-0.12, 0.08, -0.17, 0.2, 0], [0.46, 0, 0, 0.12, 0], [-0.46, 0, 0.05, 0.11, 0]] as const;
  const corners = blobs.flatMap(([x, y, z, r, detail]) => {
    const shape = new IcosahedronGeometry(r, detail).rotateY(x * 9).scale(1.15, 0.8, 1);
    return Array.from(shape.getAttribute('position').array, (v, i) => (i % 3 === 0 ? v + x : i % 3 === 1 ? Math.max(-0.05, v + y) : v + z));
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A tower of a storm: heaps on heaps, and far above a flat end that the wind pulls to one side. One metre high. */
function towerShape(): BufferGeometry {
  const corners: number[] = [];
  const blob = (x: number, y: number, z: number, wide: number, high: number, deep: number, seed: number) => {
    const shape = new IcosahedronGeometry(1, 1).rotateY(seed * 1.7).rotateX(seed).scale(wide, high, deep);
    corners.push(...Array.from(shape.getAttribute('position').array, (v, k) => (k % 3 === 0 ? v + x : k % 3 === 1 ? Math.max(0, v + y) : v + z)));
  };
  // Wide below, a little narrower in the middle, and so many heaps that they become one.
  for (let level = 0; level < 6; level++) {
    const y = 0.05 + level * 0.125;
    const round = 0.36 - 0.27 * Math.sin((Math.min(level, 4.4) / 4.4) * Math.PI * 0.5);
    const many = 8 - level;
    for (let i = 0; i < many; i++) {
      const [turn, size] = [(i / many) * Math.PI * 2 + level * 0.9, 0.125 + 0.05 * chance(level, i, 95)];
      blob(Math.cos(turn) * round + 0.02 * level, y + 0.05 * chance(level, i, 96), Math.sin(turn) * round * 0.8, size, size * 0.92, size, level * 9 + i);
    }
    blob(0.02 * level, y + 0.03, 0, round + 0.05, 0.13, round * 0.8 + 0.05, level);
  }
  for (const [x, z, wide, deep] of [[0.1, 0, 0.44, 0.3], [0.36, 0.05, 0.34, 0.2], [-0.16, -0.04, 0.26, 0.24], [0.62, 0, 0.22, 0.12]] as const) blob(x, 0.86 + 0.02 * x, z, wide, 0.075, deep, x * 9 + 3);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A flash from the clouds to the land, one metre high, as thin strips that look at the truck. */
function boltShape(): BufferGeometry {
  const corners: number[] = [];
  const strip = (seed: number, fromX: number, fromY: number, parts: number, wide: number) => {
    let [x, y] = [fromX, fromY];
    for (let i = 0; i < parts; i++) {
      const [nx, ny] = [x + (chance(seed, i, 81) - 0.5) * 0.17, y - 1 / 9];
      const [a, b] = [wide * (1 - i / parts / 2), wide * (1 - (i + 1) / parts / 2)];
      corners.push(x - a, y, 0, x + a, y, 0, nx + b, ny, 0, x - a, y, 0, nx + b, ny, 0, nx - b, ny, 0);
      if (seed === 1 && i === 3) strip(2, nx, ny, 3, wide * 0.6);
      [x, y] = [nx, ny];
    }
  };
  strip(1, 0, 1, 9, 0.008);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
  return geometry;
}

export interface Seen { light: Light; air: Air; /** From 0 to 1. */ dusk: number; isSun: boolean; /** 0 by day, 1 at night. */ night: number; /** 0 for no moon, 2 for a full one. */ phase: number; sky: Sky }

// None of it is marked as transparent. Otherwise it would be painted after the land, and shine through mountains and bridges.
export class Heaven {
  readonly group = new Group();
  private sky = new ShaderMaterial({
    ...skyShader, side: BackSide, depthWrite: false, depthTest: false,
    uniforms: { uSky: { value: new Color() }, uHorizon: { value: new Color() }, uGlow: { value: new Color() }, uLit: { value: new Color() }, uDisc: { value: new Vector3(0, 1, 0) }, uDusk: { value: 0 }, uSheets: { value: new Vector3() }, uBlown: { value: new Vector4() }, uTo: { value: new Vector2(1, 0) }, uWhite: { value: new Color() }, uGrey: { value: new Color() }, uMist: { value: new Vector4() }, uShine: { value: 0 }, uMoon: { value: 0 }, uPhase: { value: 2 }, uFlash: { value: new Vector3(1, 0, 0) } },
  });
  /** It ends a little below the horizon. Further down there is always land, and painting the sky behind it would only cost time. */
  private dome = new Mesh(new SphereGeometry(700, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), this.sky);
  private stars: Points<BufferGeometry, ShaderMaterial>;
  private clouds: InstancedMesh<BufferGeometry, ShaderMaterial>;
  private towers: InstancedMesh<BufferGeometry, ShaderMaterial>;
  private settled = { x: Infinity, z: 0, seconds: 0, cover: 0 };
  /** How much there is of each kind now. It changes slowly, also when a new day has other weather. */
  private covers: Record<CloudKind, number> | null = null;
  private seen: Sky | null = null;
  private was = 0;
  /** How far the wind has taken the clouds, in metres. Their shade on the land goes with them. */
  readonly gone = { x: 0, z: 0 };
  private bolt = new Mesh(boltShape(), new ShaderMaterial({
    depthWrite: false, depthTest: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { uBright: { value: 0 } },
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uBright; void main() { gl_FragColor = vec4(vec3(0.85, 0.88, 1.0) * uBright, 1.0); }',
  }));

  constructor(isSmall: boolean) {
    const count = isSmall ? counts.small : counts.large;
    this.dome.renderOrder = -30;

    const [places, bright] = [new Float32Array(count.stars * 3), new Float32Array(count.stars)];
    for (let i = 0; i < count.stars; i++) {
      const [turn, up] = [chance(i, 1, 61) * Math.PI * 2, 0.02 + 0.98 * chance(i, 2, 61) ** 1.5];
      const flat = Math.sqrt(1 - up * up);
      places.set([Math.cos(turn) * flat * 690, up * 690, Math.sin(turn) * flat * 690], i * 3);
      // A few are bright, and most are small.
      bright[i] = 0.35 + 0.65 * chance(i, 3, 61) ** 4;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(places, 3));
    geometry.setAttribute('bright', new BufferAttribute(bright, 1));
    this.stars = new Points(geometry, new ShaderMaterial({
      depthWrite: false, depthTest: false, blending: AdditiveBlending, uniforms: { uNight: { value: 0 }, uSize: { value: 2 } },
      vertexShader: /* glsl */ `
        attribute float bright;
        uniform float uSize;
        uniform float uNight;
        varying float vBright;
        void main() {
          vBright = bright * uNight * smoothstep(0.02, 0.2, position.y / 690.0);
          gl_PointSize = uSize * (0.7 + bright);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: 'varying float vBright; void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.86, 0.91, 1.0) * vBright * (1.0 - smoothstep(0.25, 0.5, d)), 1.0); }',
    }));
    this.stars.renderOrder = -29;

    this.clouds = new InstancedMesh(cloudShape(), new ShaderMaterial({
      uniforms: { uTop: { value: new Color() }, uBase: { value: new Color() }, uHorizon: this.sky.uniforms.uHorizon!, uFrom: { value: new Vector3() }, uFlash: this.sky.uniforms.uFlash!, uFar: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vWay;
        varying vec3 vFace;
        void main() {
          vec4 place = instanceMatrix * vec4(position, 1.0);
          vWay = place.xyz;
          vFace = normalize(mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * place;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uBase;
        uniform vec3 uHorizon;
        uniform vec3 uFrom;
        uniform vec3 uFlash;
        uniform float uFar; // how much of it is lost in the air, also high up
        varying vec3 vWay;
        varying vec3 vFace;
        void main() {
          vec3 way = normalize(vWay);
          float lit = dot(vFace, uFrom) * 0.6 + vFace.y * 0.25 + 0.42;
          vec3 colour = mix(uBase, uTop, smoothstep(0.1, 1.0, lit));
          colour += vec3(0.4, 0.45, 0.62) * uFlash.z * pow(max(dot(normalize(way.xz), uFlash.xy), 0.0), 4.0);
          // Far away, they get lost in the air.
          gl_FragColor = vec4(mix(uHorizon, colour, (0.12 + 0.84 * smoothstep(0.01, 0.11, way.y)) * (1.0 - uFar)), 1.0);
          #include <colorspace_fragment>
        }`,
    }), count.clouds);
    this.clouds.instanceMatrix.setUsage(DynamicDrawUsage);
    const far = this.clouds.material.clone();
    // They share everything with the heaps except how far away they are.
    far.uniforms = { ...this.clouds.material.uniforms, uFar: { value: 0.52 } };
    this.towers = new InstancedMesh(towerShape(), far, count.towers);
    this.towers.renderOrder = -28.5;
    this.towers.visible = false;
    this.clouds.renderOrder = -28;
    // Everything of the land comes in front of them.
    this.clouds.onAfterRender = (renderer) => renderer.clearDepth();
    this.bolt.renderOrder = -27;
    for (const thing of [this.dome, this.stars, this.clouds, this.towers, this.bolt]) thing.frustumCulled = false;
    for (const thing of [this.dome, this.stars]) thing.matrixAutoUpdate = false;
    this.bolt.visible = this.stars.visible = false;
    this.group.add(this.dome, this.stars, this.towers, this.clouds, this.bolt);
  }

  paint({ light, air, dusk, isSun, night, phase, sky }: Seen): void {
    this.seen = sky;
    const { uniforms } = this.sky;
    const set = (name: string, [r, g, b]: readonly number[]) => (uniforms[name]!.value as Color).setRGB(r!, g!, b!, 'srgb');
    const disc = discOf(light.from, isSun);
    set('uSky', light.sky);
    set('uHorizon', light.horizon);
    set('uGlow', [1, 0.6, 0.36]);
    set('uLit', isSun ? [1, 0.93 - 0.2 * dusk, 0.78 - 0.4 * dusk] : [0.93, 0.95, 1]);
    (uniforms.uDisc!.value as Vector3).set(...disc);
    uniforms.uDusk!.value = dusk * (isSun ? 1 : 0.5);
    // Clouds and fog hide it more and more.
    uniforms.uShine!.value = Math.max(0, 1 - Math.max(0, (air.cover - 0.5) * 2.4) - air.fog * 1.2) * (isSun ? 1 : night);
    uniforms.uMoon!.value = isSun ? 0 : 1;
    uniforms.uPhase!.value = phase;
    const bright = Math.max(0, night * (1 - 1.1 * Math.max(0, air.cover - 0.25) - air.fog));
    this.stars.material.uniforms.uNight!.value = bright;
    this.stars.visible = bright > 0.02;

    // Clouds are lit from the side of the sun, and have the colour of the sky below. Rain makes them dark.
    const { uTop, uBase, uFrom } = this.clouds.material.uniforms as Record<string, { value: Color & Vector3 }>;
    const dark = Math.max(air.rain * 0.45, air.isStormy ? 0.62 : 0);
    const white = isSun ? 0.5 + 0.5 * Math.min(1, light.sunPower / 2.2) : 0.24;
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const grey = light.horizon.reduce((a, b) => a + b, 0) / 3;
    const colour = (of: (i: 0 | 1 | 2) => number) => ([0, 1, 2] as const).map(of) as [number, number, number];
    uTop!.value.setRGB(...colour((i) => mix(mix(light.horizon[i], 1, white * 0.85), light.sun[i], 0.25 + 0.5 * dusk) * (1 - dark * 0.6) * (isSun ? 1 : 0.42)), 'srgb');
    uBase!.value.setRGB(...colour((i) => mix(mix(light.sky[i], light.horizon[i], 0.5), grey, 0.4) * (0.86 - 0.24 * dusk - dark * 0.5)), 'srgb');
    uFrom!.value.set(...disc);
    (uniforms.uWhite!.value as Color).copy(uTop!.value);
    (uniforms.uGrey!.value as Color).copy(uBase!.value).lerp(uTop!.value, 0.18);
  }

  /** The colours of the clouds and of the air now, for what flies between them. */
  get colours(): { white: Color; grey: Color; air: Color; from: Vector3 } {
    const { uWhite, uGrey, uHorizon, uDisc } = this.sky.uniforms;
    return { white: uWhite!.value as Color, grey: uGrey!.value as Color, air: uHorizon!.value as Color, from: uDisc!.value as Vector3 };
  }

  /** Inside a cloud, nobody sees the sky. It is asked for with each picture, so without a word it is clear again. */
  hide(mist: number, { r, g, b }: Color): void {
    (this.sky.uniforms.uMist!.value as Vector4).set(r, g, b, Math.min(1, mist * 1.3));
  }

  /** What is there now goes over into what belongs to this hour, in about half a minute. */
  private change(seconds: number): Record<CloudKind, number> {
    const sky = this.seen;
    const goal = (kind: CloudKind) => (sky ? coverOf(sky, kind) : 0);
    const passed = Math.abs(seconds - this.was);
    this.was = seconds;
    if (!this.covers || passed > 20) this.covers = { cumulus: goal('cumulus'), stratocumulus: goal('stratocumulus'), stratus: goal('stratus'), cumulonimbus: goal('cumulonimbus'), cirrus: goal('cirrus') };
    const step = passed / 30;
    for (const kind of Object.keys(this.covers) as CloudKind[]) this.covers[kind] += Math.max(-step, Math.min(step, goal(kind) - this.covers[kind]));
    return this.covers;
  }

  /** Moves the clouds on. `x` and `z` are the place of the truck in the land, because clouds stay behind a little when it drives. */
  move(camera: Vector3, x: number, z: number, seconds: number): void {
    this.group.position.copy(camera);
    (this.sky.uniforms.uMist!.value as Vector4).w = 0;
    const { clouds, settled, seen } = this;
    const passed = Math.min(1, Math.max(0, seconds - this.was));
    const covers = this.change(seconds);
    // The wind of their own height takes them along, though much slower than in a picture of a whole day.
    const wind = seen?.winds.middle ?? { from: 270, kmh: 30 };
    const [wx, wz] = blows(wind);
    const pace = 2.5 + wind.kmh * 0.06;
    this.gone.x += wx * pace * passed;
    this.gone.z += wz * pace * passed;
    const { uSheets, uBlown, uTo } = this.sky.uniforms as Record<string, { value: Vector3 & Vector4 & Vector2 }>;
    (uSheets!.value as Vector3).set(covers.stratocumulus, covers.stratus, covers.cirrus);
    const [tx, tz] = blows(seen?.winds.high ?? wind);
    (uTo!.value as Vector2).set(tx, tz);
    // For the flat covers, the truck drives below something very large, so it hardly matters where it is.
    (uBlown!.value as Vector4).set((x * 0.25 - this.gone.x) / 1400 % 512, (z * 0.25 - this.gone.z) / 1400 % 512, (-(this.gone.x * tx + this.gone.z * tz) / 2600) % 512, 0);
    // All of them together move with every picture. Where each one is by itself is only worked out twice a second.
    if (Math.abs(seconds - settled.seconds) > 0.5 || Math.abs(x - settled.x) + Math.abs(z - settled.z) > 60 || Math.abs(covers.cumulus - settled.cover) > 0.004) {
      this.settled = { x, z, seconds, cover: covers.cumulus };
      this.from = { ...this.gone };
      this.settle(x, z, covers);
    }
    clouds.position.set(this.gone.x - this.from.x - (x - this.settled.x) * 0.25, 0, this.gone.z - this.from.z - (z - this.settled.z) * 0.25);
  }
  private from = { x: 0, z: 0 };

  private settle(x: number, z: number, covers: Record<CloudKind, number>): void {
    const { clouds, towers, gone } = this;
    const all = clouds.instanceMatrix.count;
    const wrap = (v: number) => (((v % field) + field) % field) - field / 2;
    const inside = (v: number) => Math.max(0, Math.min(1, v));
    const layer = this.seen?.layers.find((l) => l.kind === 'cumulus');
    // The more the sun has warmed the land, the taller they are.
    const tall = layer ? Math.max(0.55, Math.min(1.15, (layer.top - layer.base) / 1300)) : 0.55;
    for (let i = 0; i < all; i++) {
      const own = 0.85 + 0.3 * chance(i, 4, 51);
      const px = wrap(chance(i, 1, 51) * field + gone.x * own - x * 0.25);
      const pz = wrap(chance(i, 2, 51) * field + gone.z * own - z * 0.25);
      const far = Math.hypot(px, pz);
      // They come and go one after the other, and shrink where they leave the field and right above the truck.
      const there = inside(covers.cumulus * 2 * all - i) * inside((field / 2 - far) / 260) * inside((far - 260) / 220);
      const size = (130 + 230 * chance(i, 3, 51) ** 2) * (0.8 + 0.7 * covers.cumulus) * there;
      // All of them begin at the same height, because the air gets cold enough there.
      place.set(px, 185 + 22 * chance(i, 5, 51) + far * 0.05, pz);
      scale.set(size, size * tall, size * 0.8);
      turn.setFromAxisAngle(up, chance(i, 6, 51) * 6.28);
      clouds.setMatrixAt(i, matrix.compose(place, turn, scale));
    }
    clouds.instanceMatrix.needsUpdate = true;
    const many = towers.instanceMatrix.count;
    towers.visible = covers.cumulonimbus > 0.02;
    if (!towers.visible) return;
    for (let i = 0; i < many; i++) {
      const [round, far] = [chance(i, 7, 51) * 1.1 + (i / many) * Math.PI * 2, 1450 + 260 * chance(i, 8, 51)];
      const size = (560 + 300 * chance(i, 9, 51)) * inside(covers.cumulonimbus * many - i);
      place.set(Math.cos(round) * far, 20, Math.sin(round) * far);
      scale.set(size * 1.25, size, size * 1.25);
      turn.setFromAxisAngle(up, -Math.atan2(blows(this.seen!.winds.high)[1], blows(this.seen!.winds.high)[0]));
      towers.setMatrixAt(i, matrix.compose(place, turn, scale));
    }
    towers.instanceMatrix.needsUpdate = true;
  }

  strike(flash: Flash | null): void {
    const bright = flash?.bright ?? 0;
    const [dx, dz] = [Math.cos(flash?.turn ?? 0), Math.sin(flash?.turn ?? 0)];
    (this.sky.uniforms.uFlash!.value as Vector3).set(dx, dz, bright);
    this.bolt.visible = bright > 0.25;
    if (!flash || !this.bolt.visible) return;
    this.bolt.material.uniforms.uBright!.value = bright;
    this.bolt.position.set(dx * 1500, -30, dz * 1500);
    this.bolt.scale.set((flash.id % 2 ? 1 : -1) * 420, 330, 1);
    this.bolt.rotation.y = Math.atan2(-dx, -dz);
  }

  /** `sharp` is how many points of the screen a point of the page has. */
  resize(height: number, sharp: number): void {
    this.stars.material.uniforms.uSize!.value = Math.max(1.6, (height / 800) * 2.1) * sharp;
  }

  dispose(): void {
    for (const { geometry, material } of [this.dome, this.stars, this.clouds, this.bolt]) {
      geometry.dispose();
      material.dispose();
    }
    this.towers.geometry.dispose();
    this.towers.material.dispose();
    this.towers.dispose();
    this.clouds.dispose();
  }
}
const [matrix, place, scale, turn, up] = [new Matrix4(), new Vector3(), new Vector3(), new Quaternion(), new Vector3(0, 1, 0)];
