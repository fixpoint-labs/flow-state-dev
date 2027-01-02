/** A brainstorm's own conversation with UX Studio, beside it: Workstation's, with each set where it was asked for, and the idea on screen. */
import type { FileContent } from "@flow-state-dev/core/items";
import { type ComponentType, createContext, useContext, useRef } from "react";
import { useFlowContext } from "@flow-state-dev/react";
import { FILED_TASK_DATA_TYPE, TASK_RESULT_DATA_TYPE } from "@flow-state-dev/workforce/browser";
import { Button, Chat as Shared, ChatTime, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { DESIGNER, type Held, type RoundState, roundState, useCoders, useNow, usePicture, useTasks } from "./api";
import { fileOf } from "./image";
import { Picture } from "./pictures";
import { aboutIdea, type Idea, ideaOf, readAbout, type Round, withoutKey } from "./rules";
import { since } from "./words";

export interface ChatProps {
  readonly held: Held;
  /** The idea on screen, which what the user writes is about. */
  readonly idea?: Idea;
  /** Counts the times something on the page called for the box. */
  readonly called: number;
  /** Put a set on screen. */
  readonly onSet: (key: string) => void;
  readonly openTask: WorkstationLinks["openTask"];
}

type Shown = Pick<ChatProps, "held" | "onSet" | "openTask"> & {
  /** How Workstation draws each kind of line. */
  readonly lines: Readonly<Record<string, unknown>> | undefined;
};
const Around = createContext<Shown | undefined>(undefined);

const STATE: Readonly<Record<RoundState, string>> = {
  starting: "Handing it over",
  lost: "It never started",
  stuck: "It never started",
  waiting: "Waiting to start",
  working: "Being drawn",
  asks: "It has a question for you",
  pictures: "Taking pictures of the ideas",
  missing: "Its ideas didn’t arrive",
};
type TaskItem = { value: { taskId?: string } };
/** The set that task `id` draws. `undefined` when it draws none, `null` until that is known. */
function useSetOf(id: string | undefined): Round | undefined | null {
  const { one } = useContext(Around)!.held;
  const taskOf = useTasks();
  const known = one.rounds.find((round) => round.task?.taskId === id || taskOf?.(round.key)?.taskId === id);
  return known ?? (taskOf === undefined ? null : undefined);
}
/** Workstation's own line for a task that draws no set. */
function Own({ of, ...props }: { of: string; item: TaskItem }) {
  const Line = useContext(Around)!.lines?.[of] as ComponentType<{ item: TaskItem }> | undefined;
  return Line === undefined ? null : <Line {...props} />;
}

/** A set, where it was asked for: how it goes, then its ideas. One line from beginning to end. */
function SetLine(props: { item: TaskItem }) {
  const { held, onSet, openTask } = useContext(Around)!;
  const { one } = held;
  const round = useSetOf(props.item.value.taskId);
  const taskOf = useTasks();
  const drawing = round?.endedAt === null;
  const now = useNow(drawing);
  if (round === undefined) return <Own of={FILED_TASK_DATA_TYPE} {...props} />;
  if (round === null) return null;
  const task = taskOf?.(round.key);
  const state = roundState(round, task, taskOf !== undefined, held.busy === "set", now);
  const many = round.ideas.length;
  return (
    <div className="ux-made">
      <button type="button" onClick={() => onSet(round.key)}>
        <span>
          <strong>Set {round.n}</strong>
          {drawing ? `${STATE[state]}${state === "working" ? `, ${since(now - round.at)}` : ""}` : round.failed !== null ? "It didn’t come" : `${many} ${many === 1 ? "idea" : "ideas"}`}
        </span>
        {many === 0 ? null : (
          <span className="ux-made-ideas">
            {round.ideas.map((idea) => (
              <Picture key={idea.id} brainstorm={one.id} of={idea.noPicture === null ? idea.id : null} alt={idea.title} size={one.screens.find((each) => each.id === idea.screen)!.size} top none="" />
            ))}
          </span>
        )}
      </button>
      {!drawing || task === undefined ? null : <Button onClick={() => openTask(task)}>{state === "asks" ? "Answer it" : "Open"}</Button>}
      <ChatTime />
    </div>
  );
}
/** The end of a task. A set's own line says it already. */
const EndLine = (props: { item: TaskItem }) => (useSetOf(props.item.value.taskId) === undefined ? <Own of={TASK_RESULT_DATA_TYPE} {...props} /> : null);

/** Ideas UX Studio marked to build, with the button that has them built. */
function ChosenLine({ item }: { item: { value: { ideas: readonly string[] } } }) {
  const { held } = useContext(Around)!;
  const { coder } = useCoders();
  const { one, busy } = held;
  const ideas = item.value.ideas.flatMap((id) => ideaOf(one, id) ?? []);
  if (ideas.length === 0) return null;
  const waits = ideas.every((idea) => one.chosen.includes(idea.id));
  const built = ideas.every((idea) => one.builds.some((build) => build.ideas.includes(idea.id)));
  return (
    <div className="ux-made">
      <span>
        <strong>{waits ? "Chosen to build" : built ? "Handed over to be built" : "Was chosen to build"}</strong>
        <span>{ideas.map((idea) => idea.title).join(", ")}</span>
      </span>
      {waits ? (
        <Button disabled={busy !== undefined || coder === undefined} onClick={() => void held.build({ ideas: ideas.map((idea) => idea.id), note: "", coder: coder!.id })}>
          {busy === "build" ? "Handing it over…" : ideas.length === 1 ? "Build it" : `Build ${ideas.length} ideas`}
        </Button>
      ) : null}
      <ChatTime />
    </div>
  );
}

const CARDS = { [FILED_TASK_DATA_TYPE]: SetLine, [TASK_RESULT_DATA_TYPE]: EndLine, "ux-studio:chosen": ChosenLine };
const TOOLS = {
  drawUxIdeas: ["writing the brief", "wrote the brief"],
  createTask: ["handing it to a coding agent", "handed it to a coding agent"],
  readUxBuild: ["reading what to build", "read what to build"],
  chooseUxIdeas: ["marking what to build", ""],
  askUser: ["asking you", ""],
} as const;

function About({ idea }: { idea: string }) {
  const title = ideaOf(useContext(Around)!.held.one, idea)?.title;
  return title === undefined ? "About an idea" : `About “${title}”`;
}
const readMessage = (text: string) => {
  const { idea, words } = readAbout(text);
  return { about: idea === undefined ? undefined : <About idea={idea} />, words: withoutKey(words) };
};

export function Chat({ held, idea, called, onSet, openTask }: ChatProps) {
  const { one } = held;
  const { renderers } = useFlowContext();
  // What is on screen: the idea, or the app as it is now. UX Studio sees it only when the user shows it.
  const now = one.screens.at(-1);
  const onScreen = usePicture(one.id, (idea === undefined ? now?.id : idea.noPicture === null ? idea.id : undefined) ?? null);
  const nameOnScreen = idea?.title ?? now?.label ?? "";
  /** The page's own pictures put in the box. The coding agent has those already. */
  const own = useRef(new WeakSet<File>());
  const send = (text: string, files: readonly FileContent[], originals: readonly File[] = []) =>
    held.say(aboutIdea(text, idea?.id), files, originals.filter((file) => file.type.startsWith("image/") && !own.current.has(file)));
  return (
    <Around.Provider value={{ held, onSet, openTask, lines: renderers?.data as Shown["lines"] }}>
      <Shared
        worker={DESIGNER}
        sessionId={one.chat ?? undefined}
        draftId={one.id}
        name="UX Studio"
        reply={held.reply?.bodyUsed ? undefined : held.reply}
        onSend={send}
        cards={CARDS}
        readSent={readMessage}
        toolWords={TOOLS}
        prefill={{ text: "", n: called }}
        about={idea === undefined ? undefined : `About “${idea.title}”`}
        placeholder={idea === undefined ? "What do you think?" : "What should change?"}
        tools={(add) =>
          typeof onScreen !== "string" ? null : (
            <Button
              look="quiet"
              className="ux-show"
              aria-label={`Show UX Studio this picture: ${nameOnScreen}`}
              title={`Show UX Studio this picture: ${nameOnScreen}`}
              onClick={() => {
                const file = fileOf(onScreen, nameOnScreen);
                own.current.add(file);
                add([file]);
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z" />
                <circle cx="8" cy="8" r="1.9" />
              </svg>
            </Button>
          )
        }
        empty={
          <div className="ux-empty">
            <strong>Talk it through with UX Studio</strong>
            <p>Say what you like, what should be different, or send a picture of what you mean. New sets show up beside this conversation.</p>
          </div>
        }
      />
    </Around.Provider>
  );
}
