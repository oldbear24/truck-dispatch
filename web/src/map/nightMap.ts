import { type Flavor, namedFlavor } from '@protomaps/basemaps';

const land = '#1c2733';
const label = { text: '#a7b7c6', quiet: '#7d8fa0', halo: '#17212b' };
const road = { motorway: '#5f7890', main: '#40566a', small: '#2c3b49', edge: '#17212b' };

/** The background map at night, in the colours of the page. */
export const night: Flavor = {
  ...namedFlavor('dark'),
  background: '#141d26',
  earth: land,
  water: '#111a24',
  buildings: '#243140',
  park_a: '#1b2b30', park_b: '#1b2b30', wood_a: '#1a2a2e', wood_b: '#1a2a2e', scrub_a: '#1b2a30', scrub_b: '#1b2a30',
  industrial: '#212c39', school: '#1f2b37', hospital: '#1f2b37', aerodrome: '#202c39', pedestrian: '#202c38',
  highway: road.motorway, bridges_highway: road.motorway, tunnel_highway: road.main,
  major: road.main, link: road.main, bridges_major: road.main, bridges_link: road.main, tunnel_major: road.small, tunnel_link: road.small,
  minor_a: road.small, minor_b: road.small, minor_service: road.small, other: road.small,
  bridges_minor: road.small, bridges_other: road.small, tunnel_minor: road.small, tunnel_other: road.small,
  highway_casing_early: road.edge, highway_casing_late: road.edge, major_casing_early: road.edge, major_casing_late: road.edge,
  link_casing: road.edge, minor_casing: road.edge, minor_service_casing: road.edge,
  boundaries: '#6d8297',
  railway: '#2a3846',
  city_label: label.text, city_label_halo: label.halo,
  subplace_label: label.quiet, subplace_label_halo: label.halo,
  state_label: '#5c6f82', state_label_halo: label.halo,
  country_label: '#8296a9',
  ocean_label: '#5c7a96',
  roads_label_major: label.text, roads_label_major_halo: label.halo,
  roads_label_minor: label.quiet, roads_label_minor_halo: label.halo,
  landcover: {
    grassland: '#1c2a32', barren: land, urban_area: '#202c38', farmland: '#1d2933', glacier: '#273542', scrub: '#1c2a31', forest: '#1a2a2f',
  },
};
