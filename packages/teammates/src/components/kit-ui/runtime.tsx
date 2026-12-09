/**
 * The page's half of `@flow-state-dev/teammates/ui` (`sdk/ui.ts`): the hooks and components a kit's
 * screens draw with, made from the page's own pieces, and {@link installKitRuntime}, which puts
 * them, React and React DOM on the global a kit's built screens read (`lib/kit-runtime-global`).
 * Every name `sdk/ui.ts` lists in `UI_EXPORTS` is here; a test holds the two together.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as jsxRuntime from "react/jsx-runtime";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction, useView } from "@flow-state-dev/react";
import { errorText, oneOffSessionId } from "@flow-state-dev/core/helpers";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { defineScreens, type KitAction, type KitView } from "../../../sdk/ui";
import { useAppClient } from "../../app";
import { Button as AppButton } from "../ui/button";
import { Spinner as AppSpinner } from "../ui/spinner";
import { KIT_RUNTIME_GLOBAL, kitViewRef, type KitRuntimeModule } from "../../../server/kits/runtime-contract.ts";
import { cn } from "../../lib/utils";

/**
 * Action `action` of the flow `flow`, as a call that resolves with its output: each run is a request
 * of its own, in no conversation (`oneOffSessionId`). @throws With the action's own error when it
 * doesn't complete.
 */
export function useFlowAction<O = unknown>(flow: string, action: string): (input: unknown) => Promise<O> {
  const { execute } = useAction({ flowKind: flow, action, result: true });
  return useCallback(
    async (input: unknown) => {
      const result = await execute(input, oneOffSessionId());
      if (result.status !== "completed") throw new Error(result.error?.message ?? `${flow}.${action} ended ${result.status}.`);
      return result.output as O;
    },
    [execute, flow, action],
  );
}

function useKitAction<I = unknown, O = unknown>(flow: string, action: string): KitAction<I, O> {
  const call = useFlowAction<O>(flow, action);
  const [state, setState] = useState<{ running: boolean; output: O | undefined; error: string | undefined }>({ running: false, output: undefined, error: undefined });
  const latest = useRef(0);
  const run = useCallback(
    async (input: I): Promise<O> => {
      const mine = ++latest.current;
      setState({ running: true, output: undefined, error: undefined });
      try {
        const output = await call(input);
        if (mine === latest.current) setState({ running: false, output, error: undefined });
        return output;
      } catch (error) {
        if (mine === latest.current) setState({ running: false, output: undefined, error: errorText(error) });
        throw error;
      }
    },
    [call],
  );
  return useMemo(() => ({ run, ...state }), [run, state]);
}

function useKitView<T = unknown>(flow: string, view: string, input?: unknown): KitView<T> {
  const { client, pollIntervalMs } = useAppClient();
  const ref = useMemo(() => kitViewRef(flow, view), [flow, view]);
  const read = useView(ref, input as never, { client, pollIntervalMs });
  return { value: read.value as T | undefined, error: read.stale ? (read.failure?.message ?? "The view didn't answer.") : undefined, refresh: read.refresh };
}

function Button({ variant = "default", size = "default", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "outline" | "secondary" | "ghost" | "destructive"; size?: "default" | "sm" | "xs" }) {
  return <AppButton variant={variant} size={size} {...props} />;
}

function Card({ title, description, actions, className, children, ...props }: Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & { title?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={cn("rounded-lg border border-border bg-card p-4 text-card-foreground shadow-(--shadow-card)", className)} {...props}>
      {title === undefined && description === undefined && actions === undefined ? null : (
        <div className="mb-3 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {title === undefined ? null : <h3 className="text-sm font-semibold text-foreground">{title}</h3>}
            {description === undefined ? null : <p className="mt-0.5 text-xs text-text-2">{description}</p>}
          </div>
          {actions === undefined ? null : <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      {children}
      {hint === undefined ? null : <span className="text-xs text-text-3">{hint}</span>}
    </label>
  );
}

const CONTROL = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs outline-none placeholder:text-text-3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL, "h-9", className)} {...props} />;
}

function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(CONTROL, "min-h-24", className)} {...props} />;
}

const TONES = {
  info: "border-border bg-bg-subtle text-foreground",
  success: "border-success-text/30 bg-success-soft text-success-text",
  warning: "border-warning-line bg-warning-soft text-warning-text",
  danger: "border-danger/40 bg-danger/10 text-danger",
} as const;

function Notice({ tone = "info", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <div role={tone === "danger" || tone === "warning" ? "alert" : "status"} className={cn("rounded-md border px-3 py-2 text-sm", TONES[tone])}>
      {children}
    </div>
  );
}

function Markdown({ text }: { text: string }) {
  return <MarkdownText compact text={text} />;
}

function Spinner({ className }: { className?: string }) {
  return <AppSpinner className={className} />;
}

/** What `@flow-state-dev/teammates/ui` is in the page. */
export const KIT_UI = { defineScreens, useKitAction, useKitView, Button, Card, Field, Input, Textarea, Notice, Markdown, Spinner };

/** Put the page's modules where kits' built screens read them. Idempotent. */
export function installKitRuntime(): void {
  const modules: Record<KitRuntimeModule, unknown> = { react: React, "react/jsx-runtime": jsxRuntime, "react-dom": ReactDOM, "@flow-state-dev/teammates/ui": KIT_UI };
  (globalThis as Record<string, unknown>)[KIT_RUNTIME_GLOBAL] = modules;
}
