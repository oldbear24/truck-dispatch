const hourMs = 3_600_000;

/** Game hours per real hour. */
export const gameSpeed = 4;
/** One game day in a minute, to see all the light quickly. */
export const demoSpeed = 24 * 60;

/** Hour of the game day after some real time has passed. */
export function hourAfter(hour: number, realMs: number, speed: number): number {
  return wrapHour(hour + (realMs / hourMs) * speed);
}

export const wrapHour = (hour: number) => ((hour % 24) + 24) % 24;

export function clockText(hour: number): string {
  const minutes = Math.floor(wrapHour(hour) * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
