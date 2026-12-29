/** A road or a file is not there yet. Ride.tsx needs this before the file of the ride is there. */
export const Looking = ({ name }: { name: string }) => <p className="ride-wait" role="status">Looking for {name} on the road …</p>;

export const lostText = 'The ride could not be loaded.';
