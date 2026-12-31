import type { Freight } from '../api';
import { Icon } from '../Icon';

/** The small sign at a load that helps in a drought or at a border. */
export const EventTag = ({ event }: { event: NonNullable<Freight['event']> }) =>
  <span className={`aid is-${event}`}><Icon name={event} />{event === 'border' ? 'Border' : 'Drought'}</span>;
