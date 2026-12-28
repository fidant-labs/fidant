import type { ComponentChildren } from "preact";
import { useContext, useEffect, useRef } from "preact/hooks";
import {
  ArtAt as At,
  ArtComputer as Computer,
  ICONS,
  Icon,
  ArtLockedFile as LockedFile,
  ArtServer as Server,
} from "#components/icons";
import { useCopyNote } from "../../components/copy.tsx";
import { Link } from "../../components/Link.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { technicalText } from "../../i18n/texts.ts";
import { HerePath } from "./DocsLayout.tsx";
import { termParts } from "./terms.ts";

const run = "group-data-seen/art:[animation-play-state:running] print:animate-none";
const animate = {
  arrive: `motion-safe:animate-art-arrive ${run}`,
  draw: `motion-safe:animate-art-draw ${run}`,
  travel: `motion-safe:animate-art-travel ${run}`,
  relay: `motion-safe:animate-art-relay ${run}`,
};

function Drawn({ d, class: cls = "" }: { d: string; class?: string }) {
  return <path d={d} pathLength={1} stroke-dasharray="1 2" class={`${animate.draw} ${cls}`} />;
}

/** A line struck through whatever is under it, with a gap cut on each side. */
function Strike({ d }: { d: string }) {
  return (
    <>
      <Drawn d={d} class="stroke-6 text-background" />
      <Drawn d={d} />
    </>
  );
}

/** Hidden from screen readers: the section's text says the same. */
function Art({ view, children }: { view: string; children: ComponentChildren }) {
  return (
    <svg
      data-art=""
      class="group/art mb-6 w-full max-w-64 sm:col-start-2 sm:row-start-1 sm:mb-0"
      viewBox={view}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** A file travelling straight from the left computer to the right one, both at height `y`. */
function DirectPath({ y }: { y: number }) {
  return (
    <>
      <path d={`M82 ${y - 8}h76`} class="text-muted-foreground" />
      <Computer x={44} y={y} />
      <Computer x={196} y={y} />
      <g class={`${animate.travel} [--art-from:-152px_0]`}>
        <LockedFile x={196} y={y - 8} />
      </g>
    </>
  );
}

/** A browser window with a bar over its page. */
function PageWindow() {
  return (
    <>
      <rect x="30" y="22" width="180" height="100" rx="8" />
      <path d="M30 50h180" />
    </>
  );
}

/** A browser window with its front tab, which has a title and a cross, and other tabs behind it. */
function TabWindow({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="8" />
      <path d={`M${x} ${y + 26}h10v-10a6 6 0 0 1 6-6h40a6 6 0 0 1 6 6v10H${x + w}`} />
      <path
        d={`M${x + 20} ${y + 19}h16m8-3 6 6m0-6-6 6M${x + 74} ${y + 19}h16`}
        class="text-muted-foreground"
      />
    </>
  );
}

/** A request's form, 92 by 104, asking for a file, a text and a choice. */
function Form({ x, y }: { x: number; y: number }) {
  return (
    <>
      <rect x={x} y={y} width="92" height="104" rx="8" />
      <At x={x + 22} y={y + 24} s={0.9}>
        {ICONS.file}
      </At>
      <path d={`M${x + 16} ${y + 46}h12m-6 0v12`} />
      <circle cx={x + 22} cy={y + 80} r="7" />
      <circle cx={x + 22} cy={y + 80} r="2.5" class="fill-current" stroke="none" />
      <path d={`M${x + 42} ${y + 24}h34m-34 28h34m-34 28h34`} class="text-muted-foreground" />
    </>
  );
}

const MAIL = (
  <>
    <rect x="2" y="4.5" width="20" height="15" rx="2" />
    <path d="m3 7 9 5 9-5" />
  </>
);
const CHAT = <path d="M21 14a2 2 0 0 1-2 2H8l-5 4.5V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />;

const ART = {
  stays: (
    <Art view="0 -4 240 148">
      <At x={120} y={22} s={3.5} class="text-muted-foreground [stroke-dasharray:1.5_2]">
        {ICONS.cloud}
      </At>
      <path d="M120 70V52m-7 7 7-7 7 7" class="text-muted-foreground" />
      <Computer x={120} y={108} />
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <LockedFile x={120} y={100} />
      </g>
      <Strike d="m100 2 42 42" />
    </Art>
  ),
  link: (
    <Art view="0 40 240 64">
      <rect x="6" y="44" width="228" height="56" rx="14" class="text-muted-foreground" />
      <path d="M24 72h14m8 0h22m8 0h10m8 0h14" class="text-muted-foreground" />
      <path d="m128 58-5 28m15-28-5 28m-14-20h24m-26 12h24" />
      <g class={`${animate.arrive} [--art-from:28px_0]`}>
        <At x={190} y={72} s={3.5}>
          {ICONS.key}
        </At>
      </g>
    </Art>
  ),
  open: (
    <Art view="0 0 240 144">
      <mask id="art-open" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="144">
        <g stroke="white" class="stroke-4">
          <Drawn d="M94 50 72 72" />
          <Drawn d="m146 50 22 22" />
        </g>
      </mask>
      <path
        d="M94 50 72 72m74-22 22 22"
        stroke-dasharray="3 5"
        mask="url(#art-open)"
        class="text-muted-foreground"
      />
      <Server x={120} y={24} />
      <Computer x={44} y={108} />
      <Computer x={196} y={108} />
    </Art>
  ),
  direct: (
    <Art view="0 38 240 68">
      <DirectPath y={72} />
    </Art>
  ),
  relay: (
    <Art view="0 0 240 144">
      <path d="M94 50 72 72m74-22 22 22" class="text-muted-foreground" />
      <Server x={120} y={24} />
      <Computer x={44} y={108} />
      <Computer x={196} y={108} />
      <g class={`${animate.relay} [--art-from:-152px_0] [--art-via:-76px_-76px]`}>
        <LockedFile x={196} y={100} />
      </g>
    </Art>
  ),
  never: (
    <Art view="0 18 240 106">
      <Server x={42} y={72} />
      <At x={124} y={72} s={2.5}>
        {ICONS.eye}
      </At>
      <Strike d="m101.5 49.5 45 45" />
      <g class="text-muted-foreground">
        <At x={206} y={40} s={2}>
          {ICONS.file}
        </At>
        <At x={206} y={80} s={2}>
          {ICONS.tag}
        </At>
        <At x={206} y={112} s={2}>
          {ICONS.key}
        </At>
      </g>
    </Art>
  ),
  // The /how/<step> pages.
  parts: (
    <Art view="0 0 240 144">
      <path d="M94 50 72 72m74-22 22 22" stroke-dasharray="3 5" class="text-muted-foreground" />
      <Server x={120} y={24} />
      <Computer x={44} y={108} />
      <Computer x={196} y={108} />
      <Drawn d="M82 100h76" />
    </Art>
  ),
  keys: (
    <Art view="0 12 240 120">
      <At x={48} y={72} s={3}>
        {ICONS.key}
      </At>
      <Drawn d="M88 72c30 0 30-32 60-32M88 72c30 0 30 32 60 32" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:-16px_0]`}>
        <At x={184} y={40} s={2}>
          {ICONS.key}
        </At>
        <At x={184} y={104} s={2}>
          {ICONS.key}
        </At>
      </g>
    </Art>
  ),
  signal: (
    <Art view="0 0 240 144">
      <path d="M94 50 72 72m74-22 22 22" class="text-muted-foreground" />
      <Server x={120} y={24} />
      <Computer x={44} y={108} />
      <Computer x={196} y={108} />
      <g class={`fill-background ${animate.arrive} [--art-from:0_-10px]`}>
        <At x={83} y={61} s={1.2}>
          {ICONS.lock}
        </At>
        <At x={157} y={61} s={1.2}>
          {ICONS.lock}
        </At>
      </g>
    </Art>
  ),
  layers: (
    <Art view="0 34 240 72">
      <rect x="80" y="40" width="80" height="48" rx="24" class="text-muted-foreground" />
      <Computer x={44} y={72} />
      <Computer x={196} y={72} />
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <LockedFile x={120} y={64} />
      </g>
    </Art>
  ),
  frames: (
    <Art view="0 44 240 56">
      <g class={`${animate.arrive} [--art-from:-24px_0]`}>
        <rect x="8" y="50" width="30" height="44" rx="3" stroke-dasharray="3 4" />
        <path d="M8 60h30" stroke-dasharray="3 4" />
        {[46, 84, 122, 160, 198].map((x) => (
          <g key={x}>
            <rect x={x} y="50" width="30" height="44" rx="3" />
            <path d={`M${x} 60h30`} />
            <At x={x + 15} y={77} s={0.8}>
              {ICONS.lock}
            </At>
          </g>
        ))}
      </g>
    </Art>
  ),
  check: (
    <Art view="0 28 240 88">
      <At x={64} y={72} s={3}>
        {ICONS.file}
      </At>
      <path d="M104 72h36m-8-8 8 8-8 8" class="text-muted-foreground" />
      <circle cx="184" cy="72" r="28" />
      <Drawn d="M168.6 73.1l9.9 9.9 20.9-20.9" class="stroke-3" />
    </Art>
  ),
  padding: (
    <Art view="0 32 240 84">
      <rect
        x="10"
        y="38"
        width="220"
        height="24"
        rx="4"
        stroke-dasharray="4 5"
        class="text-muted-foreground"
      />
      <rect x="10" y="38" width="176" height="24" rx="4" />
      <g class={`${animate.arrive} [--art-from:0_-12px]`}>
        {[10, 55, 100, 145, 190].map((x) => (
          <rect key={x} x={x} y="86" width="40" height="24" rx="4" />
        ))}
      </g>
    </Art>
  ),
  recipients: (
    <Art view="0 0 240 144">
      <At x={52} y={72} s={3}>
        {ICONS.computer}
      </At>
      <Drawn d="M82 64 176 24M82 64h94M82 64l94 44" class="text-muted-foreground" />
      {[28, 72, 116].map((y) => (
        <At key={y} x={196} y={y} s={2}>
          {ICONS.computer}
        </At>
      ))}
    </Art>
  ),
  site: (
    <Art view="0 18 240 108">
      <PageWindow />
      <At x={50} y={36} s={1.2}>
        {ICONS.lock}
      </At>
      <path d="M68 36h120" class="text-muted-foreground" />
      <At x={120} y={86} s={2.2} class="text-muted-foreground">
        {ICONS.eye}
      </At>
      <Strike d="m100 66 40 40" />
    </Art>
  ),
  file: (
    <Art view="0 20 240 104">
      <g class="fill-background">
        <At x={120} y={72} s={3.5}>
          {ICONS.file}
        </At>
        <g class={`${animate.arrive} [--art-from:0_8px]`}>
          <At x={120} y={80} s={1.8}>
            {ICONS.lock}
          </At>
        </g>
      </g>
    </Art>
  ),
  secret: (
    <Art view="0 20 240 104">
      <rect x="30" y="40" width="180" height="64" rx="12" />
      <g class={`fill-current ${animate.arrive} [--art-from:-16px_0]`}>
        {[66, 93, 120, 147, 174].map((x) => (
          <circle key={x} cx={x} cy="72" r="6" stroke="none" />
        ))}
      </g>
    </Art>
  ),
  // Fidant's lock on the file, inside the connection's own lock.
  locks: (
    <Art view="0 20 240 104">
      <rect
        x="40"
        y="34"
        width="160"
        height="76"
        rx="16"
        stroke-dasharray="4 5"
        class="text-muted-foreground"
      />
      <g class="fill-background">
        <At x={120} y={34} s={1.4}>
          {ICONS.lock}
        </At>
      </g>
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <LockedFile x={120} y={74} />
      </g>
    </Art>
  ),
  // The link's three parts: the page, the link ID and, after #, the key.
  linkParts: (
    <Art view="0 36 240 80">
      <rect x="6" y="44" width="72" height="32" rx="8" class="text-muted-foreground" />
      <rect x="86" y="44" width="60" height="32" rx="8" class="text-muted-foreground" />
      <path d="m162 50-3 20m10-20-3 20m-9-14h14m-15 8h14" />
      <rect x="178" y="44" width="56" height="32" rx="8" />
      <path d="M18 60h48" class="text-muted-foreground" />
      <path d="M98 60h36" stroke-dasharray="2 4" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:0_10px]`}>
        <At x={206} y={98} s={1.6}>
          {ICONS.key}
        </At>
      </g>
      <path d="M206 78v6" />
    </Art>
  ),
  // The two pages paired by their link.
  pair: (
    <Art view="0 38 240 68">
      <Computer x={44} y={72} />
      <Computer x={196} y={72} />
      <path d="M82 64h22m32 0h22" stroke-dasharray="3 5" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:0_-10px]`}>
        <At x={120} y={64} s={1.4}>
          {ICONS.link}
        </At>
      </g>
    </Art>
  ),
  // The same six digits on both screens.
  number: (
    <Art view="0 28 240 88">
      {[8, 140].map((x) => (
        <g key={x}>
          <rect x={x} y="40" width="92" height="56" rx="8" />
          <text
            x={x + 46}
            y="74"
            text-anchor="middle"
            stroke="none"
            class="fill-current text-[15px] font-bold tracking-wider"
          >
            381 507
          </text>
        </g>
      ))}
      <Drawn d="M110 64h20m-20 10h20" class="text-muted-foreground" />
    </Art>
  ),
  // A dropped route that the two browsers find again.
  reconnect: (
    <Art view="0 26 240 92">
      <Computer x={44} y={72} />
      <Computer x={196} y={72} />
      <path d="M82 64h20m36 0h20" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <Drawn d="M108 46a16 16 0 1 1 -2 22" />
        <path d="m108 46-1 8 8-2" />
      </g>
    </Art>
  ),
  // Each browser sees the other's address.
  seen: (
    <Art view="0 38 240 68">
      <Computer x={44} y={72} />
      <Computer x={196} y={72} />
      <path d="M84 64h14m44 0h14m-6-6 6 6-6 6M90 58l-6 6 6 6" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <At x={120} y={64} s={1.6}>
          {ICONS.eye}
        </At>
      </g>
    </Art>
  ),
  // A month's relay cost filling up to the budget line.
  budget: (
    <Art view="0 28 240 88">
      <rect x="10" y="56" width="220" height="32" rx="6" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:-24px_0]`}>
        <rect x="16" y="62" width="168" height="20" rx="3" class="fill-current" stroke="none" />
      </g>
      <path d="M190 40v64" stroke-dasharray="4 4" />
      <At x={214} y={38} s={1}>
        {ICONS.alert}
      </At>
    </Art>
  ),
  // The cloud keeps only counts.
  counts: (
    <Art view="0 20 240 104">
      <At x={70} y={64} s={3.5} class="text-muted-foreground">
        {ICONS.cloud}
      </At>
      <g class={`${animate.arrive} [--art-from:0_12px]`}>
        {[
          [146, 40],
          [172, 24],
          [198, 52],
        ].map(([x = 0, h = 0]) => (
          <rect key={x} x={x} y={108 - h} width="16" height={h} rx="2" />
        ))}
      </g>
      <path d="M138 112h84" class="text-muted-foreground" />
    </Art>
  ),
  // What Fidant can't protect: a warning over a computer.
  limits: (
    <Art view="0 20 240 104">
      <Computer x={120} y={84} />
      <g class={`fill-background ${animate.arrive} [--art-from:0_-10px]`}>
        <At x={168} y={44} s={2.2}>
          {ICONS.alert}
        </At>
      </g>
    </Art>
  ),
  // The routes a connection can take.
  local: (
    <Art view="0 12 240 104">
      <rect
        x="2"
        y="16"
        width="236"
        height="96"
        rx="16"
        stroke-dasharray="3 5"
        class="text-muted-foreground"
      />
      <DirectPath y={72} />
    </Art>
  ),
  stun: (
    <Art view="0 0 240 144">
      <path d="M104 40 72 64m64-24 32 24" stroke-dasharray="3 5" class="text-muted-foreground" />
      <At x={120} y={24} s={1.8} class="text-muted-foreground">
        {ICONS.server}
      </At>
      <DirectPath y={108} />
    </Art>
  ),
  norelay: (
    <Art view="0 0 240 144">
      <path d="M94 50 72 72m74-22 22 22" stroke-dasharray="3 5" class="text-muted-foreground" />
      <Server x={120} y={24} />
      <Strike d="m98 4 44 42" />
      <DirectPath y={108} />
    </Art>
  ),
  // The Get started pages: /how, /how/send and /how/request.
  linger: (
    <Art view="0 28 240 88">
      <g class="text-muted-foreground">
        <At x={40} y={72} s={3}>
          {MAIL}
        </At>
        <At x={200} y={72} s={3}>
          {CHAT}
        </At>
      </g>
      <Strike d="m14 46 52 52" />
      <Strike d="m174 46 52 52" />
      <g class={`${animate.arrive} [--art-from:0_8px]`}>
        <At x={120} y={72} s={3}>
          {ICONS.file}
        </At>
      </g>
    </Art>
  ),
  // The code, open for anyone to read.
  source: (
    <Art view="0 18 240 108">
      <PageWindow />
      <path d="M50 36h138" class="text-muted-foreground" />
      <path d="M50 66h44M62 80h34M62 94h26M50 108h34" class="text-muted-foreground" />
      <g class={`fill-background ${animate.arrive} [--art-from:16px_0]`}>
        <circle cx="150" cy="83" r="25" />
        <path d="m168 101 13 13M141 76l-7 7 7 7m7 2 4-18m7 2 7 7-7 7" />
      </g>
    </Art>
  ),
  // A file and a secret, picked on the sender's own computer.
  choose: (
    <Art view="0 8 240 120">
      <rect x="48" y="16" width="144" height="84" rx="8" />
      <path d="M32 120h176" />
      <g class={`${animate.arrive} [--art-from:0_10px]`}>
        <At x={82} y={58} s={1.75}>
          {ICONS.file}
        </At>
        <rect x="132" y="47" width="42" height="22" rx="6" />
        <path d="M143 58h.01M153 58h.01M163 58h.01" class="stroke-4" />
      </g>
      <path d="M114 53v10m-5-5h10" class="text-muted-foreground" />
    </Art>
  ),
  // Each person with a link of their own.
  ownLinks: (
    <Art view="0 0 240 144">
      {[26, 72, 118].map((y) => (
        <g key={y}>
          <rect x="26" y={y - 18} width="188" height="36" rx="8" class="text-muted-foreground" />
          <At x={50} y={y} s={0.9}>
            {ICONS.user}
          </At>
          <path d={`M72 ${y}h72`} class="text-muted-foreground" />
        </g>
      ))}
      <g class={`${animate.arrive} [--art-from:-16px_0]`}>
        {[26, 72, 118].map((y) => (
          <At key={y} x={188} y={y} s={1.1}>
            {ICONS.link}
          </At>
        ))}
      </g>
    </Art>
  ),
  // The link goes out in a message, while the tab that sends the file stays open.
  share: (
    <Art view="0 20 240 100">
      <TabWindow x={8} y={28} w={104} h={84} />
      <At x={60} y={83} s={1.6}>
        {ICONS.file}
      </At>
      <path d="M124 72h26m-7-7 7 7-7 7" class="text-muted-foreground" />
      <At x={198} y={78} s={3.2} class="text-muted-foreground">
        {CHAT}
      </At>
      <g class={`${animate.arrive} [--art-from:-28px_0]`}>
        <At x={198} y={70} s={1.4}>
          {ICONS.link}
        </At>
      </g>
    </Art>
  ),
  // The link's key unlocks the file, which is checked.
  unlock: (
    <Art view="0 32 240 80">
      <LockedFile x={32} y={72} />
      <path d="M68 84h64m-8-8 8 8-8 8" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:-20px_0]`}>
        <At x={100} y={60} s={1.8}>
          {ICONS.key}
        </At>
      </g>
      <At x={184} y={72} s={3}>
        {ICONS.file}
      </At>
      <Drawn d="m172 79 8 8 16-17" class="stroke-3" />
    </Art>
  ),
  // What you ask for becomes a link.
  form: (
    <Art view="0 12 240 120">
      <Form x={12} y={20} />
      <path d="M118 72h34m-8-8 8 8-8 8" class="text-muted-foreground" />
      <g class={`${animate.arrive} [--art-from:-24px_0]`}>
        <At x={198} y={72} s={2.5}>
          {ICONS.link}
        </At>
      </g>
    </Art>
  ),
  // The request link goes one way, and the file comes back.
  reply: (
    <Art view="0 20 240 88">
      <Computer x={44} y={72} />
      <Computer x={196} y={72} />
      <path
        d="M84 40h20m32 0h20m-6-6 6 6-6 6M156 78H84m6-6-6 6 6 6"
        class="text-muted-foreground"
      />
      <At x={120} y={40} s={1.2}>
        {ICONS.link}
      </At>
      <g class={`${animate.arrive} [--art-from:36px_0]`}>
        <LockedFile x={120} y={78} />
      </g>
    </Art>
  ),
  // The open tab waits, and what was asked for lands in it.
  waiting: (
    <Art view="0 14 240 116">
      <TabWindow x={30} y={18} w={180} h={108} />
      <rect
        x="90"
        y="56"
        width="60"
        height="56"
        rx="8"
        stroke-dasharray="4 5"
        class="text-muted-foreground"
      />
      <g class={`${animate.arrive} [--art-from:0_-12px]`}>
        <At x={120} y={84} s={1.75}>
          {ICONS.file}
        </At>
      </g>
    </Art>
  ),
  // Many people submit to one page.
  collect: (
    <Art view="0 0 240 144">
      <Drawn d="M66 28 148 72M66 72h82M66 116l82-44" class="text-muted-foreground" />
      {[28, 72, 116].map((y) => (
        <At key={y} x={42} y={y} s={1.5}>
          {ICONS.user}
        </At>
      ))}
      <At x={188} y={80} s={3}>
        {ICONS.computer}
      </At>
    </Art>
  ),
  // A form kept with a bookmark, and the copy it fills in next time.
  template: (
    <Art view="0 0 240 144">
      <g class={`${animate.arrive} [--art-from:-12px_12px]`}>
        <rect x="94" y="14" width="92" height="104" rx="8" class="text-muted-foreground" />
      </g>
      <g class="fill-background">
        <Form x={78} y={30} />
      </g>
      <path d="M150 30v15l5-4 5 4V30" class="fill-current" />
    </Art>
  ),
};

export type ArtId = keyof typeof ART;

export function Drawing({ id }: { id: ArtId }) {
  return ART[id];
}

/** A ref for the page's content: each drawing in it starts its animation once half of it is in view. */
export function useRevealDrawings() {
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio >= 0.5) {
            entry.target.setAttribute("data-seen", "");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.5 },
    );
    for (const drawing of main.current?.querySelectorAll("[data-art]") ?? []) {
      observer.observe(drawing);
    }
    return () => observer.disconnect();
  }, []);
  return main;
}

/** A section with its text on the left and, from small screens up, its drawing on the right. */
export function DrawnSection({
  id,
  art,
  heading,
  children,
}: {
  id: string;
  art?: ArtId | undefined;
  heading: string;
  children: ComponentChildren;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      class={`mt-12 scroll-mt-4 border-t border-border pt-12 ${art ? "sm:grid sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:gap-x-8 md:grid-cols-[minmax(0,1fr)_15rem] md:gap-x-12" : ""}`}
    >
      {art && <Drawing id={art} />}
      <div>
        <Heading id={id} class="font-display-title m-0 mb-4 text-[1.75rem] sm:text-[2.1rem]">
          {heading}
        </Heading>
        {children}
      </div>
    </section>
  );
}

/**
 * A section's h2 and, beside it so it stays out of the heading's name, a button shown on hover or
 * focus that copies a link to the section. The h2's id is `<id>-heading`, for aria-labelledby.
 */
export function Heading({
  id,
  class: cls,
  children,
}: {
  id: string;
  class: string;
  children: ComponentChildren;
}) {
  const how = technicalText(useI18n().lang).how;
  const { note, copy } = useCopyNote();
  return (
    <div class={`group/heading flex items-baseline ${cls}`}>
      <h2 id={`${id}-heading`} class="m-0 [font:inherit]">
        {children}
      </h2>
      <button
        type="button"
        onClick={() => copy(`${location.origin}${location.pathname}#${id}`)}
        aria-label={how.copyLink}
        class="ml-2 inline-flex size-[0.9em] translate-y-[0.1em] cursor-pointer items-center justify-center rounded-sm align-baseline text-muted-foreground opacity-0 group-hover/heading:opacity-100 hover:text-foreground focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <Icon name={note === "copied" ? "check" : "link"} class="size-[0.6em]" />
      </button>
      <span class="sr-only" aria-live="polite">
        {note === "copied" ? how.copied : note === "failed" ? how.copyFailed : ""}
      </span>
    </div>
  );
}

export function Paragraphs({ body }: { body: readonly string[] }) {
  return body.map((paragraph) => (
    <p key={paragraph} class="max-w-2xl">
      <Terms text={paragraph} />
    </p>
  ));
}

/**
 * Text with the first mention of each technical word linked to its entry on /how/tech, and each
 * word for the relay to /how/relay, except `skip` (an id on /how/tech) and links to the page shown.
 */
export function Terms({ text, skip }: { text: string; skip?: string }) {
  const here = useContext(HerePath);
  return (
    <>
      {termParts(text, { skip, here }).map((part) =>
        typeof part === "string" ? (
          part
        ) : (
          <Link
            key={part.index}
            href={part.href}
            class="underline decoration-dotted underline-offset-4"
          >
            {part.word}
          </Link>
        ),
      )}
    </>
  );
}
