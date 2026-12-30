import { countryOf } from '../country';
import { type Plate, plateShapes, plateSize } from './plate';

/** A number plate as a picture, as large as its parent wants it. Whoever cannot see it hears its text. */
export const NumberPlate = ({ plate, className }: { plate: Plate; className?: string }) => (
  <svg className={className} viewBox={`0 0 ${plateSize.width} ${plateSize.height}`} role="img" aria-label={`Number plate ${plate.text}${plate.country ? `, ${countryOf(plate.country).name}` : ''}`}>
    {plateShapes(plate).map(({ path, fill, line, width }, i) => <path key={i} d={path} fill={fill ?? 'none'} stroke={line} strokeWidth={width} strokeMiterlimit={2} />)}
  </svg>
);
