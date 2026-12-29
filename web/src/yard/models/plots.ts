import type { Group } from 'three';
import type { Nature } from '../outside';
import type { YardPlan } from '../plan';
import type { PlotView } from '../plots';
import { addPlot } from './buildings';
import { Builder } from './kit';

/** Everything on the plots that does not move, as one mesh. It is built again when something changes there, which is rare. */
export function createPlots(plan: YardPlan, plots: readonly PlotView[], nature: Nature): Group {
  const b = new Builder();
  plots.forEach((plot, i) => {
    const { x, z, turn } = plan.plots[i]!;
    b.place([x, 0, z], { y: turn }, () => addPlot(b, plot, nature));
  });
  return b.build();
}
