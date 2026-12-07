/**
 * Refusing what cannot work, before anything is claimed.
 *
 * Its own module so the guards can be executed by a suite rather than read.
 * **Nothing here reads the environment.** A guard takes the value and the name
 * to blame it on, so the same rule serves a host calling `harnessManager`
 * directly and one that read the value out of `process.env`.
 */
import path from "node:path";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { repositoryIdentity, resolvesToCommit } from "@flow-state-dev/workspace";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * Where the HOST's own code lives, as repository identities.
 *
 * **The host says; this module does not guess.** `import.meta.url` names where
 * the package was installed, not the host, and `process.cwd()` resolves to no
 * repository in a service unit or a container whose `WORKDIR` is elsewhere.
 * So `dispatcher` is required, with no default: a host started from its
 * checkout passes `process.cwd()`, one whose code spans more than one place
 * passes a list, and one with no repository passes `[]`.
 */
function dispatcherIdentities(variable: string, dispatcher: readonly string[]): string[] {
  return dispatcher.map((where) => {
    const identity = repositoryIdentity(where);
    if (identity !== undefined) return identity;
    // **"I cannot tell" is refused, not treated as safe.** This guard refuses on
    // a MATCH, so an unresolvable host would silently pass. A host with no
    // repository says so with `[]`.
    throw new Error(
      `[harness-manager] the host location "${where}" given as \`dispatcher\` is not ` +
        `inside a git repository, so this guard cannot tell whether ${variable} is the ` +
        `host's own repository. Refusing rather than permitting: the check only refuses ` +
        `on a match, so an unidentifiable host would silently pass and the fence against ` +
        `a run editing the thing that dispatched it would be off. Pass the directory the ` +
        `host's own code lives in, or \`[]\` if this host genuinely has no repository ` +
        `(a built artifact, say).`,
    );
  });
}

/**
 * Refuse a repository that is the one this process is running from. One
 * function, so every caller compares repository identities, not paths.
 */
export function assertDistinctRepository(
  variable: string,
  repo: string,
  dispatcher: string | readonly string[],
): void {
  const theirs = repositoryIdentity(repo);
  if (theirs === undefined) {
    // Refused here: provisioning would only find it after a claim, and spend
    // every retry on it.
    throw new Error(
      `[harness-manager] ${variable} (${repo}) is not a git repository — it does not exist, or ` +
        "it is an ordinary directory. Checkouts are cut from it with `git worktree add`, " +
        "so this fails on every attempt and no retry can fix it.",
    );
  }

  // Only a MATCH is a refusal. **An empty list is the host saying it has no
  // repository of its own** (see `dispatcherIdentities`).
  const mine = typeof dispatcher === "string" ? [dispatcher] : dispatcher;
  if (dispatcherIdentities(variable, mine).includes(theirs)) {
    throw new Error(
      `[harness-manager] ${variable} (${repo}) is the repository the host itself lives in ` +
        "— a different path inside it, another of its worktrees, or a symlink to it is " +
        "still the same repository. The point is a run driving ANOTHER repository rather " +
        "than editing the thing that dispatched it. If this is wrong, the host's own " +
        "location is what to correct: it defaults to the process's working directory, " +
        "and a host that runs from elsewhere passes its root as the third argument.",
    );
  }
}


/**
 * Refuse a checkout root the host cannot hold checkouts under.
 *
 * Otherwise a root that is a file, read-only or denied is only found by
 * `acquireCheckout` after the claim, and every retry is spent on it.
 * **Created, not inspected**: `mkdirSync` with `recursive` succeeds on an
 * existing directory and throws when the path or an ancestor is a file. Then
 * a probe child is created and removed, because an existing directory can
 * still refuse writes.
 *
 * **If a check is ever added between the probe's create and remove**, move the
 * removal into a `finally` first: today no statement sits there to throw.
 */
export function assertCheckoutRootUsable(root: string, variable = "workspace.root"): void {
  try {
    mkdirSync(root, { recursive: true });
    // `mkdtemp`, so two managers constructed at once never collide on the probe.
    const probe = mkdtempSync(path.join(root, ".conductor-probe-"));
    rmSync(probe, { recursive: true, force: true });
  } catch (error) {
    throw new Error(
      `[harness-manager] ${variable} "${root}" cannot hold checkouts: ` +
        `${errorText(error)}. Each run cuts a fresh ` +
        `worktree beneath it, and that happens after the task is claimed — so an unusable ` +
        `root spends the whole retry budget on a host misconfiguration without ever ` +
        `running the agent.`,
    );
  }
}

/**
 * Refuse a base ref the target repository does not have.
 *
 * `provisionCheckout` hands it to `git worktree add`, so a typo fails every
 * attempt after the claim. Checked through `resolvesToCommit` from
 * `@flow-state-dev/workspace`, the package that later cuts the worktree.
 * `variable` names the setting in the message (`workspace.baseRef` when
 * reached programmatically).
 */
export function assertBaseRefExists(
  repo: string,
  baseRef: string,
  variable = "CONDUCTOR_BASE_REF",
): void {
  if (!resolvesToCommit(repo, baseRef)) {
    throw new Error(
      `[harness-manager] ${variable} "${baseRef}" does not resolve to a commit in ${repo}. ` +
        "A fresh checkout is cut from it with `git worktree add`, so every attempt would " +
        "fail there and spend the task's whole retry budget on a name no retry can fix.",
    );
  }
}

/**
 * The largest delay the timer paths honour. Node's timers are 32-bit
 * *signed*: above `2**31 - 1` a delay is clamped to 1ms and fires at once,
 * while `AbortSignal.timeout` only throws above `2**32 - 1`.
 */
export const MAX_TIMER_MS = 2_147_483_647;


/**
 * A positive, finite, whole number of milliseconds a timer will honour, at
 * most {@link MAX_TIMER_MS}.
 *
 * Every door reaches it: a host passes `runTimeoutMs` directly, or reads it
 * from the environment through `Number()`, where `"abc"` is `NaN`. `NaN`,
 * negative, fractional, zero and over-large values would each throw or fire
 * at once mid-run, after the claim, and charge the task an attempt; refused
 * at construction, they become a message before anything is claimed.
 */
export function assertPositiveInt(label: string, value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_TIMER_MS) {
    throw new Error(
      `[harness-manager] ${label} must be a positive whole number no greater than ` +
        `${MAX_TIMER_MS}; got ${String(value)}. Left unchecked this is not caught until a ` +
        "claimed attempt hands it to a timer and throws, charging a config error to the " +
        "task once per retry.",
    );
  }
  return value;
}
