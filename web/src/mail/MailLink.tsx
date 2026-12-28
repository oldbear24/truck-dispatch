import type { ComponentProps } from 'react';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { useAddress } from '../navigation';
import './mail.css';
import { countText } from './words';

/** Opens the messages of the drivers above the panel that is open now. */
export function MailLink(props: Omit<ComponentProps<typeof Link>, 'to'>) {
  const here = useAddress();
  return <Link {...props} to={{ ...here, isMessages: true }} />;
}

/** The button in the head of the page. The number is amber as long as somebody waits for an answer. */
export function MailButton({ open, unread }: { open: number; unread: number }) {
  const count = open || unread;
  const text = countText(open, unread);
  return (
    <MailLink className={open > 0 ? 'mail-button is-open' : 'mail-button'} aria-label={text} aria-haspopup="dialog" title={text}>
      <Icon name="message" />
      {count > 0 && <b key={count} className="count">{count > 9 ? '9+' : count}</b>}
    </MailLink>
  );
}
