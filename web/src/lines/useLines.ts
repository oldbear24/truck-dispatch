import { useEffect, useState } from 'react';
import { getLines, type Lines } from './api';

/** So often the page asks again while somebody looks at the map, in milliseconds. The live connection will tell it later. */
const again = 15_000;

/** The own trains. Null where the server has no lines, and then it asks only once. */
export function useLines(isShown: boolean): Lines | null {
  const [lines, setLines] = useState<Lines | null>(null);
  useEffect(() => {
    if (!isShown) return;
    let isGone = false;
    let timer = 0;
    const load = () => void getLines().then((now) => {
      if (isGone) return;
      setLines(now);
      if (now) timer = window.setTimeout(load, again);
    }, () => { if (!isGone) timer = window.setTimeout(load, again); });
    load();
    return () => { isGone = true; clearTimeout(timer); };
  }, [isShown]);
  return lines;
}
