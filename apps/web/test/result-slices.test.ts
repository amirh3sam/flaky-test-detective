import { describe, expect, it } from "vitest";
import { collectResults, createResultHolder, SLICE_SIZE } from "../src/lib/result-slices";

type Results = Parameters<ReturnType<typeof createResultHolder>["hold"]>[1];

const results = (count: number): Results =>
  Array.from({ length: count }, (_, i) => ({
    runId: "run-1",
    testId: `t${i}`,
    status: "passed",
    attempts: [{ status: "passed" }],
    passedOnRetry: false,
  })) as unknown as Results;

/** The worker and main sides wired together without a worker. */
function roundTrip(all: Results) {
  const holder = createResultHolder();
  const answer = holder.hold({ stats: [1, 2], results: all }, all, (value) => ({
    ...value,
    results: [],
  }));
  const taken: number[] = [];
  const collected = collectResults(answer.held, async (id, index) => {
    taken.push(index);
    return holder.take(id, index);
  });
  return { answer, collected, taken, holder };
}

describe("result slices", () => {
  it("sends the answer without its results and returns them all, in order", async () => {
    const all = results(SLICE_SIZE * 2 + 17);
    const { answer, collected, taken } = roundTrip(all);
    expect(answer.value).toEqual({ stats: [1, 2], results: [] });
    expect(answer.held.count).toBe(all.length);
    expect(await collected).toEqual(all);
    expect(taken).toEqual([0, 1, 2]);
  });

  it("handles no results, exactly one slice, and an exact multiple of the slice size", async () => {
    for (const count of [0, 1, SLICE_SIZE, SLICE_SIZE * 2]) {
      const all = results(count);
      const { collected, taken } = roundTrip(all);
      expect(await collected).toEqual(all);
      expect(taken).toHaveLength(Math.ceil(count / SLICE_SIZE));
    }
  });

  it("frees the held results after the last slice, and refuses a slice it no longer has", async () => {
    const all = results(SLICE_SIZE + 1);
    const { answer, collected, holder } = roundTrip(all);
    await collected;
    expect(() => holder.take(answer.held.id, 0)).toThrow("no longer available");
  });

  it("ids differ between holders, so a stale call cannot reach another worker's results", () => {
    const one = createResultHolder().hold({}, results(1), (v) => v);
    const other = createResultHolder().hold({}, results(1), (v) => v);
    expect(one.held.id).not.toBe(other.held.id);
  });

  it("stops asking for slices once stale", async () => {
    const all = results(SLICE_SIZE * 3);
    const holder = createResultHolder();
    const { held } = holder.hold({}, all, (v) => v);
    let stale = false;
    const asked: number[] = [];
    const got = await collectResults(
      held,
      async (id, index) => {
        asked.push(index);
        stale = true;
        return holder.take(id, index);
      },
      () => stale,
    );
    expect(asked).toEqual([0]);
    expect(got).toEqual([]);
  });

  it("keeps answers in flight apart", async () => {
    const holder = createResultHolder();
    const first = results(3);
    const second = results(5).reverse();
    const a = holder.hold({}, first, (v) => v);
    const b = holder.hold({}, second, (v) => v);
    expect(await collectResults(b.held, async (id, i) => holder.take(id, i))).toEqual(second);
    expect(await collectResults(a.held, async (id, i) => holder.take(id, i))).toEqual(first);
  });
});
