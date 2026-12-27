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
