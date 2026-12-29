import type { DriverMessage, Segment } from '../api';

/** A trip of the own company. While it runs, it has no end yet. */
interface Own { truckId: number; departedAt: number; arrivedAt?: number }

/**
 * The plan of a trip does not tell why the truck takes another road. If the driver has asked because of a police check, and the
 * player has sent him around it, that is the reason. With another trouble on the same trip nobody knows which road is for what.
 */
export function withChecks(segments: Segment[], { truckId, departedAt, arrivedAt = Infinity }: Own, messages: readonly DriverMessage[] | null): Segment[] {
  const isAround = (s: Segment) => s.kind === 'drive' && s.detour != null && !s.stop && !s.cause;
  if (!messages || !segments.some(isAround)) return segments;
  const kinds = messages.filter((m) => m.truckId === truckId && m.answer === 'around' && m.at >= departedAt && m.at <= arrivedAt).map((m) => m.kind);
  return kinds.length > 0 && kinds.every((k) => k === 'radio') ? segments.map((s) => (isAround(s) ? { ...s, cause: 'weight_check' } : s)) : segments;
}
