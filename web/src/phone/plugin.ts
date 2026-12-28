import type { Plugin } from 'vite';

/** A path that also works on Windows. */
const path = (file: string) => decodeURIComponent(new URL(file, import.meta.url).pathname).replace(/^\/(?=[A-Z]:)/i, '');

/** The files of the ride, which vite names after their source: RideView.tsx, RideScene.ts and worker.ts. */
export const isOfRide = (name: string) => /^assets\/(Ride[A-Z]\w*|worker)-[^/]+$/.test(name);

/**
 * Adds the service worker to a build. It has to know the names of the files, and
 * its text changes with every version, which is how browsers notice a new one.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    enforce: 'post', // index.html is there only after the other plugins
    async generateBundle(_, bundle) {
      const names = Object.keys(bundle).sort();
      // The ride along with a truck is only for those who open it.
      const files = names.filter((name) => /^assets\/.+\.(js|css)$/.test(name) && !isOfRide(name)).map((name) => `/${name}`);
      const page = bundle['index.html'];
      if (page?.type !== 'asset') throw new Error('index.html is not ready yet');
      const read = (file: string) => this.fs.readFile(path(file), { encoding: 'utf8' });
      const worker = await read('./worker.js');
      const version = await hash([...names, page.source, worker, await read('../../public/offline.html')].join('\n'));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const VERSION = '${version}';\nconst FILES = ${JSON.stringify(files)};\n\n${worker}` });
    },
  };
}

async function hash(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes.slice(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}
