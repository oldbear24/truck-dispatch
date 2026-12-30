import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isCalm } from '../motion';
import { type Level, levelAfter, recallLevel, rememberLevel } from './device';
import { pageIsReady } from './idle';
import type { YardSize } from './plan';
import type { Picture, Still, YardScene } from './scene/YardScene';

/** What the player sees: only the sky, the yard in 3D, or a drawing instead of it. */
export type Shown = 'nothing' | '3d' | 'still';

/** A device that needs longer than this to prepare the yard is too slow for it. */
const longestStart = 8000;
/** A graphics card can fail once, but nobody wants to see that again and again. */
const attempts = 2;
const retryAfter = 20_000;

interface Options {
  host: RefObject<HTMLElement | null>;
  /** Null until the size of the yard is known. */
  picture: Picture | null;
  yard: YardSize;
  /** False while nobody can see the yard. Nothing is drawn then. */
  isActive: boolean;
  onStill: (still: Still) => void;
}

/** Measures what the device can do, and makes the picture simpler if that is needed. */
async function findLevel(scene: YardScene): Promise<Level> {
  const level = levelAfter('full', await scene.measure(6));
  if (level === 'full') return level;
  scene.simplify();
  return levelAfter('light', await scene.measure(6));
}

/** Loads the yard in 3D when the page has nothing better to do, and keeps it up to date. */
export function useScene({ host, picture, yard, isActive, onStill }: Options): { shown: Shown; pet: () => void } {
  const [shown, setShown] = useState<Shown>(() => (recallLevel(yard) === 'still' ? 'still' : 'nothing'));
  const [attempt, setAttempt] = useState(0);
  const isReady = isActive && picture !== null;
  /** Nothing is loaded before the yard is shown for the first time. */
  const [isWanted, setIsWanted] = useState(false);
  useEffect(() => { if (isReady) setIsWanted(true); }, [isReady]);

  const scene = useRef<YardScene | null>(null);
  const latest = useRef({ picture, onStill });
  latest.current = { picture, onStill };
  /** Continues a start that waits for the yard to be shown again. */
  const resume = useRef<(() => void) | null>(null);
  /** The page in the background is slow, so what was measured there says nothing. */
  const wasAway = useRef(false);
  const isAway = useRef(false);

  useEffect(() => {
    if (!isWanted) return;
    if (recallLevel(yard) === 'still') return setShown('still');
    setShown((now) => (now === '3d' ? 'nothing' : now)); // the yard has another size now
    let isGone = false;
    let timer: number | undefined;
    const close = () => {
      isGone = true;
      clearTimeout(timer);
      scene.current?.dispose();
      scene.current = null;
    };
    /** Shows the drawing instead, and says why, because nobody can see the reason in the picture. */
    const giveUp = (why: string) => {
      console.warn(`The yard is shown as a drawing: ${why.replace(/\.+$/, '')}.`);
      close();
      setShown('still');
    };
    const onLost = () => {
      giveUp('the graphics card has dropped the picture');
      if (attempt + 1 < attempts) timer = window.setTimeout(() => setAttempt(attempt + 1), retryAfter);
    };

    const start = async () => {
      await pageIsReady();
      const { YardScene } = await import('./scene/YardScene');
      if (isGone) return;
      const known = recallLevel(yard) as 'full' | 'light' | null;
      wasAway.current = isAway.current;
      timer = window.setTimeout(() => {
        if (wasAway.current) return;
        rememberLevel('still', yard);
        giveUp(`nothing was ready after ${longestStart / 1000} seconds`);
      }, longestStart);
      const opened = await YardScene.open(host.current!, {
        level: known ?? 'full', isCalm: isCalm(), picture: latest.current.picture!, onStill: (still) => latest.current.onStill(still), onLost,
      }, () => isGone);
      clearTimeout(timer);
      if (!opened) return;
      scene.current = opened;
      if (isAway.current) await new Promise<void>((done) => { resume.current = done; });
      if (isGone) return;
      opened.show(latest.current.picture!);

      wasAway.current = false;
      const level = known ?? (await findLevel(opened));
      if (known) await opened.measure(1);
      if (isGone) return;
      if (!known && !wasAway.current) rememberLevel(level, yard);
      if (level === 'still' && !wasAway.current) giveUp('this device is too slow for 3D');
      else setShown('3d');
    };
    start().catch((e) => {
      if (isGone) return;
      giveUp(String(e));
    });
    return close;
  }, [isWanted, attempt, host, yard]);

  useEffect(() => {
    if (!isActive) return;
    const cheer = () => scene.current?.cheer();
    const signs = ['pointermove', 'pointerdown', 'keydown'] as const;
    for (const sign of signs) window.addEventListener(sign, cheer, { passive: true });
    return () => { for (const sign of signs) window.removeEventListener(sign, cheer); };
  }, [isActive]);

  useLayoutEffect(() => {
    isAway.current = !isReady;
    if (!isReady) {
      wasAway.current = true;
      return scene.current?.rest();
    }
    scene.current?.show(picture);
    resume.current?.();
    resume.current = null;
  });

  return { shown, pet: () => scene.current?.pet() };
}
