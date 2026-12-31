/**
 * GitHub is read by one teammate that can't reach the rest of the web. A worker
 * holding the operator's GitHub reads and `fetch` could read a private
 * repository or `/user/emails` and send it to a URL a page or a comment named;
 * splitting them leaves the read with no way out but its answer. Read through
 * Workforce's own loader, as the host reads the built-in team at start.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readWorkforceRoster } from "@flow-state-dev/workforce/loader";

/** The catalog tools that reach the operator's GitHub. */
const GITHUB_READS = ["readGitHub", "readReviewConversations"];
/** The catalog tools that reach anywhere else on the network. */
const OUTBOUND = ["search", "fetch", "crawl", "bash"];

async function builtInTeam() {
  const folder = fileURLToPath(new URL("..", import.meta.url));
  const { workers } = await readWorkforceRoster({ scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder });
  return workers.map((worker) => ({ id: worker.id, tools: (worker.declared.tools as string[] | undefined) ?? [] }));
}

describe("the built-in team's GitHub worker", () => {
  it("is teammates.github, holding both GitHub reads and the clock", async () => {
    const github = (await builtInTeam()).find((worker) => worker.id === "teammates.github");
    expect(github?.tools).toEqual(expect.arrayContaining([...GITHUB_READS, "currentTime"]));
  });

  it("holds no tool that reaches the rest of the web, so what it reads leaves only as its answer", async () => {
    const github = (await builtInTeam()).find((worker) => worker.id === "teammates.github")!;
    expect(github.tools.filter((tool) => OUTBOUND.includes(tool))).toEqual([]);
  });

  it("is the only worker holding a GitHub read: no teammate holds one beside fetch or search", async () => {
    const team = await builtInTeam();
    expect(team.filter((worker) => worker.tools.some((tool) => GITHUB_READS.includes(tool))).map((worker) => worker.id)).toEqual(["teammates.github"]);
    const researcher = team.find((worker) => worker.id === "teammates.researcher")!;
    expect(researcher.tools).toEqual(expect.arrayContaining(["search", "fetch"]));
  });
});
