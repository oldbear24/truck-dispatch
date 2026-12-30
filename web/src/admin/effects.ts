// What players read after an action, so that the admin knows it before. The
// texts are the ones of server/internal/admin/players.go and account/manage.go.

const because = (reason: string) => (reason.trim() ? ` Reason: ${reason.trim()}` : '');

export const lockedText = (reason: string) => `This account is locked: ${reason.trim() ? `${reason.trim().replace(/\.+$/, '')}.` : '…'}`;

export const renamedText = (before: string, after: string, reason: string) =>
  `An admin has renamed your company from ${before} to ${after.trim() || '…'}.${because(reason)}`;

/** The same as in vehicles.go. The new name is only known to the server. */
export function resetText(name: string, what: { name: boolean; sign: boolean; look: boolean }, reason: string): string {
  const text = what.name ? `An admin has given ${name} the name …${what.look || what.sign ? ', and changed how it looks' : ''}.`
    : what.look ? `An admin has put the look of ${name} back to standard.` : `An admin has removed the sign of ${name}.`;
  return text + because(reason);
}

export const plateTakenText = (text: string, reason: string): string => `An admin has taken back the number plate ${text}. The vehicle has the usual one … again.${because(reason)}`;

/** The cities and the place are names. */
export function movedText({ name, trip, hasNext }: { name: string; trip: { to: string } | null; hasNext: boolean }, city: string, place: string, reason: string): string {
  return [
    `An admin has moved ${name} to ${city}, ${place}.`,
    trip && `Its trip to ${trip.to} is over. You neither get nor pay anything for it.`,
    hasNext && 'Its next load is cancelled.',
  ].filter(Boolean).join(' ') + because(reason);
}
