import { maskError } from "./terminal.ts";

/**
 * Runs `body`, then every step of `undo` in order, whatever threw before it. Rethrows a single
 * error as it is; more than one go in an `AggregateError`, the body's first, and Playwright prints
 * each. A step gets the first error so far, or undefined. Every error's URL fragments are masked: a
 * failed `goto` quotes the link, and its fragment is the key.
 */
export async function withUndo(
  undo: readonly ((failure: unknown) => unknown)[],
  body: () => Promise<unknown>,
): Promise<void> {
  const errors: unknown[] = [];
  for (const step of [body, ...undo]) {
    try {
      await step(errors[0]);
    } catch (error) {
      maskError(error, "");
      errors.push(error);
    }
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, "more than one of a test and its undo steps failed");
  }
  if (errors.length === 1) {
    throw errors[0];
  }
}
