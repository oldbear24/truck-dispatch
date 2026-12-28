import { expect, it } from 'vitest';
import { isOfRide } from './plugin';

it('leaves the ride along out of what every player stores', () => {
  expect(['assets/RideView-Ds0I.js', 'assets/RideScene-C68_-6.js', 'assets/RideView-Ds0I.css', 'assets/worker-snDd.js'].every(isOfRide)).toBe(true);
  expect(['assets/index-6CUG.js', 'assets/YardScene-BAm.js', 'assets/maplibre-gl-worker-BPA7.js', 'assets/model-B061.js'].some(isOfRide)).toBe(false);
});
