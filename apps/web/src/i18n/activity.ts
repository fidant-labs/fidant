// The texts of a link card's activity log (decision 0177), in one file with its code, which loads
// after the page: apart from the transfer pages' other text, so they load no more before it.

import type { Lang } from "./language.ts";

const en = {
  button: (n: number) => `Activity (${n})`,
  buttonFor: (n: number, name: string) => `Activity (${n}) for ${name}`,
  title: (name: string) => `Activity for ${name}`,
  note: "Kept only in this tab.",
  sender: (n: number, event: string) => `Sender ${n}: ${event}`,
  events: {
    created: "Link created",
    opened: "Link opened",
    failed: "Couldn't connect",
    asked: "Couldn't connect directly",
    allowed: "Relay allowed",
    connected: "Connected",
    direct: "Connected directly",
    relay: "Connected through our relay",
    confirmed: "Safety number confirmed",
    differed: "Safety number didn't match",
    expired: "Safety number not confirmed in time",
    sending: "Sending started",
    interrupted: "Sending interrupted",
    damaged: "Didn't arrive intact",
    unsent: "Secret not sent",
    declined: "Declined",
    ended: "Connection ended",
    outdated: "Opened in another version",
    closed: "Link no longer works",
    delivered: "Delivered",
    receiving: "Receiving started",
    broken: "Receiving interrupted",
    received: "Received",
    refused: "You declined",
  },
};

export type ActivityEvent = keyof typeof en.events;

const sv: typeof en = {
  button: (n) => `Logg (${n})`,
  buttonFor: (n, name) => `Logg (${n}) för ${name}`,
  title: (name) => `Logg för ${name}`,
  note: "Finns bara i den här fliken.",
  sender: (n, event) => `Avsändare ${n}: ${event}`,
  events: {
    created: "Länken skapades",
    opened: "Länken öppnades",
    failed: "Kunde inte ansluta",
    asked: "Kunde inte ansluta direkt",
    allowed: "Reläet tilläts",
    connected: "Ansluten",
    direct: "Ansluten direkt",
    relay: "Ansluten via vårt relä",
    confirmed: "Kontrollnumret bekräftades",
    differed: "Kontrollnumret stämde inte",
    expired: "Kontrollnumret bekräftades inte i tid",
    sending: "Sändningen började",
    interrupted: "Sändningen avbröts",
    damaged: "Kom inte fram oskadat",
    unsent: "Hemligheten skickades inte",
    declined: "Mottagaren tackade nej",
    ended: "Anslutningen avslutades",
    outdated: "Öppnades i en annan version",
    closed: "Länken fungerar inte längre",
    delivered: "Levererat",
    receiving: "Mottagningen började",
    broken: "Mottagningen avbröts",
    received: "Mottaget",
    refused: "Du tackade nej",
  },
};

export const ACTIVITY: Record<Lang, typeof en> = { en, sv };
