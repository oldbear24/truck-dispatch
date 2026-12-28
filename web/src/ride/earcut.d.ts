declare module 'three/src/extras/lib/earcut.js' {
  /** Cuts a shape into triangles. The holes are told by the numbers of their first points. */
  export default function earcut(points: readonly number[], holes?: readonly number[], dimensions?: number): number[];
}
