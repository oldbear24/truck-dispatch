/** What people do on trains, planes, boats and ships, in the order in which they stand in a list. */
export const roles = ['engineDriver', 'captain', 'firstOfficer', 'skipper', 'deckhand', 'master', 'mate', 'shipEngineer', 'sailor'] as const;
export type Role = (typeof roles)[number];
