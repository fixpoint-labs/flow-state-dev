/**
 * A conversation with a teammate inside a plugin's screen: Workstation's own, drawn by the page
 * (`src/components/PluginChat.tsx`), so its lines, working dots, approvals, pictures and message box
 * are the ones the user knows, in the sizes they chose. Here are its props and the way to the page's.
 */
import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import type { ItemLine } from "@flow-state-dev/react";

/** Someone who speaks in a chat with several. */
export interface ChatPerson {
  /** What the chat knows them by, and what an `@` takes: one teammate can be in a chat twice. */
  readonly id: string;
  readonly name: string;
  /** The teammate they are, whose face they have. `id` when absent. */
  readonly teammate?: string;
}

export interface ChatProps {
  /** The teammate who answers, by id. */
  readonly worker: string;
  /** The conversation. Absent until the first message made one: give `onSend` for that message. */
  readonly sessionId?: string;
  /** What an unsent message is kept under. Give it when `sessionId` comes later, so the box keeps its words then. */
  readonly draftId?: string;
  /** What the teammate is called here, when that isn't its name. */
  readonly name?: string;
  /** What the message box says while it is empty, and while nothing was said. */
  readonly placeholder?: string;
  readonly empty?: ReactNode;
  /**
   * Sends a message, when it takes more than sending it to `sessionId`: making the conversation first, or
   * an action of the plugin's own flow. Answer with the streamed response, if there is one, and the reply
   * shows as it is written. Rejecting leaves the message in the box, with the reason.
   *
   * `files` is what the message carries. `originals` are the files as the user picked them, one for each, in the
   * same order: a large picture is made smaller for the message, and `files` can't be read before it is sent.
   */
  readonly onSend?: (text: string, files: readonly FileContent[], originals: readonly File[]) => Promise<Response | void>;
  /** How this chat draws the plugin's own data, by its `dataType`, over how Workstation draws it. Pass a stable object. */
  readonly cards?: Readonly<Record<string, ComponentType<{ item: any }>>>;
  /** Reads what the plugin put before the user's words when it sent them: `about` is said over the message, `words` are theirs. Pass a stable function. */
  readonly readSent?: (text: string) => { readonly about?: ReactNode; readonly words: string };
  /** The plugin's words for its own tools, by tool: what it is doing, in lower case ("writing the plan"), and what it did ("wrote the plan"). `""` leaves that one out. */
  readonly toolWords?: Readonly<Record<string, readonly [now: string, done: string]>>;
  /** The streamed response to a message the plugin sent to this conversation itself, such as the one that began it: shown as it is written. Each is read once. */
  readonly reply?: Response;
  /** What the next message is about, over the box. */
  readonly about?: ReactNode;
  /** `false` when it takes no files: the box then has no button for them, and refuses one that is pasted or dropped. */
  readonly files?: boolean;
  /** More buttons in the box. `add` attaches files, as the box's own button does. */
  readonly tools?: (add: (files: File[]) => void) => ReactNode;
  /** Puts words in the box for the user to go on with, once for each new `n`. With no words, it only moves the cursor there. */
  readonly prefill?: { readonly text: string; readonly n: number };
  /** Told what was said so far, before it is drawn and whenever it changes. */
  readonly onLines?: (lines: readonly ItemLine[]) => void;
  /** Told when the teammate starts and stops answering. */
  readonly onBusy?: (busy: boolean) => void;

  /** Several speak: who they are. An `@` offers them, `ChatSpeaker` draws what each says, and the chat leaves it to `children` to say who is answering. */
  readonly people?: readonly ChatPerson[];
  /** Drawn after the last line, such as a {@link ChatSpeaker} who is answering now. */
  readonly children?: ReactNode;
  /** Someone answers in a conversation other than this one: the box then offers Stop, which calls `onStop`. */
  readonly busy?: boolean;
  readonly onStop?: () => Promise<unknown>;
  /** Said beside Send, such as who goes next. */
  readonly notes?: ReactNode;
}

export interface ChatSpeakerProps {
  readonly who: ChatPerson;
  /** A few quiet words after the name. */
  readonly note?: ReactNode;
  /** What they said, drawn as every reply is. */
  readonly text?: string;
  /** A turn of theirs as it goes, from `conversationLines` over its items, drawn as in every conversation. Under a `FlowProvider` of the flow it runs on, what it asks the user is answered here. */
  readonly lines?: readonly ItemLine[];
  /** They are answering now: the working dots say what they do by `lines`, or as you put it. */
  readonly working?: boolean | string;
  /** What goes with it, under the words. */
  readonly children?: ReactNode;
}

export interface UseInConversationProps {
  /** Which of the plugin's fills of the `mentions` slot the item is of, by its key. */
  readonly mention: string;
  /** The item, by the id its `find` and `read` views know it by. */
  readonly item: string;
  readonly title: string;
}

/** What the page draws for a plugin. */
export interface ChatParts {
  readonly Chat: ComponentType<ChatProps>;
  readonly Speaker: ComponentType<ChatSpeakerProps>;
  readonly Face: ComponentType<{ who: ChatPerson }>;
  readonly Time: ComponentType;
  readonly UseInConversation: ComponentType<UseInConversationProps>;
}
/** The page's own. Not for plugins. */
export const PageChat = createContext<ChatParts | undefined>(undefined);
function useParts(): ChatParts {
  const parts = useContext(PageChat);
  if (parts === undefined) throw new Error("This is drawn by Workstation's page, and this screen isn't on one.");
  return parts;
}

/** A conversation with a teammate, its lines and its message box. It fills the height it is given, and works from 320px wide. */
export function Chat(props: ChatProps) {
  const { Chat: Page } = useParts();
  return <Page {...props} />;
}

/** What one of several said or is saying, under their face and name, with the time it was said. For a plugin's own data, in `cards`, and for `children` of {@link Chat}. */
export function ChatSpeaker(props: ChatSpeakerProps) {
  const { Speaker } = useParts();
  return <Speaker {...props} />;
}

/**
 * When the line it is in was said, for a card in `cards` that draws no {@link ChatSpeaker}, such as a plain
 * sentence: put it after the words. Like every time in a {@link Chat}, it shows where a minute or more
 * passed since the line before and on a day's first line, and elsewhere once the line is pointed at.
 */
export function ChatTime() {
  const { Time } = useParts();
  return <Time />;
}

/** The face `who` has everywhere in Workstation. Hidden from a screen reader: put the name beside it. */
export function ChatFace(props: { readonly who: ChatPerson }) {
  const { Face } = useParts();
  return <Face {...props} />;
}

/**
 * *Use in a conversation*, for one item on the plugin's own screen: the user picks a recent
 * conversation or a teammate, and it opens with the item's text attached in the message box, as an `@`
 * attaches it. Draws nothing while `mention` isn't a fill of the `mentions` slot.
 */
export function UseInConversation(props: UseInConversationProps) {
  const { UseInConversation: Page } = useParts();
  return <Page {...props} />;
}
