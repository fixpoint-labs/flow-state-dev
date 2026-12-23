/**
 * What a plugin's fills open things with (`TeammatesLinks`): the page provides it once, and each
 * place that draws a fill with props hands it on. The panel puts its own `openSheet`
 * over it, which closes the sheet that is already open (`TeammatePanel`).
 */
import { createContext, useContext } from "react";
import type { TeammatesLinks } from "./fill-props";

const Links = createContext<TeammatesLinks>({ openSheet: () => undefined, openTeammate: () => undefined, openTask: () => undefined, openPage: () => undefined });

export const FillLinksProvider = Links.Provider;
export const useFillLinks = () => useContext(Links);
