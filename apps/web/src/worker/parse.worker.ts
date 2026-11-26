import { type AnalysisResult, type AnalyzeProgress, type AnalyzeRun, analyzeRuns } from "@ftd/core";
import * as Comlink from "comlink";

// Not in the DOM lib; only defined inside a worker.
declare const WorkerGlobalScope: unknown;

/** Only strings go in and plain data comes out: nothing here touches the network. */
const api = {
  analyze(
    input: { runs: AnalyzeRun[] },
    onProgress?: (progress: AnalyzeProgress) => void,
  ): AnalysisResult {
    try {
      return analyzeRuns(input, onProgress === undefined ? {} : { onProgress });
    } finally {
      // Why the cast: on this side the callback is a Comlink remote proxy at runtime, which the
      // declared function type hides. Releasing it closes its message port.
      (onProgress as unknown as Partial<Comlink.Remote<() => void>> | undefined)?.[
        Comlink.releaseProxy
      ]?.();
    }
  },
  /** Lets tests prove the code really runs off the main thread. */
  scope(): "worker" | "main" {
    return typeof WorkerGlobalScope !== "undefined" ? "worker" : "main";
  },
};

export type ParseWorkerApi = typeof api;

Comlink.expose(api);
