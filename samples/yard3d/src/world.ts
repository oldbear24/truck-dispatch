import type { Group } from 'three';
import { dispose } from './models/kit';
import { createTruck, setWear, type TruckOptions } from './models/truck';
import { createLayby, createMarker, createPlot, createYard, moveMarker, parking, type Plot } from './models/yard';
import type { Stage } from './stage';
import { views } from './view';

/** Holds the models of both views and rebuilds only what changed. */
export class World {
  private truck?: Group;
  private truckKey = '';
  private layby?: Group;
  private yard?: Group;
  private marker?: Group;
  private plots: Plot[] = [];
  private selected = 0;
  private built: { key: string; model: Group }[] = [];
  private view: keyof typeof views = 'truck';

  constructor(private stage: Stage) {}

  show(view: keyof typeof views): void {
    this.view = view;
    if (view === 'truck') this.layby ??= this.add(createLayby());
    else {
      this.yard ??= this.add(createYard());
      this.updatePlots();
    }
    if (this.layby) this.layby.visible = view === 'truck';
    for (const part of [this.yard, this.marker, ...this.built.map((p) => p.model)]) if (part) part.visible = view === 'yard';
    this.placeTruck();
    this.stage.show(views[view]);
  }

  setTruck(options: TruckOptions): void {
    const key = JSON.stringify({ ...options, wear: 0 });
    if (this.truck && key === this.truckKey) {
      setWear(this.truck, options.wear);
      this.stage.redraw();
      return;
    }
    if (this.truck) dispose(this.truck);
    this.truck = this.add(createTruck(options));
    this.truckKey = key;
    this.placeTruck();
    this.stage.refresh();
  }

  setPlots(plots: Plot[], selected: number): void {
    this.plots = plots;
    this.selected = selected;
    if (this.view === 'yard') this.updatePlots();
  }

  private updatePlots(): void {
    this.plots.forEach((plot, i) => {
      const key = JSON.stringify(plot);
      const old = this.built[i];
      if (old?.key === key) return;
      if (old) dispose(old.model);
      this.built[i] = { key, model: this.add(createPlot(i, plot)) };
    });
    this.marker ??= this.add(createMarker());
    moveMarker(this.marker, this.selected);
    this.stage.refresh();
  }

  /** The plot under the pointer, if there is one. */
  plotAt(x: number, y: number): number | undefined {
    if (this.view !== 'yard') return undefined;
    return this.stage.pick(x, y, this.built.map((p) => p.model))?.userData.plot as number | undefined;
  }

  private add(model: Group): Group {
    this.stage.scene.add(model);
    return model;
  }

  private placeTruck(): void {
    if (!this.truck) return;
    const parked = this.view === 'yard';
    this.truck.position.set(parked ? parking.x : 0, 0, parked ? parking.z : 0);
    this.truck.rotation.y = parked ? (parking.turn * Math.PI) / 180 : 0;
  }
}
