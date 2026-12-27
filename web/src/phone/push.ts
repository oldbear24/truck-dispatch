import { request } from '../api';
import { isApp, thisDevice } from './install';

/** Mirrors device.go in server/internal/push. */
export interface Settings {
  waiting: boolean;
  moving: boolean;
  trouble: boolean;
  news: boolean;
  quiet: boolean;
  /** Both in minutes of the player's day. The end can be on the next one. */
  quietFrom: number;
  quietTo: number;
  /** One summary after the quiet hours, otherwise nothing. */
  morning: boolean;
  timeZone: string;
}

export interface PushState {
  key: string;
  /** On this device. */
  isOn: boolean;
  /** Other devices of the player where it is on. */
  others: number;
  settings: Settings;
}

export const getPush = () => request<PushState>('/api/push');
export const saveSettings = (s: Settings) => request<unknown>('/api/push', { ...s, timeZone: timeZone() }, 'PUT');
export const sendTest = () => request<unknown>('/api/push/test', {});

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Why this browser cannot show notifications, or null if it can. An iPhone can only do it for an installed game. */
export function whyNot(): 'install' | 'never' | null {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return null;
  return thisDevice() === 'iphone' && !isApp() ? 'install' : 'never';
}

/** The player said no in the browser, which only the player can change there. */
export const isBlocked = () => 'Notification' in window && Notification.permission === 'denied';

async function worker(): Promise<ServiceWorkerRegistration> {
  if (!(await navigator.serviceWorker.getRegistration())) throw new Error('The game is not ready for notifications yet. Load the page again and try once more.');
  return navigator.serviceWorker.ready;
}

const subscriptionHere = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription() ?? null;

function tellServer(s: PushSubscription) {
  const { endpoint, keys } = s.toJSON();
  return request<unknown>('/api/push/device', { endpoint, keys, timeZone: timeZone() });
}

/** Asks the player and turns notifications on. Call it from a click, or browsers refuse. It returns false after a no. */
export async function turnOn(key: string): Promise<boolean> {
  if (await Notification.requestPermission() !== 'granted') return false;
  const { pushManager } = await worker();
  // One from another account or another server would not work here.
  await (await pushManager.getSubscription())?.unsubscribe();
  let subscription: PushSubscription;
  try {
    subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  } catch {
    throw new Error('The browser could not connect to its push service. Try again later.');
  }
  try {
    await tellServer(subscription);
  } catch (e) {
    await subscription.unsubscribe().catch(() => {});
    throw e;
  }
  return true;
}

export async function turnOff(): Promise<void> {
  await request<unknown>('/api/push/device', undefined, 'DELETE');
  await forgetDevice();
}

/** Clears what this browser has. The server has forgotten the device by itself, when the session ended. */
export async function forgetDevice(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    (await registration?.getNotifications())?.forEach((n) => n.close());
    await (await registration?.pushManager?.getSubscription())?.unsubscribe();
  } catch { /* the server sends nothing any more */ }
}

/** Once at each start: the browser may have a new address, and the player may be in another time zone. */
export async function refresh(state: PushState): Promise<PushState> {
  const subscription = whyNot() === null ? await subscriptionHere().catch(() => null) : null;
  if (state.isOn && subscription && !isBlocked()) {
    await tellServer(subscription).catch(() => {});
    return state;
  }
  if (state.isOn) { // the player has taken the permission back in the browser
    await request<unknown>('/api/push/device', undefined, 'DELETE').catch(() => {});
    return { ...state, isOn: false };
  }
  if (subscription) await forgetDevice(); // left over from a session that has ended
  return state;
}

/** "22:00". */
export const timeText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Every half hour of a day, and the present choice if it is something else. */
export const times = (chosen: number) => [...new Set([...Array.from({ length: 48 }, (_, i) => i * 30), chosen])].sort((a, b) => a - b);
