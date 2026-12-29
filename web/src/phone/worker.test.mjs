import { describe, expect, it, vi } from 'vitest';
import source from './worker.js?raw';

const origin = 'https://trucks.example';

/** Runs the service worker with stand-ins for what a browser gives it. */
function start({ stores = {}, server = () => new Response('from the server'), windows = [] } = {}) {
  const handlers = {};
  const opened = [];
  const shown = [];
  const known = new Map(Object.entries(stores).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const pathOf = (r) => new URL(typeof r === 'string' ? r : r.url, origin).pathname;
  const fetch = vi.fn(async (r) => server(pathOf(r)));
  const self = {
    addEventListener: (type, handler) => { handlers[type] = handler; },
    location: new URL(origin), skipWaiting: vi.fn(),
    registration: {
      navigationPreload: { enable: vi.fn() }, showNotification: async (title, options) => { shown.push({ title, ...options }); },
      pushManager: { subscribe: async () => ({ toJSON: () => ({ endpoint: 'new' }) }) },
    },
    clients: { claim: vi.fn(), matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  const caches = {
    keys: async () => [...known.keys()],
    delete: async (name) => known.delete(name),
    open: async (name) => {
      if (!known.has(name)) known.set(name, new Map());
      return {
        addAll: async (paths) => { for (const p of paths) known.get(name).set(p, (await server(p)).clone()); },
        put: async (r, answer) => { known.get(name).set(pathOf(r), answer); },
      };
    },
    match: async (r) => [...known.values()].map((s) => s.get(pathOf(r))).find(Boolean)?.clone(),
  };
  new Function('self', 'caches', 'fetch', 'VERSION', 'FILES', source)(self, caches, fetch, 'v3', ['/assets/app-3.js']);
  const run = async (type, event) => {
    const work = [];
    let answer;
    handlers[type]({ waitUntil: (p) => work.push(p), respondWith: (p) => { answer = p; }, ...event });
    await Promise.all(work);
    return answer && (await answer);
  };
  const ask = (path, { mode = 'cors', method = 'GET' } = {}) => run('fetch', { request: { url: new URL(path, origin).href, mode, method } });
  return { run, ask, fetch, known, shown, opened, self };
}

describe('the service worker', () => {
  it('never answers for the API, live data, the map or other websites', async () => {
    const w = start({ stores: { 'truck-dispatch-v3': { '/api/me': new Response('old'), '/tiles/region.pmtiles': new Response('old') } } });
    for (const path of ['/api/me', '/api/live', '/tiles/region.pmtiles', '/heights/N49E020.bin', '/healthz', '/manifest.json', '/', 'https://protomaps.github.io/assets/font.pbf']) {
      expect(await w.ask(path), path).toBeUndefined();
    }
    expect(await w.ask('/api/trips', { method: 'POST' })).toBeUndefined();
    expect(await w.ask('/api/me', { mode: 'navigate' })).toBeUndefined();
  });

  it('always takes the page from the server', async () => {
    const w = start({ stores: { 'truck-dispatch-v2': { '/': new Response('version 2') } }, server: () => new Response('version 3') });
    expect(await (await w.ask('/', { mode: 'navigate' })).text()).toBe('version 3');
    expect(await (await w.ask('/trucks/7', { mode: 'navigate' })).text()).toBe('version 3');
    expect(w.known.get('truck-dispatch-v3')).toBeUndefined(); // and does not keep it
  });

  it('shows a friendly page without a connection and during an update', async () => {
    const stores = () => ({ 'truck-dispatch-v3': { '/offline.html': new Response('friendly') } });
    const offline = start({ stores: stores(), server: () => { throw new TypeError('no connection'); } });
    expect(await (await offline.ask('/', { mode: 'navigate' })).text()).toBe('friendly');
    const update = start({ stores: stores(), server: () => new Response('Bad gateway', { status: 502 }) });
    expect(await (await update.ask('/', { mode: 'navigate' })).text()).toBe('friendly');
    const broken = start({ stores: stores(), server: () => new Response('a real error', { status: 500 }) });
    expect(await (await broken.ask('/', { mode: 'navigate' })).text()).toBe('a real error');
  });

  it('keeps files with a hash, but no errors', async () => {
    const w = start({ server: (p) => (p.includes('gone') ? new Response('', { status: 404 }) : new Response('font')) });
    await w.ask('/assets/font-1.woff2');
    await w.ask('/assets/font-1.woff2');
    expect(w.fetch).toHaveBeenCalledTimes(1);
    expect((await w.ask('/assets/gone-1.js')).status).toBe(404);
    expect([...w.known.get('truck-dispatch-v3').keys()]).toEqual(['/assets/font-1.woff2']);
  });

  it('keeps the files of one version before, for a page that is still open', async () => {
    const w = start({ stores: { other: {}, 'truck-dispatch-v1': {}, 'truck-dispatch-v2': { '/assets/yard-2.js': new Response('yard 2') } } });
    await w.run('install', {});
    await w.run('activate', {});
    expect([...w.known.keys()]).toEqual(['other', 'truck-dispatch-v2', 'truck-dispatch-v3']);
    expect([...w.known.get('truck-dispatch-v3').keys()]).toContain('/assets/app-3.js');
    expect(await (await w.ask('/assets/yard-2.js')).text()).toBe('yard 2');
  });

  it('shows what the server sends, silently while the game is in front of the player', async () => {
    const message = { title: 'Truck 1 waits in Berlin', body: 'It has no next load.', open: '/freight?truck=1', tag: 'truck-1' };
    const closed = start();
    await closed.run('push', { data: { json: () => message } });
    expect(closed.shown[0]).toMatchObject({ title: message.title, body: message.body, tag: 'truck-1', renotify: true, data: { open: '/freight?truck=1' } });
    expect(closed.shown[0].silent).toBeUndefined();
    const open = start({ windows: [{ url: origin, visibilityState: 'visible' }] });
    await open.run('push', { data: { json: () => message } });
    expect(open.shown[0].silent).toBe(true);
    await closed.run('push', { data: null });
    expect(closed.shown[1].title).toBe('Truck Dispatch');
  });

  const click = (w, open) => w.run('notificationclick', { notification: { close: vi.fn(), data: { open } } });
  const page = (path, state = 'hidden') => ({ url: origin + path, visibilityState: state, focused: false, postMessage: vi.fn(), focus: vi.fn() });

  it('opens the panel in a window that is there', async () => {
    const [panel, behind, front] = [page('/admin/players', 'visible'), page('/'), page('/bank', 'visible')];
    const w = start({ windows: [panel, behind, front] });
    await click(w, '/trips/7');
    expect(front.postMessage).toHaveBeenCalledWith({ open: '/trips/7' });
    expect(front.focus).toHaveBeenCalled();
    expect(panel.postMessage).not.toHaveBeenCalled();
    expect(w.opened).toEqual([]);
  });

  it('opens a window if there is none, and never another website', async () => {
    const w = start({ windows: [page('/admin')] });
    await click(w, '/freight?from=berlin&truck=3');
    await click(w, 'https://evil.example/trips/7');
    await click(w, '//evil.example/');
    await click(w, undefined);
    expect(w.opened).toEqual(['/freight?from=berlin&truck=3', '/', '/', '/']);
  });

  it('tells the server when the address of the device changes', async () => {
    const w = start();
    await w.run('pushsubscriptionchange', { newSubscription: null, oldSubscription: { options: { userVisibleOnly: true } } });
    expect(w.fetch).toHaveBeenCalledWith('/api/push/device', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"endpoint":"new"') }));
  });
});
