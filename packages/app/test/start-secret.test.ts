// FIX-3227: the start secret's host half. It is written where only this account reads it, the
// address `start` opens carries it, and a request carries it only with exactly that value.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_START_SECRET_HEADER, APP_START_SECRET_PARAM } from "../src/admin/contract";
import { carriesStartSecret, makeStartSecret, startAddress, writeStartSecret } from "../src/admin/start-secret";
import { useSandbox } from "./helpers";

const box = useSandbox();

describe("the start secret", () => {
  it("is new at each start, and written readable by this account alone", async () => {
    const one = makeStartSecret();
    expect(one).not.toBe(makeStartSecret());
    expect(one.length).toBeGreaterThanOrEqual(32);
    const file = join(box.root, ".flow-state", "data", "note-app", "start-secret");
    await writeStartSecret(file, one);
    expect(readFileSync(file, "utf8").trim()).toBe(one);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("rides the address start opens, as the parameter the page reads", () => {
    const opened = new URL(startAddress("http://localhost:4520", "s3cr3t"));
    expect(opened.searchParams.get(APP_START_SECRET_PARAM)).toBe("s3cr3t");
    expect(`${opened.origin}${opened.pathname}`).toBe("http://localhost:4520/");
  });

  it("is carried only by a request sending exactly it", () => {
    const sent = (value?: string) => new Headers(value === undefined ? {} : { [APP_START_SECRET_HEADER]: value });
    expect(carriesStartSecret(sent("s3cr3t"), "s3cr3t")).toBe(true);
    expect(carriesStartSecret(sent("s3cr3"), "s3cr3t")).toBe(false);
    expect(carriesStartSecret(sent("s3cr3tt"), "s3cr3t")).toBe(false);
    expect(carriesStartSecret(sent(), "s3cr3t")).toBe(false);
    expect(carriesStartSecret(sent(""), "")).toBe(false);
    expect(carriesStartSecret(sent("s3cr3t"), undefined)).toBe(false);
  });
});
