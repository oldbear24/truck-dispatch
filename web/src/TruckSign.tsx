/** A priority-road sign with the truck's number. */
export function TruckSign({ number, isForeign = false }: { number: number; isForeign?: boolean }) {
  return <span className={isForeign ? 'truck-sign is-foreign' : 'truck-sign'} aria-hidden="true"><span>{number}</span></span>;
}
