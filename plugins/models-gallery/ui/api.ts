/** What the page reads and changes: the public list, the models Teammates may use (its own setting), and which teammate runs on which. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { type Catalog, type Mine, type Model, sameModel, type Saved, savedModels, type Served, STALE, withModel } from "./rules";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";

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
  readonly models: readonly Shown[];
  readonly mine: readonly Enabled[];
  /** The teammates that can be given a model. */
  readonly team: readonly Teammate[];
  readonly teamModel: string;
  /** Why the list of models can't be changed from here, or `null`. */
  readonly locked: string | null;
  readonly turnOn: (id: string) => Done;
  readonly turnOff: (id: string) => Done;
  /** Give each teammate its model. Stops at the first refusal and says who that was. */
  readonly give: (gifts: readonly { readonly worker: string; readonly model: string }[]) => Done;
}

const ROSTER = "workforce-roster";
type Listed = { id: string; flow: string; name: string | null; settings: { model?: unknown }; shownSettings: readonly string[] };
type Context = { model: string; models: readonly { id: string; available: boolean }[]; pinned: readonly { setting: string; variable: string }[] };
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
  const client = usePageClient();
  const runRoster = useRun(ROSTER);
  const context = useLive<Context>("lab-context", "context");
  // Only whoever runs Teammates may read these. Everyone else can look, and not change the list.
  const settings = useLive<Settings>("app-admin", "settings");
  const order = settings.value?.app?.folder?.routeOrder ?? settings.value?.app?.user?.routeOrder;
  const list = useLive<{ catalog: (Catalog & { models: readonly Shown[] }) | null }>("models-gallery", "show", Array.isArray(order) && order.length > 0 ? { order } : {}, 60_000);
  const roster = useLive<Listed[]>(ROSTER, "roster");
  const refresh = () => [context, settings, list, roster].forEach((one) => one.refresh());

  const saveModel = useCallback(
    (id: string, on: boolean): Done => inTurn(async () => {
      try {
        // Read right before the save, which replaces the whole of the folder's settings.
        const now = (await client.view(viewRef("app-admin", "settings"), {} as never)).value as Settings;
        const save = async (flow: string) =>
          (await client.flow(flow).send("saveSettings", { scope: "folder", value: withModel(now.app, id, on) }, { sessionId: newId("models-gallery") })).result({ pollMs: 100 });
        // The guarded save applies at once. A Teammates without it, or a page opened without its start secret, waits for a restart.
        const first = await save("app-admin-guarded").catch(() => undefined);
        const done = first?.status === "completed" ? first : await save("app-admin");
        return done.status === "completed" ? undefined : (done.error?.message ?? "Teammates didn't save that.");
      } catch (error) {
        return `Teammates didn't confirm that. ${errorText(error)}`;
      } finally {
        settings.refresh();
        context.refresh();
      }
    }),
    [client, settings.refresh, context.refresh],
  );

  const gallery = useMemo((): Gallery | undefined => {
    if (context.value === undefined || roster.value === undefined || list.value === undefined) return undefined;
    const { model: teamModel, models: running, pinned } = context.value;
    const variable = pinned.find((one) => one.setting === "models")?.variable;
    // A list set by a variable stands in for the saved one, after a restart too.
    const saved = settings.value === undefined || variable !== undefined ? [] : savedModels(settings.value.app);
    const everyone = roster.value.map((one) => ({ ...one, model: typeof one.settings.model === "string" && one.settings.model !== "" ? one.settings.model : null }));
    const chosen = everyone.filter((one) => one.shownSettings.includes("model") && one.flow !== "coder");
    // One that was taken off the list still runs until a restart, so it isn't shown as on.
    const gone = (id: string) => settings.value !== undefined && variable === undefined && !sameModel(id, teamModel) && !saved.some((one) => sameModel(one, id));
    const all = [teamModel, ...running.map((one) => one.id).filter((id) => !gone(id)), ...saved, ...chosen.flatMap((one) => one.model ?? [])];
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
    return {
      at: list.value.catalog?.at ?? null,
      models: list.value.catalog?.models ?? [],
      mine,
      team: chosen.map((one) => ({ id: one.id, name: nameOf(one), model: one.model })),
      teamModel,
      locked:
        variable !== undefined
          ? `The list of models is set by ${variable} on the machine that runs Teammates, so it can't be changed here.`
          : settings.value === undefined
            ? "Only whoever runs Teammates can add a model."
            : settings.value.folderTrusted
              ? null
              : "This folder isn't trusted yet, so its settings can't be changed. You can trust it in Settings.",
      turnOn: (id) => saveModel(id, true),
      turnOff: (id) => saveModel(id, false),
      give: async (gifts) => {
        try {
          for (const { worker, model } of gifts) {
            try {
              await runRoster("edit", { id: worker, settingsPatch: { model } });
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
  }, [context.value, roster.value, list.value, settings.value, saveModel, runRoster, roster.refresh]);

  const failed = context.failed ?? roster.failed ?? list.failed;
  return { gallery, failed, refresh };
}

/** Fetches the public list again: by itself when the page opens on none or an old one, and when asked. */
export function useFetched(at: number | null | undefined, landed: () => void) {
  const run = useRun("models-gallery");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const began = useRef(false);
  const fetchAgain = useCallback(async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      await run("refresh");
      landed();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }, [run, landed]);
  useEffect(() => {
    if (at === undefined || began.current) return;
    began.current = true;
    if (at === null || Date.now() - at > STALE) void fetchAgain();
  }, [at, fetchAgain]);
  return { busy, problem, fetchAgain };
}
