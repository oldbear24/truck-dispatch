import { BufferGeometry, Color, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three';
import { createWorker } from '../models/site';
import { freeShapes } from '../models/kit';
import type { Place } from '../plan';
import { helmets } from '../work';

/** A building is finished: the workers wave and hop in front of it, and paper flies. */
export const partySeconds = 7;

const count = 150;
const colours = ['#ffb81c', '#ffffff', '#e5484d', '#2f9f86', '#4a9dff'];
const paper = new PointsMaterial({ vertexColors: true, size: 0.56 });

/** Where a piece of paper is, some seconds after the start. Every piece has its own way, the same every time. */
export function paperAt(i: number, seconds: number, high: number): [x: number, y: number, z: number] {
  const t = Math.max(0, seconds - (i % 5) * 0.14);
  const turn = i * 2.39996;
  const speed = 2 + ((i * 7) % 10) * 0.32;
  const out = speed * (1 - Math.exp(-1.6 * t)) * 0.9;
  const y = high + (4.5 + ((i * 3) % 7) * 0.45) * (1 - Math.exp(-2.2 * t)) - 1.9 * t + 0.25 * Math.sin(t * 5 + i);
  return [Math.cos(turn) * out + 0.3 * Math.sin(t * 3 + i), Math.max(0.12, y), 4 + Math.sin(turn) * out];
}

export class Party {
  readonly group = new Group();
  private workers = helmets.map((helmet) => createWorker(helmet, true));
  private papers: Points;
  private seconds = partySeconds;
  private high = 4;

  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, (_, i) => new Color(colours[i % colours.length]).toArray()).flat(), 3));
    this.papers = new Points(geometry, paper);
    this.papers.frustumCulled = false;
    this.group.add(this.papers, ...this.workers);
    this.group.visible = false;
  }

  get isMoving(): boolean {
    return this.seconds < partySeconds;
  }

  /** @param high Where the paper comes from, in metres. Workers are only there for a building. */
  start({ x, z, turn }: Place, high: number, hasWorkers = true): void {
    for (const worker of this.workers) worker.visible = hasWorkers;
    this.group.position.set(x, 0, z);
    this.group.rotation.y = (turn * Math.PI) / 180;
    this.high = high;
    this.seconds = 0;
    this.group.visible = true;
    this.pose();
  }

  move(seconds: number): void {
    if (!this.isMoving) return;
    this.seconds += seconds;
    if (this.isMoving) this.pose();
    else this.group.visible = false;
  }

  rest(): void {
    this.seconds = partySeconds;
    this.group.visible = false;
  }

  dispose(): void {
    freeShapes(this.group);
    paper.dispose();
  }

  private pose(): void {
    const position = this.papers.geometry.getAttribute('position');
    for (let i = 0; i < count; i++) position.setXYZ(i, ...paperAt(i, this.seconds, this.high));
    position.needsUpdate = true;
    this.workers.forEach((worker, i) => {
      worker.position.set((i - 1) * 2.1, 0.35 * Math.abs(Math.sin(this.seconds * 5 + i)), 4.7);
      worker.rotation.set(0, -Math.PI / 2 + 0.25 * Math.sin(this.seconds * 4 + i * 2), 0);
    });
  }
}
