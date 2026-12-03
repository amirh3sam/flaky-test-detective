"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Analyzer, createAnalyzer } from "@/lib/analyzer";
import type { AnalysisResult, MergeResult } from "@/lib/core";
import { loadSavedRecords } from "@/lib/db";
import { commitText, dateRangeText, summarizeRuns } from "@/lib/flaky-table";
import { getSessionResult, getSessionSample, setSessionResult } from "@/lib/session-result";
import { StorageError, UNAVAILABLE_MESSAGE } from "@/lib/storage-plan";
import { parseFrom } from "@/lib/test-detail";
import { ClustersTab } from "./clusters-tab";
import { ExportPanel } from "./export-panel";
import { FlakyTab } from "./flaky-tab";
import { Progress } from "./progress";
import { RunsTab } from "./runs-tab";
import { SlowTab } from "./slow-tab";
import { type TabDef, Tabs } from "./tabs";
import { TestDetailView } from "./test-detail";
import { TrendsTab } from "./trends-tab";

const TABS: readonly TabDef[] = [
  { id: "flaky", label: "Flaky" },
  { id: "clusters", label: "Clusters" },
  { id: "slow", label: "Slow & variable" },
  { id: "trends", label: "Trends" },
  { id: "runs", label: "Runs" },
];

type State =
  | { kind: "loading"; label: string }
  | { kind: "ready"; result: AnalysisResult }
  | { kind: "empty" }
  | { kind: "unavailable" }
  | { kind: "error"; message: string };

const homeButton =
  "inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90";

/** `/project?tab=flaky|clusters|slow|trends|runs`, or `/project?test=<id>&from=<tab>` for one test. Reads the in-memory result of this visit, else saved data. */
export function ProjectView() {
  const [sample, setSample] = useState<string | undefined>(undefined);
  const [state, setState] = useState<State>({ kind: "loading", label: "Opening saved runs" });

  useEffect(() => {
    let analyzer: Analyzer | undefined;
    let stale = false;
    (async () => {
      const kept = getSessionResult();
      if (kept !== undefined) {
        setSample(getSessionSample());
        setState(kept.merge.runs.length > 0 ? { kind: "ready", result: kept } : { kind: "empty" });
        return;
      }
      try {
        const stored = await loadSavedRecords();
        if (stale) return;
        if (stored === undefined) {
          setState({ kind: "empty" });
          return;
        }
        setState({ kind: "loading", label: "Analyzing saved runs" });
        analyzer = createAnalyzer();
        const result = await analyzer.analyzeRecords(stored);
        if (!stale) setState({ kind: "ready", result });
      } catch (error) {
        if (stale) return;
        if (error instanceof StorageError && error.problem === "unavailable") {
          setState({ kind: "unavailable" });
        } else {
          setState({
            kind: "error",
            message: error instanceof Error ? error.message : "The saved data could not be read.",
          });
        }
      }
    })();
    return () => {
      stale = true;
      analyzer?.dispose();
    };
  }, []);

  return (
    <div className="mt-2 space-y-5">
      <p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-2"
        >
          Back to import
        </Link>
      </p>
      {state.kind === "loading" && (
        <div role="status" aria-label="Loading the report" data-testid="project-loading">
          <Progress label={state.label} />
        </div>
      )}
      {state.kind === "empty" && (
        <Notice title="Import reports first" testId="project-empty">
          There are no saved runs in this browser yet. Add JUnit XML reports from a few CI runs on
          the start page, then come back to the full report.
        </Notice>
      )}
      {state.kind === "unavailable" && (
        <Notice title="Saving is off in this browser" testId="project-unavailable">
          {UNAVAILABLE_MESSAGE} The full report can only show what was imported in this tab, so
          import the reports again on the start page and open the full report from there.
        </Notice>
      )}
      {state.kind === "error" && (
        <Notice title="The saved runs could not be opened" testId="project-error" danger>
          {state.message} You can delete the saved data on the start page and import again.
        </Notice>
      )}
      {state.kind === "ready" && (
        <Report
          result={state.result}
          sample={sample}
          onResult={(result) => {
            // Keep the edited analysis for the start page and a return visit in this tab.
            setSessionResult(result);
            setState({ kind: "ready", result });
          }}
        />
      )}
    </div>
  );
}

function Notice({
  title,
  children,
  testId,
  danger,
}: {
  title: string;
  children: ReactNode;
  testId: string;
  danger?: boolean;
}) {
  return (
    <section
      role={danger ? "alert" : undefined}
      className={`rounded-xl border p-5 ${danger ? "border-danger bg-danger-soft" : "border-line bg-surface"}`}
      data-testid={testId}
    >
      <h2 className={`text-lg font-semibold ${danger ? "text-danger" : ""}`}>{title}</h2>
      <p className="mt-1 max-w-prose break-words text-sm">{children}</p>
      <p className="mt-4">
        <Link href="/" className={homeButton}>
          Go to the start page
        </Link>
      </p>
    </section>
  );
}

function Report({
  result,
  onResult,
  sample,
}: {
  result: AnalysisResult;
  /** Label of the bundled sample on screen, if it is one. */
  sample?: string | undefined;
  onResult: (result: AnalysisResult) => void;
}) {
  const params = useSearchParams();
  // One worker for edits, started on first use and stopped when the report closes.
  const analyzer = useRef<Analyzer | undefined>(undefined);
  useEffect(
    () => () => {
      analyzer.current?.dispose();
      analyzer.current = undefined;
    },
    [],
  );
  const reanalyze = (merge: MergeResult) => {
    analyzer.current ??= createAnalyzer();
    return analyzer.current.analyzeSaved(merge);
  };
  // The charts are worked out on first use, then stay mounted so their open tables survive a tab switch.
  const trendsOpened = useRef(false);
  const requested = params.get("tab");
  const active = TABS.find((tab) => tab.id === requested)?.id ?? "flaky";
  if (active === "trends") trendsOpened.current = true;
  const summary = summarizeRuns(result.merge.runs);
  const testId = params.get("test");
  const from = parseFrom(params.get("from"));

  // Remember which test link was used (and where the page was scrolled) ...
  const cameFrom = useRef<{ testId: string; scrollY: number } | undefined>(undefined);
  const remember = (event: MouseEvent<HTMLDivElement>) => {
    const target =
      event.target instanceof Element ? event.target.closest("a[data-test-link]") : null;
    const id = target?.getAttribute("data-test-link");
    if (id) cameFrom.current = { testId: id, scrollY: window.scrollY };
  };
  // ... so Back lands on that same link, at that scroll position (else on the tab button).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && testId === null) {
      const from = cameFrom.current;
      const link = [...document.querySelectorAll("a[data-test-link]")].find(
        (a) => a.getAttribute("data-test-link") === from?.testId && a.getClientRects().length > 0,
      );
      const target = (link as HTMLElement | undefined) ?? document.getElementById(`tab-${active}`);
      target?.focus({ preventScroll: true });
      if (from !== undefined) {
        const y = from.scrollY;
        window.scrollTo(0, y);
        // Next may restore its own scroll after this commit; set ours once more.
        requestAnimationFrame(() => window.scrollTo(0, y));
      }
    }
    wasOpen.current = testId !== null;
  }, [testId, active]);

  // Plain history.replaceState: Next keeps useSearchParams in sync and no request is made.
  const select = (id: string) => {
    window.history.replaceState(null, "", id === "flaky" ? "/project" : `/project?tab=${id}`);
  };

  return (
    <div className="space-y-5">
      {sample !== undefined && (
        <p
          className="rounded-lg border border-line-strong bg-sunken px-4 py-3 text-sm font-medium"
          data-testid="sample-notice"
        >
          {sample}. Sample data is not saved; reloading this page clears it.
        </p>
      )}
      <p className="text-sm text-muted" data-testid="run-line">
        {summary.runs.toLocaleString("en-US")} {summary.runs === 1 ? "run" : "runs"} ·{" "}
        {dateRangeText(summary)} · {commitText(summary)}
        {summary.withCommit === 0 &&
          " (flips are shown as “flipped across runs”, never “same commit”)"}
      </p>
      {testId !== null && (
        <TestDetailView
          result={result}
          testId={testId}
          from={from}
          cluster={params.get("cluster")}
        />
      )}
      {/* Stays mounted (hidden) while a test is open, so the tab's filters are still there on Back. */}
      <div hidden={testId !== null} onClickCapture={remember} className="space-y-5">
        <ExportPanel result={result} sample={sample !== undefined} />
        <Tabs tabs={TABS} active={active} onChange={select} label="Report sections">
          {/* Stays mounted while hidden, so its search, filters and page survive a tab switch. */}
          <div hidden={active !== "flaky"}>
            <h2 className="sr-only">Flaky tests</h2>
            <FlakyTab result={result} focusQuery={params.get("q")} />
          </div>
          <div hidden={active !== "clusters"}>
            <h2 className="sr-only">Failure clusters</h2>
            <ClustersTab result={result} focusSignature={params.get("cluster")} />
          </div>
          <div hidden={active !== "slow"}>
            <h2 className="sr-only">Slow and variable tests</h2>
            <SlowTab result={result} />
          </div>
          {trendsOpened.current && (
            <div hidden={active !== "trends"}>
              <h2 className="sr-only">Trends over time</h2>
              <TrendsTab result={result} />
            </div>
          )}
          {active === "runs" && (
            <>
              <h2 className="sr-only">Runs</h2>
              <RunsTab
                result={result}
                analyze={reanalyze}
                onResult={onResult}
                sample={sample !== undefined}
              />
            </>
          )}
        </Tabs>
      </div>
    </div>
  );
}
