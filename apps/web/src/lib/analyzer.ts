import * as Comlink from "comlink";
import type { ParseWorkerApi, SourcesResult } from "../worker/parse.worker";
import type { AnalysisResult, AnalyzeProgress, AnalyzeRun, MergeResult } from "./core";
import type { SourceInput } from "./prepare-sources";
import type { SavedRecords } from "./storage-plan";

export interface Analyzer {
  /** Rejects with a plain Error if the worker fails to load, crashes or is disposed meanwhile. */
  analyze(
    input: { runs: AnalyzeRun[] },
    onProgress?: (progress: AnalyzeProgress) => void,
  ): Promise<AnalysisResult>;
  /** Unzips, groups into runs and analyzes in the worker. Zip buffers are transferred, not copied (so they are empty afterwards). */
  analyzeSources(
    input: SourceInput,
    onProgress?: (progress: AnalyzeProgress) => void,
  ): Promise<SourcesResult>;
  /** Recomputes scores, clusters and durations of saved data in the worker. */
  analyzeSaved(stored: MergeResult): Promise<SourcesResult>;
  /** Like `analyzeSaved`, from the records as stored: validating and ordering them happens in the worker. */
  analyzeRecords(records: SavedRecords): Promise<SourcesResult>;
  /** Like `addToSaved`, from the records as stored. */
  addToRecords(
    records: SavedRecords,
    added: MergeResult,
  ): Promise<{ analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number }>;
  /** Adds an import to saved data and analyzes the union; `duplicateRuns` were already saved. */
  addToSaved(
    stored: MergeResult,
    added: MergeResult,
  ): Promise<{ analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number }>;
  scope(): Promise<"worker" | "main">;
  /** Stops the worker and rejects calls still running; a later call starts a fresh worker. */
  dispose(): void;
}

/** Browser only. The worker starts on first use, so importing this module is free. */
export function createAnalyzer(): Analyzer {
  let worker: Worker | undefined;
  let remote: Comlink.Remote<ParseWorkerApi> | undefined;
  const inFlight = new Set<(error: Error) => void>();

  const stop = (reason: string) => {
    const error = new Error(reason);
    const rejects = [...inFlight];
    inFlight.clear();
    remote?.[Comlink.releaseProxy]();
    worker?.terminate();
    worker = undefined;
    remote = undefined;
    for (const reject of rejects) reject(error);
  };

  const start = (): Comlink.Remote<ParseWorkerApi> => {
    if (remote === undefined) {
      const created = new Worker(new URL("../worker/parse.worker.ts", import.meta.url), {
        type: "module",
      });
      created.addEventListener("error", (event) => {
        if (worker === created)
          stop(`The analysis worker failed: ${event.message || "load error"}`);
      });
      created.addEventListener("messageerror", () => {
        if (worker === created) stop("The analysis worker sent data that could not be read");
      });
      worker = created;
      remote = Comlink.wrap<ParseWorkerApi>(created);
    }
    return remote;
  };

  const guarded = <T>(call: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      inFlight.add(reject);
      call()
        .then(resolve, reject)
        .finally(() => inFlight.delete(reject));
    });

  return {
    // The callback proxy is released by the worker once the call ends (see parse.worker.ts).
    analyze: (input, onProgress) =>
      guarded(() => start().analyze(input, onProgress && Comlink.proxy(onProgress))),
    analyzeSources: (input, onProgress) =>
      guarded(() =>
        start().analyzeSources(
          Comlink.transfer(
            input,
            input.zips.map((zip) => zip.data),
          ),
          onProgress && Comlink.proxy(onProgress),
        ),
      ),
    analyzeSaved: (stored) => guarded(() => start().analyzeSaved(stored)),
    analyzeRecords: (records) => guarded(() => start().analyzeRecords(records)),
    addToRecords: (records, added) => guarded(() => start().addToRecords(records, added)),
    addToSaved: (stored, added) => guarded(() => start().addToSaved(stored, added)),
    scope: () => guarded(() => start().scope()),
    dispose: () => stop("The analysis was cancelled"),
  };
}
