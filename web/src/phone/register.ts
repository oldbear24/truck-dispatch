import { parseAddress } from '../address';
import { go } from '../navigation';

/** Starts the service worker, which only a built game has, and follows a click on a notification to its panel. */
export function startWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ open?: string }>) => {
    if (typeof e.data?.open === 'string') go(parseAddress(e.data.open));
  });
  navigator.serviceWorker.startMessages();
  if (!import.meta.env.PROD) return;
  const register = () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}); // the game works without it
  if (document.readyState === 'complete') register();
  else addEventListener('load', register, { once: true }); // the game itself comes first
}
