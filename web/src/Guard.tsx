import { Component, type ReactNode } from 'react';

interface Props {
  /** The address while the part is shown, or null while it rests. At a new address, or when it is shown again, it gets another chance. */
  at: string | null;
  /** What stands there instead of the part. It is only shown while the part would be. */
  instead: ReactNode;
  children: ReactNode;
}
interface State { isBroken: boolean; at: string | null }

/** Keeps a mistake in one part of the page from taking everything else away. React can only do that with a class. */
export class Guard extends Component<Props, State> {
  override state: State = { isBroken: false, at: this.props.at };

  static getDerivedStateFromError(): Partial<State> {
    return { isBroken: true };
  }

  static getDerivedStateFromProps({ at }: Props, state: State): State | null {
    return at === state.at ? null : { isBroken: at === null && state.isBroken, at };
  }

  override render(): ReactNode {
    if (!this.state.isBroken) return this.props.children;
    return this.props.at === null ? null : this.props.instead;
  }
}

/** Something did not work. Nothing here may need a file that is not there yet, because that can be the reason. */
export function Broken({ text, onClose }: { text: string; onClose?: () => void }) {
  return (
    <div className="startup" role="alert">
      <p>{text}</p>
      <div className="broken-buttons">
        <button type="button" className="action" onClick={() => location.reload()}>Load the page again</button>
        {onClose && <button type="button" className="plain" onClick={onClose}>Close</button>}
      </div>
    </div>
  );
}

/** A panel that could not be shown. The bar and all other panels still work. */
export function BrokenPanel({ id, name }: { id: string; name: string }) {
  const text = id === 'map' ? 'The map could not be shown. It needs WebGL 2, which not every device and browser has.' : `Something went wrong in “${name}”.`;
  return <section className="panel" data-panel={id} aria-label={name} tabIndex={-1}><Broken text={`${text} The rest of the game still works.`} /></section>;
}
