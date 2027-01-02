import { AmbientLight, Box3, type BufferGeometry, Color, DirectionalLight, Mesh, MeshLambertMaterial, OrthographicCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { drawPlate, inventedPlate } from '../plates/plate';
import { type Sticker, stickers } from '../ride/finds';
import { createProp } from '../ride/scene/props';
import { createFind, createStorks } from '../ride/scene/findShapes';

const [width, height] = [320, 240];

/** From where one sees each of them best, in radians around it. */
const turns: Partial<Record<Sticker, number>> = { 'northern-hare': 1.9, stork: 0.2, deer: 1.9, church: 0.5, castle: 0.35, windmill: 0.05, cow: 0.4 };

function shapeOf(sticker: Sticker): BufferGeometry | null {
  if (sticker.startsWith('plate-')) return null;
  if (sticker === 'stork') return createStorks();
  if (sticker === 'train') return createFind('engine');
  if (sticker === 'other-truck') return createProp('lorry');
  return createFind(sticker as Parameters<typeof createFind>[0]);
}

/** Paints all stickers, and frees everything that it has needed for that. */
export async function paintStickers(): Promise<ReadonlyMap<Sticker, string>> {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = SRGBColorSpace;
  const scene = new Scene();
  const sun = new DirectionalLight('#fff3dd', 2.7);
  sun.position.set(2, 5, 6);
  scene.add(new AmbientLight('#d3e2f2', 1.7), sun);
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const camera = new OrthographicCamera();
  const pictures = new Map<Sticker, string>();
  try {
    for (const sticker of stickers) {
      const shape = shapeOf(sticker);
      if (!shape) {
        pictures.set(sticker, plate(sticker.slice(-2).toUpperCase()));
        continue;
      }
      const mesh = new Mesh(shape, material);
      mesh.rotation.y = -(turns[sticker] ?? 0.62);
      mesh.updateMatrixWorld();
      scene.add(mesh);
      const box = new Box3().setFromObject(mesh, true);
      const [middle, size] = [box.getCenter(new Vector3()), box.getSize(new Vector3())];
      camera.position.copy(middle).add(new Vector3(0, 0.3, 1).normalize().multiplyScalar(80));
      camera.lookAt(middle);
      // A little air around it for the white edge
      const half = Math.max((size.x / 2) * (height / width), (size.y * 0.96 + size.z * 0.29) / 2) * 1.16;
      Object.assign(camera, { left: (-half * width) / height, right: (half * width) / height, top: half, bottom: -half, near: 0.1, far: 200 });
      camera.updateProjectionMatrix();
      renderer.setClearColor(new Color('#000'), 0);
      renderer.render(scene, camera);
      pictures.set(sticker, renderer.domElement.toDataURL('image/png'));
      mesh.removeFromParent();
      shape.dispose();
    }
  } finally {
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return pictures;
}

function plate(country: string): string {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const pen = canvas.getContext('2d')!;
  pen.translate(width / 2, height / 2);
  pen.rotate(-0.06);
  const [wide, high] = [276, 60];
  drawPlate(pen, -wide / 2, -high / 2, wide, high, inventedPlate(country, 5));
  return canvas.toDataURL('image/png');
}
