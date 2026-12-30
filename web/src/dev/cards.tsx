// Only for development: the pictures of all postcards on one sheet. ?only=ksiaz shows one.
import type { Vehicle } from '../garage/catalogue/vehicles';
import { sights } from '../garage/models/sights';
import { Stage } from '../garage/view/Stage';
import { paintPostcard } from '../garage/view/postcard';

const query = new URLSearchParams(location.search);
const vans: Vehicle[] = [{ model: 'flea', name: 'Flea' }, { model: 'van', name: 'Rosa', paint: { main: '#c23b2e' } }];
const list = sights.filter((s) => !query.has('only') || query.get('only')!.split(',').includes(s.id));
const stage = new Stage(undefined);
Object.assign(document.body.style, { margin: '0', background: '#fff', display: 'flex', flexWrap: 'wrap', gap: '8px' });
const [width, height] = [Number(query.get('w') ?? 628), Number(query.get('w') ?? 628) / 1.5];
for (const [i, { id }] of list.entries()) {
  const canvas = document.body.appendChild(document.createElement('canvas'));
  paintPostcard(canvas, stage, { ...vans[i % 2]!, plate: { country: 'DE', text: 'DD TD 1200' } }, id, { width, height });
}
document.body.dataset.ready = 'yes';
