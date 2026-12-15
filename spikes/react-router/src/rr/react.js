// `react` for React Router 8, which imports useOptimistic, a React 19 hook preact/compat 11.2 lacks.
// RouterProvider calls it on every render but sets the optimistic state only with its
// `useTransitions` prop, which the spike leaves off, so the state passed in is the state to show.
// JavaScript, because compat's types use `export =`, which TypeScript won't re-export with `export *`.

export * from "preact/compat";
export { default } from "preact/compat";

export function useOptimistic(state) {
  return [state, () => undefined];
}
