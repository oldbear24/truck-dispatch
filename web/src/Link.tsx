import type { ComponentProps } from 'react';
import { type Address, formatAddress } from './address';
import { go } from './navigation';

/** A link to a panel. It can be opened in a new tab like any other. */
export function Link({ to, ...rest }: { to: Address } & Omit<ComponentProps<'a'>, 'href' | 'onClick'>) {
  return (
    <a {...rest} href={formatAddress(to)} draggable={false} onClick={(e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      go(to);
    }} />
  );
}
