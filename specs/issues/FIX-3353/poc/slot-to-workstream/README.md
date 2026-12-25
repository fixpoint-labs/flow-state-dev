# POC: a plugin's slot fill turns the workstream on

Experimental evidence for [FIX-3353](../../SPEC.md). Not production code.

It asks two questions. Can Teammates build the Pull Request workstream from a slot a plugin
fills, when that kit is built before the fills are resolved? And which screens drop a review, with
one GitHub account and with two?

`slot.patch` is the smallest change to `packages/teammates` that answers the first. It also hands
the existing goal's scripted reviewer in through a plugin-shaped kit. From the repository root,
with `FSDEV_*` unset:

```bash
git apply specs/issues/FIX-3353/poc/slot-to-workstream/slot.patch
pnpm tsx specs/issues/FIX-3353/poc/slot-to-workstream/run.mts
git apply -R specs/issues/FIX-3353/poc/slot-to-workstream/slot.patch
```

It showed, on 2026-12-23 at `963b5a73f7`, seven of seven:

| Checked | Result |
|---|---|
| The slot filled by a plugin-shaped kit | The Pull Request workstream is served |
| The slot unfilled | It isn't |
| Two fills | The start is refused, naming both kits |
| One GitHub account, a review by it | Dropped: `the subscriber's own action` |
| Two accounts | The own-account screen lets it through |
| Two accounts, nobody on the reviewers list | Dropped: `"operator" isn't a trusted reviewer` |
| Two accounts, the operator on the list | Heard |

With the patch applied, `goals/workstream-kit/pull-request-reviewed-to-merge/run.mts` also passes, all
three legs. Its control wasn't re-run there.

It does not show the final slot contract: here the fill is the whole act, as the option took, and
in the spec the plugin only judges ([D2](../../DECISIONS.md#d2)). So its pass, and the goal's, cover the
slot reaching the workstream and nothing past it. Nor does it load a packed plugin,
or build the fix for the dropped review.
