import { countryOf } from '../country';

/** From above. */
const stripes: Record<string, readonly string[]> = {
  DE: ['#1b1d1f', '#d5281f', '#f7c81e'], AT: ['#d2293a', '#f6f7f8', '#d2293a'], PL: ['#f6f7f8', '#dc2440'], SK: ['#f6f7f8', '#1f4fa3', '#e02a33'], CZ: ['#f6f7f8', '#d8232f'], HU: ['#cf2f3a', '#f6f7f8', '#3f7a55'], FI: ['#f6f7f8'],
};

/** A small flag, as it hangs in the window of a truck. A country that nobody knows here has its letters. */
export function Flag({ country }: { country: string }) {
  const { name, sign } = countryOf(country);
  const colours = stripes[country];
  return (
    <svg className="flag" viewBox="0 0 24 16" role="img" aria-label={name}>
      {colours ? colours.map((fill, i) => <rect key={i} y={(i * 16) / colours.length} width="24" height="16" fill={fill} />) : <rect width="24" height="16" fill="#41566a" />}
      {country === 'CZ' && <path d="M0 0L12 8L0 16Z" fill="#1c4587" />}
      {country === 'SK' && <><path d="M4 3.4h8v5.2q0 3.6-4 5-4-1.4-4-5z" fill="#e02a33" stroke="#f6f7f8" strokeWidth="1" /><path d="M8 5v7M6.2 6.8h3.6M5.6 9h4.8" stroke="#f6f7f8" strokeWidth="1.1" /></>}
      {country === 'FI' && <path d="M0 8H24M8.7 0V16" stroke="#1d4a86" strokeWidth="4.2" />}
      {!colours && <text x="12" y="12" textAnchor="middle" fill="#fff" fontSize="10">{sign}</text>}
    </svg>
  );
}
