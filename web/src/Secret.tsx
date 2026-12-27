import { useState } from 'react';

/**
 * A password or a code, which the server shows only once. It stays on the screen:
 * nothing may put it into an address, a log or the storage of the browser.
 */
export function Secret({ name, text }: { name: string; text: string }) {
  const [note, setNote] = useState('');
  const copy = () => navigator.clipboard.writeText(text).then(() => setNote('Copied.'), () => setNote('Copying did not work. Please write it down.'));
  return (
    <div className="secret">
      <code aria-label={name}>{text}</code>
      <small>Only capital letters and the digits 2 to 7. What looks like 0 or 1 is the letter O or I.</small>
      {/* Browsers have a clipboard only on HTTPS and localhost. */}
      {'clipboard' in navigator && <button type="button" className="plain" onClick={copy}>Copy</button>}
      <small role="status">{note}</small>
    </div>
  );
}
