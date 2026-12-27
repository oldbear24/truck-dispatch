// What players read after an action, so that the admin knows it before. The
// texts are the ones of server/internal/admin/players.go and account/manage.go.

const because = (reason: string) => (reason.trim() ? ` Reason: ${reason.trim()}` : '');

export const lockedText = (reason: string) => `This account is locked: ${reason.trim() ? `${reason.trim().replace(/\.+$/, '')}.` : '…'}`;

export const renamedText = (before: string, after: string, reason: string) =>
  `An admin has renamed your company from ${before} to ${after.trim() || '…'}.${because(reason)}`;

/** The cities and the place are names. */
export function movedText({ number, trip, hasNext }: { number: number; trip: { to: string } | null; hasNext: boolean }, city: string, place: string, reason: string): string {
  return [
    `An admin has moved your truck ${number} to ${city}, ${place}.`,
    trip && `Its trip to ${trip.to} is over. You neither get nor pay anything for it.`,
    hasNext && 'Its next load is cancelled.',
  ].filter(Boolean).join(' ') + because(reason);
}
