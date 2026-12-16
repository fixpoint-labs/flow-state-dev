# Workstream design POCs

Throwaway proofs of concept for the five designs on the "Workstreams spec" page. Not wired into any
package. Run with Node 22.18+ (it strips the types):

```sh
node run.ts          # all options; logs and results.json land in out/
node run.ts D        # one option
```

| File | What it is |
| --- | --- |
| `kernel.ts` | In-memory model of what FSD has: session boards (the real status table), private sessions, FIX-1793 entries (owner writes, members read), a fake GitHub PR |
| `gates.ts` | Gate checks and per-phase work, shared by every option |
| `types.ts` | Pull request, Issue and Project declared as data (B-declared, C, D) |
| `per-type-machines.ts` | The same three types hand-coded, one machine per type (A, B) |
| `runtime.ts` | The declared-type runtime, and the agent that works a board |
| `scenario.ts` | The one scenario and its seven checks |
| `option-*.ts` | One file per option; `C+entry` and `D+entry` are C and D publishing FIX-1793's entry |

The scenario: Jake opens a Project in a shared project; it files an Issue, which files a PR. The PR
walks every phase with two back-moves (CI red while in CI; a new review comment while in CI with an
e2e rerun still running). An agent tries to declare the PR and the Project done early. Alice, a
project member who owns none of it, reads progress twice.

`examples/` shows what an app author would write for the Pull request type under each option,
as sketches against the APIs each option would add. `analysis.html` is the results page.
