import type { useAlbum as useStickers } from './foundOnTheWay';
import { countText } from '../cards/words';
import { useCityName } from '../cities';
import { past } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { type Sticker, stickers } from '../ride/finds';
import './collections.css';
import { StickerPicture } from './StickerPicture';
import { about, isRare } from './stickers';

export { useAlbum } from './foundOnTheWay';
type Stickers = ReturnType<typeof useStickers>;

/** The way to the album, above the list of the cities. An older server has none. */
export function AlbumLink({ isOpen, album: { data } }: { isOpen: boolean; album: Stickers }) {
  if (!data) return null;
  return (
    <Link to={{ panel: 'notebook', isAlbum: true }} className="price-link" data-choice="album" aria-current={isOpen || undefined}>
      <Icon name="album" /><b>Album of the road</b><small>{countText(data.length, stickers.length)}</small>
    </Link>
  );
}

/** A place for each sticker. What is missing is only a shadow with a hint. */
export function Album({ album: { data, error, reload } }: { album: Stickers }) {
  return (
    <div className="scroll album">
      <h2>Album of the road{data && <small>{countText(data.length, stickers.length)}</small>}</h2>
      <p className="hint">Ride along with a vehicle and tap what you see beside the road or on it. Each thing comes into the album once.</p>
      {error && <Trouble what="The album" isOld={data !== null} error={error} onRetry={reload} />}
      {data && <ul>{stickers.map((sticker) => <Place key={sticker} sticker={sticker} found={data.find((s) => s.sticker === sticker)} />)}</ul>}
    </div>
  );
}

function Place({ sticker, found }: { sticker: Sticker; found: { at: number; city: string } | undefined }) {
  const cityName = useCityName();
  const { name, hint } = about[sticker];
  return (
    <li className={`${found ? '' : 'is-open'}${isRare(sticker) ? ' is-rare' : ''}`}>
      <StickerPicture sticker={sticker} isOwn={found !== undefined} />
      <b>{name}</b>
      <small>{found ? `Near ${cityName(found.city)}, ${past(found.at)}` : hint}</small>
    </li>
  );
}
