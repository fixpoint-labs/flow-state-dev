/**
 * On a host that serves more than one principal (`principals: "multi"`), each
 * model call resolves with its own principal's keys, read from that
 * principal's user scope at the call, and none of them is written into the
 * shared `process.env` (D8, ER-11). A call that names no principal throws
 * rather than fall back to the process's keys.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CreateModelResolverOptions } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { writeKey } from "../src/keys";
import { principalModelResolver } from "../src/host/cli/principal-models";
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

  it("resolves an evaluator's model string with no principal by throwing, never with the process's keys", () => {
    const withHook = (options: CreateModelResolverOptions): ModelResolver =>
      Object.assign(keyEcho(options), { resolveEvaluationModel: () => ({ id: options.keyEnv?.OPENAI_API_KEY ?? "none" }) as never });
    const resolver = principalModelResolver({ workingRoot: box.root, trust: { trusted: false }, launchEnv: { OPENAI_API_KEY: "sk-launch" }, build: withHook, options: {} });
    expect(() => resolver.resolveEvaluationModel!("openai/x", "b")).toThrow(/principal/);
  });

  it("has no evaluation hook when the resolvers it builds have none, so an evaluator's string refuses as on any such resolver", () => {
    const resolver = principalModelResolver({ workingRoot: box.root, trust: { trusted: false }, launchEnv: {}, build: keyEcho, options: {} });
    expect(resolver.resolveEvaluationModel).toBeUndefined();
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

  it("keeps one resolver per principal: a rotated key replaces it, and the old one is never handed back", async () => {
    const trust = { trusted: false };
    const where = { workingRoot: box.root, principal: { userId: "alice" }, trust };
    const built: string[] = [];
    const build = (options: CreateModelResolverOptions) => {
      built.push(options.keyEnv?.OPENAI_API_KEY ?? "none");
      return keyEcho(options);
    };
    const resolver = principalModelResolver({ workingRoot: box.root, trust, launchEnv: {}, build, options: {} });
    const call = () => resolver("openai/x", "b", { principal: { userId: "alice" } }) as unknown as { id: string };

    await writeKey(where, "user", "OPENAI_API_KEY", "sk-old");
    call();
    call();
    await writeKey(where, "user", "OPENAI_API_KEY", "sk-new");
    expect(call().id).toBe("sk-new");
    // Rotated back: a resolver kept for the old key would be reused here, with no new build.
    await writeKey(where, "user", "OPENAI_API_KEY", "sk-old");
    expect(call().id).toBe("sk-old");
    expect(built.filter((key) => key !== "none")).toEqual(["sk-old", "sk-new", "sk-old"]);
  });

  it("reads the operator's --dotenv file on every call, above the principal's own file", async () => {
    const trust = { trusted: false };
    box.plant(box.root, { "ops.env": "OPENAI_API_KEY=sk-dotenv\n" });
    const dotenv = [join(box.root, "ops.env")];
    const resolver = principalModelResolver({ workingRoot: box.root, trust, launchEnv: {}, dotenv, build: keyEcho, options: {} });
    // The --dotenv file is the only key source: it must reach the call.
    expect((resolver("openai/x", "b", { principal: { userId: "carol" } }) as unknown as { id: string }).id).toBe("sk-dotenv");
    // And it outranks a principal's own user file, as readKeys orders them.
    await writeKey({ workingRoot: box.root, principal: { userId: "alice" }, trust }, "user", "OPENAI_API_KEY", "sk-alice");
    expect((resolver("openai/x", "b", { principal: { userId: "alice" } }) as unknown as { id: string }).id).toBe("sk-dotenv");
  });
});

