import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnalyzer } from "../src/lib/analyzer";

type Listener = (event: unknown) => void;

/** A worker that never answers, so calls stay in flight until something stops them. */
class SilentWorker {
  static all: SilentWorker[] = [];
  terminated = false;
  private listeners = new Map<string, Listener[]>();

  constructor() {
    SilentWorker.all.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener() {}
  postMessage(_message?: unknown) {}

  terminate() {
    this.terminated = true;
  }

  emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const input = { runs: [] };

beforeEach(() => {
  SilentWorker.all = [];
  vi.stubGlobal("Worker", SilentWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createAnalyzer", () => {
  it("rejects a running call when disposed, and terminates the worker", async () => {
    const analyzer = createAnalyzer();
    const pending = analyzer.analyze(input, () => {});
    analyzer.dispose();
    await expect(pending).rejects.toThrow("The analysis was cancelled");
    expect(SilentWorker.all[0]?.terminated).toBe(true);
  });

  it("rejects running calls when the worker crashes, and starts a fresh worker next time", async () => {
    const analyzer = createAnalyzer();
    const first = analyzer.analyze(input);
    const second = analyzer.scope();
    SilentWorker.all[0]?.emit("error", { message: "boom" });
    await expect(first).rejects.toThrow("The analysis worker failed: boom");
    await expect(second).rejects.toThrow("The analysis worker failed: boom");
    expect(SilentWorker.all[0]?.terminated).toBe(true);

    const again = analyzer.analyze(input);
    expect(SilentWorker.all).toHaveLength(2);
    analyzer.dispose();
    await expect(again).rejects.toThrow("cancelled");
  });

  it("rejects when the worker sends unreadable data", async () => {
    const analyzer = createAnalyzer();
    const pending = analyzer.analyze(input);
    SilentWorker.all[0]?.emit("messageerror", {});
    await expect(pending).rejects.toThrow("could not be read");
  });

  it("ignores events from a worker that was already replaced", async () => {
    const analyzer = createAnalyzer();
    const old = analyzer.analyze(input);
    analyzer.dispose();
    await expect(old).rejects.toThrow("cancelled");
    const fresh = analyzer.analyze(input);
    SilentWorker.all[0]?.emit("error", { message: "late" });
    expect(SilentWorker.all[1]?.terminated).toBe(false);
    analyzer.dispose();
    await expect(fresh).rejects.toThrow("cancelled");
  });
});

/** Speaks Comlink's wire format: answers each call from a script, never by timer. */
class ScriptedWorker extends SilentWorker {
  static handler: (worker: ScriptedWorker, method: string, args: unknown[]) => unknown = () =>
    undefined;
  /** Runs right after a reply was delivered, before the page's code continues (a dispose that lands in between). */
  static afterReply: ((method: string) => void) | undefined;
  calls: string[] = [];

  override postMessage(message: {
    id?: string;
    type?: string;
    path?: string[];
    argumentList?: unknown[];
  }) {
    if (message.type !== "APPLY" || message.id === undefined) return;
    const method = message.path?.[0] ?? "";
    this.calls.push(method);
    const args = (message.argumentList ?? []).map((a) => (a as { value: unknown }).value);
    const reply = ScriptedWorker.handler(this, method, args);
    if (reply === NO_REPLY) return;
    const wire =
      reply instanceof Failure
        ? {
            type: "HANDLER",
            name: "throw",
            value: { isError: true, value: { message: reply.message, name: "Error", stack: "" } },
          }
        : { type: "RAW", value: reply };
    queueMicrotask(() => {
      this.emit("message", { data: { id: message.id, ...wire } });
      ScriptedWorker.afterReply?.(method);
    });
  }
}
const NO_REPLY = Symbol("no reply");

/** The worker function threw: Comlink sends the error back and the page call rejects. */
class Failure {
  constructor(readonly message: string) {}
}

const result = (n: number) => ({
  runId: "r",
  testId: `t${n}`,
  status: "passed",
  attempts: [],
  passedOnRetry: false,
});
const merge = (results: unknown[]) => ({ runs: [], tests: [], results });
const SLICE = 4000;
const noRecords = { runs: [], tests: [], results: [] };
const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => result(from + i));
const heldAnswer = (count: number) => ({
  value: { merge: merge([]), stats: [], clusters: [], durations: [], skipped: [], ignored: 0 },
  held: { id: "w:1", count },
});

describe("createAnalyzer: results sent in slices", () => {
  beforeEach(() => {
    SilentWorker.all = [];
    ScriptedWorker.afterReply = undefined;
    vi.stubGlobal("Worker", ScriptedWorker);
  });

  const workers = () => SilentWorker.all as unknown as ScriptedWorker[];

  it("puts the slices back into the answer, in order (analyzeRecords and addToRecords shapes)", async () => {
    const total = SLICE + 5;
    ScriptedWorker.handler = (_w, method, args) => {
      if (method === "analyzeRecords") return heldAnswer(total);
      if (method === "addToRecords") {
        const { value } = heldAnswer(total);
        return { value: { analysis: value, duplicateRuns: 2 }, held: { id: "w:2", count: total } };
      }
      return args[1] === 0 ? rows(0, SLICE) : rows(SLICE, 5);
    };
    const analyzer = createAnalyzer();
    const saved = await analyzer.analyzeRecords(noRecords as never);
    expect(saved.merge.results).toEqual(rows(0, total));
    expect(saved.ignored).toBe(0);
    const added = await analyzer.addToRecords(noRecords as never, merge([]) as never);
    expect(added.duplicateRuns).toBe(2);
    expect(added.analysis.merge.results).toEqual(rows(0, total));
  });

  it("dispose in the middle of the pull rejects, asks for no more slices and starts no new worker", async () => {
    const analyzer = createAnalyzer();
    ScriptedWorker.handler = (_w, method) =>
      method === "analyzeRecords" ? heldAnswer(SLICE * 3) : rows(0, SLICE);
    // The first slice arrives, and the dispose lands before the loop asks for the second.
    ScriptedWorker.afterReply = (method) => {
      if (method === "takeResults") analyzer.dispose();
    };
    await expect(analyzer.analyzeRecords(noRecords as never)).rejects.toThrow(
      "The analysis was cancelled",
    );
    await Promise.resolve();
    expect(workers()).toHaveLength(1);
    expect(workers()[0]?.calls.filter((c) => c === "takeResults")).toHaveLength(1);
  });

  it("a crash in the middle of the pull rejects with the crash reason and does not hang", async () => {
    const analyzer = createAnalyzer();
    ScriptedWorker.handler = (worker, method) => {
      if (method === "analyzeRecords") return heldAnswer(SLICE * 2);
      worker.emit("error", { message: "boom" });
      return NO_REPLY;
    };
    await expect(analyzer.analyzeRecords(noRecords as never)).rejects.toThrow(
      "The analysis worker failed: boom",
    );
    expect(workers()).toHaveLength(1);
  });

  it("a stale job's slices never reach the newer job's worker or results", async () => {
    const analyzer = createAnalyzer();
    let first = true;
    ScriptedWorker.handler = (_w, method) => {
      if (method === "analyzeRecords") {
        const mine = first;
        first = false;
        return mine ? heldAnswer(SLICE * 3) : { ...heldAnswer(1), held: { id: "w:1", count: 1 } };
      }
      if (workers().length === 1) {
        // Job one has its first slice in flight when job two takes over.
        analyzer.dispose();
        const next = analyzer.analyzeRecords(noRecords as never);
        void next.catch(() => {});
        return rows(0, SLICE);
      }
      return [result(999)];
    };
    const one = analyzer.analyzeRecords(noRecords as never);
    await expect(one).rejects.toThrow("cancelled");
    expect(workers()).toHaveLength(2);
    expect(workers()[0]?.calls.filter((c) => c === "takeResults")).toHaveLength(1);
    const two = await analyzer.analyzeRecords(noRecords as never);
    expect(two.merge.results.length).toBeGreaterThan(0);
    expect(workers()[0]?.calls.filter((c) => c === "takeResults")).toHaveLength(1);
  });

  it("sends saved results to the worker in slices, then analyzes with their id", async () => {
    const total = SLICE + 7;
    const parts: unknown[][] = [];
    let seen: { results: unknown[]; uploadId: unknown } | undefined;
    ScriptedWorker.handler = (_w, method, args) => {
      if (method === "putResults") {
        parts.push(args[1] as unknown[]);
        return undefined;
      }
      if (method === "analyzeRecords") {
        seen = { results: (args[0] as { results: unknown[] }).results, uploadId: args[1] };
        return heldAnswer(0);
      }
      return [];
    };
    const analyzer = createAnalyzer();
    await analyzer.analyzeRecords({ runs: [], tests: [], results: rows(0, total) } as never);
    expect(parts.map((p) => p.length)).toEqual([SLICE, 7]);
    expect(seen?.results).toEqual([]);
    expect(typeof seen?.uploadId).toBe("string");
  });

  it("a second import sends both the saved results and the new ones, each under its own id", async () => {
    const ids: Record<string, string[]> = {};
    let uploaded: { records?: string; added?: string } | undefined;
    ScriptedWorker.handler = (_w, method, args) => {
      if (method === "putResults") {
        ids[args[0] as string] = [...(ids[args[0] as string] ?? []), "slice"];
        return undefined;
      }
      if (method === "addToRecords") {
        uploaded = args[2] as typeof uploaded;
        return {
          value: { analysis: heldAnswer(0).value, duplicateRuns: 0 },
          held: { id: "w:3", count: 0 },
        };
      }
      return [];
    };
    const analyzer = createAnalyzer();
    await analyzer.addToRecords(
      { runs: [], tests: [], results: rows(0, 3) } as never,
      merge(rows(10, 2)) as never,
    );
    expect(uploaded?.records).toBeDefined();
    expect(uploaded?.added).toBeDefined();
    expect(uploaded?.records).not.toBe(uploaded?.added);
    expect(Object.keys(ids)).toHaveLength(2);
  });

  it("dispose in the middle of an upload rejects, sends no more slices and starts no new worker", async () => {
    const analyzer = createAnalyzer();
    ScriptedWorker.handler = () => undefined;
    ScriptedWorker.afterReply = (method) => {
      if (method === "putResults") analyzer.dispose();
    };
    await expect(
      analyzer.analyzeRecords({ runs: [], tests: [], results: rows(0, SLICE * 3) } as never),
    ).rejects.toThrow("The analysis was cancelled");
    await Promise.resolve();
    expect(workers()).toHaveLength(1);
    expect(workers()[0]?.calls.filter((c) => c === "putResults")).toHaveLength(1);
    expect(workers()[0]?.calls).not.toContain("analyzeRecords");
  });

  it("a crash in the middle of an upload rejects with the crash reason and does not hang", async () => {
    const analyzer = createAnalyzer();
    ScriptedWorker.handler = (worker) => {
      worker.emit("error", { message: "boom" });
      return NO_REPLY;
    };
    await expect(
      analyzer.analyzeRecords({ runs: [], tests: [], results: rows(0, SLICE * 2) } as never),
    ).rejects.toThrow("The analysis worker failed: boom");
    expect(workers()).toHaveLength(1);
  });

  it("a failing slice leaves the worker usable and discards the uploads already sent", async () => {
    const sentIds: string[] = [];
    const discarded: string[] = [];
    let putCount = 0;
    ScriptedWorker.handler = (_w, method, args) => {
      if (method === "putResults") {
        putCount += 1;
        sentIds.push(args[0] as string);
        // The records upload (one slice) is fine; the first slice of the import's own upload fails.
        return putCount === 2 ? new Failure("disk full") : undefined;
      }
      if (method === "discardUpload") {
        discarded.push(args[0] as string);
        return undefined;
      }
      return heldAnswer(0);
    };
    const analyzer = createAnalyzer();
    await expect(
      analyzer.addToRecords(
        { runs: [], tests: [], results: rows(0, 3) } as never,
        merge(rows(10, 2)) as never,
      ),
    ).rejects.toThrow("disk full");
    await Promise.resolve();
    expect(workers()).toHaveLength(1);
    expect(workers()[0]?.terminated).toBe(false);
    expect(new Set(sentIds).size).toBe(2);
    expect(discarded.sort()).toEqual([...sentIds].sort());
    // Still works afterwards, on the same worker.
    ScriptedWorker.handler = () => heldAnswer(0);
    await expect(analyzer.analyzeRecords(noRecords as never)).resolves.toBeDefined();
    expect(workers()).toHaveLength(1);
  });

  it("job one disposed mid-upload does not disturb job two, which completes with its own results", async () => {
    const analyzer = createAnalyzer();
    const received: Record<number, unknown[]> = {};
    const owner = new Map<string, number>();
    let job = 1;
    ScriptedWorker.handler = (worker, method, args) => {
      const index = SilentWorker.all.indexOf(worker);
      if (method === "putResults") {
        owner.set(args[0] as string, index);
        received[index] = [...(received[index] ?? []), ...(args[1] as unknown[])];
        return undefined;
      }
      if (method === "analyzeRecords") return heldAnswer(0);
      return [];
    };
    ScriptedWorker.afterReply = (method) => {
      if (method === "putResults" && job === 1) {
        job = 2;
        analyzer.dispose();
      }
    };
    const one = analyzer.analyzeRecords({
      runs: [],
      tests: [],
      results: rows(0, SLICE * 3),
    } as never);
    await expect(one).rejects.toThrow("The analysis was cancelled");
    const two = await analyzer.analyzeRecords({
      runs: [],
      tests: [],
      results: rows(100, SLICE + 1),
    } as never);
    expect(two).toBeDefined();
    expect(workers()).toHaveLength(2);
    expect(workers()[0]?.calls.filter((c) => c === "putResults")).toHaveLength(1);
    expect(received[1]).toEqual(rows(100, SLICE + 1));
    expect(workers()[0]?.calls).not.toContain("analyzeRecords");
  });
});
