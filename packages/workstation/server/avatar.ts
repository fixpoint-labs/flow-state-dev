/**
 * A teammate's `avatar` setting: a picture of its own, kept as a `data:` address, or `bot` for the
 * drawn face its `icon` and `color` say. Without one it wears its plugin's icon, when it came with a
 * plugin that has one, else the face. The server refuses any other value: a web address would have
 * every page that draws the teammate call that site.
 */

/** The `avatar` that asks for the drawn face, over a plugin's icon. */
export const BOT_AVATAR = "bot";

/** The longest `avatar`, in characters: every one rides on its roster row, with each read of the roster. */
export const MAX_AVATAR_LENGTH = 64 * 1024;

const PICTURE = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Whether `value` is a picture an `<img>` may draw as a teammate's avatar. */
export const isAvatarPicture = (value: string): boolean => value.length <= MAX_AVATAR_LENGTH && PICTURE.test(value);
