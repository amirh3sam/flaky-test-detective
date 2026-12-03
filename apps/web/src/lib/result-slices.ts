import type { MergeResult } from "./core";

type Results = MergeResult["results"];

/**
 * A unique id. `crypto.randomUUID` only exists in secure contexts (https, localhost), and the app can be served over
 * plain http on a LAN, so without it 16 random bytes in hex do the same job.
 */
export function randomId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `base` then `extra`, without copying when one of them is empty. */
export function joinResults<T>(base: T[], extra: T[]): T[] {
  if (extra.length === 0) return base;
  if (base.length === 0) return extra;
  return base.concat(extra);
}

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
  const prefix = randomId();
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

/**
 * The other direction: the page sends a long list (saved results, or the results of an import) to the worker.
 * Posting one 60k-result array serializes it in one main-thread task of 70 to 120 ms, so it goes in slices.
 */
export interface UploadedRef {
  /** Unique per upload, chosen by the page. */
  id: string;
}

/** Worker side: collects the slices of uploads until the call that uses them claims them. */
export function createUploadReceiver() {
  const parts = new Map<string, unknown[][]>();
  return {
    put(id: string, slice: unknown[]): void {
      const list = parts.get(id);
      if (list === undefined) parts.set(id, [slice]);
      else list.push(slice);
    },
    /** Everything uploaded under `id`, in order; frees it. No id means nothing was uploaded. */
    claim<T>(id: string | undefined): T[] {
      if (id === undefined) return [];
      const list = parts.get(id) ?? [];
      parts.delete(id);
      return (list.length === 1 ? list[0] : list.flat()) as T[];
    },
    /** Frees an upload nobody will claim (the call that would have used it failed). Unknown ids are fine. */
    discard(id: string): void {
      parts.delete(id);
    },
  };
}

/**
 * Main side: sends `items` (under `id`) one slice per message (each its own short task). Returns the upload id, or
 * `undefined` when there is nothing to send. Stops quietly when `isStale()` (the worker was stopped; the call
 * is rejected elsewhere) and returns `"stale"`.
 */
export async function uploadSlices(
  items: readonly unknown[],
  put: (id: string, slice: unknown[]) => Promise<void>,
  isStale: () => boolean,
  id: string = randomId(),
): Promise<string | undefined | "stale"> {
  if (items.length === 0) return undefined;
  for (let from = 0; from < items.length; from += SLICE_SIZE) {
    if (isStale()) return "stale";
    await put(id, items.slice(from, from + SLICE_SIZE));
  }
  return isStale() ? "stale" : id;
}
