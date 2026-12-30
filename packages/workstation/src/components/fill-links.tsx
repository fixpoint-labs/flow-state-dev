/**
 * What a plugin's fills open things with (`WorkstationLinks`): the page provides it once, and each
 * place that draws a fill with props hands it on. A plugin's card in a conversation is drawn by the
 * renderer registry, so it is handed them there (`WorkstationCardProps`). The panel puts its own `openSheet`
 * over it, which closes the sheet that is already open (`TeammatePanel`).
 */
import { createContext, useContext, type ReactNode } from "react";
import { RendererPropsProvider } from "@flow-state-dev/app/react";
import type { WorkstationLinks } from "./fill-props";

const Links = createContext<WorkstationLinks>({ openSheet: () => undefined, openTeammate: () => undefined, openTask: () => undefined, openPage: () => undefined });

/** Hands `links` to every fill under it, a card in a conversation among them. Pass a stable `value`. */
export function FillLinksProvider({ value, children }: { value: WorkstationLinks; children?: ReactNode }) {
  return (
    <Links.Provider value={value}>
      <RendererPropsProvider value={value as unknown as Readonly<Record<string, unknown>>}>{children}</RendererPropsProvider>
    </Links.Provider>
  );
}
export const useFillLinks = () => useContext(Links);
