/** What this run proves is `goal.md` beside this file. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Locator } from "playwright";
import { createClient } from "@flow-state-dev/client";
import { PROJECTS_FLOW } from "@flow-state-dev/workforce/browser";
import { loadFixture, stopProcessGroup } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { goal } from "../../lib/goal.mts";
import { git, labCheckout, makeRepository, startLab } from "../lab.mts";

const fixture = loadFixture<{ plainProject: string; unignoredProject: string; uncommittedProject: string; goodProject: string }>(import.meta.url);
const USER = "u_goal";

/** A project id the lab's picker would make from `name`, as `lib/new-project.ts` does. */
const idOf = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** A git repository at `dir` with one commit holding a README, and no ignore rule. */
function committedRepository(dir: string, readme: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), readme);
  git(dir, "add", ".");
  git(dir, "-c", "user.email=goal@example.com", "-c", "user.name=goal", "commit", "-q", "-m", "start");
  return dir;
}

/** The text `locator` shows once it appears, or "" when it never does. */
const shownText = (locator: Locator) => locator.waitFor({ timeout: 15_000 }).then(async () => (await locator.textContent()) ?? "", () => "");

await goal("claude-code-style-lab › it checks the repository first", { model: "n/a", issue: "FIX-2403" })
  .control("no-repository-check", { mustFail: ["refused"], alsoRed: ["same-words", "made"] })
  .setup(async ({ scratch, control, check, defer }) => {
    const labBefore = labCheckout();
    defer(() => check("lab-checkout", labCheckout() === labBefore, "the lab's own checkout changed"));

    // The folders the run makes, under names no lab file holds, each with the problem the picker must show.
    const plain = join(scratch, "loose-files");
    mkdirSync(plain, { recursive: true });
    writeFileSync(join(plain, "notes.txt"), "not a repository\n");
    const unignored = committedRepository(join(scratch, "bare-checkout"), "# No ignore rule\n");
    // The rule written but not committed: a run's checkout is cut from the commit, which lacks it.
    const uncommitted = committedRepository(join(scratch, "half-done"), "# Rule not committed\n");
    writeFileSync(join(uncommitted, ".gitignore"), "**/.fsdev/\n");
    const unusable = [
      { name: fixture.plainProject, folder: plain, problem: "is not a git repository" },
      { name: fixture.unignoredProject, folder: unignored, problem: "**/.fsdev/" },
      { name: fixture.uncommittedProject, folder: uncommitted, problem: "Commit the .gitignore change" },
    ];
    const good = makeRepository(join(scratch, "ready-repo"));

    const lab = await startLab(join(scratch, "data"), USER, {
      CLAUDE_CODE_STYLE_HARNESS: "stub",
      CLAUDE_CODE_STYLE_REPOSITORIES: [unignored, uncommitted, good].join(":"),
      GOAL_CONTROL: control,
      AI_GATEWAY_API_KEY: "",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "",
    });
    defer(() => stopProcessGroup(lab.child));

    const fsd = createClient({ userId: USER, baseUrl: lab.origin });
    const session = (await fsd.flow(PROJECTS_FLOW).createSession()).id;
    const act = async (action: string, input: unknown): Promise<{ status: string; output?: any; error?: string }> => {
      const sent = await fsd.flow(PROJECTS_FLOW).send(action, input, { sessionId: session });
      const { status } = await sent.wait();
      const found = (await fsd.sessions.requests(session, { includeResultOutput: true, limit: 50 })).find((r) => r.id === sent.id);
      return { status, output: found?.result?.output, error: found?.result?.error?.message };
    };
    const listed = async (): Promise<string[]> => ((await act("listProjects", {})).output?.projects ?? []).map((p: { id: string }) => p.id);
    return { origin: lab.origin, unusable, good, act, listed };
  })
  .it("the server refuses each unusable repository, and lists none of them", async ({ unusable, act, listed, over, check, evidence }) => {
    for (const { name, folder } of unusable) {
      const made = await act("createProject", { id: idOf(name), title: name, visibility: "private", repository: pathToFileURL(folder).href });
      const words = over(`refused · ${name}: the refusal`, made.error === undefined ? [] : [made.error])[0] ?? "";
      const how = made.status === "completed" ? "made" : `refused with ${JSON.stringify(words.slice(0, 160))}`;
      if (check("refused", made.status !== "completed" && words.includes("repository-unusable"), `${name} (${folder}) was ${how}, not refused repository-unusable`)) {
        evidence(`refused ${name}: ${JSON.stringify(words.slice(0, 90))}`);
      }
    }
    const afterRefusals = await listed();
    for (const { name } of unusable) check("refused", !afterRefusals.includes(idOf(name)), `listProjects holds ${idOf(name)}`);
  })
  .it("the picker shows each problem before Create, with Create off, and makes a listed repository", async ({ origin, unusable, good, listed, check, includes, evidence, defer }) => {
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(30_000);
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(origin);
    const form = page.getByRole("form", { name: "New project" });
    const create = form.getByRole("button", { name: "Create project" });
    const typeIn = async (name: string, folder: string) => {
      await form.getByLabel("Project name").fill(name);
      await form.getByLabel("Repository").fill(pathToFileURL(folder).href);
      await form.getByLabel("Project name").focus(); // leaves the repository field
    };

    for (const { name, folder, problem } of unusable) {
      await typeIn(name, folder);
      const shown = await shownText(form.getByTestId("repository-problem"));
      if (
        includes("same-words", shown, problem, `the problem the picker showed for ${name}`) &&
        check("same-words", await create.isDisabled(), `Create was on for ${name}, whose repository the check refused`)
      ) {
        evidence(`${name}'s problem shown, Create off`);
      }
    }

    await typeIn(fixture.goodProject, good);
    const said = await shownText(form.getByTestId("repository-disclosure"));
    includes("made", said, "worktree", "the picker's line for a listed repository, saying its runs work in worktrees,");
    await create.click();
    await page.getByRole("region", { name: "Choose a project" }).getByRole("button", { name: fixture.goodProject }).waitFor({ timeout: 15_000 }).catch(() => undefined);
    if (check("made", (await listed()).includes(idOf(fixture.goodProject)), `${fixture.goodProject} on a listed repository with the rule was not made`)) {
      evidence(`made ${fixture.goodProject}, and the picker said ${JSON.stringify(said.slice(0, 70))}`);
    }
    check("page-errors", pageErrors.length === 0, pageErrors.join(" | "));
  })
  .run();
