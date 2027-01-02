import { type IUniform, MeshLambertMaterial } from 'three';
import { steeper } from './fine';

/** How much the lamps are on, from 0 to 1. All materials share it. */
export const lamps: IUniform<number> = { value: 0 };
/** How much snow lies everywhere, from 0 to 1. */
export const snow: IUniform<number> = { value: 0 };
/** How wet the ground is, from 0 to 1. */
export const wet: IUniform<number> = { value: 0 };

/** Trees with snow on them. */
export function treeSkin(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.customProgramCacheKey = () => 'trees with snow';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnow = snow;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.88), 0.55 * uSnow);');
  };
  return material;
}

/**
 * The ground by its height above the sea: brown grass above the last trees, then grey rock, and snow on the tops. Steep walls are rock.
 * Roads and water keep their colour. `more` adds something to the shader before that.
 */
export function groundSkin(kind: string, more: (shader: Parameters<MeshLambertMaterial['onBeforeCompile']>[0]) => void = () => {}): MeshLambertMaterial {
  const material = new MeshLambertMaterial();
  // Without a key of its own, two kinds of ground would get the same program.
  material.customProgramCacheKey = () => `ground ${kind}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLand;\nvarying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = (modelMatrix * vec4(position, 1.0)).xyz;\nvUp = normal.y;');
    shader.uniforms.uSnow = snow;
    shader.uniforms.uWet = wet;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWet;
        uniform float uSnow;
        varying vec3 vLand;
        varying float vUp;
        float dots(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float patches(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(dots(i), dots(i + vec2(1, 0)), f.x), mix(dots(i + vec2(0, 1)), dots(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float metres = vLand.y / ${steeper.toFixed(3)};
        if (metres > 1400.0) {
          float broad = patches(vLand.xz * 0.0035) - 0.5, rough = patches(vLand.xz * 0.021) - 0.5;
          float high = metres + 260.0 * broad + 130.0 * rough;
          vec3 c = diffuseColor.rgb;
          // Only what is green or sand on the map: roads and water are neither.
          float grows = smoothstep(0.0, 0.05, c.g - max(c.r * 0.96, c.b * 1.12));
          float sand = smoothstep(0.08, 0.16, c.r - c.b);
          vec3 rock = mix(vec3(0.17, 0.165, 0.155), vec3(0.33, 0.315, 0.29), clamp(0.5 + 0.9 * rough + 0.5 * broad, 0.0, 1.0));
          vec3 found = mix(c, vec3(0.21, 0.215, 0.095) * (1.0 + 0.5 * rough), smoothstep(1850.0, 2250.0, high));
          float bare = max(smoothstep(2350.0, 2700.0, high), 1.0 - smoothstep(0.56, 0.74, vUp + 0.12 * rough));
          found = mix(found, rock, bare);
          found = mix(found, vec3(0.83, 0.87, 0.92), smoothstep(2750.0, 3050.0, high) * smoothstep(0.5, 0.68, vUp + 0.1 * rough));
          diffuseColor.rgb = mix(c, found, max(grows, sand));
        }
        // Wet ground is darker, and most of all the roads. Water stays as it is.
        if (uWet > 0.0) diffuseColor.rgb *= 1.0 - uWet * mix(0.34, 0.2, smoothstep(0.03, 0.12, abs(diffuseColor.r - diffuseColor.b))) * (1.0 - smoothstep(0.04, 0.12, diffuseColor.b - diffuseColor.r));
        if (uSnow > 0.0) {
          vec3 c = diffuseColor.rgb;
          // On grass and fields it lies thick. Roads are cleared, and water stays as it is.
          float soil = max(smoothstep(0.0, 0.04, c.g - max(c.r * 0.93, c.b * 1.1)), smoothstep(0.03, 0.1, c.r - c.b));
          float dry = 1.0 - smoothstep(0.04, 0.12, c.b - c.r);
          float thick = 0.75 + 0.5 * patches(vLand.xz * 0.045);
          diffuseColor.rgb = mix(c, vec3(0.78, 0.82, 0.87), clamp(uSnow * thick * mix(0.22, 0.95, soil) * dry, 0.0, 0.96));
        }`);
    more(shader);
  };
  return material;
}

/** Houses: a colour for each face, and windows that are drawn by the graphics card, so that they cost no triangles. */
export function houseSkin(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lamps;
    shader.uniforms.uSnow = snow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWall;\nvarying float vPart;\nvarying vec2 vHouse;')
      .replace('#include <color_vertex>', 'vColor = vec4(pow(color.rgb, vec3(2.2)), 1.0);\nvPart = color.a;\nvWall = uv;\nvHouse = color.rg * 37.0 + color.b * 91.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vWall;
        varying float vPart;
        varying vec2 vHouse;
        uniform float uLamps;
        uniform float uSnow;
        float lit(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float glow;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        glow = 0.0;
        bool isWall = vPart > 0.2 && vPart < 0.5;
        bool isHall = vPart >= 0.5 && vPart < 0.8;
        if (isWall || isHall) {
          vec2 room = isWall ? vec2(2.7, 3.0) : vec2(6.5, 4.6);
          vec2 cell = vWall / room;
          vec2 at = fract(cell);
          // From far away, windows become an even, slightly darker wall.
          vec2 soft = fwidth(cell) * 1.2;
          vec2 from = isWall ? vec2(0.3, 0.3) : vec2(0.12, 0.62);
          vec2 to = isWall ? vec2(0.7, 0.8) : vec2(0.88, 0.82);
          vec2 inside = smoothstep(from - soft, from + soft, at) * (1.0 - smoothstep(to - soft, to + soft, at));
          float window = inside.x * inside.y * step(0.0, vWall.y) * (1.0 - smoothstep(0.35, 0.9, max(soft.x, soft.y)));
          vec3 pane = vec3(0.11, 0.15, 0.19);
          diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.12 * smoothstep(0.35, 0.9, max(soft.x, soft.y))), pane, window * 0.82);
          float isOn = step(isWall ? 0.58 : 0.8, lit(floor(cell) + floor(vHouse)));
          glow = uLamps * isOn * (window + 0.12 * smoothstep(0.35, 0.9, max(soft.x, soft.y)));
        } else if (vPart >= 0.8) {
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.97 + 0.03 * sin(vWall.y * 9.0)), vec3(0.8, 0.84, 0.89), 0.86 * uSnow);
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow * vec3(1.0, 0.72, 0.36) * 1.15;');
  };
  return material;
}
