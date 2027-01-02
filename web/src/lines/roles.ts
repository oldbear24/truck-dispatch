/** What people do on trains, planes and boats, in the order in which they stand in a list. */
export const roles = ['engineDriver', 'captain', 'firstOfficer', 'skipper', 'deckhand'] as const;
export type Role = (typeof roles)[number];
