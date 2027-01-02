// Only for development: a flight from the side, in different weather. ?wide=340 is a phone.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import type { WeatherKind } from '../api';
import { type AirPiece, helpOf, windText } from '../lines/side';
import { SideView } from '../lines/SideView';
import { skyOf } from '../sky/sky';
import type { Season } from '../yard/outside';

const wide = Number(new URLSearchParams(location.search).get('wide') ?? 620);
const heights = [{ id: 'low', high: 1000 }, { id: 'usual', high: 3000 }, { id: 'high', high: 7000 }];
const flight = (season: Season, hour: number, course: number, luck: [number, number], ...parts: [WeatherKind, number, number][]): { air: AirPiece[]; course: number } => {
  let from = 0;
  return { course, air: parts.map(([kind, km, temperature]) => {
    const { layers, winds } = skyOf({ kind, season, luck }, hour);
    const piece: AirPiece = { fromMeters: from, toMeters: from + km * 1000, at: 0, region: kind, kind, temperature, sure: 'now', freezesAt: Math.max(0, (temperature / 6.5) * 1000), layers: [...layers], ground: winds.ground, middle: winds.middle, high: winds.high, storm: kind === 'storm' };
    from += km * 1000;
    return piece;
  }) };
};
const days = [
  ['A sunny afternoon in summer, Prague to Vienna', flight('summer', 14, 130, [0.5, 0.5], ['clear', 110, 24], ['clear', 90, 25], ['heat', 70, 31])],
  ['Rain in the middle, Berlin to Munich', flight('autumn', 11, 190, [0.6, 0.7], ['clouds', 120, 9], ['rain', 190, 7], ['clear', 177, 10])],
  ['A storm on the way, Leipzig to Bratislava', flight('summer', 16, 130, [0.4, 0.8], ['clear', 130, 26], ['storm', 150, 22], ['rain', 120, 18], ['clouds', 116, 20])],
  ['Winter, Helsinki to Rovaniemi', flight('winter', 10, 2, [0.5, 0.6], ['snow', 220, -2], ['clouds', 260, -7], ['frost', 226, -18])],
] as const;
function Page() {
  const [mode, setMode] = useState('usual');
  return <main style={{ display: 'flex', flexWrap: 'wrap', gap: 20, padding: 16 }}>{days.map(([name, { air, course }], i) => {
    const chosen = ['usual', 'high', 'usual', 'low'][i]!;
    const id = mode === 'usual' ? chosen : mode;
    const at = heights.find((h) => h.id === id)!.high;
    const whole = air.at(-1)!.toMeters;
    const wind = air.reduce((sum, p) => sum + (helpOf(p, at, course) * (p.toMeters - p.fromMeters)) / whole, 0);
    const [start, goal] = name.split(', ')[1]!.split(' to ') as [string, string];
    return <section key={name} style={{ width: wide }}><h3 style={{ margin: 0 }}>{name.split(', ')[0]}</h3><SideView air={air} heights={heights} chosen={id} courseAt={() => course} start={start} goal={goal} onChoose={setMode} /><p style={{ margin: 0 }}>{windText(wind)}</p></section>;
  })}</main>;
}
createRoot(document.getElementById('root')!).render(<Page />);
