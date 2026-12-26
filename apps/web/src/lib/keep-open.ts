import type { TransferText } from "../i18n/site-transfer-en.ts";

/** Whether the page runs on a phone or a tablet, which pauses it while another app is on the screen. A computer keeps an open tab running. */
export const onPhone = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** What the send, receive and submit pages ask for while something waits or moves. */
export const keepOpen = (t: Pick<TransferText, "send">) =>
  onPhone() ? t.send.keepOnScreen : t.send.keepOpen;
