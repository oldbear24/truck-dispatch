import {
  BackSide, Color, type Group, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, type Texture, type WebGLRenderer,
} from 'three';
import type { Light } from './light';
import { dispose } from './models/kit';

/** A sky that fades from the horizon upwards. */
export function createSky(): { mesh: Mesh; paint: (light: Light) => void } {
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

/** A plain bright room for reflections in paint, glass and metal. Made once, in code. */
export function createReflections(renderer: WebGLRenderer): Texture {
  const scene = new Scene();
  scene.background = new Color('#aebccb');
  const panel = (colour: string, power: number, w: number, h: number, at: [number, number, number]) => {
    const material = new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(power), side: 2 });
    const mesh = new Mesh(new PlaneGeometry(w, h), material);
    mesh.position.set(...at);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  panel('#5c5a55', 0.7, 60, 60, [0, -6, 0]);
  panel('#ffffff', 3, 26, 6, [0, 14, 0]);
  panel('#ffffff', 1.8, 5, 9, [18, 8, 6]);
  panel('#ffffff', 1.4, 5, 9, [-18, 8, 8]);
  panel('#e4eefc', 1.6, 16, 3, [2, 6, 20]);
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.03);
  generator.dispose();
  dispose(scene as unknown as Group);
  return texture;
}
