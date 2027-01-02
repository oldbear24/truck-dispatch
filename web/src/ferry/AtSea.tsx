import { lazy, Suspense, useState } from 'react';
import type { Segment } from '../api';
import { clock, duration } from '../format';
import { modelOf, type Vehicle } from '../garage/catalogue/vehicles';
import { type Level, recallLevel } from '../garage/view/device';
import { useSwitch } from '../hooks/useSwitch';
import { css, lightAt } from '../yard/light';
import type { Outside } from '../yard/outside';
import { endsOf, ferryOf, type LegSea } from './ferries';
import './ferry.css';
import { seaKey } from './seaLevel';

const SeaView = lazy(() => import('./sea/SeaView').then((m) => ({ default: m.SeaView })));

interface Props {
  stage: Segment;
  sea: LegSea | null | undefined;
  vehicle: Vehicle;
  trailer: Vehicle | null;
  /** Of the vehicle, or of its company. */
  name: string;
  state: string;
  now: number;
  /** Of the day in the game. */
  hour: number;
  /** Days of the game, for the moon. */
  day: number;
  outside: Outside;
  /** Where the ship goes, in degrees from north. */
  course: number;
  onClose: () => void;
}

/**
 * While the vehicle is on board, nobody drives. So the ride shows the ship at sea, with the vehicle on its deck and the time until it lands. A fast device
 * shows it in 3D, if the player wants that, and the drawing is there for all others, and until the sea is ready.
 */
export function AtSea({ stage, sea, vehicle, trailer, name, state, now, hour, day, outside, course, onClose }: Props) {
  const ends = sea ? endsOf(sea) : null;
  const [is3d, show3d] = useSwitch('truck-dispatch-sea-3d');
  const [level, setLevel] = useState<Level>(() => (recallLevel() === 'still' ? 'still' : recallLevel(Date.now(), seaKey) ?? 'full'));
  const [isReady, setIsReady] = useState(false);
  const has3d = is3d && level !== 'still';
  const share = Math.max(0, Math.min(1, (now - stage.startsAt) / Math.max(1, stage.endsAt - stage.startsAt)));
  return (
    <div className={has3d && isReady ? 'at-sea is-3d' : 'at-sea'}>
      {!(has3d && isReady) && <Scene hour={hour} isBack={sea?.from === 1} paint={vehicle.paint?.main ?? modelOf(vehicle.model).paint.main} hasTrailer={trailer !== null} />}
      {has3d && (
        <Suspense fallback={null}>
          <SeaView level={level} picture={{ vehicle, trailer, line: ferryOf(sea?.ferry)?.name ?? '', crossing: Math.round(stage.startsAt / 60_000), outside, hour, day, course }} since={() => Math.max(0, Date.now() - stage.startsAt) / 1000}
            onLevel={(to) => { setIsReady(false); setLevel(to); }} onReady={() => setIsReady(true)} />
        </Suspense>
      )}
      <div className="at-sea-card">
        <h2>{name} is at sea</h2>
        <p role="status">{state}.</p>
        <p className="at-sea-time"><b>{duration(Math.max(0, stage.endsAt - now))}</b> until it lands, at {clock(stage.endsAt)}</p>
        <div className="at-sea-way" aria-hidden="true">
          <i style={{ left: `${share * 100}%` }} /><span>{ends?.from}</span><span>{ends?.to}</span>
        </div>
        <p className="hint">The driver rests on board.</p>
      </div>
      <div className="ride-tools">
        {level !== 'still' && <button type="button" className="plain" aria-pressed={is3d} title={`Sea in 3D: ${is3d ? 'on' : 'off'}`} onClick={() => { setIsReady(false); show3d(!is3d); }}>Sea in 3D</button>}
        <button type="button" className="plain" onClick={onClose}>Close</button></div>
    </div>
  );
}

const waves = (y: number, high: number) => `M-2400 ${y}${Array.from({ length: 30 }, () => `q50 ${-high} 100 0t100 0`).join('')}V3000H-2400z`;

/** A drawing and not a scene in 3D, so that every device can show it. The ship goes to the right, and on its way back to the left. */
function Scene({ hour, isBack, paint, hasTrailer }: { hour: number; isBack: boolean; paint: string; hasTrailer: boolean }) {
  const light = lightAt(((hour % 24) + 24) % 24);
  const isDark = light.lamps > 0.5;
  const water = css(light.sky, [0.07, 0.22, 0.3], 0.62);
  const near = css(light.sky, [0.05, 0.16, 0.23], 0.78);
  const lit = isDark ? '#ffe3a3' : '#30475a';
  const [white, shade] = isDark ? ['#93a3b3', '#6f8090'] : ['#f6f7f5', '#d5dcdf'];
  return (
    // The sky and the water are much larger than the ship, so that one sees all of her on every screen.
    <svg className="at-sea-picture" viewBox="120 90 1070 540" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs><linearGradient id="sea-sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="430"><stop stopColor={css(light.sky)} /><stop offset="1" stopColor={css(light.horizon)} /></linearGradient></defs>
      <rect x="-2400" y="-2600" width="6000" height="3060" fill="url(#sea-sky)" />
      <circle cx="400" cy="190" r={isDark ? 30 : 42} fill={isDark ? '#e9eef5' : '#fff6d8'} opacity="0.9" />
      <rect x="-2400" y="430" width="6000" height="2600" fill={water} />
      <path className="sea-wave is-far" d={waves(462, 7)} fill={water} stroke="#ffffff" strokeOpacity="0.16" strokeWidth="2" />
      <g transform={isBack ? 'translate(1200 0) scale(-1 1)' : undefined}>
        <g className="sea-ship">
          {/* The open deck at the stern, where one sees the vehicle */}
          <path d="M215 392H930l62 0q34 0 54-18l34 0q-20 78-74 126H246q-24-22-31-60z" fill={white} />
          <path d="M221 452H1052q-18 30-46 48H246q-18-16-25-48z" fill={isDark ? '#1d3a55' : '#1f4f7c'} />
          <path d="M218 424H1068" stroke="#d9a441" strokeWidth="6" />
          <path d="M560 392V330h60v-34h60v-26h210v26h46v34h40v62z" fill={white} />
          <path d="M560 392V330h60v-34h60v-26h210" fill="none" stroke={shade} strokeWidth="4" />
          <path d="M700 270v-58h62l-8 58z" fill={isDark ? '#1d3a55' : '#1f4f7c'} /><path d="M700 232h60l-2 14h-58z" fill="#d9a441" />
          <path className="sea-smoke" d="M706 204q-34-16-62-10t-70-14" fill="none" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="14" strokeLinecap="round" />
          <rect x="822" y="276" width="64" height="16" rx="3" fill={lit} />
          {[310, 344, 372].map((y, row) => Array.from({ length: row === 0 ? 11 : 15 }, (_, i) => <rect key={`${y} ${i}`} x={(row === 0 ? 634 : 574) + i * 27} y={y} width="14" height="10" rx="2" fill={lit} />))}
          <path d="M222 392v-26M262 392v-26M222 368h322" stroke={shade} strokeWidth="4" fill="none" />
          <Deck paint={paint} hasTrailer={hasTrailer} isDark={isDark} />
          <path d="M215 384h345v10H215z" fill={shade} />
        </g>
      </g>
      <path className="sea-wave" d={waves(500, 12)} fill={near} stroke="#ffffff" strokeOpacity="0.22" strokeWidth="3" />
      <path className="sea-wave is-near" d={waves(560, 16)} fill={near} stroke="#ffffff" strokeOpacity="0.14" strokeWidth="3" />
    </svg>
  );
}

/** The vehicle on the deck, in its own colour, and looking ahead. */
function Deck({ paint, hasTrailer, isDark }: { paint: string; hasTrailer: boolean; isDark: boolean }) {
  const wheel = (x: number) => <circle key={x} cx={x} cy="380" r="8" fill="#1b2126" />;
  return (
    <g transform="translate(40 0)">
      {hasTrailer && <rect x="258" y="318" width="164" height="56" rx="4" fill={isDark ? '#8d99a5' : '#e8ebe8'} />}
      <path d="M426 374v-58q0-6 6-6h28q8 0 11 8l9 24v32z" fill={paint} />
      <path d="M448 318h14q4 0 6 5l7 19h-27z" fill={isDark ? '#27384a' : '#bfe0ee'} />
      {(hasTrailer ? [284, 306, 438, 468] : [438, 468]).map(wheel)}
    </g>
  );
}
