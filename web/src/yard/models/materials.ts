import { AdditiveBlending, DataTexture, LinearFilter, type Material, MeshBasicMaterial, MeshStandardMaterial, PointsMaterial, SRGBColorSpace } from 'three';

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

/**
 * A material for solid parts. Colour, gloss, metal, wear and glow are stored in the vertices, so a whole yard is a single
 * draw call. `lamps` says how much its lights are switched on, from 0 to 1.
 */
function createSolid(lamps: { value: number }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lamps;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 surface;
        attribute vec4 glow;
        varying vec4 vSurface;
        varying vec4 vGlow;
        varying vec3 vSpot;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSurface = surface;
        vGlow = glow;
        vSpot = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uLamps;
        varying vec4 vSurface;
        varying vec4 vGlow;
        varying vec3 vSpot;
        ${noise}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${wear}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.9, 0.18, vSurface.x), 0.95, max(grime, rust));')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y * (1.0 - max(grime, rust));')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow.rgb * vGlow.a * uLamps * 1.5;');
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
const map = spot();
const shine = { map, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false };

/** For everything whose lights follow the time of day. */
export const solid = createSolid(lamps);
/** The same for vehicles that are parked, with their lights off. */
export const parked = createSolid({ value: 0 });

/** Light around a lamp that always faces the camera. The size makes widths metres at the 32 degree lens of the scene. */
export const halo = new PointsMaterial({ ...shine, size: 1 / Math.tan((16 * Math.PI) / 180) });
halo.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float width;')
    .replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
};

/** Light of a lamp on the ground. Much cheaper than a real light. */
export const pool = new MeshBasicMaterial({ ...shine, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

const shared: Material[] = [solid, parked, halo, pool];

/** Switches all lamps, from 0 for off to 1 for on. */
export function setLamps(amount: number): void {
  lamps.value = amount;
  for (const material of [halo, pool]) {
    material.opacity = amount;
    material.visible = amount > 0.01;
  }
}

/** Frees what the materials hold on the graphics card. They can be used again afterwards. */
export function freeMaterials(): void {
  for (const material of shared) material.dispose();
  map.dispose();
}
