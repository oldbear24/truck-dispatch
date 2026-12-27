import type { Failure } from './decision';

/** Says why a decision did not work, next to its button. */
export function Failed({ failure }: { failure: Failure | null }) {
  return failure && <p className="notice" role="alert"><b>{failure.title}</b> {failure.text}</p>;
}
