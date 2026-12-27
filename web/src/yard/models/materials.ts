import { AdditiveBlending, DataTexture, LinearFilter, type Material, MeshBasicMaterial, MeshStandardMaterial, PointsMaterial, SRGBColorSpace } from 'three';

/**
 * A material for solid parts. Colour, gloss, metal and glow are stored in the vertices, so a whole yard is a single draw
 * call. `lamps` says how much its lights are switched on, from 0 to 1.
 */
function createSolid(lamps: { value: number }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lamps;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 surface;
        attribute vec4 glow;
        varying vec2 vSurface;
        varying vec4 vGlow;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSurface = surface.xy;
        vGlow = glow;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uLamps;
        varying vec2 vSurface;
        varying vec4 vGlow;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.9, 0.18, vSurface.x);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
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
/** The same for trucks that are parked, with their lights off. */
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
