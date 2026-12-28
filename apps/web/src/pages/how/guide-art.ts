import type { ArtId } from "./Drawing.tsx";

/** The drawing of each section on the Get started pages, by section id (step-list.test.ts checks them). */
export const GUIDE_ART: Record<"intro" | "send" | "request", Record<string, ArtId>> = {
  intro: { direct: "direct", link: "link", for: "linger", know: "source" },
  send: { choose: "choose", recipients: "ownLinks", share: "share", receive: "unlock" },
  request: {
    make: "form",
    give: "reply",
    open: "waiting",
    check: "number",
    group: "collect",
    reuse: "template",
  },
};
