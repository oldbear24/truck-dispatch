import { AdditiveBlending, CanvasTexture, Color, DoubleSide, type Material, MeshBasicMaterial, MeshLambertMaterial, type MeshLambertMaterialParameters, PointsMaterial, RepeatWrapping, SRGBColorSpace, type Texture, Vector2 } from 'three';
import { spot } from '../../garage/models/material';
import type { Light } from '../../yard/light';
import type { Season, Weather } from '../../yard/outside';
import type { Air } from '../weather';
import { upright } from '../mountains';

/** Everything in the ride has flat faces with a colour in each corner. The fourth value of a colour says what it is, see `marks`. */
export const marks = { land: 0, built: 0.2, light: 0.35, road: 0.5, /** Beside the lanes, where snow stays. */ edge: 0.65, water: 1 } as const;

/** Metres by which the hills in the distance begin below the land. From above, one would look into the deep, so there they lie right under it. */
const [farSink, farSinkAbove] = [600, 14];
/** They come up a little before the end of the land around the truck, and have their height a little behind it, as parts of how far that goes. */
export const [farBegins, farStands] = [0.95, 1.3];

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

/**
 * The land of high mountains, by its real height: forests on the slopes, brown and green grass above them, then grey rock, and snow on the
 * tops. Steep walls are always rock. The borders are uneven, and flat land and low hills stay as they are.
 */
const mountains = /* glsl */ `
  uniform float uMountains;
  uniform float uTrees;
  uniform float uSnowLine;
  uniform vec3 uGrass;
  uniform vec3 uWood;
  varying float vHigh;
  vec3 onMountain(vec3 colour, float up, float far) {
    float broad = patches(vLand * 0.011 + 3.1) - 0.5;
    float rough = patches(vLand * 0.047) - 0.5;
    float high = (vHigh - uTrees) * ${(1 / upright).toFixed(4)} + 330.0 * broad + 170.0 * rough;
    vec3 rock = mix(vec3(0.19, 0.185, 0.18), vec3(0.34, 0.325, 0.3), clamp(0.5 + 0.9 * rough + 0.5 * broad, 0.0, 1.0));
    // Sand on the map is loose rock up here.
    float loose = smoothstep(0.16, 0.26, colour.r - colour.b) * smoothstep(0.16, 0.24, colour.b);
    // Close to the road, one sees the trees themselves.
    float wood = (1.0 - smoothstep(0.8, 0.95, up + 0.2 * broad)) * (1.0 - smoothstep(-330.0, -40.0, high)) * smoothstep(-0.32, 0.02, rough + broad) * smoothstep(160.0, 420.0, far);
    vec3 found = mix(colour, uWood, 0.85 * wood);
    found = mix(found, uGrass * (1.0 + 0.5 * rough), smoothstep(-260.0, 160.0, high));
    float bare = max(smoothstep(330.0, 760.0, high + 420.0 * (0.8 - up)), 1.0 - smoothstep(0.46, 0.62, up + 0.14 * rough));
    found = mix(found, rock, max(bare, loose));
    float white = smoothstep(uSnowLine, uSnowLine + 260.0, high) * smoothstep(0.42, 0.62, up + 0.12 * rough);
    return mix(colour, mix(found, vec3(0.72, 0.77, 0.86), white), uMountains);
  }
`;

/** What the seasons change up there: the grass, the forest, and the real metres above the end of the forest from which snow stays. */
const heights: Record<Season, { grass: string; wood: string; snow: number }> = {
  spring: { grass: '#7d8750', wood: '#45603d', snow: 260 },
  summer: { grass: '#7c8150', wood: '#40593a', snow: 560 },
  autumn: { grass: '#8f7d4c', wood: '#565337', snow: 400 },
  winter: { grass: '#7b7660', wood: '#4a4d3f', snow: -780 },
};

/** The materials of one ride, with the light and the weather that they share. */
export class Materials {
  private readonly shared = { uSnow: { value: 0 }, uWater: { value: new Color() }, uShine: { value: new Color() }, uFrom: { value: new Vector2() }, uNight: { value: 0 }, uHaze: { value: 0.001 }, uReach: { value: 600 }, uAir: { value: new Color() }, uSink: { value: farSink }, uAbove: { value: 0 }, uWet: { value: 0 }, uWetSky: { value: new Color() }, uSnowfall: { value: 0 }, uMist: { value: 0 }, uFloor: { value: 0 }, uCloudy: { value: 0 }, uDrift: { value: new Vector2() }, uAwake: { value: 0.4 }, uMountains: { value: 0 }, uTrees: { value: 700 }, uSnowLine: { value: 760 }, uGrass: { value: new Color() }, uWood: { value: new Color() } };
  /** How much of a mountain land is around the truck now. The picture goes there slowly. */
  private mountains = 0;
  private readonly window = paintWindow();
  private readonly glow = spot();

  /** The bare land goes into the depth of the picture first, a little too far away. Then all layers on it are painted in their order. */
  readonly depth = new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 6 });
  readonly land = this.create({ depthWrite: false }, true);
  /** Hills in the distance. The land around the truck lies in front of them. */
  readonly far = this.create({}, true, true);
  readonly road = this.create({ side: DoubleSide }, true);
  readonly things = this.create({});
  /** For single things, which have no colour of their own beside that of their corners. */
  readonly finds = this.create({});
  /** Walls with windows, of which some are lit at night. Those of shops have a shop on the ground floor. */
  readonly walls = this.createWalls(false);
  readonly shops = this.createWalls(true);
  /** The light of the street lamps on the road. */
  readonly pool = new MeshBasicMaterial({ map: this.glow, color: '#ffc879', transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  /** Light around lamps. */
  readonly halo = new PointsMaterial({ map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, size: 1 });

  /** The same for lamps that flash. One sees them by day, too. */
  readonly beacon = this.halo.clone();
  /** Smoke, which hides what is behind it a little. */
  readonly smoke = new PointsMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, size: 1 });

  constructor(season: Season = 'summer') {
    const { grass, wood, snow } = heights[season];
    this.shared.uGrass.value.set(grass);
    this.shared.uWood.value.set(wood);
    this.shared.uSnowLine.value = snow;
    this.smoke.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float width;').replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_particle_fragment>', 'diffuseColor.a *= pow(max(0.0, 1.0 - 2.0 * length(gl_PointCoord - 0.5)), 0.9);');
    };
    for (const light of [this.halo, this.beacon]) light.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float width;').replace('gl_PointSize = size;', 'gl_PointSize = size * width;');
    };
  }

  /** Tells where the numbers of the land are counted from, so that its pattern stays where it is. */
  countFrom({ x, z }: { x: number; z: number }): void {
    this.shared.uFrom.value.set(x % 4096, z % 4096);
  }

  /** `amount` goes from 0 in low land to 1 between high mountains, and `trees` is the height on the screen where the forest ends. */
  climb(amount: number, trees: number): void {
    this.mountains = amount;
    this.shared.uTrees.value = trees;
  }

  /** How much one looks from above, from 0 to 1. */
  lookFromAbove(share: number): void {
    this.shared.uAbove.value = share;
    this.shared.uSink.value = farSink + (farSinkAbove - farSink) * share;
  }

  /** The weather. `floor` is how far the truck is above the bottom of the valley, `clouds` how dark the shadows of clouds are, and `drift` how far they have moved, in metres. */
  setAir({ rain, snowfall, mist }: Air, horizon: Light['horizon'], floor: number, clouds: number, drift: { x: number; z: number }, awake: number): void {
    const { shared } = this;
    shared.uWet.value = rain;
    shared.uWetSky.value.setRGB(...(horizon.map((v) => v * 0.9) as [number, number, number]), SRGBColorSpace);
    shared.uSnowfall.value = snowfall;
    shared.uMist.value = mist;
    shared.uFloor.value = floor;
    shared.uCloudy.value = clouds;
    shared.uDrift.value.set(-drift.x * 0.0045, -drift.z * 0.0045);
    shared.uAwake.value = awake;
    this.pool.opacity *= 1 + 0.7 * rain;
  }

  private create(options: MeshLambertMaterialParameters, hasMarks = false, isFar = false): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true, ...options });
    material.customProgramCacheKey = () => `ride ${hasMarks} ${isFar}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shared);
      if (!hasMarks) {
        // Things in the distance rise out of the land, instead of being there at once.
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uReach;')
          .replace('#include <project_vertex>', /* glsl */ `
            vec4 mvPosition = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              mvPosition = instanceMatrix * mvPosition;
            #endif
            mvPosition = modelMatrix * mvPosition;
            mvPosition.y -= 32.0 * smoothstep(uReach * 0.84, uReach, length(mvPosition.xz));
            mvPosition = viewMatrix * mvPosition;
            gl_Position = projectionMatrix * mvPosition;`);
      }
      if (isFar) {
        // Its large triangles go from one top to the next, over the valleys and steep walls between them, and where they began in the air,
        // one saw them from below as lines in the sky. So they come up from deep below, like the side of a hill.
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uReach;\nuniform float uSink;')
          .replace('#include <project_vertex>', /* glsl */ `
            vec4 mvPosition = modelMatrix * vec4(transformed, 1.0);
            mvPosition.y -= uSink * (1.0 - smoothstep(uReach * ${farBegins}, uReach * ${farStands}, length(mvPosition.xz)));
            mvPosition = viewMatrix * mvPosition;
            gl_Position = projectionMatrix * mvPosition;`);
      }
      if (hasMarks) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec2 uFrom;\nvarying vec2 vLand;\nvarying float vHigh;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = position.xz + uFrom;\nvHigh = position.y;');
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uSnow;\nuniform vec3 uWater;\nuniform vec3 uShine;\nuniform float uHaze;\nuniform float uReach;\nuniform vec3 uAir;\nuniform float uAbove;\nuniform float uWet;\nuniform vec3 uWetSky;\nuniform float uSnowfall;\nuniform float uMist;\nuniform float uFloor;\nuniform float uCloudy;\nuniform vec2 uDrift;\n${hasMarks ? pattern + mountains : 'uniform float uMountains;'}`)
        // The air is never quite clear, so hills become pale and blue one after the other. Between mountains, more haze lies low in the valley.
        .replace('#include <fog_fragment>', /* glsl */ `
          float height = cameraPosition.y - dot(vViewPosition, viewMatrix[1].xyz);
          float over = max(0.0, height);
          float deep = uMountains * exp(-over / 55.0);
          float thick = 1.0 - exp(-vFogDepth * uHaze * (1.0 + 0.9 * deep * smoothstep(120.0, 900.0, vFogDepth)));
          // Fog lies at the bottom of the valley. From a mountain, one looks down on it.
          if (uMist > 0.0) thick = 1.0 - (1.0 - thick) * (1.0 - uMist * 0.9 * exp(-max(0.0, height + uFloor) / 17.0) * (1.0 - exp(-max(0.0, vFogDepth - 45.0) / 210.0)));
          // From above, one sees where the land ends, so it ends in the haze.
          thick = max(thick, uAbove * smoothstep(1100.0, 2200.0, vFogDepth));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(fogColor, uAir, uMountains * 0.75 * (1.0 - deep) * smoothstep(200.0, 1500.0, vFogDepth) * (1.0 - uAbove * smoothstep(1100.0, 2200.0, vFogDepth))), thick);`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          float mark = ${hasMarks ? 'vColor.a' : '0.0'};
          float up = dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), viewMatrix[1].xyz);
          ${hasMarks ? `if (mark < 0.1) {
            if (uMountains > 0.0) diffuseColor.rgb = onMountain(diffuseColor.rgb, up, vViewPosition.z);
            diffuseColor.rgb *= growth(vLand, vViewPosition.z);
          }
          if (uCloudy > 0.0) diffuseColor.rgb *= 1.0 - uCloudy * smoothstep(0.5, 0.7, patches(vLand * 0.0045 + uDrift));
          if (uWet > 0.0 && mark < 0.75) diffuseColor.rgb *= 1.0 - uWet * (mark > 0.4 ? 0.4 : 0.14);` : ''}
          if (uSnow > 0.0) {
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.77, 0.86), uSnow * smoothstep(0.35, 0.7, up) * (mark > 0.75 ? 0.0 : mark > 0.58 ? 0.72 : mark > 0.25 ? 0.12 + 0.24 * uSnowfall : 0.92));
          }
          vec3 water = uWater;
          ${hasMarks ? `if (mark > 0.75) {
            // The flatter one looks at it, the more it shows the sky at the horizon. Its waves are longer than they are wide.
            float flatly = 1.0 - abs(dot(normalize(vViewPosition), viewMatrix[1].xyz));
            float waves = 0.6 * patches(vLand * vec2(0.05, 0.19)) + 0.4 * patches(vLand * vec2(0.23, 0.71) + 7.3);
            water = mix(uWater, uShine, 0.1 + 0.6 * pow(flatly, 4.0) + 0.16 * (waves - 0.5));
          }` : ''}
          if (mark > 0.75) diffuseColor.rgb = water;`)
        // Water is never quite dark, because it shows the sky.
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (mark > 0.75) totalEmissiveRadiance += water * 0.2;
          if (mark > 0.3 && mark < 0.4) totalEmissiveRadiance += diffuseColor.rgb * 1.6;
          ${hasMarks ? `if (uWet > 0.0 && mark > 0.4 && mark < 0.75 && up > 0.8) {
            // A wet road shows the sky, most of all far away and in its puddles.
            float low = 1.0 - abs(dot(normalize(vViewPosition), viewMatrix[1].xyz));
            totalEmissiveRadiance += uWetSky * uWet * (0.42 * pow(low, 5.0) + 0.16 * low * smoothstep(0.5, 0.68, patches(vLand * vec2(0.31, 0.27))));
          }` : ''}`);
    };
    return material;
  }

  /** Something with a picture on it, such as the number plates of all cars. Whoever asks for it has to free it. */
  picture(map: Texture): MeshLambertMaterial {
    return this.create({ map });
  }

  /** One picture of a window is on a wall many times: one for each three metres of width and height. */
  private createWalls(hasShop: boolean): MeshLambertMaterial {
    const material = this.create({ map: this.window });
    const before = material.onBeforeCompile;
    material.customProgramCacheKey = () => `ride walls ${hasShop}`;
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float along;\nattribute float shade;\nflat varying float vShade;')
        .replace('#include <uv_vertex>', /* glsl */ `#include <uv_vertex>
          vec2 size = vec2(length(instanceMatrix[along > 0.5 ? 0 : 2].xyz), length(instanceMatrix[1].xyz));
          vMapUv = uv * max(vec2(1.0), floor(size / vec2(2.7, 3.1) + 0.5));
          vShade = shade;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', /* glsl */ `#include <common>
          uniform float uNight;
          uniform float uAwake;
          flat varying float vShade;
          float lot(vec2 p) {
            vec3 q = fract(vec3(p.xyx) * 0.1031 + vShade * 7.31);
            q += dot(q, q.yzx + 33.33);
            return fract((q.x + q.y) * q.z);
          }`)
        .replace('#include <map_fragment>', /* glsl */ `
          vec4 pane = texture2D(map, vMapUv);
          float glass = clamp((0.95 - pane.r) * 1.35, 0.0, 1.0);
          float room = lot(floor(vMapUv));
          // Warm lamps in most rooms, and here and there the light of a television
          vec3 lampLight = room > 0.055 * uAwake ? mix(vec3(1.0, 0.56, 0.2), vec3(1.0, 0.76, 0.42), fract(room * 57.0)) : vec3(0.42, 0.6, 1.0);
          vec3 shine = lampLight * glass * step(room, uAwake);
          diffuseColor.rgb *= pane.rgb;
          ${hasShop ? shopFront : ''}`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += shine * uNight * 1.3;');
    };
    return material;
  }

  /** `scale` turns metres into the size of points for the lens of the camera, and nothing stands further away than `reach`. */
  set({ lamps, sky, horizon }: Light, { snow, fog }: Weather, scale: number, reach: number, isAll: boolean): void {
    this.shared.uHaze.value = 0.00095 * (1 + 7 * fog);
    this.shared.uReach.value = reach;
    this.shared.uSnow.value = snow;
    // Deep water is darker than the sky and a little green.
    this.shared.uWater.value.setRGB(...(sky.map((v, i) => v * [0.34, 0.47, 0.44][i]! + horizon[i]! * [0.08, 0.13, 0.11][i]!) as [number, number, number]), SRGBColorSpace);
    this.shared.uShine.value.setRGB(...(sky.map((v, i) => v * 0.28 + horizon[i]! * 0.42) as [number, number, number]), SRGBColorSpace);
    this.shared.uAir.value.setRGB(...(horizon.map((v, i) => v * 0.62 + sky[i]! * 0.38) as [number, number, number]), SRGBColorSpace);
    const more = this.mountains - this.shared.uMountains.value;
    this.shared.uMountains.value += isAll ? more : Math.max(-0.01, Math.min(0.01, more));
    this.shared.uNight.value = lamps;
    this.halo.opacity = lamps;
    this.halo.visible = lamps > 0.02;
    this.halo.size = this.beacon.size = this.smoke.size = scale;
    this.beacon.opacity = 0.75 + 0.25 * lamps;
    this.pool.opacity = lamps * 0.5;
    this.pool.visible = this.halo.visible;
  }

  dispose(): void {
    const all: Material[] = [this.depth, this.land, this.far, this.road, this.things, this.finds, this.walls, this.shops, this.pool, this.halo, this.beacon, this.smoke];
    for (const material of all) material.dispose();
    for (const texture of [this.window, this.glow]) texture.dispose();
  }
}

/** A wide window with an awning, instead of the lowest row of small ones. */
const shopFront = /* glsl */ `
  if (vMapUv.y < 1.0) {
    vec2 at = vec2(fract(vMapUv.x), vMapUv.y);
    float pick = floor(vShade * 53.0);
    vec3 awning = mod(pick, 4.0) < 1.0 ? vec3(0.62, 0.09, 0.06) : mod(pick, 4.0) < 2.0 ? vec3(0.05, 0.28, 0.16) : mod(pick, 4.0) < 3.0 ? vec3(0.06, 0.17, 0.4) : vec3(0.75, 0.45, 0.08);
    float bar = step(0.05, at.x) * step(at.x, 0.95) * step(0.12, at.y);
    bool isAwning = at.y > 0.7 && at.y < 0.92;
    diffuseColor.rgb = isAwning ? mix(awning, vec3(0.8), step(0.5, fract(vMapUv.x * 3.0)) * step(0.5, fract(vShade * 11.0))) : at.y < 0.7 ? mix(vec3(0.5, 0.47, 0.42), vec3(0.05, 0.075, 0.1), bar) : diffuseColor.rgb;
    shine = at.y < 0.7 ? vec3(1.0, 0.74, 0.42) * bar * 0.9 : vec3(0.0);
  }
`;

/** One window on a white wall. From far away it becomes a little grey, as a real wall does. */
function paintWindow(): CanvasTexture {
  const [width, height] = [64, 64];
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const pen = canvas.getContext('2d')!;
  const fill = (colour: string, x: number, y: number, w: number, h: number) => {
    pen.fillStyle = colour;
    pen.fillRect(x, y, w, h);
  };
  fill('#ffffff', 0, 0, width, height);
  fill('#f2f2ef', 0, 60, width, 4);
  fill('#fafaf8', 15, 12, 34, 40);
  fill('#46596b', 18, 15, 28, 34);
  fill('#dfe4e6', 31, 15, 2, 34);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
