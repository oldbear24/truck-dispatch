// Storage can be switched off in the browser. Then nothing is remembered, and
// everything starts fresh.
export function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function write(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch { /* nothing is remembered */ }
}

/** Removes everything whose key starts like this. */
export function forget(start: string): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(start)) localStorage.removeItem(key);
  } catch { /* there is nothing */ }
}
