/**
 * `@flow-state-dev/teammates/ui`: what a kit's `components.tsx` imports. The file default-exports
 * {@link defineScreens}: tabs in a teammate's panel, and pages in the sidebar. A screen calls the
 * kit's flows with {@link useKitAction} and {@link useKitView}, and draws with the components here,
 * which wear Teammates' look. Tailwind classes work too, against Teammates' colours
 * (`bg-surface`, `text-muted-foreground`, …).
 *
 * Teammates bundles `components.tsx` when it starts, and this module, `react` and `react-dom`
 * resolve to the page's own copies, so a kit needs no `node_modules`. Outside the page, everything
 * but {@link defineScreens} throws: there is nothing to draw on.
 */
import type { ButtonHTMLAttributes, ComponentType, HTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";

/** The teammate whose panel a tab is drawn in. */
export interface KitTeammate {
  readonly id: string;
  readonly name: string;
}

/** A tab in every teammate's panel, beside *Tasks*. */
export interface KitPanelTab {
  /** Unique in the kit: lowercase letters, digits and hyphens. */
  readonly id: string;
  /** What the tab says. */
  readonly label: string;
  readonly component: ComponentType<{ teammate: KitTeammate }>;
}

/** A page of its own, listed in the sidebar. */
export interface KitPage {
  /** Unique in the kit: lowercase letters, digits and hyphens. It is in the page's address. */
  readonly id: string;
  /** What the sidebar and the page's heading say. */
  readonly label: string;
  readonly component: ComponentType;
}

/** What a kit's screens are. Both lists are optional. */
export interface KitScreensDefinition {
  readonly panelTabs?: readonly KitPanelTab[];
  readonly pages?: readonly KitPage[];
}

/** `components.tsx`'s default export, as {@link defineScreens} returns it. */
export interface KitScreens extends KitScreensDefinition {
  readonly kind: "teammates-screens";
}

const SCREEN_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Define a kit's screens: `export default defineScreens({ panelTabs, pages })`.
 * @throws On a key it doesn't take, a screen without an id, a label or a component, or an id used twice, naming it.
 */
export function defineScreens(definition: KitScreensDefinition): KitScreens {
  for (const key of Object.keys(definition)) {
    if (key !== "panelTabs" && key !== "pages") throw new Error(`defineScreens: "${key}" is not something a kit's screens define. They take panelTabs and pages.`);
  }
  for (const list of ["panelTabs", "pages"] as const) {
    const seen = new Set<string>();
    for (const screen of definition[list] ?? []) {
      const at = `defineScreens: ${list} "${String(screen?.id)}"`;
      if (typeof screen?.id !== "string" || !SCREEN_ID.test(screen.id)) throw new Error(`${at}: an id is lowercase letters, digits and single hyphens, such as release-notes.`);
      if (seen.has(screen.id)) throw new Error(`${at} is there twice. Give each its own id.`);
      seen.add(screen.id);
      if (typeof screen.label !== "string" || screen.label.trim() === "") throw new Error(`${at} has no label.`);
      if (typeof screen.component !== "function") throw new Error(`${at} has no component: give it the function that draws it.`);
    }
  }
  return { ...definition, kind: "teammates-screens" };
}

/** An action of a kit's flow, ready to run from a screen. */
export interface KitAction<I, O> {
  /** Run the action with `input`. Resolves with its output; rejects with why it failed. */
  run(input: I): Promise<O>;
  /** Whether a run is going. */
  readonly running: boolean;
  /** The last run's output, until the next run starts. */
  readonly output: O | undefined;
  /** Why the last run failed, until the next run starts. */
  readonly error: string | undefined;
}

/** A view of a kit's flow, read and kept current. */
export interface KitView<T> {
  /** The last value read; `undefined` until the first read lands. */
  readonly value: T | undefined;
  /** Why the last read failed. */
  readonly error: string | undefined;
  /** Read it again now. */
  refresh(): void;
}

/** Each hook and component, outside the page: a call says where it runs. */
const pageOnly = (name: string) => (): never => {
  throw new Error(`${name} runs only in Teammates' page, where a kit's screens are drawn. Import it in components.tsx.`);
};

/**
 * The action `action` of the flow with id `flow` (a flow the kit's `kit.ts` serves). Each run gets a
 * session of its own, so a run carries nothing over from the last one: keep what must last in the
 * flow's user- or project-scoped state, and read it back with `useKitView`.
 */
export const useKitAction: <I = unknown, O = unknown>(flow: string, action: string) => KitAction<I, O> = pageOnly("useKitAction");
/** The view `view` of the flow with id `flow`, read with `input`, and read again when it changes. */
export const useKitView: <T = unknown>(flow: string, view: string, input?: unknown) => KitView<T> = pageOnly("useKitView");

/** Teammates' button. `variant` defaults to `default`, `size` to `default`. */
export const Button: (props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "outline" | "secondary" | "ghost" | "destructive"; size?: "default" | "sm" | "xs" }) => ReactNode = pageOnly("Button");
/** A bordered card, with an optional title, description and actions on its right. */
export const Card: (props: Omit<HTMLAttributes<HTMLDivElement>, "title"> & { title?: ReactNode; description?: ReactNode; actions?: ReactNode }) => ReactNode = pageOnly("Card");
/** A labelled form field: the label, the control, and an optional hint under it. */
export const Field: (props: { label: ReactNode; hint?: ReactNode; children: ReactNode }) => ReactNode = pageOnly("Field");
/** A text input in Teammates' look. */
export const Input: (props: InputHTMLAttributes<HTMLInputElement>) => ReactNode = pageOnly("Input");
/** A multi-line input in Teammates' look. */
export const Textarea: (props: TextareaHTMLAttributes<HTMLTextAreaElement>) => ReactNode = pageOnly("Textarea");
/** A message in a coloured box: `info` by default. */
export const Notice: (props: { tone?: "info" | "success" | "warning" | "danger"; children: ReactNode }) => ReactNode = pageOnly("Notice");
/** Markdown, drawn as Teammates draws a teammate's reply. */
export const Markdown: (props: { text: string }) => ReactNode = pageOnly("Markdown");
/** A small turning circle, for something in progress. */
export const Spinner: (props: { className?: string }) => ReactNode = pageOnly("Spinner");

/** Every value this module exports: the page's runtime provides each, and a test holds the two lists together. */
export const UI_EXPORTS = ["defineScreens", "useKitAction", "useKitView", "Button", "Card", "Field", "Input", "Textarea", "Notice", "Markdown", "Spinner"] as const;
