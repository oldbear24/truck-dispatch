import { AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, Points, Quaternion, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import type { Light } from '../../yard/light';
import { chance } from '../path';
import { type Air, discOf, type Flash } from '../weather';

// The sky of a ride: its colours, the sun or the moon, stars, clouds and a flash far away. Everything lies behind the land, so a mountain
// always hides it.

/** How many there are, on a large screen and on a phone. */
const counts = { large: { clouds: 30, stars: 520 }, small: { clouds: 17, stars: 260 } };
/** Metres: the clouds fill a square around the truck, and come in again on the other side. */
const field = 3400;
/** Metres in a second. */
export const drift = 5.5;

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
    varying vec3 vWay;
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
      colour += vec3(0.5, 0.55, 0.75) * uFlash.z * pow(max(dot(normalize(way.xz + 1e-5), uFlash.xy), 0.0), 5.0) * exp(-high * 3.0);
      gl_FragColor = vec4(colour, 1.0);
      #include <colorspace_fragment>
    }`,
};

/** A cloud with a flat lower side, one metre wide. */
function cloudShape(): BufferGeometry {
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

export interface Seen { light: Light; air: Air; /** From 0 to 1. */ dusk: number; isSun: boolean; /** 0 by day, 1 at night. */ night: number; /** 0 for no moon, 2 for a full one. */ phase: number }

// None of it is marked as transparent. Otherwise it would be painted after the land, and shine through mountains and bridges.
export class Heaven {
  readonly group = new Group();
  private sky = new ShaderMaterial({
    ...skyShader, side: BackSide, depthWrite: false, depthTest: false,
    uniforms: { uSky: { value: new Color() }, uHorizon: { value: new Color() }, uGlow: { value: new Color() }, uLit: { value: new Color() }, uDisc: { value: new Vector3(0, 1, 0) }, uDusk: { value: 0 }, uShine: { value: 0 }, uMoon: { value: 0 }, uPhase: { value: 2 }, uFlash: { value: new Vector3(1, 0, 0) } },
  });
  /** It ends a little below the horizon. Further down there is always land, and painting the sky behind it would only cost time. */
  private dome = new Mesh(new SphereGeometry(700, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), this.sky);
  private stars: Points<BufferGeometry, ShaderMaterial>;
  private clouds: InstancedMesh<BufferGeometry, ShaderMaterial>;
  private settled = { x: Infinity, z: 0, seconds: 0, cover: 0 };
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
      uniforms: { uTop: { value: new Color() }, uBase: { value: new Color() }, uHorizon: this.sky.uniforms.uHorizon!, uFrom: { value: new Vector3() }, uFlash: this.sky.uniforms.uFlash! },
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
        varying vec3 vWay;
        varying vec3 vFace;
        void main() {
          vec3 way = normalize(vWay);
          float lit = dot(vFace, uFrom) * 0.6 + vFace.y * 0.25 + 0.42;
          vec3 colour = mix(uBase, uTop, smoothstep(0.1, 1.0, lit));
          colour += vec3(0.4, 0.45, 0.62) * uFlash.z * pow(max(dot(normalize(way.xz), uFlash.xy), 0.0), 4.0);
          // Far away, they get lost in the air.
          gl_FragColor = vec4(mix(uHorizon, colour, 0.12 + 0.84 * smoothstep(0.01, 0.11, way.y)), 1.0);
          #include <colorspace_fragment>
        }`,
    }), count.clouds);
    this.clouds.instanceMatrix.setUsage(DynamicDrawUsage);
    this.clouds.renderOrder = -28;
    // Everything of the land comes in front of them.
    this.clouds.onAfterRender = (renderer) => renderer.clearDepth();
    this.bolt.renderOrder = -27;
    for (const thing of [this.dome, this.stars, this.clouds, this.bolt]) thing.frustumCulled = false;
    for (const thing of [this.dome, this.stars]) thing.matrixAutoUpdate = false;
    this.bolt.visible = this.stars.visible = false;
    this.group.add(this.dome, this.stars, this.clouds, this.bolt);
  }

  paint({ light, air, dusk, isSun, night, phase }: Seen): void {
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
  }

  /** Moves the clouds on. `x` and `z` are the place of the truck in the land, because clouds stay behind a little when it drives. */
  move(camera: Vector3, x: number, z: number, seconds: number, { cover }: Air): void {
    this.group.position.copy(camera);
    const { clouds, settled } = this;
    // All of them together move with every picture. Where each one is by itself is only worked out twice a second.
    if (Math.abs(seconds - settled.seconds) > 0.5 || Math.abs(x - settled.x) + Math.abs(z - settled.z) > 60 || Math.abs(cover - settled.cover) > 0.002) {
      this.settled = { x, z, seconds, cover };
      this.settle(x, z, seconds, cover);
    }
    const passed = (seconds - this.settled.seconds) * drift;
    clouds.position.set(passed - (x - this.settled.x) * 0.25, 0, passed * 0.35 - (z - this.settled.z) * 0.25);
  }

  private settle(x: number, z: number, seconds: number, cover: number): void {
    const { clouds } = this;
    const all = clouds.instanceMatrix.count;
    const wrap = (v: number) => (((v % field) + field) % field) - field / 2;
    const inside = (v: number) => Math.max(0, Math.min(1, v));
    for (let i = 0; i < all; i++) {
      const px = wrap(chance(i, 1, 51) * field + seconds * drift * (0.8 + 0.4 * chance(i, 4, 51)) - x * 0.25);
      const pz = wrap(chance(i, 2, 51) * field + seconds * drift * 0.35 - z * 0.25);
      const far = Math.hypot(px, pz);
      // They come and go one after the other, and shrink where they leave the field and right above the truck.
      const there = inside(cover * all - i) * inside((field / 2 - far) / 260) * inside((far - 260) / 220);
      const size = (150 + 210 * chance(i, 3, 51) ** 2) * (0.85 + 0.75 * cover) * there;
      place.set(px, 130 + 170 * chance(i, 5, 51) + far * 0.05, pz);
      scale.set(size, size * (0.75 - 0.2 * cover), size * 0.8);
      turn.setFromAxisAngle(up, chance(i, 6, 51) * 6.28);
      clouds.setMatrixAt(i, matrix.compose(place, turn, scale));
    }
    clouds.instanceMatrix.needsUpdate = true;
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
    this.clouds.dispose();
  }
}
const [matrix, place, scale, turn, up] = [new Matrix4(), new Vector3(), new Vector3(), new Quaternion(), new Vector3(0, 1, 0)];
