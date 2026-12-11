/**
 * On a host that serves more than one principal (`principals: "multi"`), each
 * model call resolves with its own principal's keys, read from that
 * principal's user scope at the call, and none of them is written into the
 * shared `process.env` (D8, ER-11). A call that names no principal throws
 * rather than fall back to the process's keys.
 */
import { describe, expect, it } from "vitest";
import type { CreateModelResolverOptions } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { writeKey } from "../src/keys";
import { principalModelResolver } from "../src/host/principal-models";
import { useSandbox } from "./helpers";

const box = useSandbox();

/** A resolver whose model names the key it was built over, so a call shows whose keys it got. */
function keyEcho(options: CreateModelResolverOptions): ModelResolver {
  const keyOf = () => options.keyEnv?.OPENAI_API_KEY ?? "none";
  return Object.assign(() => ({ id: keyOf() }) as never, { resolveId: (id: string) => id });
}

describe("principalModelResolver", () => {
  it("resolves each call with its own principal's key, read at the call", async () => {
    const trust = { trusted: false };
    await writeKey({ workingRoot: box.root, principal: { userId: "alice" }, trust }, "user", "OPENAI_API_KEY", "sk-alice");
    await writeKey({ workingRoot: box.root, principal: { userId: "bob" }, trust }, "user", "OPENAI_API_KEY", "sk-bob");
    const resolver = principalModelResolver({ workingRoot: box.root, trust, launchEnv: {}, build: keyEcho, options: {} });

    expect((resolver("openai/x", "b", { principal: { userId: "alice" } }) as unknown as { id: string }).id).toBe("sk-alice");
    expect((resolver("openai/x", "b", { principal: { userId: "bob" } }) as unknown as { id: string }).id).toBe("sk-bob");

    // A key written after the first call is the one the next call uses.
    await writeKey({ workingRoot: box.root, principal: { userId: "alice" }, trust }, "user", "OPENAI_API_KEY", "sk-alice-2");
    expect((resolver("openai/x", "b", { principal: { userId: "alice" } }) as unknown as { id: string }).id).toBe("sk-alice-2");
    expect(process.env.OPENAI_API_KEY).not.toBe("sk-alice-2");
  });

  it("throws on a call that names no principal", () => {
    const resolver = principalModelResolver({ workingRoot: box.root, trust: { trusted: false }, launchEnv: {}, build: keyEcho, options: {} });
    expect(() => resolver("openai/x", "b")).toThrow(/principal/);
  });

  it("gives a principal with no key of its own the launch environment's, never another principal's", async () => {
    const trust = { trusted: false };
    await writeKey({ workingRoot: box.root, principal: { userId: "alice" }, trust }, "user", "OPENAI_API_KEY", "sk-alice");
    const resolver = principalModelResolver({
      workingRoot: box.root,
      trust,
      launchEnv: { OPENAI_API_KEY: "sk-launch" },
      build: keyEcho,
      options: {},
    });
    resolver("openai/x", "b", { principal: { userId: "alice" } });
    expect((resolver("openai/x", "b", { principal: { userId: "carol" } }) as unknown as { id: string }).id).toBe("sk-launch");
  });
});
