import { AdditiveBlending, CanvasTexture, Color, DoubleSide, type Material, MeshBasicMaterial, MeshLambertMaterial, type MeshLambertMaterialParameters, PointsMaterial, SRGBColorSpace, Vector2 } from 'three';
import { spot } from '../../garage/models/material';
import type { Light } from '../../yard/light';
import type { Weather } from '../../yard/outside';

/** Everything in the ride has flat faces with a colour in each corner. The fourth value of a colour says what it is, see `marks`. */
export const marks = { land: 0, built: 0.2, road: 0.5, water: 1 } as const;

/** Light and dark patches of what grows, from near by only. Without them, one would not see how fast the truck is. */
const pattern = /* glsl */ `
  varying vec2 vLand;
  float dot2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float patches(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(dot2(i), dot2(i + vec2(1, 0)), f.x), mix(dot2(i + vec2(0, 1)), dot2(i + vec2(1, 1)), f.x), f.y);
  }
  float growth(vec2 p, float far) {
    float fine = 1.0 - smoothstep(25.0, 90.0, far);
    return 1.0 + 0.2 * (patches(p * 0.09) - 0.5) + fine * 0.26 * (patches(p * vec2(0.9, 1.1)) - 0.5);
  }
`;

/** The materials of one ride, with the light and the weather that they share. */
export class Materials {
  private readonly shared = { uSnow: { value: 0 }, uWater: { value: new Color() }, uFrom: { value: new Vector2() } };
  private readonly facade = paintFacade();
  private readonly glow = spot();

  /** The land has no height, so it is painted from the lowest layer to the highest one and never hides anything. */
  readonly land = this.create({ depthTest: false, depthWrite: false }, true);
  readonly road = this.create({ side: DoubleSide }, true);
  readonly things = this.create({});
  /** Walls with windows, which are lit at night. */
  readonly walls = this.create({ map: this.facade.day, emissiveMap: this.facade.night, emissive: '#ffb45a', emissiveIntensity: 0 });
  /** The light of the street lamps on the road. */
  readonly pool = new MeshBasicMaterial({ map: this.glow, color: '#ffc879', transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  /** Light around lamps. */
  readonly halo = new PointsMaterial({ map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, size: 1 });

  constructor() {
    this.halo.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float width;').replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
    };
  }

  /** Tells where the numbers of the land are counted from, so that its pattern stays where it is. */
  countFrom({ x, z }: { x: number; z: number }): void {
    this.shared.uFrom.value.set(x % 4096, z % 4096);
  }

  private create(options: MeshLambertMaterialParameters, hasMarks = false): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true, ...options });
    material.customProgramCacheKey = () => `ride ${hasMarks}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shared);
      if (hasMarks) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec2 uFrom;\nvarying vec2 vLand;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = position.xz + uFrom;');
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uSnow;\nuniform vec3 uWater;\n${hasMarks ? pattern : ''}`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          float mark = ${hasMarks ? 'vColor.a' : '0.0'};
          ${hasMarks ? 'if (mark < 0.1) diffuseColor.rgb *= growth(vLand, vViewPosition.z);' : ''}
          if (uSnow > 0.0) {
            float up = dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), viewMatrix[1].xyz);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.77, 0.86), uSnow * smoothstep(0.35, 0.7, up) * (mark > 0.75 ? 0.0 : mark > 0.25 ? 0.12 : 0.92));
          }
          if (mark > 0.75) diffuseColor.rgb = uWater;`)
        // Water is never quite dark, because it shows the sky.
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (mark > 0.75) totalEmissiveRadiance += uWater * 0.3;');
    };
    return material;
  }

  /** `scale` turns metres into the size of points for the lens of the camera. */
  set({ lamps, sky, horizon }: Light, { snow }: Weather, scale: number): void {
    this.shared.uSnow.value = snow;
    this.shared.uWater.value.setRGB(...(sky.map((v, i) => v * 0.5 + horizon[i]! * 0.12) as [number, number, number]), SRGBColorSpace);
    this.walls.emissiveIntensity = lamps * 1.5;
    this.halo.opacity = lamps;
    this.halo.visible = lamps > 0.02;
    this.halo.size = scale;
    this.pool.opacity = lamps * 0.5;
    this.pool.visible = this.halo.visible;
  }

  dispose(): void {
    const all: Material[] = [this.land, this.road, this.things, this.walls, this.pool, this.halo];
    for (const material of all) material.dispose();
    for (const texture of [this.facade.day, this.facade.night, this.glow]) texture.dispose();
  }
}

/** Two floors with windows, by day and with some of them lit. */
function paintFacade(): { day: CanvasTexture; night: CanvasTexture } {
  const [width, height] = [128, 64];
  const paint = (ground: string, window: (i: number) => string, frame: string | null) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = ground;
    pen.fillRect(0, 0, width, height);
    for (let i = 0; i < 8; i++) {
      const [x, y] = [9 + (i % 4) * 31, 7 + Math.floor(i / 4) * 30];
      if (frame) {
        pen.fillStyle = frame;
        pen.fillRect(x - 2, y - 2, 20, 23);
      }
      pen.fillStyle = window(i);
      pen.fillRect(x, y, 16, 19);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  };
  return { day: paint('#ffffff', () => '#46596b', '#f7f7f4'), night: paint('#000000', (i) => ([1, 4, 6].includes(i) ? '#ffffff' : '#000000'), null) };
}
