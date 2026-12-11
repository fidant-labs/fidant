// The sender wiring that the send page and the submit page share. The page makes the controller
// (@fidant/transfer/sender-controller) and this hook runs it: it connects the socket, keeps the
// controller's state for render, feeds the trace log, says when the server has been gone for
// LOST_AFTER_MS, runs the ask alerts (ask-alerts.ts), and asks before the tab closes on something
// unfinished. On pagehide it closes every connection, and, unless the page may come back from the
// back-forward cache, the socket.
//
// It sends no message and runs no sender action itself (apps/cli/src/parity.test.ts checks).

import type {
  SenderController,
  SenderControllerOptions,
  SenderEvent,
} from "@fidant/transfer/sender-controller";
import { initialSenderState, type SenderState } from "@fidant/transfer/sender-state";
import { connectSignaling } from "@fidant/transfer/signaling-client";
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { type AskAlerts, askAlerts } from "./ask-alerts.ts";
import { beep, notify } from "./notify.ts";
import { defaultSignalingUrl } from "./signaling-list.ts";
import {
  createTraceLog,
  fromMessage,
  recordAt,
  type TraceEvent,
  type TraceLog,
} from "./trace-log.ts";

/** How long the server may stay unreachable before the page says so. */
const LOST_AFTER_MS = 10_000;

/** The controller options that are the same on both pages. */
type Wired = Pick<
  SenderControllerOptions,
  "signaling" | "origin" | "relay" | "asks" | "onChange" | "onEvent"
>;

export function useSender(page: {
  /** False for a dev preview or a broken link: the page then connects to nothing. */
  live: boolean;
  /**
   * Makes the controller. Called once each time the page goes live, not on each render, so what it
   * passes on must read anything that changes through refs. The callbacks below are always the
   * latest render's.
   */
  connect(wired: Wired): SenderController;
  /** Whether closing the tab would cut something off. */
  unfinished(state: SenderState): boolean;
  /** A recipient has everything, and its checksum matched. */
  onDelivered(state: SenderState): void;
  /** Called after the hook has handled the event itself. */
  onEvent(event: SenderEvent): void;
  /** The notification when a link asks for the relay. Only fixed text: the system keeps it. */
  ask: { title: string; body: string };
}): {
  sender: SenderState;
  /** The same state, for callbacks outside render. */
  senderRef: { readonly current: SenderState };
  /** Shows a state no controller made, for a dev preview. */
  showSender(state: SenderState): void;
  /** None while the page isn't live. */
  controllerRef: { readonly current: SenderController | undefined };
  lostServer: boolean;
  setLostServer(lost: boolean): void;
  traces: TraceLog;
  trace(event: TraceEvent): void;
} {
  const [sender, setSender] = useState<SenderState>(initialSenderState);
  const senderRef = useRef<SenderState>(initialSenderState);
  const controllerRef = useRef<SenderController | undefined>(undefined);
  const [lostServer, setLostServer] = useState(false);
  // Only in page memory; kept through a new send, which adds a marker line.
  const [traces, addTrace] = useReducer(recordAt, "sender", createTraceLog);
  const trace = (event: TraceEvent) => addTrace({ event, at: Date.now() });
  const showSender = (state: SenderState) => {
    senderRef.current = state;
    setSender(state);
  };
  // Read when something happens, so a language switch mid-transfer applies to a notification, and
  // one during an ask doesn't restart its schedule.
  const pageRef = useRef(page);
  pageRef.current = page;
  const askAlertsRef = useRef<AskAlerts | undefined>(undefined);

  // Runs on mount, and again when a dev preview starts or ends. The cleanup closes the connection
  // when a preview starts. Production never passes a preview.
  useEffect(() => {
    if (!page.live) {
      return;
    }
    let disposed = false;
    let lost: ReturnType<typeof setTimeout> | undefined;

    const controller = page.connect({
      signaling: connectSignaling({
        url: defaultSignalingUrl(),
        // Only feeds the trace log.
        onMessage: (...args) => {
          const event = fromMessage(...args);
          if (event) {
            trace(event);
          }
        },
      }),
      origin: location.origin,
      relay: "refused",
      asks: true,
      onChange(state, action, previous) {
        if (state === previous) {
          return;
        }
        // Every way a link comes or goes: add, remove, a new send, an email refusal replacing it.
        const before = previous.recipients.map((r) => r.linkId);
        const after = state.recipients.map((r) => r.linkId);
        for (const link of before.filter((id) => !after.includes(id))) {
          trace({ t: "link-removed", link });
        }
        for (const link of after.filter((id) => !before.includes(id))) {
          trace({ t: "link-added", link });
        }
        showSender(state);
        if (action.type === "receipt" && action.match) {
          pageRef.current.onDelivered(state);
        }
      },
      onEvent(event) {
        switch (event.type) {
          case "socket-open":
            // Before the `resume` and `host` that follow, which the log reads against this socket.
            trace({ t: "socket-open" });
            clearTimeout(lost);
            lost = undefined;
            setLostServer(false);
            break;
          case "socket-closed":
            trace({ t: "socket-closed", code: event.code });
            // Short drops (a server restart) reconnect quietly.
            if (!event.byClient && !disposed) {
              lost ??= setTimeout(() => setLostServer(true), LOST_AFTER_MS);
            }
            break;
          case "peer-closed":
            trace({ t: "peer-closed", link: event.linkId });
            console.warn(
              `fidant: sender dropped a connection: ${event.reason}${event.name ? ` (${event.name})` : ""}`,
            );
            break;
          case "signal-key-failed":
            console.warn("fidant: sender dropped a connection: signal-key");
            break;
          case "connection-closed":
            trace({ t: "peer-closed", link: event.linkId });
            break;
          case "path":
            trace({ t: "path", path: event.path, link: event.linkId });
            break;
          case "relay-added":
            trace({ t: "relay-added", link: event.linkId });
            break;
          default:
            break;
        }
        pageRef.current.onEvent(event);
      },
    });
    controllerRef.current = controller;

    // One beep when a link asks for the relay, then louder ones, and a notification each time
    // where the person turned them on.
    const alerts = askAlerts((nth, last) => {
      beep(nth);
      const { title, body } = pageRef.current.ask;
      return notify(title, body, { requireInteraction: last });
    });
    askAlertsRef.current = alerts;

    // Closing the tab ends every transfer, so ask first while any is unfinished.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (pageRef.current.unfinished(senderRef.current)) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Once the page is really going, close the peers so recipients hear it now, not when ICE
    // consent runs out about 15 s later. Unless the page may come back from the back-forward
    // cache, also close signaling with 1000, so the server frees every attempt at once instead
    // of holding it for a takeover (0033).
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        controller.closeConnections();
      } else {
        void controller.close();
      }
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      disposed = true;
      clearTimeout(lost);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      void controller.close();
      controllerRef.current = undefined;
      alerts.stop();
      askAlertsRef.current = undefined;
    };
  }, [page.live]);

  // Each ask has its own schedule, so one that shows or ends leaves the others' as they are.
  const asking = sender.recipients
    .filter((r) => r.ask !== undefined)
    .map((r) => r.linkId)
    .join();
  // Link IDs have no commas (LINK_ID_PATTERN).
  useEffect(() => {
    askAlertsRef.current?.set(asking ? asking.split(",") : []);
  }, [asking, page.live]);

  return {
    sender,
    senderRef,
    showSender,
    controllerRef,
    lostServer,
    setLostServer,
    traces,
    trace,
  };
}
