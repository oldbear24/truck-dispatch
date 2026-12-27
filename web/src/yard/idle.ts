/** Waits until the browser has nothing better to do, or at most some milliseconds. */
export const idle = (most: number) => new Promise<void>((done) => {
  if ('requestIdleCallback' in globalThis) requestIdleCallback(() => done(), { timeout: most });
  else setTimeout(done, 16);
});

/** Waits until the page has loaded everything else. */
export async function pageIsReady(): Promise<void> {
  if (document.readyState !== 'complete') await new Promise((done) => addEventListener('load', done, { once: true }));
  await idle(3000);
}
