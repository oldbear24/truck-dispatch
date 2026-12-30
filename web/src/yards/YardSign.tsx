import { type YardSize, yardSizes } from '../yard/plan';

/** The front of a yard: one hall with a gate for a small one, and three for a large one, in the colours of the company. */
export function YardSign({ size, colours: [main, second], isBuilding }: { size: YardSize; colours: readonly [string, string]; isBuilding: boolean }) {
  const halls = Array.from({ length: yardSizes.indexOf(size) + 1 }, (_, i) => 4 + 16 * i);
  const width = 16 * halls.length + 8;
  const body = `M4 24V11${halls.map((x) => `L${x + 8} 4.5 ${x + 16} 11`).join('')}V24z`;
  const crane = `M${width - 9} 9V-7M${width - 18}-7h20M${width - 1}-7v5`;
  return (
    <svg className="yard-sign" viewBox={`0 0 ${width} 28`} aria-hidden="true">
      <path className="edge" d={body} />
      {isBuilding && <><path className="crane-edge" d={crane} /><path className="crane" d={crane} /></>}
      <path className="body" d={body} style={{ fill: main }} />
      {halls.map((x) => <path key={x} className="gate" d={`M${x + 3.5} 24v-8.5h9V24M${x + 3.5} 19.5h9`} style={{ fill: second }} />)}
    </svg>
  );
}
