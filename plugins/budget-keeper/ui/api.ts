/** What the screens read and change: the user's own numbers from Teammates and the plugin's record, or the sample, which only the page has. Both have one shape. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { type Catalog, STALE } from "./fit";
import { LISTED } from "./listed";
import { apply, begin, type DayUsage, dayOf, daysThisMonth, type Edit, EMPTY, finish, type Kept, type Period, type PriceList, type Prices, pricesOf, Refused, sameModel, shown as shownOf, type Shown, type TaskSpend, triesUsage, type Usage } from "./rules";
import { SAMPLE_ANSWERS, SAMPLE_KEPT, SAMPLE_MODELS, SAMPLE_TASKS, SAMPLE_TEAM, SAMPLE_USAGE, SAMPLE_USED } from "./sample";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";

export interface Teammate {
  readonly id: string;
  readonly name: string;
  /** The model it was given, or `null` while it runs on the team's. */
  readonly model: string | null;
  readonly suggestions: readonly string[];
}
export interface Task {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly title: string;
  readonly goal: string | null;
  /** What else it was given to read, beside its goal. */
  readonly context: string | null;
  readonly status: string;
  readonly assignee: string | null;
  readonly spend: TaskSpend | null;
  readonly startedAt: number | null;
  readonly updatedAt: number | null;
  readonly completedAt: number | null;
}
/** A model Teammates is set up with. */
export interface Configured {
  readonly id: string;
  /** Whether a teammate can be given it: it is on the team's list, and an account that serves it has a key. */
  readonly ready: boolean;
  /** Why it can't answer, where that is known. */
  readonly why: string | null;
  /** What Settings use it for, in words. Not its teammates. */
  readonly jobs: readonly string[];
}
/** What a try is asked with. */
export interface Asked {
  readonly worker: string;
  readonly name: string;
  readonly job: string;
  readonly from: string;
  readonly to: string;
}
/** What was opened: a teammate to try a model for, or a try already under way. */
export interface Trying {
  readonly worker: string;
  readonly to?: string;
  readonly id?: string;
  /** The period the offer was read from, so the form offers the same. */
  readonly period: Period;
  /** The view it was opened from, when that isn't the costs. */
  readonly back?: "models";
}

/** Each change resolves with nothing when it was made, or with why not in words. */
type Done = Promise<string | undefined>;
export interface Books {
  readonly sample: boolean;
  /** Whose numbers these are: keeps two users of one browser apart. */
  readonly user: string;
  readonly shown: Shown;
  readonly prices: Prices;
  readonly list: PriceList;
  readonly usage: Readonly<Record<Period, readonly Usage[]>>;
  /** What each teammate used on each day of every period. */
  readonly days: readonly DayUsage[];
  readonly tasks: readonly Task[];
  readonly team: readonly Teammate[];
  readonly teamOf: (worker: string) => Teammate;
  /** Whether `worker` is still on the team. */
  readonly here: (worker: string) => boolean;
  /** What `worker`'s replies run on now. */
  readonly modelOf: (worker: string) => string;
  /** The model a teammate runs on when it has none of its own. */
  readonly teamModel: string;
  readonly available: readonly string[];
  /** Every model Teammates is set up with, and what each is for. */
  readonly models: readonly Configured[];
  readonly edit: (edit: Edit) => Done;
  /** Put a job to both models. Resolves once both answered. */
  readonly start: (asked: Asked) => { readonly id: string; readonly done: Done };
  readonly move: (worker: string, to: string) => Done;
  readonly moveBack: (worker: string) => Done;
  readonly refreshPrices: () => Done;
}

const DAY = 86_400_000;
/** A teammate the roster doesn't know any more, by what is left of its id. */
const formerly = (id: string): Teammate => {
  const words = id.slice(id.lastIndexOf(".") + 1).replace(/[-_]/g, " ");
  return { id, name: words.charAt(0).toUpperCase() + words.slice(1), model: null, suggestions: [] };
};
const teamFrom = (team: readonly Teammate[]) => {
  const byId = new Map(team.map((one) => [one.id, one]));
  return (worker: string) => byId.get(worker) ?? formerly(worker);
};

const ROSTER = "workforce-roster";
type Listed = { id: string; name: string | null; settings: { model?: unknown; suggestions?: unknown } };
type Context = { model: string; models: readonly { id: string; available: boolean; reason?: string }[] };
type Settings = { app: { user: Record<string, unknown> | null; folder: Record<string, unknown> | null } | null };
/** The settings that give a model a job of its own, as the Settings screen names them. */
const JOBS = { utilityModel: "Small helper jobs", planModel: "Planning", synthesizeModel: "Combining sources", codeModel: "Writing code", reasonModel: "Hard questions" } as const;
/** Every model there is a setting for, the team's own first. `settings` is missing where this user may not read them: then only the list is known. */
function configured(context: Context, settings: Settings | undefined, team: readonly Teammate[]): Configured[] {
  const saved = { ...settings?.app?.user, ...settings?.app?.folder };
  const jobs = new Map<string, string[]>();
  const give = (model: unknown, job?: string) => {
    if (typeof model !== "string" || model === "") return;
    const id = [...jobs.keys()].find((one) => sameModel(one, model)) ?? model;
    jobs.set(id, [...(jobs.get(id) ?? []), ...(job === undefined ? [] : [job])]);
  };
  give(context.model, "The team's model");
  context.models.forEach((one) => give(one.id));
  for (const [setting, job] of Object.entries(JOBS)) give(saved[setting], job);
  if (Array.isArray(saved.backupModels)) saved.backupModels.forEach((one) => give(one, "Backup"));
  team.forEach((one) => give(one.model));
  return [...jobs].map(([id, uses]) => {
    const listed = context.models.find((one) => sameModel(one.id, id));
    return { id, ready: listed?.available === true, why: listed === undefined || listed.available ? null : (listed.reason ?? "No key serves it"), jobs: uses };
  });
}
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** This month's and this week's usage, tries included. */
function useUsage(shown: Shown | undefined) {
  const at = Date.now();
  const days = daysThisMonth(at);
  const month = useLive<{ workers: Usage[] }>(ROSTER, "workerUsage", { days }, 5_000);
  const week = useLive<{ workers: Usage[] }>(ROSTER, "workerUsage", { days: 7 }, 5_000);
  const today = Math.floor(at / DAY);
  const usage = useMemo(() => {
    if (month.value === undefined || week.value === undefined || shown === undefined) return undefined;
    const withTries = (workers: readonly Usage[], over: number) => {
      const tries = triesUsage(shown.spent, over, today * DAY);
      return tries === null ? workers : [...workers, tries];
    };
    return { month: withTries(month.value.workers, days), week: withTries(week.value.workers, 7) };
  }, [month.value, week.value, shown, days, today]);
  return { usage, failed: month.failed ?? week.failed, refresh: () => (month.refresh(), week.refresh()) };
}

/** The plugin's own record and the prices in use. */
function useRecord() {
  const show = useLive<Shown>("budget-keeper", "show");
  const fetched = useLive<{ list: PriceList | null }>("budget-keeper", "prices", {}, 30_000);
  const [answered, setAnswered] = useState<Shown>();
  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const shown = answered !== undefined && (show.value === undefined || answered.version > show.value.version) ? answered : show.value;
  const list = fetched.value?.list ?? LISTED;
  const own = shown?.own ?? EMPTY.own;
  const prices = useMemo(() => pricesOf(own, list), [own, list]);
  return { shown, setAnswered, list, prices, failed: show.failed ?? fetched.failed, refresh: () => (show.refresh(), fetched.refresh()) };
}

/** The user's own numbers. `books` is undefined until everything it needs was read once. */
export function useBooks(): { readonly books: Books | undefined; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = usePageClient();
  const run = useRun("budget-keeper");
  const runRoster = useRun(ROSTER);
  const record = useRecord();
  const { shown, setAnswered, list, prices } = record;
  const used = useUsage(shown);
  const roster = useLive<Listed[]>(ROSTER, "roster", {}, 5_000);
  const context = useLive<Context>("lab-context", "context", {}, 30_000);
  // Only the person who runs Teammates may read these. Without them the page still has the team's list.
  const settings = useLive<Settings>("app-admin", "settings", {}, 30_000);
  const daily = useLive<{ days: DayUsage[] }>("budget-keeper", "days", { days: Math.max(daysThisMonth(Date.now()), 7) }, 5_000);
  const inbox = useLive<{ tasks: Task[] }>(ROSTER, "inbox", { done: true }, 5_000);
  const refresh = () => [record, used, roster, context, daily, inbox].forEach((one) => one.refresh());
  const failed = record.failed ?? used.failed ?? roster.failed ?? context.failed ?? daily.failed ?? inbox.failed;

  const says = useCallback(
    async (action: string, input: Record<string, unknown>): Done => {
      try {
        // Two models take seconds to write, so a try is asked after less often.
        const done = await run<{ shown: Shown; refused?: string }>(action, input, action === "try" ? 500 : 100);
        setAnswered(done.shown);
        return done.refused;
      } catch (error) {
        // It may have been kept and only the answer lost, so the next read decides.
        record.refresh();
        return `Teammates didn't confirm that. ${errorText(error)}`;
      }
    },
    [run, setAnswered, record.refresh],
  );

  const { usage } = used;
  const today = dayOf(Date.now());
  const books = useMemo((): Books | undefined => {
    if (shown === undefined || usage === undefined || roster.value === undefined || context.value === undefined || daily.value === undefined || inbox.value === undefined) return undefined;
    const team = roster.value.map(({ id, name, settings }): Teammate => ({
      id,
      name: name ?? formerly(id).name,
      model: text(settings.model),
      suggestions: Array.isArray(settings.suggestions) ? settings.suggestions.filter((one) => typeof one === "string") : [],
    }));
    const teamOf = teamFrom(team);
    const teamModel = context.value.model;
    const modelOf = (worker: string) => teamOf(worker).model ?? teamModel;
    const here = (worker: string) => team.some((one) => one.id === worker);
    const { days } = daily.value;
    const usedOn = (day: string): Usage[] => {
      const tries = triesUsage(shown.spent.filter((one) => one.day === day), 1, Date.parse(day));
      return [...days.filter((one) => one.day === day).map(({ worker, bySource }) => ({ worker, bySource, gone: !here(worker) })), ...(tries === null ? [] : [tries])];
    };
    const setModel = async (worker: string, model: string): Done => {
      try {
        await runRoster("edit", { id: worker, settingsPatch: { model } });
        return undefined;
      } catch (error) {
        // It may have been made and only the answer lost: the next read shows which.
        return `Teammates didn't confirm the switch. ${teamOf(worker).name}'s model is shown below. ${errorText(error)}`;
      } finally {
        roster.refresh();
      }
    };
    return {
      sample: false,
      user: client.userId,
      here,
      shown,
      prices,
      list,
      usage: { ...usage, today: usedOn(today), yesterday: usedOn(dayOf(Date.parse(today) - DAY)) },
      days,
      tasks: inbox.value.tasks,
      team,
      teamOf,
      modelOf,
      teamModel,
      available: context.value.models.filter((one) => one.available).map((one) => one.id),
      models: configured(context.value, settings.value, team),
      edit: (edit) => says("edit", { edit }),
      start: (asked) => {
        const id = newId("try");
        const ask = async (): Done => {
          let instructions: string;
          try {
            const { value } = await client.view(viewRef(ROSTER, "workerInstructions"), { id: asked.worker } as never);
            const { instructions: core, additionalInstructions: more } = value as { instructions: string | null; additionalInstructions: string | null };
            instructions = [core, more].filter(Boolean).join("\n\n");
          } catch (error) {
            return `The comparison didn't start. ${errorText(error)}`;
          }
          return says("try", { ...asked, id, instructions });
        };
        return { id, done: ask() };
      },
      // Written down first, so a lost answer or a closed tab never loses the way back. One that wasn't made is never shown.
      move: async (worker, to) => (await says("edit", { edit: { do: "switched", change: { worker, from: modelOf(worker), to } } })) ?? setModel(worker, to),
      moveBack: async (worker) => {
        const made = shown.switches.find((one) => one.worker === worker);
        return made === undefined ? undefined : ((await setModel(worker, made.from)) ?? says("edit", { edit: { do: "unswitched", undone: made } }));
      },
      refreshPrices: async () => {
        try {
          await run("refresh");
          record.refresh();
          return undefined;
        } catch (error) {
          return `The prices are the ones you had. ${errorText(error)}`;
        }
      },
    };
  }, [shown, usage, today, roster.value, context.value, daily.value, inbox.value, settings.value, prices, list, says, run, runRoster, client]);
  return { books, failed, refresh };
}

/** What models can do. Read from the public list when the screen opens and the last read is over a day old, or on `again`. */
export function useCatalog() {
  const run = useRun("budget-keeper");
  const kept = useLive<{ catalog: Catalog | null }>("budget-keeper", "catalog", {}, 60_000);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);
  const catalog = kept.value?.catalog ?? null;
  const again = useCallback(async () => {
    asked.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await run("look");
      await kept.refresh();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }, [run, kept.refresh]);
  const wanted = kept.value !== undefined && (catalog === null || Date.now() - catalog.at > STALE);
  // Once for each visit: a list that can't be reached is asked for again only by hand.
  useEffect(() => {
    if (wanted && !asked.current) void again();
  }, [wanted, again]);
  return { catalog, busy: busy || (kept.value === undefined && kept.failed === undefined), problem: problem ?? kept.failed, again };
}

/** The sample's numbers. Changes stay in this page. */
export function useSampleBooks(): Books {
  const [kept, setKept] = useState<Kept>(SAMPLE_KEPT);
  const [models, setModels] = useState<Readonly<Record<string, string>>>({});
  const latest = useRef(kept);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The sample answers after a pause; leaving the page first stops it.
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  return useMemo(() => {
    const change = (make: (now: Kept) => Kept): string | undefined => {
      try {
        setKept((latest.current = make(latest.current)));
        return undefined;
      } catch (error) {
        if (error instanceof Refused) return error.message;
        throw error;
      }
    };
    const team = SAMPLE_TEAM.map((one) => (models[one.id] === undefined ? one : { ...one, model: models[one.id]! }));
    const teamOf = teamFrom(team);
    const modelOf = (worker: string) => teamOf(worker).model ?? SAMPLE_MODELS[0];
    const setModel = async (worker: string, model: string, then: Edit) => {
      setModels((now) => ({ ...now, [worker]: model }));
      return change((now) => apply(now, then));
    };
    return {
      sample: true,
      user: "",
      here: (worker) => SAMPLE_TEAM.some((one) => one.id === worker),
      shown: shownOf(kept),
      prices: pricesOf(kept.own, LISTED),
      list: LISTED,
      usage: SAMPLE_USAGE,
      days: SAMPLE_USAGE.month.map(({ worker, bySource }) => ({ day: dayOf(Date.now()), worker, bySource })),
      tasks: SAMPLE_TASKS,
      team,
      teamOf,
      modelOf,
      teamModel: SAMPLE_MODELS[0],
      available: SAMPLE_MODELS,
      models: SAMPLE_MODELS.map((id, at) => ({ id, ready: true, why: null, jobs: at === 0 ? ["The team's model"] : [] })),
      edit: async (edit: Edit) => change((now) => apply(now, edit)),
      start: (asked: Asked) => {
        const id = newId("try");
        const refused = change((now) => begin(now, { ...asked, id, first: "to", at: Date.now(), run: "" }));
        if (refused === undefined) timers.current.push(setTimeout(() => change((now) => finish(now, { ...asked, id }, { answers: SAMPLE_ANSWERS, used: SAMPLE_USED, why: null }, Date.now())), 900));
        return { id, done: Promise.resolve(refused) };
      },
      move: (worker: string, to: string) => setModel(worker, to, { do: "switched", change: { worker, from: modelOf(worker), to } }),
      moveBack: async (worker: string) => {
        const made = kept.switches.find((one) => one.worker === worker);
        return made === undefined ? undefined : setModel(worker, made.from, { do: "unswitched", undone: made });
      },
      refreshPrices: async () => "The sample uses the prices that came with Budget Keeper.",
    };
  }, [kept, models]);
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  // Keeps the value in this browser, so it is there when the page opens again.
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
