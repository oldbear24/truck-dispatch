/** Ways to paint a vehicle in two colours. The number is what the material knows it by. */
export const schemes = { plain: 0, twotone: 1, roof: 2, band: 3, slash: 4, wave: 5 } as const;
export type Scheme = keyof typeof schemes;

const between = (v: number, from: number, to: number) => v > from && v < to;

/**
 * Tells if a spot has the second colour. `u` goes from 0 at the rear to 1 at the front, and `v` from 0 below to 1 above.
 * The material does the same for every pixel, see `schemeCode`.
 */
export function isSecond(scheme: Scheme, u: number, v: number): boolean {
  switch (scheme) {
    case 'plain': return false;
    case 'twotone': return v < 0.34;
    case 'roof': return v > 0.67;
    case 'band': return between(v, 0.3, 0.4) || between(v, 0.42, 0.44);
    case 'slash': return between(u + v * 0.3, 0.2, 0.34) || between(u + v * 0.3, 0.38, 0.43);
    case 'wave': return v < 0.32 + 0.14 * Math.sin(u * 5.2 + 0.6);
  }
}

export const schemeCode = /* glsl */ `
  float band(float v, float a, float b) {
    float w = fwidth(v) + 0.0001;
    return smoothstep(a - w, a + w, v) * (1.0 - smoothstep(b - w, b + w, v));
  }
  float isSecond(int scheme, float u, float v) {
    if (scheme == 1) return band(v, -9.0, 0.34);
    if (scheme == 2) return band(v, 0.67, 9.0);
    if (scheme == 3) return max(band(v, 0.3, 0.4), band(v, 0.42, 0.44));
    if (scheme == 4) return max(band(u + v * 0.3, 0.2, 0.34), band(u + v * 0.3, 0.38, 0.43));
    if (scheme == 5) return band(v - 0.14 * sin(u * 5.2 + 0.6), -9.0, 0.32);
    return 0.0;
  }
`;
