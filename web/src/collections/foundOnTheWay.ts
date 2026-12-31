import { useSyncExternalStore } from 'react';
import { addSticker, getAlbum } from '../api';
import { useLoaded } from '../hooks/useLoaded';

// The ride finds something, and the notebook shows it. Both are far from each other, so they share how often the album has changed.
let changes = 0;
const listeners = new Set<() => void>();
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

/** What the player has found on the way, the newest first. */
export const useAlbum = () => useLoaded(getAlbum, useSyncExternalStore(listen, () => changes), true);

/** Puts a sticker into the album. True for a new one. Whoever is not on a trip any more gets nothing, and nobody has to know why. */
export async function stick(sticker: string, truckId: number): Promise<boolean> {
  try {
    const { isNew } = await addSticker(sticker, truckId);
    if (isNew) {
      changes++;
      for (const tell of listeners) tell();
    }
    return isNew;
  } catch {
    return false;
  }
}
