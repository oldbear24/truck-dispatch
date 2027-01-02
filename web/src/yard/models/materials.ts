import { AdditiveBlending, Color, DataTexture, LinearFilter, LineBasicMaterial, type Material, MeshBasicMaterial, MeshStandardMaterial, DoubleSide, PointsMaterial, SRGBColorSpace, Vector2 } from 'three';
import type { Rgb } from '../light';
import { yard, type YardPlan } from '../plan';

/** Soft random blotches. */
const noise = /* glsl */ `
  float corner(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float blotch(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(corner(i), corner(i + vec3(1, 0, 0)), f.x), mix(corner(i + vec3(0, 1, 0)), corner(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(corner(i + vec3(0, 0, 1)), corner(i + vec3(1, 0, 1)), f.x), mix(corner(i + vec3(0, 1, 1)), corner(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
`;

/** Dirt, mostly low on a vehicle, and rust. Only parts that are worn pay for it. */
const wear = /* glsl */ `
  float grime = 0.0;
  float rust = 0.0;
  if (vSurface.z > 0.0) {
    float fine = blotch(vSpot * 5.5);
    float low = 1.0 - smoothstep(0.3, 3.4, vSpot.y);
    grime = min(0.9, vSurface.z * (0.2 + 0.85 * low) * (0.45 + 0.7 * blotch(vSpot * 1.2) + 0.35 * fine));
    float edge = 1.0 - 0.5 * vSurface.w - 0.09 * low;
    float spread = 0.42 * blotch(vSpot * 1.9 + 7.0) + 0.33 * fine + 0.25 * blotch(vSpot * 13.0);
    rust = step(0.01, vSurface.w) * smoothstep(edge, edge + 0.05, spread);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.21, 0.145), grime);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.062, 0.02) * (0.6 + 0.8 * fine), rust);
  }
`;

const { street, gate, front, right } = yard;
const streetHalf = 4;
const glsl = (n: number) => n.toFixed(2);

/**
 * Snow lies on everything that looks up, first in patches and then everywhere. Wheels have cleared their tracks in the
 * street and in the gate. Rain makes the ground dark, with puddles that show the sky.
 */
const weather = /* glsl */ `
  float isOpen = 1.0 - step(vSurface.z, 0.0) * step(0.5, vSurface.w);
  float snow = 0.0;
  float puddle = 0.0;
  float wet = 0.0;
  float isGround = step(vSurface.z, 0.0) * step(vPlace.y, 0.12);
  if (uSnow > 0.0) {
    float patches = 0.72 * blotch(vSpot * 0.42) + 0.28 * blotch(vSpot * 1.7 + 5.0);
    float cover = uSnow * 1.4 - 0.2;
    // On the ground, thin edges get snow too. Otherwise they would show as dotted lines.
    snow = isOpen * max(isGround, smoothstep(0.3, 0.6, vUp)) * smoothstep(patches - 0.18, patches + 0.18, cover);
    vec3 white = vec3(0.7, 0.75, 0.84);
    if (isGround > 0.0) {
      float lane = abs(abs(vPlace.z - ${glsl(street.z)}) - ${glsl(street.z - street.near)});
      float tracks = 1.0 - smoothstep(0.22, 0.5, abs(lane - 0.95));
      float way = abs(abs(vPlace.x - ${glsl((gate.from + gate.to) / 2 - 0.5)}) - 0.95);
      float inGate = smoothstep(-2.0, 7.0, vPlace.z) * step(vPlace.z, ${glsl(street.near)}) * step(abs(vPlace.x), ${glsl(right)});
      tracks = max(tracks, inGate * (1.0 - smoothstep(0.22, 0.5, way)));
      // People and wheels have pressed the snow down in the street and in the yard, so that it is darker there.
      float inStreet = step(lane, ${glsl(streetHalf - (street.z - street.near))});
      float inYard = step(uYard.x, vPlace.x) * step(vPlace.x, ${glsl(right - 0.4)}) * step(uYard.y, vPlace.z) * step(vPlace.z, ${glsl(front - 0.4)});
      // The land of a line has neither a street nor a gate at these places, see setGround.
      float hasStreet = step(uYard.x, 5000.0);
      tracks *= hasStreet;
      float pressed = max(0.8 * inYard, inStreet) * hasStreet;
      white = mix(white, vec3(0.37, 0.42, 0.5) * (0.85 + 0.3 * patches), pressed);
      snow *= 1.0 - tracks * (0.8 - 0.25 * patches) - 0.12 * pressed;
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, white, snow);
  }
  if (uWet > 0.0) {
    wet = uWet * isOpen * smoothstep(0.6, 0.95, vUp) * (1.0 - snow);
    float hollows = 0.7 * blotch(vPlace * 0.33 + 3.0) + 0.3 * blotch(vPlace * 1.3);
    puddle = wet * step(vPlace.y, 0.02) * step(-0.06, vPlace.y) * smoothstep(0.75 - 0.1 * uWet, 0.77 - 0.1 * uWet, hollows); // not on grass
    diffuseColor.rgb *= 1.0 - 0.38 * wet - 0.2 * puddle;
  }
`;

/**
 * A material for solid parts. Colour, gloss, metal, wear and glow are stored in the vertices, so a whole yard is a single
 * draw call. `lamps` says how much its lights are switched on, from 0 to 1, and `light` how much light falls on all of it. The weather is the same for all.
 */
function createSolid(lamps: { value: number }, light: { value: number } = { value: 0 }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uLamps: lamps, uLight: light, ...outdoors });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 surface;
        attribute vec4 glow;
        varying vec4 vSurface;
        varying vec4 vGlow;
        varying vec3 vSpot;
        varying vec3 vPlace;
        varying float vUp;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPlace = (modelMatrix * vec4(position, 1.0)).xyz;
        vUp = normalize(mat3(modelMatrix) * normal).y;
        vSurface = surface;
        vGlow = glow;
        vSpot = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uLamps;
        uniform float uLight;
        uniform float uSnow;
        uniform float uWet;
        uniform vec3 uSky;
        uniform vec2 uYard;
        varying vec4 vSurface;
        varying vec4 vGlow;
        varying vec3 vSpot;
        varying vec3 vPlace;
        varying float vUp;
        ${noise}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${wear}\n${weather}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(mix(0.9, 0.18, vSurface.x), 0.95, max(max(grime, rust), snow));
        roughnessFactor = mix(roughnessFactor, 0.3, max(0.6 * wet, puddle));`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y * (1.0 - max(max(grime, rust), snow));')
      // Snow on thin edges on the ground is as bright as the snow beside them.
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize(mix(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, snow * isGround));`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow.rgb * vGlow.a * uLamps * 1.5 + uSky * puddle * 0.24 + diffuseColor.rgb * uLight;');
  };
  return material;
}

/** A soft round spot, bright in the middle. */
function spot(): DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const [x, y] = [((i % size) + 0.5) / size - 0.5, (Math.floor(i / size) + 0.5) / size - 0.5];
    const strength = Math.max(0, 1 - 2 * Math.hypot(x, y)) ** 2;
    data.fill(255 * strength, i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const lamps = { value: 0 };
const outdoors = { uSnow: { value: 0 }, uWet: { value: 0 }, uSky: { value: new Color() }, uYard: { value: new Vector2() } };
const map = spot();
const shine = { map, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false };

/** For everything whose lights follow the time of day. */
export const solid = createSolid(lamps);
/** The same for vehicles that are parked, with their lights off. */
export const parked = createSolid({ value: 0 });
const museumLight = { value: 0 };
/** For vehicles in the museum: their own lamps are off, and at night there is light on them from above. */
export const shown = createSolid({ value: 0 }, museumLight);
/** Glass that one can look through. All other windows here are only painted. */
export const museumGlass = new MeshStandardMaterial({ color: '#bfe0ef', transparent: true, opacity: 0.17, roughness: 0.08, metalness: 0.2, side: DoubleSide, depthWrite: false });

/** Light around a lamp that always faces the camera. The size makes widths metres at the 32 degree lens of the scene. */
export const halo = new PointsMaterial({ ...shine, size: 1 / Math.tan((16 * Math.PI) / 180) });
halo.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float width;')
    .replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
};

/** Light of a lamp on the ground. Much cheaper than a real light. */
export const pool = new MeshBasicMaterial({ ...shine, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

/** Rain and falling snow, drawn once and not moving. */
export const drops = new LineBasicMaterial({ transparent: true, depthWrite: false });
export const flakes = new PointsMaterial({ transparent: true, depthWrite: false, size: 0.36, opacity: 0.9 });
flakes.onBeforeCompile = (shader) => { // round instead of square
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_particle_fragment>', 'if (distance(gl_PointCoord, vec2(0.5)) > 0.5) discard;');
};

const shared: Material[] = [solid, parked, shown, museumGlass, halo, pool, drops, flakes];

/** Switches all lamps, from 0 for off to 1 for on. */
export function setLamps(amount: number): void {
  lamps.value = amount;
  museumLight.value = 0.6 * amount;
  for (const material of [halo, pool]) {
    material.opacity = amount;
    material.visible = amount > 0.01;
  }
}

/** How much the lamps are switched on now. */
export const lampsAre = (): number => lamps.value;

/** Sets how much snow lies on everything and how wet it is, from 0 to 1. Puddles and drops have a colour of the sky. */
export function setWeather(snow: number, wet: number, sky: Rgb): void {
  outdoors.uSnow.value = snow;
  outdoors.uWet.value = wet;
  outdoors.uSky.value.setRGB(...sky, SRGBColorSpace);
  // White ground is bright enough without all of the light of the lamps.
  pool.color.setScalar(1 - 0.4 * snow);
  drops.color.copy(outdoors.uSky.value).lerp(new Color('#ffffff'), 0.25);
  flakes.color.copy(outdoors.uSky.value).lerp(new Color('#ffffff'), 0.8);
}

/** Light and weather at another place, such as the map in 3D. */
export interface Outdoors { lamps: number; snow: number; wet: number; sky: Rgb }
/** Draws something under another light and another weather. All pictures share these materials, so everything is as before afterwards. */
export function under({ lamps: amount, snow, wet, sky }: Outdoors, draw: () => void): void {
  const { uSnow, uWet, uSky } = outdoors;
  const [oldLamps, oldMuseum, oldSnow, oldWet, oldSky, oldPool] = [lamps.value, museumLight.value, uSnow.value, uWet.value, uSky.value.clone(), pool.color.clone()];
  const lights = [halo, pool].map(({ opacity, visible }) => ({ opacity, visible }));
  setLamps(amount);
  uSnow.value = snow;
  uWet.value = wet;
  uSky.value.setRGB(...sky, SRGBColorSpace);
  pool.color.setScalar(1 - 0.4 * snow);
  try {
    draw();
  } finally {
    [lamps.value, museumLight.value, uSnow.value, uWet.value] = [oldLamps, oldMuseum, oldSnow, oldWet];
    uSky.value.copy(oldSky);
    pool.color.copy(oldPool);
    [halo, pool].forEach((material, i) => Object.assign(material, lights[i]));
  }
}

/** Tells the snow how far the yard reaches. Null for the land of a line, where nobody has driven through the snow. */
export const setGround = (plan: Pick<YardPlan, 'left' | 'back'> | null): void => void (plan ? outdoors.uYard.value.set(plan.left + 0.4, plan.back + 0.4) : outdoors.uYard.value.set(1e4, 1e4));

/** Frees what the materials hold on the graphics card. They can be used again afterwards. */
export function freeMaterials(): void {
  for (const material of shared) material.dispose();
  map.dispose();
}
