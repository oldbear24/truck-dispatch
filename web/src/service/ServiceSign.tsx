/** A service truck from the side: a flat bed with a crane, and an orange light on the cab. It has no number, because it is no vehicle of the fleet. */
export function ServiceSign({ isForeign = false }: { isForeign?: boolean }) {
  const body = 'M4 13.5h17V7.5a2 2 0 0 1 2-2h5.6a2.5 2.5 0 0 1 2 1.1l4.1 5.9a2 2 0 0 1 .3 1.1V21a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.5a2 2 0 0 1 2-2z';
  const crane = 'M18 13.5 7 3.5v5';
  return (
    <svg className={`service-sign${isForeign ? ' is-foreign' : ''}`} viewBox="0 0 37 28" aria-hidden="true">
      <path className="edge" d={crane} /><path className="edge" d={body} />
      {[9, 28].map((x) => <circle key={x} className="edge" cx={x} cy="23" r="3" />)}
      <rect className="lamp-edge" x="22.5" y="1.5" width="5.5" height="4" rx="1.25" />
      <path className="crane" d={crane} />
      <path className="body" d={body} />
      <path className="stripe" d="M2.5 17.75h32" />
      <path className="window" d="M26.5 9h2.4l2.7 4h-5.1z" />
      <rect className="lamp" x="22.5" y="1.5" width="5.5" height="4" rx="1.25" />
      {[9, 28].map((x) => <circle key={x} className="wheel" cx={x} cy="23" r="3" />)}
    </svg>
  );
}
