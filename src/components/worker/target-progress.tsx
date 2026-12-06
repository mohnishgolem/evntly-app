// Progress toward an outreach worker's target: vendors who SUBMITTED a
// listing through their link. Shown on /worker and in Admin → Workers.
export function TargetProgress({ submitted, target, label }: { submitted: number; target: number; label: string }) {
  const pct = Math.min(100, Math.round((submitted / target) * 100));
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {submitted} of {target} · {pct}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={Math.min(submitted, target)}
        className="h-2.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
