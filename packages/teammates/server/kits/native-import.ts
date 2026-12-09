/**
 * Node's own `import()`, in a module of its own: a test runner that loads the rest of the server
 * through its own pipeline loads this one natively (`vitest.config.ts`), so a kit's code always goes
 * through Node's loader and the resolve hook in `code.ts`.
 */
export const nativeImport = (url: string): Promise<unknown> => import(url);
