import { describe, expect, it, vi } from "vitest";
import {
  collectResults,
  createResultHolder,
  createUploadReceiver,
  joinResults,
  randomId,
  SLICE_SIZE,
  uploadSlices,
} from "../src/lib/result-slices";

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

describe("uploads to the worker", () => {
  it("sends the items in slices and the receiver gives them back in order, once", async () => {
    const items = results(SLICE_SIZE * 2 + 3);
    const receiver = createUploadReceiver();
    const sizes: number[] = [];
    const id = await uploadSlices(
      items,
      async (uploadId, slice) => {
        sizes.push(slice.length);
        receiver.put(uploadId, slice);
      },
      () => false,
    );
    expect(sizes).toEqual([SLICE_SIZE, SLICE_SIZE, 3]);
    expect(typeof id).toBe("string");
    expect(receiver.claim(id as string)).toEqual(items);
    expect(receiver.claim(id as string)).toEqual([]);
  });

  it("sends nothing for an empty list, and claiming no id gives nothing", async () => {
    let calls = 0;
    const id = await uploadSlices(
      [],
      async () => void calls++,
      () => false,
    );
    expect(id).toBeUndefined();
    expect(calls).toBe(0);
    expect(createUploadReceiver().claim(undefined)).toEqual([]);
  });

  it("uses a new id per upload, and keeps uploads apart", async () => {
    const receiver = createUploadReceiver();
    const put = async (id: string, slice: unknown[]) => receiver.put(id, slice);
    const a = (await uploadSlices(results(2), put, () => false)) as string;
    const b = (await uploadSlices(results(3), put, () => false)) as string;
    expect(a).not.toBe(b);
    expect(receiver.claim(b)).toHaveLength(3);
    expect(receiver.claim(a)).toHaveLength(2);
  });

  it("stops without sending more once stale, and says so", async () => {
    let stale = false;
    const sent: number[] = [];
    const id = await uploadSlices(
      results(SLICE_SIZE * 3),
      async () => {
        sent.push(1);
        stale = true;
      },
      () => stale,
    );
    expect(id).toBe("stale");
    expect(sent).toHaveLength(1);
  });
});

describe("upload helpers", () => {
  it("discard frees an upload, and an unknown id is fine", () => {
    const receiver = createUploadReceiver();
    receiver.put("a", results(2));
    receiver.discard("a");
    receiver.discard("never-sent");
    expect(receiver.claim("a")).toEqual([]);
  });

  it("claim of a single slice returns that slice without a copy", () => {
    const receiver = createUploadReceiver();
    const slice = results(5);
    receiver.put("a", slice);
    expect(receiver.claim("a")).toBe(slice);
  });

  it("joinResults keeps the order and skips the copy when one side is empty", () => {
    const base = results(2);
    const extra = results(3).reverse();
    expect(joinResults(base, extra)).toEqual([...base, ...extra]);
    expect(joinResults(base, [])).toBe(base);
    expect(joinResults([], extra)).toBe(extra);
  });

  it("randomId is unique, and works without crypto.randomUUID (plain http has no secure context)", () => {
    const a = randomId();
    expect(a).not.toBe(randomId());
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: real.getRandomValues.bind(real) });
    try {
      const first = randomId();
      expect(first).toMatch(/^[0-9a-f]{32}$/);
      expect(randomId()).not.toBe(first);
      // The holder and the upload use it too.
      expect(createResultHolder().hold({}, results(1), (v) => v).held.id).toMatch(
        /^[0-9a-f]{32}:1$/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
