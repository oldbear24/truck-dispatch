import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Connect, Plugin } from 'vite';

/** Serves the map file, read only and in parts, as the game server does. */
export function tiles(file: string): Plugin {
  const answer: Connect.NextHandleFunction = async (req, res) => {
    const size = await stat(file).then((s) => s.size, () => null);
    if (size === null) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');
    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', size);
      res.end();
      return;
    }
    const part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const from = Number(part?.[1] ?? 0);
    const to = Math.min(part?.[2] ? Number(part[2]) : size - 1, size - 1);
    // The whole file is far too large to send by mistake.
    if (!part || from > to) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${size}`);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${from}-${to}/${size}`);
    res.setHeader('Content-Length', to - from + 1);
    createReadStream(file, { start: from, end: to }).on('error', () => res.destroy()).pipe(res);
  };
  return {
    name: 'tiles',
    configureServer: (server) => { server.middlewares.use('/tiles/region.pmtiles', answer); },
    configurePreviewServer: (server) => { server.middlewares.use('/tiles/region.pmtiles', answer); },
  };
}
