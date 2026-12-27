import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from 'three';
import type { Light } from '../light';

/** A sky that fades from the horizon upwards. */
export function createSky(): { mesh: Mesh<SphereGeometry, ShaderMaterial>; paint: (light: Light) => void } {
  const uniforms = { sky: { value: new Color() }, horizon: { value: new Color() } };
  const material = new ShaderMaterial({
    uniforms,
    side: BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying float vHeight;
      void main() {
        vHeight = normalize(position).y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sky;
      uniform vec3 horizon;
      varying float vHeight;
      void main() {
        gl_FragColor = vec4(mix(horizon, sky, smoothstep(0.0, 0.42, vHeight)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new SphereGeometry(700, 24, 12), material);
  mesh.renderOrder = -1;
  return {
    mesh,
    paint: (light) => {
      uniforms.sky.value.setRGB(...light.sky, 'srgb');
      uniforms.horizon.value.setRGB(...light.horizon, 'srgb');
    },
  };
}
