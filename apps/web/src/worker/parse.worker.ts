import * as Comlink from "comlink";
import { readBundleFiles } from "../lib/bundle-import";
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
import { routeJsonFiles } from "../lib/json-routing";
import { prepareSources, type SourceInput } from "../lib/prepare-sources";
import { overlapNote, readProjectFiles, splitProjectFiles } from "../lib/project-file";
import {
  createResultHolder,
  createUploadReceiver,
  type Held,
  joinResults,
} from "../lib/result-slices";
import { DEFAULT_PROJECT_ID, mergeFromRecords, type SavedRecords } from "../lib/storage-plan";

// Not in the DOM lib; only defined inside a worker.
declare const WorkerGlobalScope: unknown;

export interface SourcesResult extends AnalysisResult {
  /** Files inside zips or folders that are not reports (not `.xml`, not ours `.json`) and were left out silently. */
  ignored: number;
  /** Things to tell the user, such as project-file runs that were already in the drop. */
  notes?: string[];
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

function combined(
  before: MergeResult,
  added: MergeResult,
): { analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number } {
  const union = combineMerges(before, added);
  return {
    analysis: analyzeMerge(union),
    duplicateRuns: added.runs.length - (union.runs.length - before.runs.length),
  };
}

const holder = createResultHolder();
const uploads = createUploadReceiver();

/** Records with the uploaded results (already claimed) added behind the ones sent inline. */
const withResults = (records: SavedRecords, uploaded: SavedRecords["results"]): SavedRecords => ({
  ...records,
  results: joinResults(records.results, uploaded),
});

/** Sends the (large) list of results in slices, see `result-slices.ts`. */
const heldSources = (result: SourcesResult): Held<SourcesResult> =>
  holder.hold(result, result.merge.results, (r) => ({ ...r, merge: { ...r.merge, results: [] } }));

type Added = { analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number };
const heldAdded = (added: Added): Held<Added> =>
  holder.hold(added, added.analysis.merge.results, (a) => ({
    ...a,
    analysis: { ...a.analysis, merge: { ...a.analysis.merge, results: [] } },
  }));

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
  ): Held<SourcesResult> {
    try {
      const { projectFiles: jsonFiles, others } = splitProjectFiles(input.files);
      const routed = routeJsonFiles(jsonFiles);
      const { bundleFiles, projectFiles } = routed;
      // Bundles and project files share the import budget with the zips. Playwright and Cucumber reports are
      // read like XML reports (grouped into runs by folder), so they are counted there.
      const jsonChars = [...bundleFiles, ...projectFiles].reduce(
        (sum, file) => sum + file.text.length,
        0,
      );
      const prepared = prepareSources(
        { ...input, files: [...others, ...routed.playwrightFiles, ...routed.cucumberFiles] },
        jsonChars,
      );
      const bundles = readBundleFiles(bundleFiles);
      const { skipped } = prepared;
      const ignored = prepared.ignored + routed.ignored;
      const runs = [...prepared.runs, ...bundles.runs];
      const hints = { ...input.hints, ...bundles.hints };
      const result = analyzeRuns(
        { runs },
        {
          projectId: DEFAULT_PROJECT_ID,
          hints,
          ...(onProgress === undefined ? {} : { onProgress }),
        },
      );
      const projects = readProjectFiles(projectFiles, new Set(result.merge.runs.map((r) => r.id)));
      const withProjects =
        projects.merge.runs.length === 0
          ? result
          : { ...result, ...analyzeMerge(combineMerges(result.merge, projects.merge)) };
      return heldSources({
        ...withProjects,
        skipped: [...skipped, ...bundles.skipped, ...result.skipped, ...projects.skipped],
        ignored,
        notes: projects.overlapRuns > 0 ? [overlapNote(projects.overlapRuns)] : [],
      });
    } finally {
      release(onProgress);
    }
  },
  /** Scores, clusters and durations of saved data. Throws if the saved data is not a valid merge. */
  analyzeSaved(stored: MergeResult): SourcesResult {
    return { ...analyzeMerge(checked(stored)), skipped: [], ignored: 0 };
  },
  /** Same as `analyzeSaved`, from the records as stored: checking and ordering them happens here, off the main thread. */
  analyzeRecords(records: SavedRecords, resultsId?: string): Held<SourcesResult> {
    return heldSources({
      ...analyzeMerge(
        mergeFromRecords(
          withResults(records, uploads.claim<SavedRecords["results"][number]>(resultsId)),
        ),
      ),
      skipped: [],
      ignored: 0,
    });
  },
  /** Same as `addToSaved`, from the records as stored. */
  addToRecords(
    records: SavedRecords,
    added: MergeResult,
    uploaded: { records?: string; added?: string } = {},
  ): Held<Added> {
    // Both claims come first, before anything that can throw: a claim frees the upload, so a failure after
    // it leaves nothing behind (and the page discards what was never claimed).
    const savedUploaded = uploads.claim<SavedRecords["results"][number]>(uploaded.records);
    const addedUploaded = uploads.claim<MergeResult["results"][number]>(uploaded.added);
    return heldAdded(
      combined(mergeFromRecords(withResults(records, savedUploaded)), {
        ...added,
        results: joinResults(added.results, addedUploaded),
      }),
    );
  },
  /** The next slice of results held back from an answer (see `result-slices.ts`). */
  takeResults: holder.take,
  /** One slice of a list the page is sending (see `result-slices.ts`). */
  putResults(id: string, slice: unknown[]): void {
    uploads.put(id, slice);
  },
  /** Frees slices that no call will claim. */
  discardUpload(id: string): void {
    uploads.discard(id);
  },
  /** Adds a new import to saved data and analyzes the union. `duplicateRuns` were saved already. */
  addToSaved(
    stored: MergeResult,
    added: MergeResult,
  ): { analysis: Omit<AnalysisResult, "skipped">; duplicateRuns: number } {
    return combined(checked(stored), added);
  },
  /** Lets tests prove the code really runs off the main thread. */
  scope(): "worker" | "main" {
    return typeof WorkerGlobalScope !== "undefined" ? "worker" : "main";
  },
};

export type ParseWorkerApi = typeof api;

Comlink.expose(api);
