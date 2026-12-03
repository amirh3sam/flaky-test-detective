import * as Comlink from "comlink";
import type { ParseWorkerApi, SourcesResult } from "../worker/parse.worker";
import type { AnalysisResult, AnalyzeProgress, AnalyzeRun, MergeResult } from "./core";
import type { SourceInput } from "./prepare-sources";
import { collectResults, type Held, randomId, uploadSlices } from "./result-slices";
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

const withResults = <T extends { merge: MergeResult }>(
  value: T,
  results: MergeResult["results"],
): T => ({ ...value, merge: { ...value.merge, results } });

/** Browser only. The worker starts on first use, so importing this module is free. */
export function createAnalyzer(): Analyzer {
  let worker: Worker | undefined;
  let remote: Comlink.Remote<ParseWorkerApi> | undefined;
  const inFlight = new Set<(error: Error) => void>();
  /** Bumped by every stop: a slice loop of an earlier worker sees it and quits. */
  let generation = 0;

  const stop = (reason: string) => {
    generation += 1;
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

  /**
   * Puts the results held back by the worker (sent in slices) into the answer. Uses the worker the call
   * began with, never `start()`: after a dispose or crash it must not spawn a worker or read a newer job's results.
   */
  const withAllResults = async <T>(
    call: Comlink.Remote<ParseWorkerApi>,
    startedIn: number,
    answer: Held<T>,
    set: (value: T, results: MergeResult["results"]) => T,
  ): Promise<T> => {
    const results = await collectResults(
      answer.held,
      (id, index) => call.takeResults(id, index),
      () => generation !== startedIn,
    );
    return set(answer.value, results);
  };

  /**
   * Sends `items` to the worker the call began with, in slices; the id goes into `sent` first, so a failure
   * halfway can still be cleaned up. Quits when the worker was stopped meanwhile (the call is rejected by
   * `stop`, this only makes sure nothing more is sent and no worker is started).
   */
  const upload = async (
    call: Comlink.Remote<ParseWorkerApi>,
    startedIn: number,
    items: readonly unknown[],
    sent: string[],
  ): Promise<string | undefined> => {
    const id = randomId();
    sent.push(id);
    const result = await uploadSlices(
      items,
      (uploadId, slice) => call.putResults(uploadId, slice),
      () => generation !== startedIn,
      id,
    );
    if (result === "stale") throw new Error("The analysis was cancelled");
    return result;
  };

  /** A call failed without the worker stopping: the worker would keep the slices for good, so free them. */
  const discardAll = (call: Comlink.Remote<ParseWorkerApi>, startedIn: number, sent: string[]) => {
    if (generation !== startedIn) return;
    for (const id of sent) {
      try {
        call.discardUpload(id).catch(() => {});
      } catch {
        // The worker is going away; so are its slices.
      }
    }
  };

  return {
    // The callback proxy is released by the worker once the call ends (see parse.worker.ts).
    analyze: (input, onProgress) =>
      guarded(() => start().analyze(input, onProgress && Comlink.proxy(onProgress))),
    analyzeSources: (input, onProgress) =>
      guarded(async () => {
        const call = start();
        const startedIn = generation;
        const answer = await call.analyzeSources(
          Comlink.transfer(
            input,
            input.zips.map((zip) => zip.data),
          ),
          onProgress && Comlink.proxy(onProgress),
        );
        return withAllResults(call, startedIn, answer, withResults);
      }),
    analyzeSaved: (stored) => guarded(() => start().analyzeSaved(stored)),
    analyzeRecords: (records) =>
      guarded(async () => {
        const call = start();
        const startedIn = generation;
        const sent: string[] = [];
        try {
          const resultsId = await upload(call, startedIn, records.results, sent);
          const answer = await call.analyzeRecords({ ...records, results: [] }, resultsId);
          return await withAllResults(call, startedIn, answer, withResults);
        } catch (error) {
          discardAll(call, startedIn, sent);
          throw error;
        }
      }),
    addToRecords: (records, added) =>
      guarded(async () => {
        const call = start();
        const startedIn = generation;
        const sent: string[] = [];
        try {
          const uploaded = {
            records: await upload(call, startedIn, records.results, sent),
            added: await upload(call, startedIn, added.results, sent),
          };
          const answer = await call.addToRecords(
            { ...records, results: [] },
            { ...added, results: [] },
            uploaded,
          );
          return await withAllResults(call, startedIn, answer, (answer, results) => ({
            ...answer,
            analysis: withResults(answer.analysis, results),
          }));
        } catch (error) {
          discardAll(call, startedIn, sent);
          throw error;
        }
      }),
    addToSaved: (stored, added) => guarded(() => start().addToSaved(stored, added)),
    scope: () => guarded(() => start().scope()),
    dispose: () => stop("The analysis was cancelled"),
  };
}
