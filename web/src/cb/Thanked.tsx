import { plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { getCb } from './api';

/** In the notebook: how often a driver has thanked the company for a true warning. Nothing as long as nobody has. */
export function Thanked() {
  const { data } = useLoaded(getCb, undefined, true);
  return data && data.thanked > 0 ? <p className="hint">{thankedText(data.thanked)}</p> : null;
}
export const thankedText = (n: number) => `On the CB radio, drivers have thanked you for ${plural(n, 'warning')}.`;
