#!/usr/bin/env bash
# FIX-3170 spec POC (throwaway): every place in the repository that still names an old way of
# running Teammates, each classified. Exits 1 on any unclassified hit, so a new one can't hide.
#   bash specs/issues/FIX-3170/poc/old-ways/sweep.sh            # the sweep
#   bash specs/issues/FIX-3170/poc/old-ways/sweep.sh --control  # plants an unclassified hit: must exit 1
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
PATTERN='TEAMMATES_(APP|WORKDIR|STORE|RUNS|TREE|PORT)\b|labs/teammates([/"'"'"'`[:space:]]|$)|teammates\.json|\.teammates/'
# --control plants an old name in a fresh scratch folder outside the repository (never the tree),
# finds it with the same pattern, and adds it to the hits as if it sat at goals/zz-sweep-control.mts.
planted=""
if [ "${1:-}" = "--control" ]; then
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  mkdir -p "$scratch/goals"
  echo 'process.env.TEAMMATES_WORKDIR' > "$scratch/goals/zz-sweep-control.mts"
  planted=$(grep -rlE "$PATTERN" "$scratch" | sed "s|^$scratch/||" || true)
  [ -n "$planted" ] || { echo "control: the pattern missed the planted name"; exit 2; }
fi
classify() {
  case "$1" in
    goals/app-kit/a-plugin-tab-in-teammates/*|docs/contributing/teammates-from-a-checkout.md|packages/teammates/package.json) echo "fix-3170" ;;
    apps/super-app/*) echo "fix-3199" ;;
    apps/docs/*|docs/contributing/docs-revamp/*|.changeset/*|*/CHANGELOG.md) echo "release-docs" ;;
    packages/teammates/server/kit.ts|packages/app/src/host/cli/cli.ts|packages/*/test/*|goals/teammates-lab/runs-from-its-folder/*) echo "the-refusal" ;;
    *) echo "UNCLASSIFIED" ;;
  esac
}
hits=$(git grep -lE "$PATTERN" -- . ':!specs' ':!docs/internal' ':!pnpm-lock.yaml' || true)
[ -n "$planted" ] && hits=$(printf '%s\n%s' "$hits" "$planted")
bad=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  c=$(classify "$f"); echo "$c	$f"
  [ "$c" = "UNCLASSIFIED" ] && bad=1
done <<< "$hits"
echo "---"; printf '%s\n' "$hits" | sed '/^$/d' | wc -l | sed 's/^ */files: /'
exit $bad
