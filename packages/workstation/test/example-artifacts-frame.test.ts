/** The storage an app finds in its closed box: what it starts with, what it tells the page, and how it fails when full. The real prelude, run in a page. */
import "./example-plugin-dom"; // First: the DOM the prelude runs in.
import { describe, expect, it } from "vitest";
import { boxed, heard, type Keep } from "../../../plugins/artifacts/ui/frame";
import { applyData, gone, LIMITS, readChanges, sizeOf, squash, type DataChange } from "../../../plugins/artifacts/ui/rules";

const APP = "<!doctype html><button>Log update</button><script>1</script>";

/** The prelude of the page `boxed` makes, run here, and every message it says to the page. */
async function runBox(keep?: Keep, still = false) {
  const html = boxed(APP, still, keep);
  const inner = html.split('srcdoc="')[1]!.split('"></iframe>')[0]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const script = /<script>([\s\S]*?)<\/script>/.exec(inner)![1]!;
  const said: unknown[] = [];
  const listen = (event: Event) => said.push((event as MessageEvent).data);
  window.addEventListener("message", listen);
  new Function(script)();
  const heardSoFar = async () => {
    await new Promise((done) => setTimeout(done, 5));
    return said.filter((one) => (one as { app?: string } | null)?.app === "data" || (one as { app?: string } | null)?.app === "full");
  };
  return { storage: window.localStorage, session: window.sessionStorage, heardSoFar, stop: () => window.removeEventListener("message", listen), inner };
}

describe("the storage of an app's box", () => {
  it("starts with what the artifact kept, and reads it at once", async () => {
    // Parsed, not written as an object: a key called __proto__ is a key of saved data, and not a prototype.
    const box = await runBox({ data: JSON.parse('{"log":"[\\"one\\"]","__proto__":"odd"}') as Record<string, string>, write: true });
    expect(box.storage.getItem("log")).toBe('["one"]');
    expect(box.storage.length).toBe(2);
    expect(box.storage.getItem("__proto__")).toBe("odd");
    expect(box.storage.getItem("missing")).toBeNull();
    box.stop();
  });

  it("carries data that would end the script, or the line, as text and nothing more", async () => {
    const tricky = '</script><script>window.pwned=1</script>  "\\\n<!--';
    const box = await runBox({ data: { k: tricky }, write: true });
    expect(box.storage.getItem("k")).toBe(tricky);
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
    // Wherever it is, the data is one line and leaves the app's own line numbers as they are.
    expect(box.inner.split("\n").length).toBe(boxed(APP).split('srcdoc="')[1]!.split('"></iframe>')[0]!.split("\n").length);
    box.stop();
  });

  it("tells the page of each change an app makes, as a browser's storage is used: by method, by property, by delete", async () => {
    const box = await runBox({ data: {}, write: true });
    box.storage.setItem("a", "1");
    (box.storage as unknown as Record<string, string>).b = "2";
    delete (box.storage as unknown as Record<string, string>).b;
    box.storage.removeItem("a");
    box.storage.setItem("c", "3");
    box.storage.clear();
    // Taking away what isn't there says nothing.
    box.storage.removeItem("never");
    const changes = (await box.heardSoFar()).flatMap((one) => (one as { ops: DataChange[] }).ops);
    expect(changes).toEqual([
      { op: "set", key: "a", value: "1" },
      { op: "set", key: "b", value: "2" },
      { op: "remove", key: "b" },
      { op: "remove", key: "a" },
      { op: "set", key: "c", value: "3" },
      { op: "clear" },
    ]);
    box.stop();
  });

  it("fails as a full storage does the moment a change would pass the limit, and keeps what it has", async () => {
    const box = await runBox({ data: { log: "x".repeat(LIMITS.data - 10) }, write: true });
    expect(() => box.storage.setItem("more", "y".repeat(20))).toThrow(/full/);
    try {
      box.storage.setItem("more", "y".repeat(20));
    } catch (error) {
      expect((error as Error).name).toBe("QuotaExceededError");
    }
    expect(box.storage.getItem("more")).toBeNull();
    // Replacing a value counts what it frees; the key counts too.
    box.storage.setItem("log", "z".repeat(LIMITS.data - 3));
    expect(() => box.storage.setItem("log", "z".repeat(LIMITS.data - 2))).toThrow();
    const said = await box.heardSoFar();
    expect(said.filter((one) => (one as { app: string }).app === "full").length).toBeGreaterThan(0);
    // The refused changes never left the box.
    expect(JSON.stringify(said)).not.toContain("yyyy");
    box.stop();
  });

  it("says nothing and saves nothing where the page keeps no changes: a copy to read, a picture, a draft", async () => {
    const copy = await runBox({ data: { log: "kept" }, write: false });
    expect(copy.storage.getItem("log")).toBe("kept");
    copy.storage.setItem("log", "changed in the copy");
    copy.storage.setItem("big", "x".repeat(LIMITS.data * 2));
    expect(copy.storage.getItem("log")).toBe("changed in the copy");
    expect(await copy.heardSoFar()).toEqual([]);
    copy.stop();
    const none = await runBox(undefined, true);
    expect(none.storage.length).toBe(0);
    none.storage.setItem("a", "1");
    expect(await none.heardSoFar()).toEqual([]);
    none.stop();
  });

  it("leaves sessionStorage as it was: memory for this run, never sent", async () => {
    const box = await runBox({ data: { log: "kept" }, write: true });
    expect(box.session.getItem("log")).toBeNull();
    box.session.setItem("s", "1");
    expect(box.session.getItem("s")).toBe("1");
    expect(await box.heardSoFar()).toEqual([]);
    box.stop();
  });
});

describe("what the page hears from an app's box", () => {
  const inner = {};
  const from = (data: unknown) => heard({ source: inner, data } as never, { contentWindow: { 0: inner, length: 1 } } as never);

  it("takes a list of changes that fits, and a full storage", () => {
    expect(from({ app: "data", ops: [{ op: "set", key: "a", value: "1" }, { op: "remove", key: "b" }, { op: "clear" }] })).toEqual({ data: [{ op: "set", key: "a", value: "1" }, { op: "remove", key: "b" }, { op: "clear" }] });
    expect(from({ app: "full" })).toEqual({ full: true });
  });

  it("refuses anything that isn't a list of changes as they are written, whatever the app says", () => {
    for (const ops of [null, "set", { op: "clear" }, [null], [{ op: "set", key: "a" }], [{ op: "set", key: 1, value: "x" }], [{ op: "set", key: "a", value: 1 }], [{ op: "rename", key: "a" }], [{ op: "set", key: "a", value: "x".repeat(LIMITS.data) }], Array.from({ length: 501 }, () => ({ op: "clear" }))]) {
      expect(from({ app: "data", ops })).toEqual({ refused: true });
    }
  });

  it("never takes the artifact from what the app says", () => {
    const said = from({ app: "data", artifact: "someone-elses", ops: [{ op: "set", key: "a", value: "1", artifact: "someone-elses" }] });
    expect(JSON.stringify(said)).not.toContain("someone-elses");
  });

  it("hears nothing from a frame that isn't the app's", () => {
    expect(heard({ source: {}, data: { app: "data", ops: [] } } as never, { contentWindow: { 0: inner, length: 1 } } as never)).toBeUndefined();
  });
});

describe("what an app keeps, as rules", () => {
  it("applies changes in order, and takes a key called __proto__ as any other", () => {
    expect(applyData({ a: "1" }, [{ op: "set", key: "b", value: "2" }, { op: "remove", key: "a" }])).toEqual({ b: "2" });
    expect(applyData({ a: "1" }, [{ op: "clear" }, { op: "set", key: "__proto__", value: "x" }])).toEqual(JSON.parse('{"__proto__":"x"}'));
    expect(Object.getPrototypeOf(applyData({}, [{ op: "set", key: "__proto__", value: "x" }]))).toBe(Object.prototype);
  });

  it("counts keys and values, holds the limit to the character, and refuses the whole change past it", () => {
    expect(sizeOf({ ab: "cde", f: "" })).toBe(6);
    expect(applyData({}, [{ op: "set", key: "k", value: "v".repeat(LIMITS.data - 1) }])).toBeDefined();
    expect(() => applyData({}, [{ op: "set", key: "k", value: "v".repeat(LIMITS.data) }])).toThrow(/200,000/);
    // A clear in the same change frees the space first.
    expect(applyData({ k: "v".repeat(LIMITS.data - 1) }, [{ op: "clear" }, { op: "set", key: "n", value: "1" }])).toEqual({ n: "1" });
  });

  it("sends a run of presses as what it comes to, in an order that gives the same result", () => {
    const run: DataChange[] = [{ op: "set", key: "a", value: "1" }, { op: "set", key: "b", value: "1" }, { op: "set", key: "a", value: "2" }, { op: "remove", key: "b" }, { op: "clear" }, { op: "set", key: "a", value: "3" }];
    expect(squash(run)).toEqual([{ op: "clear" }, { op: "set", key: "a", value: "3" }]);
    const long = Array.from({ length: 1000 }, (_, n): DataChange => ({ op: "set", key: "count", value: String(n) }));
    expect(squash(long)).toEqual([{ op: "set", key: "count", value: "999" }]);
    const before = { a: "0", z: "9" };
    const mixed: DataChange[] = [{ op: "set", key: "a", value: "1" }, { op: "remove", key: "z" }, { op: "set", key: "a", value: "2" }, { op: "set", key: "y", value: "y" }];
    expect(applyData(before, squash(mixed))).toEqual(applyData(before, mixed));
  });

  it("names the artifacts that left the list, however they left", () => {
    const one = (id: string) => ({ id, title: id, kind: "app", sample: false, versions: [] as never });
    expect(gone({ artifacts: [one("a"), one("b"), one("c")] }, { artifacts: [one("b")] })).toEqual(["a", "c"]);
    expect(gone({ artifacts: [one("a")] }, { artifacts: [one("a"), one("n")] })).toEqual([]);
    expect(readChanges([])).toEqual([]);
  });
});
