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
    queueMicrotask(() => {
      this.emit("message", { data: { id: message.id, type: "RAW", value: reply } });
      ScriptedWorker.afterReply?.(method);
    });
  }
}
const NO_REPLY = Symbol("no reply");

const result = (n: number) => ({
  runId: "r",
  testId: `t${n}`,
  status: "passed",
  attempts: [],
  passedOnRetry: false,
});
const merge = (results: unknown[]) => ({ runs: [], tests: [], results });
const SLICE = 4000;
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
    const saved = await analyzer.analyzeRecords({} as never);
    expect(saved.merge.results).toEqual(rows(0, total));
    expect(saved.ignored).toBe(0);
    const added = await analyzer.addToRecords({} as never, merge([]) as never);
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
    await expect(analyzer.analyzeRecords({} as never)).rejects.toThrow(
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
    await expect(analyzer.analyzeRecords({} as never)).rejects.toThrow(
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
        const next = analyzer.analyzeRecords({} as never);
        void next.catch(() => {});
        return rows(0, SLICE);
      }
      return [result(999)];
    };
    const one = analyzer.analyzeRecords({} as never);
    await expect(one).rejects.toThrow("cancelled");
    expect(workers()).toHaveLength(2);
    expect(workers()[0]?.calls.filter((c) => c === "takeResults")).toHaveLength(1);
    const two = await analyzer.analyzeRecords({} as never);
    expect(two.merge.results.length).toBeGreaterThan(0);
    expect(workers()[0]?.calls.filter((c) => c === "takeResults")).toHaveLength(1);
  });
});
