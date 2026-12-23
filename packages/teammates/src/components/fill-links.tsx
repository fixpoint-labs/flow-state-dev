/**
 * What a plugin's fills open things with (`TeammatesLinks`): the page provides it once, and each
 * place that draws a fill with props hands it on. The panel puts its own sheet and task calls
 * over it, which close what is already open (`TeammatePanel`).
 */
import { createContext, useContext } from "react";
import type { TeammatesLinks } from "./fill-props";

const Links = createContext<TeammatesLinks>({ openSheet: () => undefined, openTeammate: () => undefined, openTask: () => undefined });

export const FillLinksProvider = Links.Provider;
export const useFillLinks = () => useContext(Links);
