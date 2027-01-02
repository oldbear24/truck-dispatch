import { kilometres } from '../format';
import './ferry.css';

/** The kilometres on the large sign of a trip. Those at sea are not in them. */
export const Far = ({ meters, hasFerry }: { meters: number; hasFerry: boolean }) => <p className="distance">{kilometres(meters)}{hasFerry && <small> and a ferry</small>}</p>;
