import { VERDICT_LABELS, type Verdict } from "@/lib/core";

const STYLE: Record<Verdict, string> = {
  "flaky-same-commit": "bg-warn-soft text-warn",
  "flaky-retry": "bg-warn-soft text-warn",
  flipped: "bg-accent-soft text-accent",
  "consistently-failing": "bg-danger-soft text-danger",
  stable: "bg-sunken text-ok",
  insufficient: "bg-sunken text-muted",
};

/** One shape per verdict, so colour is never the only signal. */
function Shape({ verdict }: { verdict: Verdict }) {
  switch (verdict) {
    case "flaky-same-commit":
      // Warning triangle: the strongest flaky signal.
      return (
        <>
          <path d="M8 2 1.5 14h13L8 2Z" />
          <path d="M8 6.5v3.2m0 2v.01" />
        </>
      );
    case "flaky-retry":
      // Circular arrow: passed on a retry.
      return (
        <>
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
          <path d="M13.5 2.5v3h-3" />
        </>
      );
    case "flipped":
      // Two opposite arrows: pass and fail swapping.
      return <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3" />;
    case "consistently-failing":
      return (
        <>
          <circle cx="8" cy="8" r="6.2" />
          <path d="m5.7 5.7 4.6 4.6m0-4.6-4.6 4.6" />
        </>
      );
    case "stable":
      return (
        <>
          <circle cx="8" cy="8" r="6.2" />
          <path d="m5 8.3 2.2 2.1L11 6" />
        </>
      );
    case "insufficient":
      return (
        <>
          <circle cx="8" cy="8" r="6.2" strokeDasharray="2 2.2" />
          <path d="M5.5 8h5" />
        </>
      );
  }
}

export function VerdictIcon({ verdict }: { verdict: Verdict }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="h-4 w-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Shape verdict={verdict} />
    </svg>
  );
}

/** Icon plus the exact `VERDICT_LABELS` text. */
export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ring-current/30 ${STYLE[verdict]}`}
      data-verdict={verdict}
    >
      <VerdictIcon verdict={verdict} />
      {VERDICT_LABELS[verdict]}
    </span>
  );
}
