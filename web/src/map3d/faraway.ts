/**
 * How much larger something in the air is drawn, which would only be a dot from far away. Up to `real` metres from the camera it has its real size.
 * From there on it stays as large in the picture as it is then, until it is `most` times as large as in reality.
 */
export const seenSize = (far: number, real: number, most: number): number => Math.max(1, Math.min(most, far / real));
/** The same for a plane of a line, `up` metres over the land. On the ground it is always as large as all others that stand there. */
export const planeSizeAt = (far: number, up: number): number => 1 + (seenSize(far, 1800, 2.4) - 1) * Math.max(0, Math.min(1, up / 250));
