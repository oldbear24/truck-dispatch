// Draws the icons of the app from public/icon.svg, the priority road sign. Run
// "npm run icons" after a change to the sign, and commit the result. It
// understands only what the sign needs: filled polygons with an outline.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const folder = new URL('../public/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', folder), 'utf8');
const side = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)[1]);
const asphalt = [0x18, 0x22, 0x2d];

const rgb = (hex) => {
  const h = hex.length === 4 ? hex.replace(/[^#]/g, '$&$&') : hex;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const sign = [...svg.matchAll(/<path ([^>]+)\/>/g)].map(([, text]) => {
  const { d, fill, stroke, 'stroke-width': width } = Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
  const numbers = d.match(/^M([\d. ]+)Z$/)[1].trim().split(/ +/).map(Number);
  const points = numbers.flatMap((x, i) => (i % 2 ? [] : [[x, numbers[i + 1]]]));
  return { points, fill: rgb(fill), ...(stroke && { stroke: rgb(stroke), width: Number(width) }) };
});

function isInside(points, x, y) {
  let inside = false;
  points.forEach(([x1, y1], i) => {
    const [x2, y2] = points.at(i - 1);
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  });
  return inside;
}

function distance(points, x, y) {
  return Math.min(...points.map(([x1, y1], i) => {
    const [x2, y2] = points.at(i - 1);
    const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    return Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1));
  }));
}

/** The colour of the sign at a point, or null beside it. */
function colour(x, y) {
  for (const { points, fill, stroke, width } of sign.toReversed()) {
    if (stroke && distance(points, x, y) <= width / 2) return stroke;
    if (isInside(points, x, y)) return fill;
  }
  return null;
}

/** Android paints the small symbol in the status bar in one colour, so only the shape counts: the white border and the middle. */
const outline = (x, y) => {
  const [border, middle] = sign;
  return isInside(border.points, x, y) && (!isInside(middle.points, x, y) || distance(middle.points, x, y) > 3) ? [255, 255, 255] : null;
};

/** Paints a square picture. The sign takes a share of its width, and beside it is the background or nothing. */
function draw(size, share, background, paint = colour) {
  const fine = 8; // each pixel is the average of 8 x 8 points
  const rows = Buffer.alloc(size * (size * 4 + 1));
  const at = (p) => ((p / size - 0.5) / share + 0.5) * side;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let seen = 0;
      for (let i = 0; i < fine * fine; i++) {
        const c = paint(at(px + ((i % fine) + 0.5) / fine), at(py + (Math.floor(i / fine) + 0.5) / fine)) ?? background;
        if (!c) continue;
        seen++;
        c.forEach((v, k) => { sum[k] += v; });
      }
      const start = py * (size * 4 + 1) + 1 + px * 4;
      if (seen) sum.forEach((v, k) => { rows[start + k] = Math.round(v / seen); });
      rows[start + 3] = Math.round((seen / (fine * fine)) * 255);
    }
  }
  return png(size, rows);
}

function png(size, rows) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6], 8); // 8 bits, with transparency
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function crc(data) {
  let c = ~0;
  for (const byte of data) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

const save = (name, picture) => writeFileSync(new URL(`icons/${name}.png`, folder), picture);
for (const size of [192, 512]) {
  save(`icon-${size}`, draw(size, 1, null));
  save(`maskable-${size}`, draw(size, 0.82, asphalt)); // phones cut a circle or another shape out of it
}
save('apple-180', draw(180, 0.9, asphalt)); // iPhones round the corners, and paint what is transparent black
save('badge-96', draw(96, 1, null, outline));
