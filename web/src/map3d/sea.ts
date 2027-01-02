import { BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import type { Wave } from '../sky/waves';

// The open sea around a ship. Near by, it has real waves, and far away only their colour. Its points stand still in the world while the ship
// drives over them, so that the waves go past and do not swim with the camera.

/** Metres between two points near the camera, and how many of them there are before they get further apart. */
const grids = { large: { step: 4.5, near: 62, far: 40 }, small: { step: 7, near: 34, far: 26 } };
const reach = 16_000;

function rowsOf({ step, near, far }: { step: number; near: number; far: number }): number[] {
  const out = Array.from({ length: near }, (_, i) => (i + 1) * step);
  // Each step is so much larger than the one before that the last one is at the horizon.
  let grow = 1.05;
  const end = (g: number) => { let [at, s] = [near * step, step]; for (let i = 0; i < far; i++) { s *= g; at += s; } return at; };
  while (end(grow) < reach) grow += 0.002;
  let [at, s] = [near * step, step];
  for (let i = 0; i < far; i++) { s *= grow; at += s; out.push(at); }
  return [...out.map((v) => -v).reverse(), 0, ...out];
}

export class Sea {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private step: number;

  constructor(isSmall: boolean) {
    const grid = isSmall ? grids.small : grids.large;
    this.step = grid.step;
    const row = rowsOf(grid);
    const n = row.length;
    const position = new Float32Array(n * n * 3);
    const index: number[] = [];
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
      position.set([row[i]!, 0, row[k]!], (i * n + k) * 3);
      if (i < n - 1 && k < n - 1) { const a = i * n + k; index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
    }
    const shape = new BufferGeometry();
    shape.setAttribute('position', new BufferAttribute(position, 3));
    shape.setIndex(index);
    this.mesh = new Mesh(shape, new ShaderMaterial({
      uniforms: {
        uAt: { value: new Vector3() }, uWaves: { value: Array.from({ length: 6 }, () => new Vector4()) }, uTurns: { value: new Float32Array(6) }, uHigh: { value: 1 },
        uDeep: { value: new Color('#173f58') }, uShallow: { value: new Color('#2f7486') }, uSky: { value: new Color('#9fc4de') }, uAir: { value: new Color('#dbe9f3') }, uLit: { value: new Color('#fff4dc') }, uFrom: { value: new Vector3(0, 1, 0) }, uShine: { value: 1 }, uIce: { value: 0 }, uEdge: { value: 0 }, uShip: { value: new Vector4(0, 0, 1, 0) }, uHull: { value: new Vector3() }, uWind: { value: new Vector2(1, 0) },
      },
      vertexShader: /* glsl */ `
        uniform vec3 uAt;
        uniform vec4 uWaves[6]; // where it goes, how many of them there are in a metre, and how high
        uniform float uTurns[6];
        varying vec3 vPlace;
        varying vec3 vSeen;
        varying float vTop;
        varying vec2 vSlope;
        void main() {
          vec3 p = position;
          vec2 at = p.xz + uAt.xz;
          float far = length(p.xz);
          float top = 0.0;
          vec2 slope = vec2(0.0);
          for (int i = 0; i < 6; i++) {
            // Far away, a short wave lies between two points, and would only flicker.
            float there = uWaves[i].w * (1.0 - smoothstep(0.02, 0.11, far * uWaves[i].z * 0.0011));
            float turn = dot(at, uWaves[i].xy) * uWaves[i].z + uTurns[i];
            top += there * sin(turn);
            slope += uWaves[i].xy * uWaves[i].z * there * cos(turn);
          }
          p.y += top;
          vPlace = vec3(at.x, top, at.y);
          vTop = top;
          vSlope = slope;
          vec4 seen = modelMatrix * vec4(p, 1.0);
          vSeen = seen.xyz - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * seen;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uHigh;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSky;
        uniform vec3 uAir;
        uniform vec3 uLit;
        uniform vec3 uFrom;
        uniform float uShine;
        uniform float uIce;
        uniform float uEdge; // so far ahead of the ship the ice begins, or 0 if it is everywhere
        uniform vec4 uShip; // its middle, and where its bow looks
        uniform vec3 uHull; // half of its length and of its width, and how fast it is: 0 for no ship
        uniform vec2 uWind;
        varying vec3 vPlace;
        varying vec3 vSeen;
        varying float vTop;
        varying vec2 vSlope;
        float luck(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(luck(i), luck(i + vec2(1.0, 0.0)), f.x), mix(luck(i + vec2(0.0, 1.0)), luck(i + 1.0), f.x), f.y); }
        void main() {
          float far = length(vSeen);
          vec3 way = vSeen / far;
          // Small ripples on the waves, as long as one can see them
          float fine = 1.0 - smoothstep(60.0, 900.0, far);
          vec2 p = vPlace.xz;
          vec2 ripple = vec2(soft(p * 0.9) - soft(p * 0.9 + vec2(0.7, 0.0)), soft(p * 0.9 + 31.0) - soft(p * 0.9 + vec2(31.0, 31.7))) * 0.5 * fine;
          vec3 up = normalize(vec3(-vSlope.x - ripple.x, 1.0, -vSlope.y - ripple.y));
          float flat_ = pow(1.0 - max(dot(-way, up), 0.0), 4.0);
          float crest = clamp(vTop / max(uHigh, 0.25) + 0.5, 0.0, 1.0);
          vec3 water = mix(uDeep, uShallow, 0.18 + 0.62 * crest * crest);
          vec3 colour = mix(water, uSky, 0.1 + 0.62 * flat_);
          // The sun on the water
          vec3 back = reflect(way, up);
          float sun = max(dot(back, uFrom), 0.0);
          colour += uLit * uShine * (pow(sun, 260.0) * 1.3 + pow(sun, 22.0) * 0.13);
          // White crests come with the wind: none in a light one, and many in a storm
          float white = smoothstep(0.55, 2.6, uHigh);
          // The foam lies in long strips on the crests, and the wind pulls it apart.
          vec2 q = vec2(dot(p, uWind), dot(p, vec2(-uWind.y, uWind.x)));
          float strips = soft(vec2(q.x * 0.34, q.y * 0.07)) * 0.5 + soft(vec2(q.x * 0.9, q.y * 0.22) + 4.0) * 0.32 + soft(q * 1.7) * 0.18;
          float foam = smoothstep(0.0, 0.16, crest - (1.02 - 0.2 * white) + 0.62 * (strips - 0.56)) * white;
          vec3 froth = mix(uAir, vec3(1.0) * max(max(uAir.r, uAir.g), uAir.b), 0.55);
          colour = mix(colour, froth, foam * (0.4 + 0.5 * soft(p * 2.3)));
          if (uHull.z > 0.0) {
            // The trail of the ship, and the two waves that its bow pushes aside
            vec2 from = p - uShip.xy;
            float along = dot(from, uShip.zw), side = abs(dot(from, vec2(-uShip.w, uShip.z)));
            float behind = -along - uHull.x * 0.9;
            float trail = behind > 0.0 ? smoothstep(uHull.y * 0.95 + behind * 0.07, uHull.y * 0.35 + behind * 0.03, side) * exp(-behind / 420.0) : 0.0;
            float ahead = uHull.x * 0.93 - along;
            float bow = ahead > 0.0 ? exp(-abs(side - (uHull.y * min(1.0, 0.25 + ahead / 26.0) + max(0.0, ahead - 20.0) * 0.3)) / (1.3 + ahead * 0.03)) * exp(-ahead / 150.0) : 0.0;
            float hull = smoothstep(4.5, 0.5, side - uHull.y) * step(abs(along), uHull.x * 0.9) * 0.55;
            float broken = 0.35 + 0.9 * soft(vec2(along * 0.16, side * 0.6)) * (0.5 + soft(p * 1.4));
            colour = mix(colour, froth, clamp((trail * 0.9 + bow * 0.85 + hull) * broken * uHull.z, 0.0, 0.92));
          }
          if (uIce > 0.0) {
            // Floes with dark water between them
            float floe = soft(p * 0.045) * 0.6 + soft(p * 0.13 + 9.0) * 0.4;
            float ice = smoothstep(1.0 - uIce, 1.06 - uIce, floe);
            if (uHull.z > 0.0) {
              // A ship breaks a way through it. Its edge is rough, some pieces swim in it, and far behind it slowly closes again.
              vec2 from = p - uShip.xy;
              float along = dot(from, uShip.zw), side = abs(dot(from, vec2(-uShip.w, uShip.z)));
              float front = smoothstep(uHull.x * 1.02, uHull.x * 0.8, along);
              float wide = uHull.y * (0.25 + 0.95 * smoothstep(uHull.x, uHull.x * 0.7, along)) + 2.5 + 3.0 * soft(p * 0.16);
              float open = front * (1.0 - smoothstep(wide, wide + 1.6, side)) * (1.0 - smoothstep(900.0, 2600.0, -along));
              float pieces = smoothstep(0.66, 0.72, soft(p * 0.42 + 3.0)) * step(uHull.y * 1.05, side + step(uHull.x, abs(along)) * uHull.y * 2.0) * 0.8;
              ice *= 1.0 - open * (1.0 - pieces);
            }
            if (uEdge > 0.0) ice *= smoothstep(uEdge - 25.0, uEdge + 25.0, dot(p - uShip.xy, uShip.zw) + 70.0 * (soft(p * 0.012) - 0.5));
            colour = mix(colour, mix(uAir, vec3(0.94, 0.97, 1.0), 0.7) * (0.9 + 0.1 * soft(p * 0.6)), ice);
          }
          gl_FragColor = vec4(mix(colour, uAir, smoothstep(1800.0, 13000.0, far)), 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  /**
   * `eye` is the camera in the scene, `at` its place in the whole world, and `level` how high the calm sea is in the scene. `bright` goes from 0 at
   * night to 1 by day. The `speed` of the ship goes from 0 to 1.
   */
  move(waves: readonly Wave[], high: number, eye: Vector3, at: { x: number; z: number }, level: number, seconds: number, light: { sky: Color; air: Color; lit: Color; from: Vector3; bright: number; shine: number }, ice = 0, ship: { x: number; z: number; ahead: readonly [x: number, z: number]; long: number; wide: number; speed: number } | null = null, edge = 0): void {
    const { mesh, step } = this;
    const u = mesh.material.uniforms;
    // The grid jumps by whole steps, so its points stay where they are in the world.
    const [x, z] = [Math.round(at.x / step) * step, Math.round(at.z / step) * step];
    mesh.position.set(eye.x + x - at.x, level, eye.z + z - at.z);
    (u.uAt!.value as Vector3).set(x % 100_000, 0, z % 100_000);
    const turns = u.uTurns!.value as Float32Array;
    for (const [i, w] of waves.entries()) {
      const often = (2 * Math.PI) / w.long;
      (u.uWaves!.value as Vector4[])[i]!.set(w.x, w.z, often, w.high * (1 - 0.92 * ice));
      // What the small numbers of the card leave out is added here, where numbers are exact.
      turns[i] = ((x - (x % 100_000)) * w.x + (z - (z % 100_000)) * w.z) * often % (2 * Math.PI) - ((w.pace * seconds) % (2 * Math.PI)) + w.shift;
    }
    u.uHigh!.value = high * (1 - 0.92 * ice);
    (u.uDeep!.value as Color).set('#173f58').multiplyScalar(0.12 + 0.88 * light.bright);
    (u.uShallow!.value as Color).set('#2f7486').multiplyScalar(0.12 + 0.88 * light.bright);
    (u.uSky!.value as Color).copy(light.sky);
    (u.uAir!.value as Color).copy(light.air);
    (u.uLit!.value as Color).copy(light.lit);
    (u.uFrom!.value as Vector3).copy(light.from);
    u.uShine!.value = light.shine;
    u.uIce!.value = ice;
    u.uEdge!.value = edge;
    (u.uWind!.value as Vector2).set(waves[0]!.x, waves[0]!.z);
    (u.uHull!.value as Vector3).set((ship?.long ?? 0) / 2, (ship?.wide ?? 0) / 2, ship ? Math.min(1, ship.speed) : 0);
    if (ship) (u.uShip!.value as Vector4).set(ship.x - (x - (x % 100_000)), ship.z - (z - (z % 100_000)), ...ship.ahead);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
