import { useEffect, useState } from 'react';
import type { Sticker } from '../ride/finds';
import './collections.css';

/** All pictures are painted together once, from the same shapes that stand in the 3D world. */
let painted: Promise<ReadonlyMap<Sticker, string>> | null = null;
const paint = () => (painted ??= import('./paintStickers').then((m) => m.paintStickers()).catch(() => new Map()));

/** A sticker with a white edge, or only its shadow while it is missing. Its name stands beside it. */
export function StickerPicture({ sticker, isOwn }: { sticker: Sticker; isOwn: boolean }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let isGone = false;
    paint().then((all) => { if (!isGone) setUrl(all.get(sticker)); });
    return () => { isGone = true; };
  }, [sticker]);
  return url ? <img className={`sticker${isOwn ? '' : ' is-missing'}`} src={url} alt="" width={160} height={120} /> : <span className="sticker" aria-hidden="true" />;
}
