import { BoxGeometry, CanvasTexture, Group, Mesh, MeshLambertMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { coloursOf, countryNames, type Sign } from '../signs';

const font = '"Sofia Sans Semi Condensed Variable", "Arial Narrow", Arial, sans-serif';
/** Points for one metre. */
const sharp = 96;
const row = 0.92;

/** A sign beside the road, with two posts. Its middle below is at zero, and it looks along X backwards, to the driver. */
export class Board {
  readonly group = new Group();
  private readonly texture: CanvasTexture;
  private readonly face: MeshLambertMaterial;
  private readonly metal = new MeshLambertMaterial({ color: '#8d979f' });

  constructor(readonly sign: Sign) {
    const { width, height, canvas } = sign.kind === 'border' ? paintBorder(sign) : paintDistances(sign);
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 8;
    // Signs throw back the light of the lamps, so one can read them at night.
    this.face = new MeshLambertMaterial({ map: this.texture, emissiveMap: this.texture, emissive: '#ffffff', emissiveIntensity: 0, transparent: true });
    const low = 1.9;
    const board = new Mesh(new PlaneGeometry(width, height).rotateY(-Math.PI / 2).translate(-0.08, low + height / 2, 0), this.face);
    const back = new Mesh(new BoxGeometry(0.06, height - 0.12, width - 0.12).translate(0, low + height / 2, 0), this.metal);
    this.group.add(board, back, ...[-0.3, 0.3].map((at) => new Mesh(new BoxGeometry(0.12, low + height - 0.1, 0.12).translate(0.06, (low + height - 0.1) / 2, at * width), this.metal)));
  }

  setLamps(amount: number): void {
    this.face.emissiveIntensity = 0.28 * amount;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const part of this.group.children) (part as Mesh).geometry.dispose();
    this.texture.dispose();
    this.face.dispose();
    this.metal.dispose();
  }
}

function sheet(width: number, height: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width * sharp), height: Math.round(height * sharp) });
  const pen = canvas.getContext('2d')!;
  pen.scale(sharp, sharp);
  pen.textBaseline = 'middle';
  return { canvas, pen };
}

function plate(pen: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, ground: string, edge: string, round: number, thick: number) {
  pen.beginPath();
  pen.roundRect(x, y, width, height, round);
  pen.fillStyle = edge;
  pen.fill();
  pen.beginPath();
  pen.roundRect(x + thick, y + thick, width - 2 * thick, height - 2 * thick, Math.max(0.01, round - thick));
  pen.fillStyle = ground;
  pen.fill();
}

/** The next cities with their distances, and the number of the road above them. */
function paintDistances(sign: Sign) {
  const colours = coloursOf(sign);
  const letters = `640 0.66px ${font}`;
  const measure = sheet(1, 1).pen;
  measure.font = letters;
  const names = Math.max(...sign.rows.map((r) => measure.measureText(r.name).width));
  const width = Math.max(4.4, names + 2.6);
  const top = sign.ref ? 0.95 : 0.2;
  const height = top + sign.rows.length * row + 0.2;
  const { canvas, pen } = sheet(width, height);
  plate(pen, 0, 0, width, height, colours.ground, colours.text, 0.18, 0.06);
  if (sign.ref) {
    pen.font = `760 0.5px ${font}`;
    const wide = pen.measureText(sign.ref).width + 0.44;
    plate(pen, 0.32, 0.24, wide, 0.62, colours.ref, colours.refText, 0.12, 0.05);
    pen.fillStyle = colours.refText;
    pen.fillText(sign.ref, 0.54, 0.57);
  }
  pen.fillStyle = colours.text;
  sign.rows.forEach(({ name, km }, i) => {
    const y = top + (i + 0.55) * row;
    pen.font = letters;
    pen.textAlign = 'left';
    pen.fillText(name, 0.34, y);
    pen.textAlign = 'right';
    pen.fillText(String(km), width - 0.34, y);
  });
  return { canvas, width, height };
}

/** The blue sign with the stars of the European Union, which stands at every border. */
function paintBorder({ country }: Sign) {
  const [width, height] = [3, 2.4];
  const { canvas, pen } = sheet(width, height);
  plate(pen, 0, 0, width, height, '#0b3ea0', '#ffffff', 0.1, 0.05);
  pen.fillStyle = '#ffd400';
  for (let i = 0; i < 12; i++) {
    const [x, y] = [width / 2 + Math.sin((i * Math.PI) / 6) * 0.86, height / 2 - Math.cos((i * Math.PI) / 6) * 0.86];
    pen.beginPath();
    for (let k = 0; k < 10; k++) {
      const [a, r] = [(k * Math.PI) / 5, k % 2 ? 0.055 : 0.135];
      pen.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
    }
    pen.fill();
  }
  pen.fillStyle = '#ffffff';
  pen.textAlign = 'center';
  pen.font = `640 0.3px ${font}`;
  pen.fillText(countryNames[country], width / 2, height / 2);
  return { canvas, width, height };
}
