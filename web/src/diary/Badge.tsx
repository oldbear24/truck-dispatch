import { kmText } from './words';
import './diary.css';

const metals: Record<number, string> = { 10_000: 'bronze', 50_000: 'silver', 100_000: 'gold', 250_000: 'gold', 500_000: 'gold', 1_000_000: 'gold' };
const short = (km: number) => (km >= 1_000_000 ? `${km / 1_000_000}M` : `${km / 1000}k`);

/** A round badge like those on the grille of an old truck. The larger ones have a wreath. */
export function Badge({ km, isOpen = false }: { km: number; /** Not reached yet. */ isOpen?: boolean }) {
  return (
    <svg className={`km-badge is-${isOpen ? 'open' : metals[km] ?? 'gold'}`} viewBox="0 0 64 64" role="img" aria-label={`Badge for ${kmText(km)}${isOpen ? ', not reached yet' : ''}`}>
      {km >= 250_000 && [-1, 1].flatMap((side) => [0, 1, 2, 3, 4].map((i) => {
        const turn = 200 - i * 28;
        const [x, y] = [32 + side * 29 * Math.sin((turn * Math.PI) / 180), 32 - 29 * Math.cos((turn * Math.PI) / 180)];
        return <ellipse key={`${side}${i}`} className="leaf" cx={x} cy={y} rx="6" ry="2.6" transform={`rotate(${side * turn} ${x} ${y})`} />;
      }))}
      <circle className="rim" cx="32" cy="32" r="25" />
      <circle className="face" cx="32" cy="32" r="20.5" />
      <text x="32" y="36.5" textAnchor="middle">{short(km)}</text>
      <text className="unit" x="32" y="45.5" textAnchor="middle">km</text>
    </svg>
  );
}
