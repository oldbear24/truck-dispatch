import { useSyncExternalStore } from 'react';
import { read, write } from '../storage';

/** Chromium browsers let a page ask, but only once for each of these events. */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type Device = 'iphone' | 'android' | 'desktop';

/** An iPad says that it is a Mac, but no Mac has a touch screen. */
export function deviceOf(userAgent: string, touchPoints: number): Device {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'iphone';
  return /Android/.test(userAgent) ? 'android' : 'desktop';
}

export const thisDevice = (): Device => deviceOf(navigator.userAgent, navigator.maxTouchPoints);

/** Whether the game runs as an app and not in a tab. iPhones have a word of their own for it. */
export const isApp = () => matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)').matches
  || (navigator as { standalone?: boolean }).standalone === true;

const key = 'truck-dispatch-install';
const listeners = new Set<() => void>();
let prompt: InstallPrompt | null = null;
let isDone = false;

function change(next: InstallPrompt | null) {
  prompt = next;
  listeners.forEach((l) => l());
}

/** Never offers it again in this browser: it is installed, or the player does not want it. */
export function finishInstall(): void {
  isDone = true;
  write(key, 'done');
  change(null);
}

/** Call it before anything is drawn, because the browser asks only once and early. */
export function watchInstall(): void {
  isDone = read(key) === 'done' || !isSecureContext; // without HTTPS no browser installs anything
  if (isApp()) finishInstall();
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // no banner of the browser, the card is there
    change(e as InstallPrompt);
  });
  addEventListener('appinstalled', finishInstall);
}

export async function install(): Promise<void> {
  const asked = prompt;
  if (!asked) return;
  await asked.prompt();
  const { outcome } = await asked.userChoice;
  if (outcome === 'accepted') finishInstall();
  else change(null); // the browser may offer it again later
}

/** Whether to explain the installation, and whether a button can do it. */
export function useInstall(): 'done' | 'button' | 'explain' {
  return useSyncExternalStore((onChange) => {
    listeners.add(onChange);
    return () => listeners.delete(onChange);
  }, () => (isDone ? 'done' : prompt ? 'button' : 'explain'));
}
