/**
 * The changes view is polled every few seconds while a run works, and one
 * read of a large checkout can take longer than that. Overlapping polls of one
 * checkout must share one read rather than stack another behind it.
 */
import { describe, expect, it } from "vitest";
import { singleFlight } from "../src/single-flight";

describe("singleFlight", () => {
  it("shares one read between callers of the same key while it runs, and reads afresh after", async () => {
    const shared = singleFlight<number>();
    let reads = 0;
    let finish!: (value: number) => void;
    const read = () => {
      reads++;
      return new Promise<number>((resolve) => (finish = resolve));
    };
    const first = shared("checkout", read);
    const second = shared("checkout", read);
    expect(reads).toBe(1);
    finish(7);
    await expect(Promise.all([first, second])).resolves.toEqual([7, 7]);
    void shared("checkout", read);
    expect(reads).toBe(2);
  });

  it("runs reads of different keys side by side", () => {
    const shared = singleFlight<number>();
    let reads = 0;
    const read = () => {
      reads++;
      return new Promise<number>(() => {});
    };
    void shared("one", read);
    void shared("two", read);
    expect(reads).toBe(2);
  });

  it("lets the next call read again after a read fails", async () => {
    const shared = singleFlight<number>();
    await expect(shared("k", () => Promise.reject(new Error("gone")))).rejects.toThrow("gone");
    await expect(shared("k", () => Promise.resolve(1))).resolves.toBe(1);
  });
});
