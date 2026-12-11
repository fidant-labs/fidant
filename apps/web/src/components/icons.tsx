// Icons shared by more than one page. Each is decorative: the text next to it carries its meaning.

import type { ComponentChildren } from "preact";

/** Slack's four-colour mark. */
export function SlackLogo({ class: className = "size-5" }: { class?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" class={className} viewBox="0 0 122.8 122.8">
      <path
        d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"
        fill="#e01e5a"
      />
      <path
        d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"
        fill="#36c5f0"
      />
      <path
        d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"
        fill="#2eb67d"
      />
      <path
        d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"
        fill="#ecb22e"
      />
    </svg>
  );
}

/** A terminal window with a prompt, the usual sign for a command-line tool. */
export function TerminalIcon({ class: className = "size-5" }: { class?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      class={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="m7 11 2-2-2-2" />
      <path d="M11 13h4" />
    </svg>
  );
}

const APP_ICONS = {
  "/apps/slack": SlackLogo,
  "/apps/cli": TerminalIcon,
  "/how/slack": SlackLogo,
  "/how/cli": TerminalIcon,
} as const;

/** The icon of the app whose page or docs page `href` opens, or nothing for a link to anything else. */
export function appIcon(href: string, className: string) {
  const AppIcon = Object.hasOwn(APP_ICONS, href)
    ? APP_ICONS[href as keyof typeof APP_ICONS]
    : undefined;
  return AppIcon ? <AppIcon class={className} /> : null;
}

export const ICONS = {
  // Lucide's user and users: a request link for one person or a group.
  user: (
    <>
      <circle cx="12" cy="8" r="5" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M11 18.5h2" />
    </>
  ),
  computer: (
    <>
      <rect x="4" y="4.5" width="16" height="11" rx="1.5" />
      <path d="M2 19.5h20" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
  send: <path d="M21 3 10 14M21 3l-6.5 18-4.5-7-7-4.5z" />,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  up: <path d="m18 15-6-6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  languages: <path d="m5 8 6 6m-7 0 6-6 2-3M2 5h12M7 2h1m14 20-5-10-5 10m2-4h6" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V13m0 3.5v.01" />
    </>
  ),
  declined: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="3.5" width="18" height="7" rx="1.5" />
      <rect x="3" y="13.5" width="18" height="7" rx="1.5" />
      <path d="M7 7h.01M7 17h.01" />
    </>
  ),
  cloud: <path d="M7 18h10.5a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 7.2 10.6 3.75 3.75 0 0 0 7 18z" />,
  key: (
    <>
      <circle cx="6.5" cy="12" r="4" />
      <path d="M10.5 12H21v3.5M17.5 12v2.5" />
    </>
  ),
  tag: (
    <>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H15l6 6-6 6H4.5A1.5 1.5 0 0 1 3 16.5z" />
      <path d="M16 12h.01" />
    </>
  ),
  link: (
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 4.5 1.4 6 2.7 7.3A1 1 0 0 1 20 17H4a1 1 0 0 1-.7-1.7C4.6 14 6 12.5 6 8z" />
      <path d="M10.3 21a2 2 0 0 0 3.4 0" />
    </>
  ),
  footprints: (
    <>
      <path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z" />
      <path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z" />
      <path d="M16 17h4M4 13h4" />
    </>
  ),
};

export type IconName = keyof typeof ICONS;

/** A green dot with a ring that keeps expanding, for a transfer still open. Decorative. */
export function LiveDot() {
  return (
    <span class="relative flex size-2.5 flex-none" aria-hidden="true">
      <span class="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75 motion-reduce:hidden" />
      <span class="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
    </span>
  );
}

/** Decorative: the text next to an icon always carries its meaning. */
export function Icon({ name, class: cls }: { name: IconName; class?: string }) {
  return (
    <svg
      class={`flex-none ${cls ?? "size-[1.25em]"}`}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}

// The parts of the /how drawings, also drawn on the receive page.

/** A 24-unit icon centred on (x, y) at `s` times its size, its stroke still 2 units wide. */
export function ArtAt({
  x,
  y,
  s,
  class: cls,
  children,
}: {
  x: number;
  y: number;
  s: number;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <g
      transform={`translate(${x - 12 * s} ${y - 12 * s}) scale(${s})`}
      stroke-width={2 / s}
      class={cls}
    >
      {children}
    </g>
  );
}

export function ArtLockedFile({ x, y }: { x: number; y: number }) {
  return (
    <g class="fill-background">
      <ArtAt x={x} y={y} s={1.75}>
        {ICONS.file}
      </ArtAt>
      <ArtAt x={x} y={y + 3.5} s={1.05}>
        {ICONS.lock}
      </ArtAt>
    </g>
  );
}

export function ArtComputer({ x, y }: { x: number; y: number }) {
  return (
    <ArtAt x={x} y={y} s={4}>
      {ICONS.computer}
    </ArtAt>
  );
}

export function ArtServer({ x, y }: { x: number; y: number }) {
  return (
    <ArtAt x={x} y={y} s={2.5} class="text-muted-foreground">
      {ICONS.server}
    </ArtAt>
  );
}
