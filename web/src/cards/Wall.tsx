import { useCar } from '../car/useCar';
import { isCarModel } from '../car/words';
import type { Postcard, SpecialPlace } from '../api';
import { useCityName } from '../cities';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import './cards.css';
import { PostcardPicture } from './PostcardPicture';
import { usePostcards } from './postcards';
import { countText, signedBy } from './words';

/** The way to the wall, above the list of the cities. */
export function CardsLink({ isOpen }: { isOpen: boolean }) {
  const { places, data } = usePostcards();
  if (!places.length) return null;
  return (
    <Link to={{ panel: 'notebook', isCards: true }} className="price-link" data-choice="cards" aria-current={isOpen || undefined}>
      <Icon name="special" /><b>Postcards</b>{data && <small>{countText(data.cards.length, places.length)}</small>}
    </Link>
  );
}

/** All special places, or one card in large. */
export function Wall({ card }: { card?: string }) {
  const { places, data, error, reload } = usePostcards();
  const hasCar = !!useCar()?.car;
  const [place, open] = [places.find((p) => p.id === card), data?.cards.find((c) => c.place === card)];
  if (place && open) return <Large place={place} card={open} />;
  return (
    <div className="scroll cards-wall">
      <h2>Postcards{data && <small>{countText(data.cards.length, places.length)}</small>}</h2>
      <p className="hint">Only vans reach these places. When one of yours brings a special load there for the first time, its driver sends you a card.{hasCar && ' With your own car, you can go there without a load.'}</p>
      {error && <Trouble what="The wall" isOld={data !== null} error={error} onRetry={reload} />}
      {data && <ul>{places.map((p) => <li key={p.id}><Small place={p} card={data.cards.find((c) => c.place === p.id)} /></li>)}</ul>}
    </div>
  );
}

function Small({ place, card }: { place: SpecialPlace; card?: Postcard }) {
  const { data } = usePostcards();
  const cityName = useCityName();
  if (card) {
    return (
      <Link to={{ panel: 'notebook', isCards: true, card: place.id }} className="small-card" data-choice={`card-${place.id}`}>
        <PostcardPicture card={card} width={480} alt="" />
        <b>{place.name}</b>
      </Link>
    );
  }
  const note = data?.closed.some((c) => c.place === place.id) ? 'Closed in winter' : data?.open.some((o) => o.place === place.id) ? 'There is a load now' : `Near ${cityName(place.city)}`;
  return <Link to={{ panel: 'map', place: place.id }} className="small-card is-empty" data-choice={`card-${place.id}`}><b>{place.name}</b><small>{note}</small></Link>;
}

function Large({ place, card }: { place: SpecialPlace; card: Postcard }) {
  const { dateOf } = usePostcards();
  const name = signedBy(card);
  return (
    <div className="scroll cards-wall">
      <Link to={{ panel: 'notebook', isCards: true }} className="quiet way-back"><Icon name="back" />All postcards</Link>
      <article className="postcard" aria-labelledby="postcard">
        <PostcardPicture key={place.id} card={card} width={1200} alt={`Your ${isCarModel(card.van.model) ? 'car' : 'van'} in front of ${place.name}`} />
        <div>
          <blockquote>{card.words}{name && <footer>{name}</footer>}</blockquote>
          <div className="address">
            <span className="stamp" aria-hidden="true"><Icon name="special" />{place.country}</span>
            <h2 id="postcard">{place.name}</h2>
            <p>{dateOf(card.at)}</p>
          </div>
        </div>
      </article>
      <Link to={{ panel: 'map', place: place.id }} className="quiet">Show {place.name} on the map</Link>
    </div>
  );
}
