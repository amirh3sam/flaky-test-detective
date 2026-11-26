"use client";

import { groupFilesIntoRuns } from "@ftd/core";
import { useEffect, useRef, useState } from "react";
import { type Analyzer, createAnalyzer } from "@/lib/analyzer";
import { readFiles } from "@/lib/read-files";

interface Summary {
  scope: string;
  runs: number;
  tests: number;
  flaky: number;
  skipped: string[];
}

export function WorkerProbe() {
  const analyzer = useRef<Analyzer | undefined>(undefined);
  const latest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary>();
  const [progress, setProgress] = useState<string[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const instance = createAnalyzer();
    analyzer.current = instance;
    return () => instance.dispose();
  }, []);

  async function onFiles(list: FileList | null) {
    const instance = analyzer.current;
    if (!instance || !list || list.length === 0) return;
    const job = ++latest.current;
    const current = () => job === latest.current;
    setBusy(true);
    setError(undefined);
    setSummary(undefined);
    setProgress([]);
    try {
      const { files, rejected } = await readFiles([...list]);
      const result = await instance.analyze({ runs: groupFilesIntoRuns(files) }, (p) => {
        if (current()) setProgress((all) => [...all, `${p.done}/${p.total}`]);
      });
      if (!current()) return;
      setSummary({
        scope: await instance.scope(),
        runs: result.merge.runs.length,
        tests: result.merge.tests.length,
        flaky: result.stats.filter((s) => s.verdict === "flaky-retry").length,
        skipped: [
          ...rejected.map((r) => `${r.file}: ${r.reason}`),
          ...result.skipped.map((s) => `${s.file}: ${s.reason}`),
        ],
      });
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <input
        type="file"
        multiple
        disabled={busy}
        aria-label="Report files"
        onChange={(e) => onFiles(e.target.files)}
      />
      {error && <p role="alert">{error}</p>}
      <p data-testid="progress" className="mt-2 text-sm">
        {progress.join(",")}
      </p>
      {summary && (
        <dl data-testid="summary" className="mt-4 text-sm">
          <dt>Scope</dt>
          <dd data-testid="scope">{summary.scope}</dd>
          <dt>Runs</dt>
          <dd data-testid="runs">{summary.runs}</dd>
          <dt>Tests</dt>
          <dd data-testid="tests">{summary.tests}</dd>
          <dt>Flaky (retry)</dt>
          <dd data-testid="flaky">{summary.flaky}</dd>
          <dt>Skipped</dt>
          <dd data-testid="skipped">{summary.skipped.join(" | ")}</dd>
        </dl>
      )}
    </div>
  );
}
