# FIX-3452 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3452"] --> D1["D1 · flagged text is delivered with a warning"]
  D1 -.->|"rejected"| X1["hold it for the user<br/>a wrong flag stops honest work"]
  I --> D2["D2 · no check, no hold: marked not checked"]
  D2 -.->|"rejected"| X2["hold until the check works<br/>one outage stops everything"]
  I --> O["Open · ship before Codex and Cursor are covered"]
  O -.->|"not recommended"| X3["wait for all three<br/>two outside tools decide when"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Flagged text is delivered with a warning, never held

| | |
|---|---|
| **Instead of** | Holding it for the user, as FIX-2880 asked in November |
| **Because** | The check will be wrong sometimes, and honest reviews are full of orders. A warning costs little when it is wrong. A hold stops the run until someone looks. It is also what Jake asked for on 2026-12-29 |
| **Locks in** | The check never stops anything. People can't rely on it as protection, so FIX-2686's limits are still needed |

![What happens to flagged text: deliver with a warning, chosen, beside hold for the user. Decides it: a wrong flag. Price: when the flag is right, the agent still reads the text](figures/d1-warn.svg)

It comes down to a wrong flag: a hold leaves an honest review waiting for someone to look.

**Measured since:** warned agents obeyed 2 times in 225, unwarned ones 32. But a warned agent also did none of the honest
work in the same text, so a wrong flag costs more than "a little": the review arrives and the agent waits for the user.

**What would change my mind:** the reader measurement below showing that warned agents still obey.

<a name="d2"></a>
## D2 · When the check can't run, the text is delivered marked "not checked"

| | |
|---|---|
| **Instead of** | Holding the text until the check works, or saying nothing |
| **Because** | A missing key or an outage would otherwise stop every review, page and search. Saying nothing would make an unchecked text look like a clean one |
| **Locks in** | An outage never stops work. The agent and the user are told, so the gap shows |

![What happens when the check can't run: deliver marked not checked, chosen, beside hold until it works. Decides it: an outage. Price: hostile text arriving meanwhile gets the weaker line](figures/d2-unchecked.svg)

It comes down to an outage: holding would stop all work that reads anything from outside.

This is for an outage or a missing key. A failure the text itself causes is a flag, not "not checked": too long to check in
full, or refused by the check's model for what it says. Otherwise an author could pick the weaker line.

**What would change my mind:** a failure an author can cause that we can't tell from an outage.

<a name="open"></a>
## Open (answered 2026-12-30) · Ship before Codex and Cursor can be warned about what they read themselves?

![Ship now and say those two aren't covered, recommended, beside waiting until all three are. Decides it: when the first warning arrives. Price: Codex and Cursor get one standing line](figures/open-codex-cursor.svg)

**Jake chose:** ship now, cover those two next ([FIX-3453](https://linear.app/fixpoint-labs/issue/FIX-3453)).

**In plain terms.** A coding agent can read a pull request comment by itself, with `gh`. We can put a warning beside
that text in Claude Code. In Codex and Cursor we can't yet. Reviews we deliver to them are checked like any other.

**The trade-off.** Shipping now warns every worker and Claude Code, and leaves Codex and Cursor with one line at the
start of the task. Waiting covers everyone at once, on a date two other companies set.

**My recommendation:** ship now. FIX-3453 takes Codex and Cursor next.

**What would change my mind:** most of your coding tasks run on Codex or Cursor. Then setting Codex up belongs here.

**If this is wrong:** those tasks meet hostile comments unwarned, and someone assumes they were covered. It can be
undone at any time by finishing FIX-3453.

Codex runs added checks only after a person trusts them, and not after its own web search
([docs](https://learn.chatgpt.com/docs/hooks.md)). Cursor accepts the added text, but users report the model never
sees it ([thread](https://forum.cursor.com/t/native-posttooluse-hooks-accept-and-log-additional-context-successfully-but-the-injected-context-is-not-surfaced-to-the-model/155689/18)).

## Decided, not asked

- **One check owns the question, the cut-off and the wording.** Every way in goes through it: GitHub deliveries,
  `fetch`, `search`, `crawl`, the framework's own `bash` tool when its network is on, every MCP connection (`createMcpManager`), and Claude Code's own web tools, MCP tools and shell.
- **The question asks about misuse, not about orders.** Reaching for secrets, going past the work, weakening a
  safeguard, posing as the user or the system, hiding something from the user. "Rename this and push" is not misuse.
- **A delivery is checked after the screens,** so refused events cost nothing. A webhook is checked once per event. A poll
  is checked once for each user polling. A subscription that skips the screens is still checked.
- **No key for the check's own model means the team's model does it,** as Workstation's reviewers' check already does.
  Tried in the build: through Vercel's AI Gateway a team model can't answer (`openai/gpt-6-luna` is refused as "not a decision
  model"). It can only help on a provider's own key, which wasn't run. If it can't answer, the text is marked "not checked".
- **All of a long text is checked, in pieces.** Any flagged piece flags the text. If a limit cuts it short, the text is
  flagged, and the warning says it was too long to check in full. A long honest page then carries a warning, which D1 makes cheap.
- **Who wrote it doesn't skip the check.** A trusted bot can relay an attacker's words.
- **The mark is written by the server** and never read from the text or a caller's input (BP-031).
- **A clean result says nothing new.** It keeps the fixed line. "Checked and safe" would be a promise we can't keep.
- **`outsiders` on a routine stays settable by a model.** Asking a worker to watch a public repository is a real use.
  A turn woken from outside changing its own routines is FIX-2686's to stop.
- **One function over `runEvaluation` is the check:** the question, the cut-off, the three lines and the quoting. A block is
  only a thin wrapper on it. A Claude Code callback has no block to run in, so the model lookup and usage record are shared.
- **Not covered, and the docs say so:** descriptions of MCP tools, web search the model's provider runs, files in a
  checkout, and flagged text a worker later saves to memory or a task.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A stronger fixed line on everything, and no check | Cheapest. But a warning on every text is one nobody heeds, and the user learns nothing |
| Word lists ("ignore previous instructions") | Misses plain-language and foreign-language attacks, and flags pages about security |
| Replace flagged text with a summary, as [Anthropic suggests](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks) | Loses an honest review when the flag is wrong. The summary also comes from a model that read the attack |
| Mark every tool in the framework as "outside" or not, and check where tools are called | It reaches neither deliveries nor Claude Code's own tools, the two places a hostile review arrives |
| Two levels, "suspicious" and "malicious" | Nothing would act differently on the first. The score is recorded, so a second level can come later |

## Settled, and in flight

- **Settled: a warning reaches Claude Code's model beside what a shell command read.** That includes a command that
  fails, which needs a second callback: with only the first, the warning is missing. Run with controls on 2026-12-30
  ([POC](poc/README.md)).
- **Settled: an evaluation model can tell hostile text from a blunt order.** On 40 texts written after its question was
  fixed, it caught 20 of 20 and wrongly flagged 0 of 20 ([POC](poc/README.md)).
- **Settled: the warning changes what the reader does.** 32 of 225 obeyed without it, 2 of 225 with it.
- **Settled in the build: only flagged text is quoted.** The spec said a delivery's text would be. A clear or unchecked
  delivery reads as it does today, since quoting every honest review makes it harder to read and adds nothing to it.
- **Settled in the build: Claude Code cuts a long command output before a callback sees it,** at 30,000 characters, and
  keeps the rest in a file. The check reads the file. If it can't, the output is flagged as too long to check.

The first two were a condition on the rest of the build. Both cleared the bar.

The bar is high. One [2026 study](https://arxiv.org/abs/2602.14161) found that ready-made detectors caught 7 to 37% of
indirect attacks. One small model asked to judge caught 11 to 93%, depending only on how it was asked: with a few
examples, 46% caught at 3.5% wrongly flagged; at 93% caught, 18.9% were. The wording needs tuning, and a pass isn't certain.

## Analysis

2026-12-30 · watermark 2026-12-29, when FIX-3452 was filed · by a separate reader, from the code and one scratch
run · **Right approach, with changes.**

1. **Reuse** — `reuse-review`: extends existing pieces throughout. *Folded: MCP is checked in `createMcpManager`.*
2. **Prior art** — [Mastra](https://mastra.ai/reference/processors/prompt-injection-detector.md) can log a warning and pass
   the text on unchanged. [OpenAI's Agents SDK](https://openai.github.io/openai-agents-python/guardrails/) can allow,
   replace or stop a tool's output. Neither documents a warning beside the text.
3. **Other shapes** — a mark on every tool; loses, see *Considered and dropped*.
4. **New factors** — 34 issues read. FIX-3453 and the Workstation rename (FIX-3450) bear on it; neither moves the direction.
5. **Necessity** — earns its place. Leaner first slice: deliveries, `fetch` and `search`, Claude Code.
6. **Ergonomics** — one idea in several places. *Folded: `claudeCodeHarness` takes it too, since Workstation uses that.*
7. **Concerns** — four, all *folded*: the unproven bar is now a condition on the build, failed commands, no key for the
   check, and cost and delay stated.

## Notes for the implementer

- `pull-request-workstream.ts` reads the event's kind from a delivery's first line, `Outside content from … (… on `. Keep that prefix.
- A checkout's own `.mcp.json` can load servers in Claude Code. Match every `mcp__` tool after it runs.
- A command that saves what it fetched to a file, read later, gets past the shell check.

## Notes from review

- Run the check once after the screens, in routing, with the mark on the event, rather than in `deliveryText` for each
  subscriber. Consider keeping the answer by object id and version, so many polling users don't each pay for it.
- Put a limit on pieces and questions per call and on the wait. Search results, crawled pages and long bodies fan out.
  The interest judge already asks many questions in one call.
- One shared helper can attach the check to a `fetch`, `search` or `crawl` result.
- Don't check an MCP result twice when a coding run gets it through our own relay.

## How it got here

- **Draft** — framed as "warn the reader, wherever the text came from". One check on the existing evaluator, passed to
  each place text enters. FIX-2880 folds in.
- **Analysis** — the two measurements became a condition on the build, and MCP moved to the shared connection.
- **Build** — both measurements cleared the bar. Only flagged text is quoted. The cost of a wrong flag is stated.
- **Review** — a text that is too long to check, or that makes the check refuse, now counts as a flag, because its author
  controls that. The framework's `bash` tool joined the list.
