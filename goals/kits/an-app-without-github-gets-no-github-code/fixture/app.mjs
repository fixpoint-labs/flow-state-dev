/**
 * An app on workforce, run with plain node from the empty folder its packages were installed in.
 * `node app.mjs <case> [comment]`; one JSON line on stdout. The cases:
 * - `without`: `workforce()` alone, and one signed GitHub review to the webhook address.
 * - `with`: `github()` and the `workItems()` it needs beside it, a session following the pull request, and the same review twice.
 * - `refused`: `workforce({ github })`.
 */
import { createHmac } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, createWebhookTransportAdapter, githubWebhookVerifier, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { messageReceivedEntry, subscribe, subscriptionResources, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry, WORKER_MESSAGES_PATTERN } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";

const [, , run, comment = ""] = process.argv;
const HERE = dirname(fileURLToPath(import.meta.url));
const SECRET = "goal-webhook-secret";
const say = (answer) => console.log(JSON.stringify(answer));

if (run === "refused") {
  try {
    workforce({ github: { provider: {} } });
    say({ refused: null });
  } catch (error) {
    say({ refused: error.message });
  }
  process.exit(0);
}

// Loaded only here: `without` must run in a folder where neither package is installed.
const gitHubPackage = run === "with" ? await import("@flow-state-dev/github") : undefined;
const workItemsPackage = run === "with" ? await import("@flow-state-dev/work-items") : undefined;
/** GitHub's REST API, as far as this app asks it: one public repository, and who the user is. */
const answers = { "/user": { login: "alice-gh", id: 1 }, "/repos/acme/api": { full_name: "acme/api", private: false } };
const provider = gitHubPackage?.githubSubscriptionProvider({
  token: () => "token",
  fetch: async (url) => {
    const body = answers[new URL(url).pathname];
    return new Response(JSON.stringify(body ?? { message: "Not Found" }), { status: body === undefined ? 404 : 200 });
  },
});

const doorInput = z.object({ message: z.string() });
const door = handler({ name: "coder-door", inputSchema: doorInput, execute: async () => "ok" });
const follow = handler({
  name: "follow",
  inputSchema: z.object({ thread: z.string() }),
  resources: subscriptionResources,
  execute: async ({ thread }, ctx) => subscribe(ctx, [provider], { provider: "github", thread, interest: "its reviews" }),
});
const coder = workerFlow(
  (installation) =>
    defineFlow({
      kind: "coder",
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources, ...workerMessagesResources, ...subscriptionResources },
      actions: {
        respond: { inputSchema: doorInput, block: door, userMessage: (input) => input.message },
        follow: { inputSchema: z.object({ thread: z.string() }), block: follow },
      },
      internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "coder" }) } },
      task: { actions: { onTaskReceived: workerTaskEntry({ name: "coder-task", turn: door }) } },
    }),
  { roles: ["contributor"] },
);

const state = createFlowState({
  kits: [workforce({}), ...(gitHubPackage === undefined ? [] : [workItemsPackage.workItems(), gitHubPackage.github({ provider })])],
  folders: { scopes: [{ path: HERE, scope: "folder" }], trusted: (root) => root === HERE },
  fill: { [workforce.slots.workerFlows]: { coder } },
  stores: { default: { primary: inMemoryStores() } },
  resolvePrincipal: (context) =>
    context.source === "webhook" ? { userId: "github-app", orgId: "acme" } : { userId: context.request?.headers.get("x-user") ?? "alice", orgId: "acme" },
  adapters: [
    createWebhookTransportAdapter({
      providers: {
        github: {
          verify: githubWebhookVerifier(SECRET),
          eventType: (_payload, headers) => headers.get("x-github-event"),
          deliveryId: (_payload, headers) => headers.get("x-github-delivery") ?? undefined,
        },
      },
    }),
  ],
});
const router = await state.getRouter();
const runtime = await state.getRuntime();

/** One signed review of acme/api#412 by a member, saying `comment`. */
async function deliver(delivery) {
  const raw = JSON.stringify({
    action: "submitted",
    review: { id: 9201, user: { login: "bob", id: 3007, type: "User" }, body: comment, state: "changes_requested", submitted_at: "2026-11-05T10:05:00Z", html_url: "https://github.com/acme/api/pull/412#pullrequestreview-9201", author_association: "MEMBER" },
    pull_request: { number: 412, title: "Rename the handler", state: "open", html_url: "https://github.com/acme/api/pull/412", user: { login: "alice-gh", id: 1, type: "User" } },
    repository: { full_name: "acme/api", private: false, html_url: "https://github.com/acme/api" },
    sender: { login: "bob", id: 3007, type: "User" },
  });
  const request = new Request("http://localhost/api/flows/github-service/webhooks/github", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "pull_request_review",
      "x-github-delivery": delivery,
      "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`,
    },
    body: raw,
  });
  return (await router.POST(request, { params: { path: ["github-service", "webhooks", "github"] } })).status;
}

/** Wait until no request runs, twice in a row. */
async function settled() {
  for (let quiet = 0, i = 0; quiet < 3; i += 1) {
    if (i > 2_000) throw new Error("a request never finished");
    const running = (await runtime.stores.request.list({})).some((r) => !["suspended", "pending"].includes(r.status) && r.finalizedAtMs == null);
    quiet = running ? 0 : quiet + 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

if (run === "without") {
  say({ flows: state.meta.flowKeys, status: await deliver("delivery-1") });
} else {
  const created = await router.POST(
    new Request("http://localhost/api/flows/coder/sessions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user": "alice" },
      body: JSON.stringify({ userId: "alice", state: { workerId: "eng.coder" } }),
    }),
    { params: { path: ["coder", "sessions"] } },
  );
  const { session } = await created.json();
  const followed = await runAction({
    flow: runtime.registry.get("coder"),
    actionName: "follow",
    input: { thread: "github:acme/api#412" },
    userId: "alice",
    orgId: "acme",
    sessionId: session.id,
    stores: runtime.stores,
    runtimeConfig: { ...runtime.runtimeConfig },
  });
  const statuses = [await deliver("delivery-1"), await deliver("delivery-2")];
  await settled();
  const stored = await runtime.stores.resourceState.getByPrefix("user", "alice:~org:acme", WORKER_MESSAGES_PATTERN.replace("*", ""));
  const messages = Object.values(stored).map((entry) => entry.state).filter((message) => message.toSession === session.id);
  say({
    flows: state.meta.flowKeys,
    followed: followed.output,
    error: followed.error === undefined ? undefined : String(followed.error),
    statuses,
    messages: messages.length,
    carrying: messages.filter((message) => JSON.stringify(message).includes(comment)).length,
    from: messages.map((message) => message.from),
  });
}
await state.dispose();
process.exit(0);
