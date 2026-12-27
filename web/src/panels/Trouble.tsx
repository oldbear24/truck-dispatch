/** Something could not be loaded. The last answer may still be on the screen. */
export function Trouble({ what, isOld, error, onRetry }: { what: string; isOld: boolean; error: Error; onRetry: () => void }) {
  return (
    <div className="notice" role="alert">
      <p>{what} {isOld ? 'may be out of date.' : 'could not be loaded.'} {error.message}</p>
      <button type="button" className="quiet" onClick={onRetry}>Try again</button>
    </div>
  );
}
