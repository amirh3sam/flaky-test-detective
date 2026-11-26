import { type AnalysisResult, type AnalyzeProgress, type AnalyzeRun, analyzeRuns } from "@ftd/core";
import * as Comlink from "comlink";
import { prepareSources, type SourceInput } from "../lib/prepare-sources";

// Not in the DOM lib; only defined inside a worker.
declare const WorkerGlobalScope: unknown;

export interface SourcesResult extends AnalysisResult {
  /** Files inside zips that were not `.xml` and were left out silently. */
  ignored: number;
}

/** Why the cast: on this side the callback is a Comlink remote proxy at runtime, which the declared function type hides. Releasing it closes its message port. */
const release = (onProgress: ((progress: AnalyzeProgress) => void) | undefined) =>
  (onProgress as unknown as Partial<Comlink.Remote<() => void>> | undefined)?.[
    Comlink.releaseProxy
  ]?.();

/** Only strings and zip bytes go in and plain data comes out: nothing here touches the network. */
const api = {
  analyze(
    input: { runs: AnalyzeRun[] },
    onProgress?: (progress: AnalyzeProgress) => void,
  ): AnalysisResult {
    try {
      return analyzeRuns(input, onProgress === undefined ? {} : { onProgress });
    } finally {
      release(onProgress);
    }
  },
  /** Unzips, groups files into runs and analyzes, all off the main thread. */
  analyzeSources(
    input: SourceInput,
    onProgress?: (progress: AnalyzeProgress) => void,
  ): SourcesResult {
    try {
      const { runs, skipped, ignored } = prepareSources(input);
      const result = analyzeRuns({ runs }, onProgress === undefined ? {} : { onProgress });
      return { ...result, skipped: [...skipped, ...result.skipped], ignored };
    } finally {
      release(onProgress);
    }
  },
  /** Lets tests prove the code really runs off the main thread. */
  scope(): "worker" | "main" {
    return typeof WorkerGlobalScope !== "undefined" ? "worker" : "main";
  },
};

export type ParseWorkerApi = typeof api;

Comlink.expose(api);
