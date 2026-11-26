export interface ProgressState {
  label: string;
  /** Unknown total shows a moving bar instead of a fill. */
  done?: number;
  total?: number;
}

export function Progress({ label, done, total }: ProgressState) {
  const known = total !== undefined && total > 0 && done !== undefined;
  const percent = known ? Math.round((done / total) * 100) : 0;
  return (
    <div className="rounded-xl border border-line bg-surface p-4" data-testid="progress">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-medium">{label}</span>
        {known && (
          <span className="font-mono text-muted tabular-nums" data-testid="progress-count">
            {done.toLocaleString("en-US")}/{total.toLocaleString("en-US")}
          </span>
        )}
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={known ? total : undefined}
        aria-valuenow={known ? done : undefined}
        aria-valuetext={known ? `${done} of ${total} files` : "Working"}
        className="relative mt-3 h-2.5 overflow-hidden rounded-full bg-sunken"
      >
        {known ? (
          <div
            className="h-full rounded-full bg-accent motion-safe:transition-[width]"
            style={{ width: `${percent}%` }}
          />
        ) : (
          <div className="ftd-indeterminate absolute inset-y-0 w-2/5 rounded-full bg-accent" />
        )}
      </div>
    </div>
  );
}
