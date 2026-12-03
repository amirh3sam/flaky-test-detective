import type { MergeResult } from "./core";

type Results = MergeResult["results"];

/** One slice is about 0.8 MB when cloned: received in a few milliseconds, well under the 50 ms long-task line. */
export const SLICE_SIZE = 4000;

/** What the worker answers with: the value with its results taken out, and where to fetch them. */
export interface Held<T> {
  value: T;
  held: { id: string; count: number };
}

/** Worker side: keeps the results of answers in flight until the main thread has taken every slice. */
export function createResultHolder() {
  // Ids are unique across workers (a new worker starts counting at 1 again), so a stale call can never reach another job's results.
  const prefix = crypto.randomUUID();
  let next = 0;
  const waiting = new Map<string, Results>();
  return {
    /**
     * Why: cloning one 60k-result array is a single task of 70 to 100 ms on the main thread, and the user's
     * page cannot respond during it. The rest of an answer (stats, clusters, durations) is small.
     */
    hold<T>(value: T, results: Results, without: (value: T) => T): Held<T> {
      const id = `${prefix}:${++next}`;
      if (results.length > 0) waiting.set(id, results);
      return { value: without(value), held: { id, count: results.length } };
    },
    /**
     * Slice `index`; the last one frees the held results. A message is never bigger than one slice, whatever
     * is asked for (an index past the end gives an empty list), so asking for unrequested slices cannot make
     * the worker build a large message. Only the page's own loop calls this, in order.
     */
    take(id: string, index: number): Results {
      const results = waiting.get(id);
      if (results === undefined) throw new Error("The analysis result is no longer available");
      const from = index * SLICE_SIZE;
      if (from + SLICE_SIZE >= results.length) waiting.delete(id);
      return results.slice(from, from + SLICE_SIZE);
    },
  };
}

/** Main side: fetches the slices one message at a time, so each one is its own short task. */
export async function collectResults(
  held: Held<unknown>["held"],
  take: (id: string, index: number) => Promise<Results>,
  /** True once the worker was stopped: the loop ends without asking for more (the call is rejected elsewhere). */
  isStale: () => boolean = () => false,
): Promise<Results> {
  const all: Results = [];
  const slices = Math.ceil(held.count / SLICE_SIZE);
  for (let index = 0; index < slices; index += 1) {
    if (isStale()) return all;
    const slice = await take(held.id, index);
    if (isStale()) return all;
    for (const result of slice) all.push(result);
  }
  return all;
}
