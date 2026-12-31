import { type Map as MapLibre, Marker } from 'maplibre-gl';
import type { Place } from './tile';

// The names of towns and quarters over the land. The flat map writes its own ones, but it is not there in 3D.

interface Name { text: string; isPart: boolean; isLarge: boolean; at: [lon: number, lat: number]; long: number; people: number; marker: Marker | null }
/** From far away, only the names of larger towns. */
const leastAt = (zoom: number) => (zoom < 11.8 ? 25_000 : zoom < 12.6 ? 6000 : zoom < 13.5 ? 1200 : 0);
const [partsFrom, most] = [14.2, 26];

export class Names {
  private names: Name[] = [];
  private timer: number;

  /** `known` are those that have a sign already. */
  constructor(private map: MapLibre, private known: ReadonlySet<string>, private isSeen: () => boolean) {
    this.timer = window.setInterval(() => this.show(), 250);
  }

  add(places: readonly { place: Place; at: [lon: number, lat: number] }[]): void {
    for (const { place, at } of places) {
      if (this.known.has(place.name)) continue;
      const isLarge = place.people > 50_000;
      this.names.push({ text: place.name, isPart: place.isPart, isLarge, at, long: place.name.length * (isLarge ? 11 : 8), people: place.people, marker: null });
    }
    this.names.sort((a, b) => Number(a.isPart) - Number(b.isPart) || b.people - a.people);
    this.show();
  }

  /** Only those that one can read are there. The more important one wins where two would lie on each other. */
  private show(): void {
    const { map } = this;
    const taken: [x: number, y: number, wide: number][] = [];
    const { clientWidth: wide, clientHeight: high } = map.getContainer();
    const zoom = map.getZoom();
    const isSeen = this.isSeen();
    for (const name of this.names) {
      let isShown = isSeen && taken.length < most && name.people >= leastAt(zoom) && (!name.isPart || zoom > partsFrom);
      if (isShown) {
        const { x, y } = map.project(name.at);
        isShown = x > -60 && y > 30 && x < wide + 60 && y < high + 20 && !taken.some(([a, b, long]) => Math.abs(a - x) < (long + name.long) / 2 + 14 && Math.abs(b - y) < 28);
        if (isShown) taken.push([x, y, name.long]);
      }
      if (isShown && !name.marker) {
        const element = document.createElement('div');
        element.className = `land-name${name.isPart ? ' is-part' : ''}${name.isLarge ? ' is-large' : ''}`;
        element.textContent = name.text;
        name.marker = new Marker({ element, anchor: 'bottom' }).setLngLat(name.at).addTo(map);
      } else if (!isShown && name.marker) { name.marker.remove(); name.marker = null; }
    }
  }

  dispose(): void {
    clearInterval(this.timer);
    for (const { marker } of this.names) marker?.remove();
    this.names = [];
  }
}
