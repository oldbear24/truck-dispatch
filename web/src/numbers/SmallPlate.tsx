import type { Plate } from '../plates/plate';
import { NumberPlate } from '../plates/NumberPlate';
import './numbers.css';

/** The number plate on a card. A server from before them sends none. */
export const SmallPlate = ({ plate }: { plate: Plate | null | undefined }) => (plate ? <NumberPlate plate={plate} className="small-plate" /> : null);
