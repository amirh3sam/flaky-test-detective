import { type AnalysisResult, VERDICT_LABELS, type Verdict } from "@/lib/core";
import { TOP, topFlaky } from "@/lib/top-flaky";

/** Shape plus text, never colour alone. */
function VerdictIcon({ verdict }: { verdict: Verdict }) {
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
      {verdict === "flipped" ? (
        <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3" />
      ) : (
        <>
          <path d="M8 2 1.5 14h13L8 2Z" />
          <path d="M8 6.5v3.2m0 2v.01" />
        </>
      )}
    </svg>
  );
}

function Stat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums" data-testid={testId}>
        {value.toLocaleString("en-US")}
      </dd>
    </div>
  );
}

export function Summary({ result }: { result: AnalysisResult }) {
  const runs = result.merge.runs.length;
  const tests = result.merge.tests.length;
  const { total, top } = topFlaky(result);

  if (runs === 0) {
    return (
      <section aria-labelledby="summary-heading" data-testid="summary">
        <h2 id="summary-heading" className="text-base font-semibold">
          No reports could be read
        </h2>
        <p className="mt-1 text-sm text-muted">
          Nothing usable was found. The list below gives the reason for each file.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="summary-heading" data-testid="summary">
      <h2 id="summary-heading" className="text-base font-semibold">
        Summary
      </h2>
      <dl className="mt-2 grid grid-cols-3 gap-3">
        <Stat label="Runs" value={runs} testId="runs" />
        <Stat label="Tests" value={tests} testId="tests" />
        <Stat label="Flaky" value={total} testId="flaky" />
      </dl>
      {runs < 2 && (
        <p className="mt-3 text-sm text-muted">
          Only one run so far. Flakiness shows when the same test is seen in several runs.
        </p>
      )}
      <h3 className="mt-6 text-sm font-semibold">
        {total === 0 ? "Flaky tests" : `Top ${Math.min(TOP, total)} flaky tests`}
      </h3>
      {top.length === 0 ? (
        <p className="mt-2 flex items-center gap-2 text-sm text-muted">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="h-4 w-4 text-ok"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m3 8.5 3.2 3L13 4.5" />
          </svg>
          No flaky tests found in these runs.
        </p>
      ) : (
        <ol
          className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface"
          data-testid="top-flaky"
        >
          {top.map((item) => (
            <li
              key={item.testId}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <span className="block break-words font-mono text-sm font-medium">{item.name}</span>
                {item.suite !== "" && (
                  <span className="block break-all font-mono text-xs text-muted">{item.suite}</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3 text-sm">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-xs font-medium text-warn">
                  <VerdictIcon verdict={item.verdict} />
                  {VERDICT_LABELS[item.verdict]}
                </span>
                <span className="font-mono tabular-nums">
                  <span className="sr-only">Score </span>
                  {item.score}
                  <span className="text-muted">/100</span>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
