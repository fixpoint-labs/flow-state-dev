/** Which version of a game a window has open, so a reload, or a card pressed elsewhere, brings the user to it. */
import type { Game, Version } from "./rules";

const KEY = "game-design.at.";
export const newest = (game: Game): Version => [...game.versions].reverse().find((one) => one.state === "ready") ?? game.versions.at(-1)!;
/** The version last looked at in this window, unless a newer one is done since. */
export function placeIn(game: Game): string | undefined {
  const [at, last] = sessionStorage.getItem(KEY + game.id)?.split(" ") ?? [];
  return last === newest(game).id && game.versions.some((one) => one.id === at) ? at : undefined;
}
/** Have the game open on this version next. */
export const openNextOn = (game: Game, version: string): void => sessionStorage.setItem(KEY + game.id, `${version} ${newest(game).id}`);
