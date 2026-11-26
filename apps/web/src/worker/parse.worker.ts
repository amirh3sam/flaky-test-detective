import * as Comlink from "comlink";
import {
  type AnalysisResult,
  type AnalyzeProgress,
  type AnalyzeRun,
  analyzeMerge,
  analyzeRuns,
  combineMerges,
  type MergeResult,
  MergeResultSchema,
} from "../lib/core";
import { prepareSources, type SourceInput } from "../lib/prepare-sources";
import { DEFAULT_PROJECT_ID } from "../lib/storage-plan";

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

/** Saved data comes from the user's disk, so it is checked before use. */
function checked(stored: MergeResult): MergeResult {
  const parsed = MergeResultSchema.safeParse(stored);
  if (!parsed.success) throw new Error("The saved data is damaged and could not be read");
  return parsed.data;
}

/** Only strings and zip bytes go in and plain data comes out: nothing here touches the network. */
const api = {
  analyze(
    input: { runs: AnalyzeRun[] },
    onProgress?: (progress: AnalyzeProgress) => void,
  ): AnalysisResult {
    try {
      return analyzeRuns(input, {
        projectId: DEFAULT_PROJECT_ID,
        ...(onProgress === undefined ? {} : { onProgress }),
      });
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
      const result = analyzeRuns(
        { runs },
        { projectId: DEFAULT_PROJECT_ID, ...(onProgress === undefined ? {} : { onProgress }) },
      );
      return { ...result, skipped: [...skipped, ...result.skipped], ignored };
    } finally {
      release(onProgress);
    }
  },
  /** Scores, clusters and durations of saved data. Throws if the saved data is not a valid merge. */
  analyzeSaved(stored: MergeResult): SourcesResult {
    return { ...analyzeMerge(checked(stored)), skipped: [], ignored: 0 };
  },
  /** Adds a new import to saved data and analyzes the union. `duplicateRuns` were saved already. */
  addToSaved(
    stored: MergeResult,
    added: MergeResult,
  ): { analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number } {
    const before = checked(stored);
    const combined = combineMerges(before, added);
    return {
      analysis: analyzeMerge(combined),
      duplicateRuns: added.runs.length - (combined.runs.length - before.runs.length),
    };
  },
  /** Lets tests prove the code really runs off the main thread. */
  scope(): "worker" | "main" {
    return typeof WorkerGlobalScope !== "undefined" ? "worker" : "main";
  },
};

export type ParseWorkerApi = typeof api;

Comlink.expose(api);
