/** A moment in the local time of the player, as the field of the browser wants it. */
export function toField(t: number): string {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** A rest ends in the next two days. */
const longest = 48 * 3_600_000;

/** Day and time of the end of a rest. While somebody types, the field can be empty, and then nothing changes. */
export const WhenField = ({ label, value, onChange }: { label: string; value: number; onChange: (t: number) => void }) => (
  <label className="when-field">{label}{' '}
    <input type="datetime-local" value={toField(value)} min={toField(Date.now())} max={toField(Date.now() + longest)} step={300} required
      onChange={(e) => { const t = new Date(e.target.value).getTime(); if (!Number.isNaN(t)) onChange(t); }} />
  </label>
);
