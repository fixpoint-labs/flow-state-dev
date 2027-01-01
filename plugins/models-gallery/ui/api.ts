/** What the page reads and changes: the public list, the models Workstation may use (its own setting), and which teammate runs on which. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { type Account, type Catalog, type Mine, type Model, sameModel, type Saved, savedLists, type Served, STALE, waits, withModel } from "./rules";

export type Shown = Model & { readonly served: Served };
export interface Teammate {
  readonly id: string;
  readonly name: string;
  /** The model it was given, or `null` while it runs on the team's. */
  readonly model: string | null;
}
export interface Enabled extends Mine {
  /** `waiting`: saved, and in use after a restart. `blocked`: no key reaches it. */
  readonly state: "ready" | "waiting" | "blocked";
}
/** Each change resolves with nothing when it was made, or with why not in words. */
type Done = Promise<string | undefined>;
export interface Gallery {
  readonly at: number | null;
  /** The public list is missing, old or only partly read, so it is read again when the page opens. */
  readonly due: boolean;
  readonly models: readonly Shown[];
  readonly mine: readonly Enabled[];
  /** The teammates that can be given a model. */
  readonly team: readonly Teammate[];
  readonly teamModel: string;
  /** Settings names models to answer when one can't, and those are paid for. */
  readonly backups: boolean;
  /** Why the list of models can't be changed from here, or `null`. */
  readonly locked: string | null;
  readonly turnOn: (id: string, first?: Account) => Done;
  readonly turnOff: (id: string) => Done;
  /** Give each teammate its model, or `null` to have it follow the team's again. Stops at the first refusal and says who that was. */
  readonly give: (gifts: readonly { readonly worker: string; readonly model: string | null }[]) => Done;
}

const ROSTER = "workforce-roster";
/** Settings and the team change seldom, so they are read less often than a conversation. */
const EVERY = { every: 5_000 };
type Listed = { id: string; flow: string; name: string | null; settings: { model?: unknown }; shownSettings: readonly string[] };
type Context = { model: string; models: readonly { id: string; available: boolean }[] };
type Settings = { app: Saved | null; folderTrusted: boolean };

const nameOf = ({ id, name }: Listed) => name ?? id.slice(id.lastIndexOf(".") + 1);

/** One change to the list at a time: each reads the whole list and saves it again, so two at once would lose one. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const next = last.then(change);
  last = next.catch(() => undefined);
  return next;
}

/** Everything the page draws. `gallery` is undefined until each part was read once. */
export function useGallery(): { readonly gallery: Gallery | undefined; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const runRoster = useRun(ROSTER);
  const context = useLive<Context>("lab-context", "context", {}, EVERY);
  // Only whoever runs Workstation may read these. Everyone else is refused, and can look and not change the list.
  const settings = useLive<Settings>("app-admin", "settings", {}, EVERY);
  const { user, folder } = settings.value?.app ?? {};
  const order = folder?.routeOrder ?? user?.routeOrder;
  const first = { ...(user?.routeFirst ?? {}), ...(folder?.routeFirst ?? {}) };
  const list = useLive<{ catalog: (Catalog & { models: readonly Shown[] }) | null }>("models-gallery", "show", { ...(Array.isArray(order) && order.length > 0 ? { order } : {}), first }, { every: 60_000 });
  const roster = useLive<Listed[]>(ROSTER, "roster", {}, EVERY);
  const refresh = () => [context, settings, list, roster].forEach((one) => one.refresh());

  const saveModel = useCallback(
    (id: string, on: boolean, first?: Account): Done => inTurn(async () => {
      try {
        // Read right before the save, which replaces the whole of the folder's settings.
        const now = (await client.view(viewRef("app-admin", "settings"), {} as never)).value as Settings;
        const value = withModel(now.app, id, on, first);
        const save = async (flow: string) =>
          (await client.flow(flow).send("saveSettings", { scope: "folder", value }, { sessionId: newId("models-gallery") })).result({ pollMs: 100 });
        // The guarded save applies at once. A Workstation without it, or a page opened without its start secret, waits for a restart.
        const running = ((await client.view(viewRef("lab-context", "context"), {} as never)).value as Context).models.map((one) => one.id);
        const live = waits(now.app, value, running) ? undefined : await save("app-admin-guarded").catch(() => undefined);
        const done = live?.status === "completed" ? live : await save("app-admin");
        return done.status === "completed" ? undefined : (done.error?.message ?? "Workstation didn't save that.");
      } catch (error) {
        return `Workstation didn't confirm that. ${errorText(error)}`;
      } finally {
        settings.refresh();
        context.refresh();
      }
    }),
    [client, settings.refresh, context.refresh],
  );

  const gallery = useMemo((): Gallery | undefined => {
    if (context.value === undefined || roster.value === undefined || list.value === undefined || !settings.answered) return undefined;
    const { model: teamModel, models: running } = context.value;
    const { added, off } = savedLists(settings.value?.app);
    const everyone = roster.value.map((one) => ({ ...one, model: typeof one.settings.model === "string" && one.settings.model !== "" ? one.settings.model : null }));
    const chosen = everyone.filter((one) => one.shownSettings.includes("model") && one.flow !== "coder");
    // One that was taken off the list still runs until a restart, so it isn't shown as on.
    const gone = (id: string) => !sameModel(id, teamModel) && off.some((one) => sameModel(one, id));
    const all = [teamModel, ...[...running.map((one) => one.id), ...added].filter((id) => !gone(id)), ...chosen.flatMap((one) => one.model ?? [])];
    const mine = all
      .filter((id, at) => all.findIndex((other) => sameModel(other, id)) === at)
      .map((id): Enabled => {
        const live = running.find((one) => sameModel(one.id, id));
        return {
          id: live?.id ?? id,
          team: sameModel(id, teamModel),
          users: chosen.filter((one) => sameModel(one.model ?? teamModel, id)).map(nameOf),
          state: live === undefined ? "waiting" : live.available ? "ready" : "blocked",
        };
      });
    const at = list.value.catalog?.at ?? null;
    const models: readonly Shown[] = list.value.catalog?.models ?? [];
    return {
      at,
      due: at === null || Date.now() - at > STALE || models.some((one) => one.served.unread),
      models,
      mine,
      team: chosen.map((one) => ({ id: one.id, name: nameOf(one), model: one.model })),
      teamModel,
      backups: [folder?.backupModels ?? user?.backupModels].flat().some((one) => typeof one === "string"),
      locked:
        settings.value === undefined
          ? "Only whoever runs Workstation can add a model."
          : settings.value.folderTrusted
            ? null
            : "This folder isn't trusted yet, so its settings can't be changed. You can trust it in Settings.",
      turnOn: (id, first) => saveModel(id, true, first),
      turnOff: (id) => saveModel(id, false),
      give: async (gifts) => {
        try {
          for (const { worker, model } of gifts) {
            try {
              if (model !== null) {
                await runRoster("edit", { id: worker, settingsPatch: { model } });
                continue;
              }
              // A patch can set a model and not clear one, so the settings are saved whole without it, read right before.
              const now = (await client.view(viewRef(ROSTER, "roster"), {} as never)).value as Listed[];
              const { model: _model, ...settings } = now.find((one) => one.id === worker)?.settings ?? {};
              await runRoster("edit", { id: worker, settings });
            } catch (error) {
              return `${chosen.filter((one) => one.id === worker).map(nameOf)[0] ?? "That teammate"} wasn't changed. ${errorText(error)}`;
            }
          }
          return undefined;
        } finally {
          roster.refresh();
        }
      },
    };
  }, [context.value, roster.value, list.value, settings.value, settings.answered, user, folder, saveModel, client, runRoster, roster.refresh]);

  const failed = context.failed ?? roster.failed ?? list.failed;
  return { gallery, failed, refresh };
}

/** Fetches the public list again: by itself when the page opens on none or an old one, and when asked. */
export function useFetched(due: boolean | undefined, landed: () => void) {
  const run = useRun("models-gallery");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const began = useRef(false);
  const running = useRef(false);
  const fetchAgain = useCallback(async () => {
    // The page and its Free tab can both ask as they open.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await run("refresh");
      landed();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [run, landed]);
  // Fetches from the network, once each time the page opens, so nobody has to press Refresh to see today's list.
  useEffect(() => {
    if (due === undefined || began.current) return;
    began.current = true;
    if (due) void fetchAgain();
  }, [due, fetchAgain]);
  return { busy, problem, fetchAgain };
}
