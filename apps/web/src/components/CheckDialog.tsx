// One dialog for the safety number, shared by the cards of a page: it names its link, so the number is
// never read off the wrong card. The dialog stays on one check until that check is answered, put off or
// over, then opens afresh for the next, so a click meant for one check can never answer another. Its
// answer buttons stay dead for a moment after it shows a check, so a click already on its way cannot
// answer the new one. When nothing is left to ask, focus goes to the status line of the card answered
// or put off, the element marked `data-status` with the check's ID.

import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, dropRepeat } from "#components/ui/button";
import { CheckNumber } from "./CheckNumber.tsx";

// How long a dialog shows a check before its answer buttons work: a click or tap already on its way
// to the previous check's button must not answer this one.
const ARM_MS = 500;

/**
 * Whether the answer buttons work for `showing`, what they answer: ARM_MS after it was shown. Another
 * value starts the delay again. Naming it keeps the buttons dead in the render that swaps it in.
 */
export function useArmed(showing: string | undefined): boolean {
  const [armedFor, setArmedFor] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (showing === undefined) {
      setArmedFor(undefined);
      return;
    }
    const timer = setTimeout(() => setArmedFor(showing), ARM_MS);
    return () => clearTimeout(timer);
  }, [showing]);
  return showing !== undefined && armedFor === showing;
}

/** How this dialog and the activity log's look, apart from their padding. */
export const DIALOG =
  "m-auto w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl backdrop:bg-black/50";

/** An unanswered check, in the order of the cards: its ID, the link's name, its number, and whether the dialog was put off with "Not now". */
export type CheckItem = { id: string; name: string; number: string; later: boolean | undefined };

export type CheckTexts = {
  titleFor(name: string): string;
  ask(id: string, name: string): string;
  matchesFor(name: string): string;
  differsFor(name: string): string;
  matches: string;
  differs: string;
  later: string;
};

type Props = {
  /** Every unanswered check. */
  items: readonly CheckItem[];
  /** The user said the numbers match, or differ, about `number`, the one the dialog showed. */
  onAnswer(id: string, same: boolean, number: string): void;
  /** The user put the check off. */
  onLater(id: string): void;
  /** False while the page is hidden: the dialog stays closed then. */
  visible: boolean;
  texts: CheckTexts;
};

export function CheckDialog({ items, onAnswer, onLater, visible, texts }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // The check on screen, pinned: a newer or earlier-listed check waits until it has ended.
  const pinned = useRef<string | undefined>(undefined);
  const stillAsked = items.find((item) => item.id === pinned.current);
  const asking = !visible
    ? undefined
    : stillAsked && !stillAsked.later
      ? stillAsked
      : items.find((item) => !item.later);
  pinned.current = asking?.id;
  // What the buttons arm for: another check, or a new number for the same one, starts the delay again.
  const showing = asking && `${asking.id}\n${asking.number}`;
  // The card whose status line takes focus when the dialog closes on an answer.
  const answered = useRef<string | undefined>(undefined);
  // The check the dialog has on screen: set right after showModal(), so a queued close event names it, not a later render's.
  const shown = useRef<string | undefined>(undefined);
  // How many close events the page's own close() calls still have coming, so they aren't taken for the browser's.
  const pageClosed = useRef(0);
  const armed = useArmed(showing);
  useEffect(() => {
    const el = dialog.current;
    if (!el) {
      return;
    }
    if (el.open) {
      pageClosed.current += 1;
      el.close();
    }
    if (asking && showing) {
      el.showModal();
      shown.current = asking.id;
    } else {
      // Nothing more to ask: focus goes to the card of the check just answered, or last shown and put off.
      const target = answered.current ?? shown.current;
      if (target) {
        document.querySelector<HTMLElement>(`[data-status="${target}"]`)?.focus();
      }
      shown.current = undefined;
    }
    answered.current = undefined;
  }, [showing]);
  const answer = (event: MouseEvent, id: string, same: boolean, number: string) => {
    // The second click of a double-click would answer the next check.
    if (event.detail > 1 || !armed) {
      return;
    }
    answered.current = id;
    onAnswer(id, same, number);
  };
  return (
    // A native dialog: it holds focus and dims the page without injecting a style, which the CSP blocks.
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      class={`${DIALOG} p-6`}
      // Escape puts the check off; the card then offers it again.
      onCancel={(event) => {
        event.preventDefault();
        if (asking) {
          onLater(asking.id);
        }
      }}
      // A held key would answer the next check.
      onKeyDown={dropRepeat}
      // The browser closed it on its own: put the check off, so the card offers it again.
      onClose={() => {
        if (pageClosed.current > 0) {
          pageClosed.current -= 1;
        } else if (shown.current) {
          onLater(shown.current);
        }
      }}
    >
      {asking && (
        <div key={showing}>
          {/* Takes the focus, not a button: the dialog can open while the user types a name, and
              their Enter must not answer the check. */}
          <h3
            id={titleId}
            tabIndex={-1}
            autofocus
            class="m-0 text-[1.25rem] font-bold wrap-anywhere outline-none"
          >
            {texts.titleFor(asking.name)}
          </h3>
          <div class="mt-4">
            <CheckNumber number={asking.number} />
          </div>
          <p class="mt-3 mb-0 text-[0.9rem]">{texts.ask(asking.id, asking.name)}</p>
          <div class="mt-6 flex flex-row-reverse flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              aria-label={texts.matchesFor(asking.name)}
              disabled={!armed}
              onClick={(event) => answer(event, asking.id, true, asking.number)}
            >
              {texts.matches}
            </Button>
            <Button
              variant="outline"
              aria-label={texts.differsFor(asking.name)}
              disabled={!armed}
              onClick={(event) => answer(event, asking.id, false, asking.number)}
            >
              {texts.differs}
            </Button>
            <Button variant="link" onClick={(event) => event.detail <= 1 && onLater(asking.id)}>
              {texts.later}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
