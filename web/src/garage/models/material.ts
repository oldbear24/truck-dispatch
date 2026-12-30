import { Color, CustomBlending, DataTexture, LinearFilter, type Material, MeshBasicMaterial, MeshStandardMaterial, OneFactor, PointsMaterial, SRGBColorSpace, type Texture, Vector4, ZeroFactor } from 'three';
import { careSize } from '../catalogue/maintenance';
import type { Coat } from './kit';
import { schemeCode, schemes } from './schemes';

/** What all meshes of one vehicle share. Changing a value needs only a new picture, not a new model. */
export interface Values {
  uLamps: { value: number };
  /** Dirt on the vehicle and on its trailer. */
  uDirt: { value: number[] };
  /** Condition of every part from 0 to 1, see `careIndex`. */
  uCare: { value: Float32Array };
  /** Number of the part under the pointer and of the chosen one, or -1. */
  uHot: { value: number };
  uPicked: { value: number };
  /** 1 while the view looks through the body at a part inside. */
  uDim: { value: number };
  uMain: { value: Color[] };
  uSecond: { value: Color[] };
  uScheme: { value: number[] };
  uArea: { value: Vector4[] };
}

export function createValues(coats: readonly Coat[]): Values {
  const both = [0, 1].map((unit) => coats[unit] ?? coats[0]!);
  return {
    uLamps: { value: 1 }, uDirt: { value: [0, 0] }, uCare: { value: new Float32Array(careSize).fill(1) }, uHot: { value: -1 }, uPicked: { value: -1 }, uDim: { value: 0 },
    uMain: { value: both.map((c) => new Color(c.main)) }, uSecond: { value: both.map((c) => new Color(c.second)) },
    uScheme: { value: both.map((c) => schemes[c.scheme]) }, uArea: { value: both.map((c) => new Vector4(...c.area)) },
  };
}

const head = /* glsl */ `
  uniform float uLamps;
  uniform float uDirt[2];
  uniform float uCare[${careSize}];
  uniform float uHot;
  uniform float uPicked;
  uniform float uDim;
  uniform vec3 uMain[2];
  uniform vec3 uSecond[2];
  uniform int uScheme[2];
  uniform vec4 uArea[2];
  varying vec4 vSurface;
  varying vec4 vGlow;
  varying vec3 vSpot;
  varying vec2 vExtra;
  flat varying vec2 vCare;
  ${schemeCode}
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

/** Paint scheme, tyre tread, dirt, rust and scratches. */
const colour = /* glsl */ `
  int kind = int(vCare.y + 0.5);
  int number = int(vCare.x + 0.5);
  int unit = number >= ${careSize / 2} ? 1 : 0;
  float fit = uCare[number];
  float grime = 0.0;
  float rust = 0.0;
  if (kind == 1) {
    vec4 area = uArea[unit];
    float second = isSecond(uScheme[unit], (vSpot.x - area.x) / area.z, (vSpot.y - area.y) / area.w);
    diffuseColor.rgb = mix(mix(uMain[unit], uSecond[unit], second), vec3(0.004, 0.006, 0.009), vExtra.x);
  }
  if (kind == 2) {
    // The pattern of a new tyre is deep. A worn one is smooth and grey, and at the end its threads show.
    float groove = max(step(0.68, fract(vExtra.x * 2.0 + 0.5 * step(0.5, vExtra.y))) * step(0.16, abs(vExtra.y - 0.5)), step(abs(abs(vExtra.y - 0.5) - 0.17), 0.03));
    float deep = smoothstep(0.1, 0.8, fit);
    diffuseColor.rgb = mix(vec3(0.075, 0.072, 0.068), diffuseColor.rgb * 1.15, deep);
    diffuseColor.rgb *= 1.0 - groove * 0.75 * deep;
    float bald = smoothstep(0.3, 0.05, fit) * step(0.45, blotch(vSpot * 7.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.26, 0.2) * (0.6 + 0.4 * step(0.5, fract(vExtra.y * 14.0))), bald * step(abs(vExtra.y - 0.5), 0.42));
  }
  float tired = 1.0 - fit;
  // Down to 60 % somebody still cares for it, and only then it gets old: 0.5 at 30 %, and 1 for a wreck.
  float worn = clamp((0.6 - fit) / 0.6, 0.0, 1.0);
  bool isLens = vGlow.a > 0.0 && min(vGlow.r, min(vGlow.g, vGlow.b)) > 0.4;
  if (uDirt[unit] > 0.0 || tired > 0.02) {
    float wide = blotch(vSpot * 1.2);
    float fine = blotch(vSpot * 5.5);
    float low = 1.0 - smoothstep(0.3, 3.4, vSpot.y);
    float dirty = min(1.0, uDirt[unit] + 0.3 * tired);
    grime = vSurface.z * min(0.82, dirty * (0.12 + 0.95 * low) * (0.35 + 0.75 * wide + 0.35 * fine));
    if (kind == 1 && worn > 0.0) {
      // Old paint has lost its colour, more in some places than in others.
      float pale = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(pale) * 1.04 + 0.016, worn * (0.2 + 0.3 * wide));
      // Short scratches that show the light ground under the paint
      vec2 place = vec2(vSpot.x + 0.9 * vSpot.z, vSpot.y + 0.3 * vSpot.z) * vec2(1.7, 2.6);
      vec2 cell = floor(place);
      float luck = corner(vec3(cell, 3.0));
      vec2 from = place - cell - vec2(0.3 + 0.4 * corner(vec3(cell, 5.0)), 0.25 + 0.5 * corner(vec3(cell, 9.0)));
      float lean = 0.7 * corner(vec3(cell, 13.0)) - 0.35;
      float across = abs(from.y - from.x * lean);
      float scratch = step(luck, 0.75 * worn - 0.08) * step(abs(from.x), 0.06 + 0.22 * corner(vec3(cell, 17.0))) * (1.0 - smoothstep(0.012, 0.018 + fwidth(across), across));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.47, 0.47), scratch * 0.75);
    }
    if (isLens && worn > 0.0) {
      // Lamps get yellow and blind.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.34, 0.17) * (0.7 + 0.5 * fine), min(0.85, worn * 1.15));
    }
    if (worn > 0.0 && vSurface.w > 0.01) {
      // Rust begins below, where the road throws up water and salt, and it is eaten into the paint in many small steps.
      float crumbs = 0.46 * blotch(vSpot * 2.1 + 7.0) + 0.3 * fine + 0.24 * blotch(vSpot * 17.0);
      float below = 1.0 - smoothstep(0.45, 1.9, vSpot.y);
      float edge = mix(0.86, 0.6, worn) - (0.04 + 0.17 * worn) * below + 0.16 * (1.0 - vSurface.w);
      rust = smoothstep(edge, edge + 0.035, crumbs);
      // Around it the paint is blistered and stained, and brown water has run down.
      float stain = smoothstep(edge - 0.1, edge + 0.01, crumbs) * 0.45;
      float run = smoothstep(0.66, 0.9, blotch(vec3(vSpot.x * 11.0, vSpot.y * 0.8, vSpot.z * 11.0))) * smoothstep(edge - 0.3, edge, 0.6 * blotch(vSpot * vec3(2.1, 0.7, 2.1) + 7.0) + 0.3) * 0.6;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.085, 0.03), max(stain, run * worn) * vSurface.w);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.135, 0.095), grime);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.24, 0.078, 0.022), vec3(0.11, 0.043, 0.02), smoothstep(0.35, 0.8, blotch(vSpot * 11.0))), rust);
  }
  bool isPicked = abs(vCare.x - uPicked) < 0.5;
  bool isHot = abs(vCare.x - uHot) < 0.5;
  if (uDim > 0.0 && !isPicked && !isHot) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.035, 0.055), uDim);
`;

const shine = /* glsl */ `
  // A wreck has only one eye left.
  float seen = isLens ? (worn > 0.5 && vSpot.z < 0.0 ? 0.0 : 1.0 - 0.6 * worn) : 1.0;
  totalEmissiveRadiance += vGlow.rgb * vGlow.a * uLamps * 1.5 * seen * (1.0 - 0.6 * grime) * (1.0 - uDim);
  if (isPicked || isHot) {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.0);
    totalEmissiveRadiance += vec3(1.0, 0.48, 0.03) * (isPicked ? 0.05 + 0.1 * uDim + 0.6 * rim : 0.02 + 0.06 * uDim + 0.4 * rim);
  }
`;

/**
 * One material for all solid parts of a vehicle, so that all of them are a single draw call. Colours, gloss, dirt, rust,
 * lamps and the parts of the maintenance are stored in the corners of the shapes.
 */
export function createSkin(values: Values, options: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, ...options });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, values);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 surface;
        attribute vec4 glow;
        attribute vec4 care;
        varying vec4 vSurface;
        varying vec4 vGlow;
        varying vec3 vSpot;
        varying vec2 vExtra;
        flat varying vec2 vCare;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSurface = surface;
        vGlow = glow;
        vSpot = position;
        vExtra = care.zw / 255.0;
        vCare = care.xy;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${head}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${colour}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.9, 0.16, vSurface.x * (1.0 - 0.45 * worn)), 0.95, max(grime, rust));')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y * (1.0 - max(grime, rust));')
      .replace('#include <emissivemap_fragment>', shine);
  };
  return material;
}

/** A soft round spot, bright in the middle. */
export function spot(): DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const [x, y] = [((i % size) + 0.5) / size - 0.5, (Math.floor(i / size) + 0.5) / size - 0.5];
    data.fill(255 * Math.max(0, 1 - 2 * Math.hypot(x, y)) ** 2, i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The materials of one vehicle. */
export class Materials {
  readonly body: MeshStandardMaterial;
  readonly glass: MeshStandardMaterial;
  readonly inner: MeshStandardMaterial;
  readonly pictures: MeshStandardMaterial;
  readonly halo: PointsMaterial;
  readonly pool: MeshBasicMaterial;
  private readonly map = spot();

  constructor(values: Values, picture: Texture | null) {
    this.body = createSkin(values);
    this.glass = createSkin(values, { transparent: true, opacity: 0.3, depthWrite: false });
    this.inner = createSkin(values, { transparent: true }); // only so that it is drawn after everything else
    this.pictures = createSkin(values, { map: picture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const light = { map: this.map, vertexColors: true, transparent: true, depthWrite: false, fog: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const; // adds light, also over the page behind the canvas
    this.halo = new PointsMaterial({ ...light, size: 1 / Math.tan((14 * Math.PI) / 180) }); // the size is right for the lens of the view
    this.halo.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float width;')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
    };
    this.pool = new MeshBasicMaterial({ ...light, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }

  dispose(): void {
    const all: Material[] = [this.body, this.glass, this.inner, this.pictures, this.halo, this.pool];
    for (const material of all) material.dispose();
    this.map.dispose();
  }
}

