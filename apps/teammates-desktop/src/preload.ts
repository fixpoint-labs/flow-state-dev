/**
 * The preload every window loads. On the app's own pages (`file:`) it sets the shell API they call
 * main with; on the Teammates page it sets nothing. Nothing else of Electron reaches either.
 */
// FIX-3156 slice 2: the page's one receive-only bridge, an opened pack's bytes for FIX-3227's
// upload route, is set here for the page's origin.
import { contextBridge, ipcRenderer } from "electron";
import { SHELL, SHELL_GLOBAL, type ShellState } from "./shell.ts";

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld(SHELL_GLOBAL, {
    current: (): Promise<ShellState> => ipcRenderer.invoke(SHELL.current),
    onState: (listener: (state: ShellState) => void) => void ipcRenderer.on(SHELL.state, (_event, state: ShellState) => listener(state)),
    chooseFolder: () => ipcRenderer.invoke(SHELL.chooseFolder),
    useFolder: () => ipcRenderer.invoke(SHELL.useFolder),
    answerTrust: (yes: boolean) => ipcRenderer.invoke(SHELL.answerTrust, yes),
    startAgain: () => ipcRenderer.invoke(SHELL.startAgain),
    showLogs: () => ipcRenderer.invoke(SHELL.showLogs),
    openFolder: () => ipcRenderer.invoke(SHELL.openFolder),
  });
}
