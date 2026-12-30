---
"@flow-state-dev/core": minor
"@flow-state-dev/tools": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/projects": minor
"@flow-state-dev/claude-code": minor
"@flow-state-dev/workstation": minor
---

Text from outside can be checked for attempts to misuse the agent that reads it (FIX-3452). Build one check with `utility.outsideTextCheck({ model: "typesafe-ai/jev" })` and pass it as `outsideText` to `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent` or `claudeCodeHarness`. A flagged text still arrives, with a warning beside it, and the conversation gets an `outside-text` line naming its source, author and score. When no model can answer, the text arrives marked as not checked. Without the option nothing is checked and nothing is said. Workstation turns it on for everyone. It is a warning, not a limit on what an agent may do: files in a checkout, output a command saved to a file, a command Claude Code leaves in the background or watches, and provider-run web search are not checked. Docs: new page `build/outside-text`, after Human in the loop; the fetch, search, crawl, bash and MCP tool pages; the Claude Code page; the core, tools and workforce READMEs.
