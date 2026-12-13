// Link's rule for which clicks it leaves to the browser (components/Link.tsx). Apart from Link.tsx so a test can load it.

type Click = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/** True when the browser should handle the click: a `target`, a link off the site, or anything but a plain left click. */
export function browserHandles(href: string, target: unknown, event: Click): boolean {
  return (
    Boolean(target) ||
    !href.startsWith("/") ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}
