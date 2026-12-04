// The Ask for a file page (decisions 0063 and 0074): it makes a request, shows its link, and waits
// on it for a sender with the receive page, which it holds in its own column.
//
// - The request is made once the page is mounted, never during prerender: a fresh link ID and a
//   non-extractable ECDH key pair, whose public key is the link's fragment. The link holds no
//   secret. It lives only in this tab's memory, so closing or reloading the tab ends it, and the
//   page asks before the tab goes while the request is unused.
// - The link shows as text with a Copy button, not as a link: following it would leave this page
//   and lose the request.
// - The page owns the pin (lib/request-pin.ts): the first sender key the receive page accepts is
//   the only one it pairs with, across rejoins and takeovers; any other is refused unanswered, until
//   the recipient asks to wait for a new sender, which clears it. The pin lives only in memory.
// - The optional fingerprint field compares what the recipient pastes with the fingerprint of the
//   pinned key, and while it is typed but isn't the whole right one, Download and Show stay off.
// - Once the file or text has arrived, the request is used: the receive page closes its socket and
//   never joins again, and this page offers a new request, with new keys, a new link and a new
//   receive page.
//
// The request link and the sender's key are never logged or sent anywhere by this page; the
// receive page joins with the link ID only.

import { webRtcAvailable } from "@fidant/transfer/peer";
import { createRequest, keyFingerprint, type Request } from "@fidant/transfer/request";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { TransferStatus } from "../lib/favicon.ts";
import { fingerprintResult, holdsFile, pinDecision } from "../lib/request-pin.ts";
import { ReceivePage, type ReceivePreview, type ReceiveRequest } from "../receive/ReceivePage.tsx";
import { field, lede, Page, Problem, SwapLabel, useCopyNote } from "../ui.tsx";

const caption = "text-[0.9rem] text-muted-foreground";
/** The emerald of a match, at 4.5:1 or more on the page in both themes, as the receive page's done line. */
const matchColor = "text-emerald-700 dark:text-emerald-400";

/** The dev panel's request: a fixed example link, with no keys, that never joins. */
const PREVIEW_REQUEST: Request = {
  linkId: "preview",
  keys: {} as CryptoKeyPair,
  publicKey: "",
  url: `https://fidant.se/a/preview#${"B".repeat(87)}`,
};

/** Why the page can't make a request: no Web Crypto (no secure connection), or no WebRTC. */
type Blocked = "insecure" | "browser";

export function AskPage({
  onStatus,
  shown,
  preview,
}: {
  /**
   * "active" from the moment the page holds a request until its file or text has arrived, waiting
   * included, since closing the tab loses the request; "done" once it has arrived.
   */
  onStatus(status: TransferStatus): void;
  /** False while another page is showing and this one is kept hidden. */
  shown: boolean;
  /** The receive page's state under an example link that makes no request. Only the dev panel (src/dev) passes it. */
  preview?: ReceivePreview | undefined;
}) {
  const { t } = useI18n();
  const a = t.ask;
  const id = useId();
  // Counts requests, so a new one remounts the receive page and a late one is dropped.
  const [count, setCount] = useState(0);
  const [made, setMade] = useState<Request | undefined>(undefined);
  const [blocked, setBlocked] = useState<Blocked | undefined>(undefined);
  const [status, setStatus] = useState<TransferStatus>("idle");
  const pinned = useRef<string | undefined>(undefined);
  const [senderKey, setSenderKey] = useState<string | undefined>(undefined);
  // Keyed to the sender key it was computed from, so a fingerprint never outlives its key.
  const [computed, setComputed] = useState<{ key: string; fingerprint: string } | undefined>();
  const [typed, setTyped] = useState("");
  const { note, copy } = useCopyNote();
  const linkHeading = useRef<HTMLHeadingElement>(null);

  // Never during prerender, where effects don't run.
  useEffect(() => {
    if (preview) {
      setMade(PREVIEW_REQUEST);
      return;
    }
    if (!window.isSecureContext || typeof crypto === "undefined" || !crypto.subtle) {
      setBlocked("insecure");
      return;
    }
    // As on a receive link: a browser without WebRTC could never take the file.
    if (!webRtcAvailable()) {
      setBlocked("browser");
      return;
    }
    let current = true;
    createRequest(location.origin).then(
      (request) => current && setMade(request),
      () => current && setBlocked("browser"),
    );
    return () => {
      current = false;
    };
  }, [count]);

  // The receive page starts with the request it was mounted with, so it must not change under it:
  // the pin is a ref and the rest are state setters, which never change.
  const request = useMemo<ReceiveRequest | undefined>(
    () =>
      made && {
        linkId: made.linkId,
        keys: made.keys,
        accept(key) {
          const decision = pinDecision(pinned.current, key);
          if (decision === "pin") {
            pinned.current = key;
          }
          return decision !== "refuse";
        },
        onSenderKey: setSenderKey,
        unpin() {
          pinned.current = undefined;
          setSenderKey(undefined);
        },
      },
    [made],
  );

  useEffect(() => {
    if (senderKey === undefined) {
      return;
    }
    let current = true;
    keyFingerprint(senderKey).then(
      (fingerprint) => current && setComputed({ key: senderKey, fingerprint }),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [senderKey]);
  const actual = computed && computed.key === senderKey ? computed.fingerprint : undefined;
  const result = fingerprintResult(typed, actual);
  // A typed fingerprint holds the file back while the sender key's own is still being computed.
  const checking = senderKey !== undefined && actual === undefined && result !== "empty";
  const holdFile = holdsFile(result) || checking;

  const done = status === "done";

  // Closing or reloading the tab ends the request, so ask first until the file has arrived. The
  // receive page asks too while it waits or receives; this also covers its problem views, from
  // which the same request can still wait again.
  const holds = made !== undefined && !done && !preview;
  useEffect(() => onStatus(done ? "done" : holds ? "active" : "idle"), [onStatus, done, holds]);
  useEffect(() => {
    if (!holds) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [holds]);

  const askAgain = () => {
    pinned.current = undefined;
    setSenderKey(undefined);
    setComputed(undefined);
    setTyped("");
    setMade(undefined);
    setStatus("idle");
    setCount((n) => n + 1);
  };
  // The button that asked again is gone, so focus moves to the new link's heading.
  useEffect(() => {
    if (count > 0 && made) {
      const heading = linkHeading.current;
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }, [made]);

  if (blocked) {
    const problem = blocked === "insecure" ? t.insecure : t.receive.problems.browser;
    return (
      <Page>
        <Problem title={problem.title} body={problem.body} />
      </Page>
    );
  }

  const resultText = result === "empty" || checking ? "" : a.fingerprint.results[result];
  return (
    <Page tall>
      <h1>{a.title}</h1>
      <p class={lede}>{a.lede}</p>
      <section
        class="rounded-2xl border-2 border-border bg-card p-4"
        aria-labelledby={`${id}-link`}
      >
        <h2 ref={linkHeading} id={`${id}-link`} class="m-0 text-base font-semibold">
          {a.linkLabel}
        </h2>
        {done ? (
          <>
            <p class="mt-2 mb-4 text-muted-foreground">{a.used}</p>
            <Button type="button" size="lg" onClick={askAgain}>
              {a.askAgain}
            </Button>
          </>
        ) : (
          <>
            {/* Text, not a link: following it would leave this page and end the request. */}
            <output
              class="mt-2 block font-mono text-[0.8rem] wrap-anywhere select-all"
              aria-labelledby={`${id}-link`}
            >
              {made ? made.url : <span class="text-muted-foreground">{a.making}</span>}
            </output>
            <div class="mt-3 flex flex-wrap items-center gap-3">
              <Button type="button" disabled={!made} onClick={() => made && copy(made.url)}>
                <SwapLabel idle={a.copy} active={a.copyNote.copied} on={note === "copied"} />
              </Button>
              <span
                class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
                role="status"
              >
                {note && a.copyNote[note]}
              </span>
            </div>
            <p class={`mt-3 mb-0 ${caption}`}>{a.keepOpen}</p>
          </>
        )}
      </section>
      <div class={`mt-6 ${field}`}>
        <Label htmlFor={`${id}-fingerprint`}>{a.fingerprint.label}</Label>
        <Input
          id={`${id}-fingerprint`}
          name="fingerprint"
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellcheck={false}
          className="font-mono"
          value={typed}
          onInput={(event) => setTyped(event.currentTarget.value)}
          aria-invalid={result === "no-match" ? "true" : "false"}
          aria-describedby={`${id}-help ${id}-result`}
        />
        <p id={`${id}-help`} class={`m-0 ${caption}`}>
          {a.fingerprint.help}
        </p>
        {/* Always there, so a screen reader announces each result as it changes. */}
        <p
          id={`${id}-result`}
          class={`m-0 text-[0.9rem] empty:sr-only ${result === "no-match" ? "text-destructive" : result === "match" ? matchColor : "text-muted-foreground"}`}
          aria-live="polite"
        >
          {resultText}
        </p>
      </div>
      <div class="mt-10 border-t border-border pt-8">
        {request && (
          <ReceivePage
            key={count}
            request={request}
            holdFile={holdFile}
            preview={preview}
            onStatus={setStatus}
            shown={shown}
          />
        )}
      </div>
    </Page>
  );
}
