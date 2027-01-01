import { paints } from './colours';

/** One colour of something: the usual one, the paints of the shop, or any other. */
export function ColourChoice({ id, legend, usual, colour, onPaint }: { id: string; legend: string; usual: string; colour: string; /** It moves while the player is still looking for one. */ onPaint: (colour: string, isMoving: boolean) => void }) {
  const list = [{ name: 'As delivered', colour: usual }, ...paints.filter((p) => p.colour !== usual)];
  const isOwn = !list.some((p) => p.colour === colour);
  return (
    <fieldset className="colours">
      <legend>{legend}</legend>
      {list.map((p) => (
        <label key={p.colour} title={p.name} style={{ background: p.colour }}>
          <input type="radio" name={`colour-${id}`} className="sr-only" checked={colour === p.colour} onChange={() => onPaint(p.colour, false)} />
          <span className="sr-only">{p.name}</span>
        </label>
      ))}
      <label className={isOwn ? 'own-colour is-own' : 'own-colour'} title="Any colour" style={isOwn ? { background: colour } : undefined}>
        <span className="sr-only">Any colour</span>
        <input type="color" value={colour} onChange={(e) => onPaint(e.target.value.toLowerCase(), true)} />
      </label>
    </fieldset>
  );
}
