import type { Group } from 'three';
import { dispose, groundLight } from './models/kit';
import { createLayby } from './models/layby';
import { createParkedTrucks } from './models/parked';
import { plans, truckPlaces, type YardSize } from './models/plans';
import { createTruck, setWear, type TruckOptions } from './models/truck';
import { createMarker, createPlot, createYard, moveToPlot, type Plot } from './models/yard';
import type { Stage } from './stage';
import { truckView, yardView } from './view';

export interface YardState {
  size: YardSize;
  plots: Plot[];
  selected: number;
}

/** A model together with a text of what it was built from. */
interface Built {
  key: string;
  model: Group;
}

/** Holds the models of both views and rebuilds only what changed. */
export class World {
  private view: 'truck' | 'yard' = 'truck';
  private options?: TruckOptions;
  private state?: YardState;
  private shownSize?: YardSize;
  private built = new Map<string, Built>();
  private isChanged = false;

  constructor(private stage: Stage) {}

  show(view: 'truck' | 'yard'): void {
    this.view = view;
    this.update();
    this.stage.show(view === 'truck' ? truckView : yardView(plans[this.state!.size]));
  }

  setTruck(options: TruckOptions): void {
    this.options = options;
    this.update();
  }

  setYard(state: YardState): void {
    this.state = state;
    const resized = this.shownSize !== state.size;
    this.update();
    if (this.view === 'yard' && resized) this.stage.show(yardView(plans[state.size]));
  }

  /** The plot under the pointer, if there is one. */
  plotAt(x: number, y: number): number | undefined {
    if (this.view !== 'yard') return undefined;
    const plots = [...this.built].filter(([name]) => name.startsWith('plot')).map(([, { model }]) => model);
    return this.stage.pick(x, y, plots)?.userData.plot as number | undefined;
  }

  private update(): void {
    const { options, state } = this;
    if (!options || !state) return;
    const inYard = this.view === 'yard';
    const plan = plans[state.size];

    const truck = this.keep('truck', JSON.stringify({ ...options, wear: 0 }), () => createTruck(options));
    setWear(truck, options.wear);
    const place = inYard ? truckPlaces(plan)[plan.own]! : { x: 0, z: 0, turn: 0 };
    truck.position.set(place.x, 0, place.z);
    truck.rotation.y = (place.turn * Math.PI) / 180;
    // Parked trucks stand close to the fence, which their light would shine through.
    truck.getObjectByName(groundLight)!.visible = !inYard;

    if (inYard) {
      this.shownSize = state.size;
      this.keep('yard', state.size, () => createYard(plan));
      this.keep('parked', state.size + options.paint, () => createParkedTrucks(plan, options.paint));
      for (const [name, { model }] of this.built) {
        if (!name.startsWith('plot') || Number(name.slice(4)) < plan.plots.length) continue;
        dispose(model);
        this.built.delete(name);
      }
      state.plots.forEach((plot, i) => this.keep(`plot${i}`, state.size + JSON.stringify(plot), () => createPlot(plan, i, plot)));
      moveToPlot(this.keep('marker', '', createMarker), plan, state.selected);
    } else {
      this.keep('layby', '', createLayby);
    }
    for (const [name, { model }] of this.built) model.visible = name === 'truck' || (name === 'layby') !== inYard;
    if (this.isChanged) this.stage.refresh();
    else this.stage.redraw();
    this.isChanged = false;
  }

  /** Returns the model with this name, built again when its key is new. */
  private keep(name: string, key: string, create: () => Group): Group {
    const old = this.built.get(name);
    if (old?.key === key) return old.model;
    if (old) dispose(old.model);
    const model = create();
    this.stage.scene.add(model);
    this.built.set(name, { key, model });
    this.isChanged = true;
    return model;
  }
}
