import type { Truck, Wear } from '../api';
import { duration, plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import { amount } from '../shop/Bill';
import './care.css';
import { StateMark } from './Wear';
import { shortName, wayName } from './words';

/** On the page of a vehicle: who looks after it, and whether it needs the player. */
export function CareShort({ truck }: { truck: Truck }) {
  const care = truck.own?.care;
  if (!care) return null;
  const { way, needs, planned } = care;
  const list = listText(needs.map((p) => shortName[p]));
  return (
    <section className="care-part">
      <h3>Care</h3>
      <div className="care-short">
        {needs.length > 0 ? <StateMark state={way === 'rules' ? 'worn' : 'soon'} /> : <Icon name="wrench" />}
        <p>
          <b>{wayName[way]}</b>
          <small>{way === 'all' ? 'All parts are kept in order, and you pay for it with each trip.'
            : planned > 0 ? `${plural(planned, 'new part')} before the next trip.${needs.length > 0 ? ` Also look at: ${list}.` : ''}`
              : way === 'rules' && needs.length > 0 ? `Too worn: ${list}. Your rule replaces that before the next trip, if it may.`
                : needs.length > 0 ? `${list.replace(/^./, (c) => c.toUpperCase())}: look at it soon.` : 'All parts are good.'}</small>
        </p>
      </div>
      <Link to={{ panel: 'trucks', truck: truck.id, isCare: true }} className="plain" data-choice={`care-${truck.id}`}>{way === 'all' ? 'Look at its parts' : 'Look after it'}</Link>
    </section>
  );
}

const riskText = { usual: '', higher: 'It breaks down more easily', high: 'It breaks down much more easily' } as const;

/** With a trip that is planned, and only if there is something to say. */
export function WearLine({ wear, truck, speed }: { wear: Wear | null | undefined; truck: Pick<Truck, 'id' | 'name'>; speed: number }) {
  if (!wear) return null;
  const { moreFuel, risk, because, repairs, isLeftOut } = wear;
  const effects = [riskText[risk], moreFuel > 0 && `${riskText[risk] ? 'needs' : 'It needs'} ${moreFuel}% more fuel`].filter(Boolean).join(' and ');
  return (
    <>
      {repairs && <p className="wear-line is-repair"><Icon name="wrench" /><span>First {repairs.shop === 'own' ? 'your' : 'the'} workshop: {listText(repairs.items.map((i) => shortName[i.part]))}. That takes {duration((repairs.minutes * 60_000) / speed)} and costs {amount(repairs.price)}, which is in the numbers below.</span></p>}
      {isLeftOut && <p className="wear-line is-repair"><Icon name="wrench" /><span>New parts wait for another trip, because this load would be late with them.</span></p>}
      {effects && <p className="wear-line"><Icon name="warning" /><span>{effects}, because of its {listText(because.map((p) => shortName[p]))}. <Link to={{ panel: 'trucks', truck: truck.id, isCare: true }}>Look after {truck.name}</Link></span></p>}
    </>
  );
}
