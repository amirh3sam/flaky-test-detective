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
  postMessage() {}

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
