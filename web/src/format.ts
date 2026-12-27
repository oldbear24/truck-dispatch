const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayAndTime = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const gameDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** Local time of day, with the weekday when it is not today. */
export function clock(t: number): string {
  const today = new Date().toDateString() === new Date(t).toDateString();
  return (today ? time : dayAndTime).format(t);
}

export const gameClock = (t: number) => gameDate.format(t);

export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'under 1 min';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
}

export const kilometres = (meters: number) => `${whole.format(meters / 1000)} km`;
