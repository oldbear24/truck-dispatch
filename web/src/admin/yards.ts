import type { PublicYard } from '../api';
import { buildingNames } from '../yard/plots';

/** What is built in a yard now, such as "Workshop, level 2". */
export const sitesOf = ({ growth, plots }: Pick<PublicYard, 'growth' | 'plots'>): string[] =>
  [...(growth ? ['Larger yard'] : []), ...plots.flatMap((p) => (p.kind && p.site ? [`${buildingNames[p.kind]}, level ${p.site.level}`] : []))];

/** What stands there already. */
export const buildingsOf = ({ plots }: Pick<PublicYard, 'plots'>): string[] => plots.flatMap((p) => (p.kind && p.level ? [`${buildingNames[p.kind]}, level ${p.level}`] : []));
