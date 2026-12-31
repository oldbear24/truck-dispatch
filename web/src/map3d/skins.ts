import { type IUniform, MeshLambertMaterial } from 'three';

/** How much the lamps are on, from 0 to 1. All materials share it. */
export const lamps: IUniform<number> = { value: 0 };

/** Houses: a colour for each face, and windows that are drawn by the graphics card, so that they cost no triangles. */
export function houseSkin(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lamps;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWall;\nvarying float vPart;\nvarying vec2 vHouse;')
      .replace('#include <color_vertex>', 'vColor = vec4(pow(color.rgb, vec3(2.2)), 1.0);\nvPart = color.a;\nvWall = uv;\nvHouse = color.rg * 37.0 + color.b * 91.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vWall;
        varying float vPart;
        varying vec2 vHouse;
        uniform float uLamps;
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
          diffuseColor.rgb *= 0.97 + 0.03 * sin(vWall.y * 9.0);
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow * vec3(1.0, 0.72, 0.36) * 1.15;');
  };
  return material;
}
