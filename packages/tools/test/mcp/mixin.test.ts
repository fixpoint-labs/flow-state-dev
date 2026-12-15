import { describe, it, expect, vi } from "vitest";
import { createMcpMixin } from "../../src/mcp/mixin";
import { createMcpManager } from "../../src/mcp/manager";
import { MCP_TOOL_META } from "../../src/mcp/types";
import { createMockClientFactory, fakeMcpTool, linearConfig } from "./fixtures";

describe("createMcpMixin", () => {
  it("returns a defineMixin-branded object named 'mcp'", () => {
    const mixin = createMcpMixin({ servers: [linearConfig] });
    expect((mixin as any).__brand).toBe("Mixin");
    expect(mixin.name).toBe("mcp");
  });

  it("exposes tools and guidance presets with tools+guidance default", () => {
    const mixin = createMcpMixin({ servers: [linearConfig] });
    const presets = (mixin as any).__presetDefs;
    expect(Object.keys(presets).sort()).toEqual(["default", "guidance", "tools"]);
    expect(presets.default).toEqual(["tools", "guidance"]);
  });

  it("contributes requestStateSchema with disabledTools + disabledServers", () => {
    const mixin = createMcpMixin({ servers: [linearConfig] });
    const schema = (mixin as any).requestStateSchema;
    expect(schema).toBeDefined();
    const parsed = schema.parse({ mcp: { disabledTools: ["x"] } });
    expect(parsed.mcp.disabledTools).toEqual(["x"]);
  });

  it("enriches tool descriptions with prefix by default", async () => {
    const { factory } = createMockClientFactory({
      linear: { list_issues: fakeMcpTool("list_issues", "List issues") },
    });
    const mixin = createMcpMixin({
      manager: createMcpManager({ servers: [linearConfig], _createClient: factory }),
    });
    const toolsFn = (mixin as any).__presetDefs.tools.tools;
    const tools = await toolsFn({ request: { state: {} }, session: { state: {} } });
    expect(tools[0].description).toBe("[linear] List issues");
    expect((tools[0] as any)[MCP_TOOL_META].mcp.server).toBe("linear");
  });

  it("applies filterTools to narrow tools based on request state", async () => {
    const { factory } = createMockClientFactory({
      linear: {
        list_issues: fakeMcpTool("list_issues", "List"),
        create_issue: fakeMcpTool("create_issue", "Create"),
      },
    });
    const mixin = createMcpMixin({
      manager: createMcpManager({ servers: [linearConfig], _createClient: factory }),
    });
    const toolsFn = (mixin as any).__presetDefs.tools.tools;
    const tools = await toolsFn({
      request: { state: { mcp: { disabledTools: ["mcp__linear__list_issues"] } } },
      session: { state: {} },
    });
    expect(tools.map((t: any) => t.name)).toEqual(["mcp__linear__create_issue"]);
  });

  it("renders the guidance context block from the live catalog", async () => {
    const { factory } = createMockClientFactory({
      linear: { list_issues: fakeMcpTool("list_issues", "List") },
    });
    const mixin = createMcpMixin({
      manager: createMcpManager({ servers: [linearConfig], _createClient: factory }),
    });
    // Connect first so catalog is populated
    await (mixin as any).__presetDefs.tools.tools({
      request: { state: {} },
      session: { state: {} },
    });
    const contextEntries = (mixin as any).__presetDefs.guidance.context;
    const ctx = { request: { state: {} }, session: { state: {} } };
    const first = contextEntries[0](null, ctx);
    expect(first.mcp).toContain("## MCP Tools");
    expect(first.mcp).toContain("linear");
    expect(first.mcp).toContain("Project management");
  });

  it("honors a custom formatGuidance", async () => {
    const mixin = createMcpMixin({
      servers: [linearConfig],
      formatGuidance: () => "custom guidance",
    });
    const ctx = { request: { state: {} }, session: { state: {} } };
    const out = (mixin as any).__presetDefs.guidance.context[0](null, ctx);
    expect(out).toEqual({ mcp: "custom guidance" });
  });

  it("honors enrichDescriptions: false by passing the original description through", async () => {
    const { factory } = createMockClientFactory({
      linear: { list_issues: fakeMcpTool("list_issues", "List issues") },
    });
    const mixin = createMcpMixin({
      manager: createMcpManager({ servers: [linearConfig], _createClient: factory }),
      enrichDescriptions: false,
    });
    const tools = await (mixin as any).__presetDefs.tools.tools({
      request: { state: {} },
      session: { state: {} },
    });
    expect(tools[0].description).toBe("List issues");
  });

  it("does not compound enrichment across repeated preset calls", async () => {
    const { factory } = createMockClientFactory({
      linear: { list_issues: fakeMcpTool("list_issues", "List issues") },
    });
    const mixin = createMcpMixin({
      manager: createMcpManager({ servers: [linearConfig], _createClient: factory }),
    });
    const toolsFn = (mixin as any).__presetDefs.tools.tools;
    const ctx = { request: { state: {} }, session: { state: {} } };

    const first = await toolsFn(ctx);
    const second = await toolsFn(ctx);
    const third = await toolsFn(ctx);

    expect(first[0].description).toBe("[linear] List issues");
    expect(second[0].description).toBe("[linear] List issues");
    expect(third[0].description).toBe("[linear] List issues");
  });
});
