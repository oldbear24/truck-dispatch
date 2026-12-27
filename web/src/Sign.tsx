import { kilometres } from './format';

/** A blue motorway sign. */
export function Sign({ city, meters, detail }: { city: string; meters?: number; detail: string }) {
  return (
    <div className="sign">
      <h2>{city}</h2>
      {meters !== undefined && <p className="distance">{kilometres(meters)}</p>}
      <p className="detail">{detail}</p>
    </div>
  );
}
