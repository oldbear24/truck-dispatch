import type { CSSProperties } from 'react';

const colors = ['--headlight', '--work', '--route', '--empty'];

/** Each piece has its own way, but it is the same every time. */
const pieces = Array.from({ length: 22 }, (_, i): CSSProperties => {
  const side = (i / 21) * 2 - 1; // from left to right
  return {
    '--x': `${(side * 9).toFixed(1)}rem`, '--up': `${-(2.5 + ((i * 7) % 5) * 0.7).toFixed(1)}rem`, '--down': `${(3 + ((i * 5) % 7) * 0.8).toFixed(1)}rem`,
    '--turn': `${(i % 2 ? 1 : -1) * (240 + i * 23)}deg`, animationDelay: `${(i * 37) % 160}ms`, background: `var(${colors[i % colors.length]})`,
  } as CSSProperties;
});

/** One short burst. It is not there for players who want less movement. */
export const Confetti = () => <span className="confetti" aria-hidden="true">{pieces.map((style, i) => <i key={i} style={style} />)}</span>;
