// Swedish text, apart from the technical text of /how and /apps/cli in sv.ts. Same keys as site-en.ts.

import type { LogFields } from "@fidant/protocol";
import type { Kind, Messages, Nouns, Sections, TraceTexts } from "./site-en.ts";

const items: Nouns = {
  file: {
    the: "filen",
    it: "den",
    encrypted: "krypterad",
  },
  secret: {
    the: "hemligheten",
    it: "den",
    encrypted: "krypterad",
  },
};

// Samma fält som logFields i site-en.ts, inklusive `event`.
const logFields: Record<"event" | keyof LogFields, readonly [string, string]> = {
  event: [
    "vad som hände, till exempel att en länk öppnades eller en anslutning nekades",
    "För att se hur tjänsten beter sig och hitta vad som gick fel.",
  ],
  link: [
    "de 6 första tecknen i ett länk-ID",
    "Så att vi kan följa en länk genom loggen när något går fel, utan att kunna hitta själva länken.",
  ],
  links: [
    "hur många länkar en avsändare har",
    "För att se hur tjänsten används och upptäcka en avsändare med ovanligt många länkar.",
  ],
  bytes: [
    "meddelandens storlek",
    "För att upptäcka för stora eller trasiga meddelanden och dimensionera servern.",
  ],
  reason: [
    "varför en länk eller en anslutning nekades",
    "För att se varför anslutningar misslyckas, så att vi kan åtgärda orsaken.",
  ],
  code: [
    "vad som var fel med ett meddelande som servern avvisade",
    "För att hitta fel i webbappen eller servern.",
  ],
  path: [
    "om varje anslutning gick direkt, via vårt relä eller misslyckades",
    "För att veta hur ofta anslutningar behöver vårt relä, vilket visar hur stort det måste vara.",
  ],
  port: [
    "platsen på datorn där servern kan nås (dess portnummer)",
    "För att bekräfta att servern startade där den ska.",
  ],
};

/** Ett länk-ID som loggen visar det: de 6 första tecknen och en ellips. */
const id = (link: string) => `${link}…`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const traces: TraceTexts = {
  title: "Spår",
  button: (left) => (left === 0 ? "Spår" : `Spår, ${left} finns kvar`),
  note: 'Tiderna är när den här sidan såg varje händelse. "Varade" är hur länge den här sidan såg att ett spår fanns kvar. Alla andra tider är så som vår server, vårt relä, CDN:et och webbläsarna är byggda att bete sig, vilket den här sidan inte kan kontrollera.',
  empty: "Inget ännu.",
  who: {
    server: "Server",
    relay: "Relä",
    cdn: "CDN",
    sender: "Avsändare",
    recipient: "Mottagare",
    connection: "Anslutning",
  },
  where: {
    memory: "Minne",
    log: "Logg",
    reports: "Rapporter",
    addressBar: "Adressfält",
    disk: "Disk",
  },
  what: {
    connected: () =>
      "Den här sidan anslöt. Servern ser sidans IP-adress och de vanliga uppgifterna om webbläsaren som alla webbplatser får.",
    holdsLink: ({ link }) => `Länk-ID ${id(link)}, aldrig den del av länken som låser upp den.`,
    holdsLinkMaybe: ({ link }) =>
      `Länk-ID ${id(link)}, om inte en annan anslutning har den. Aldrig den del av länken som låser upp den. Vår server säger inte vilka länkar den hoppade över.`,
    alreadyHosted: () =>
      "Tog emot de andra länkarna och hoppade över de länkar som en annan anslutning fortfarande har. Den här sidan frågar igen om en stund.",
    paired: ({ link }, { role }) =>
      role === "sender"
        ? `Kopplade ihop en mottagares sida med länk-ID ${id(link)}. Servern ser båda sidornas IP-adresser.`
        : `Kopplade ihop den här sidan med avsändarens via länk-ID ${id(link)}. Servern ser båda sidornas IP-adresser.`,
    rejoined: ({ link }, { role }) =>
      role === "sender"
        ? `Att mottagarens anslutning för länk-ID ${id(link)} bröts, och när, eftersom deras sida anslöt igen.`
        : `Att den här sidans anslutning för länk-ID ${id(link)} bröts, och när, eftersom sidan anslöt igen.`,
    credentials: () =>
      "Skapade inloggningsuppgifter till reläet för det här paret och skickade dem till båda sidorna.",
    relayed: ({ link, count, bytes }, { size }) =>
      `Skickade vidare ${plural(count, "krypterat uppkopplingsmeddelande", "krypterade uppkopplingsmeddelanden")} (${size(bytes)}) för länk-ID ${id(link)}, som servern inte kan läsa.`,
    requestKey: ({ link }) =>
      `Skickade vidare avsändarens publika nyckel för länk-ID ${id(link)}, okrypterad, så servern och lastbalanseraren framför den kan läsa den. Nyckeln är ingen hemlighet och låser inte upp något på egen hand.`,
    serverToken: ({ link }) =>
      `Ett slumpmässigt värde för den här sidans plats i överföringen på länk-ID ${id(link)}, som servern inte loggar.`,
    parked: ({ link }) =>
      `Den här sidans begäran att ansluta till länk-ID ${id(link)}, som servern håller kvar tills en avsändare ansluter till länken eller sidans anslutning stängs. Servern säger inget till sidan medan den väntar.`,
    logHost: ({ links }) =>
      links === undefined
        ? "En rad, om länkarna som den här sidan har ändrades, med hur många den har, utan de som en annan anslutning har och utan deras ID."
        : links === 0
          ? "En rad om att den här sidan inte har några länkar."
          : `En rad om att den här sidan har ${plural(links, "länk", "länkar")}, utan deras ID.`,
    logJoined: ({ link }, { role }) =>
      role === "sender"
        ? `En rad om att en mottagares sida anslöt till länk-ID ${id(link)}.`
        : `En rad om att den här sidan anslöt till länk-ID ${id(link)}.`,
    logParked: ({ link, maybe }) =>
      maybe
        ? `En rad om att den här sidan väntade på en avsändare på länk-ID ${id(link)}, om servern höll kvar sidans begäran innan den svarade. Svaret säger inte vilket.`
        : `En rad om att den här sidan väntade på en avsändare på länk-ID ${id(link)}.`,
    logRelay: ({ link, count, bytes }, { size }) =>
      `${plural(count, "rad", "rader")} om uppkopplingsmeddelanden för länk-ID ${id(link)}, med deras storlek (${size(bytes)} totalt).`,
    logRefused: ({ link, reason }, { role }) =>
      role === "sender"
        ? `En rad om att den här sidan nekade en mottagare på länk-ID ${id(link)}, med orsaken: ${traces.refused[reason]}.`
        : `En rad om att den här sidan nekades på länk-ID ${id(link)}, med orsaken: ${traces.refused[reason]}.`,
    logLeft: ({ link, later }, { role }) =>
      role === "sender"
        ? `En rad om att mottagarens sida lämnade länk-ID ${id(link)}.`
        : later
          ? `En rad om att den här sidan lämnade länk-ID ${id(link)}, om den här sidan inte tar tillbaka sin plats. Vår server skriver den när den släpper den här sidans plats.`
          : `En rad om att den här sidan lämnade länk-ID ${id(link)}.`,
    logHostGone: ({ link, later }, { role }) =>
      role === "sender"
        ? later
          ? `En rad om att den här sidan var borta på länk-ID ${id(link)}, om mottagarens sida fortfarande är kvar. Vår server skriver den när den släpper den här sidans länkar.`
          : `En rad om att den här sidan var borta på länk-ID ${id(link)}, eftersom mottagarens sida fortfarande var kvar.`
        : `En rad om att avsändaren var borta på länk-ID ${id(link)}.`,
    logHostClosed: ({ links }) =>
      links === undefined
        ? "En rad om att den här sidans anslutning stängdes, med hur många länkar den hade, om den hade några, utan deras ID."
        : `En rad om att den här sidans anslutning stängdes medan den hade ${plural(links, "länk", "länkar")}, utan deras ID.`,
    logPath: ({ path }) => `En rad om hur anslutningen gick: ${traces.paths[path]}. Inget länk-ID.`,
    logResume: ({ link, refused }) =>
      refused
        ? `En rad om att den här sidan bad om att få tillbaka sin plats på länk-ID ${id(link)}, men inte fick det.`
        : `En rad om att den här sidan fick tillbaka sin plats på länk-ID ${id(link)}.`,
    logError: ({ code }) =>
      `En rad om att servern avvisade ett meddelande från den här sidan: ${traces.errors[code]}.`,
    stunSees: () =>
      "Ser varje webbläsares offentliga IP-adress när webbläsaren frågar reläet efter den. Reläet loggar den inte, utom i en tillfällig logg bara för att rätta ett fel eller stoppa missbruk.",
    relayAdded: () =>
      "Lades till i anslutningen, så reläet kan se båda webbläsarnas IP-adresser, även om en direkt väg vinner.",
    relayCarries: () =>
      "För krypterad data mellan de två webbläsarna. Reläet kan inte låsa upp den.",
    cdnPath: ({ link }) =>
      `Såg den här sidans adress, som innehåller hela länk-ID:t ${id(link)}, och den här webbläsarens IP-adress, aldrig den del av länken som låser upp den. CDN:et har sina loggar över förfrågningar avstängda. Dess egna rapporter sparar de 150 mest hämtade sidadresserna för varje dag, utan IP-adresser. Inte kontrollerat än: om de sparar adressen som webbläsaren bad om, med länk-ID:t, eller namnet på den lagrade sidan som skickas i stället, utan länk-ID.`,
    linkKey: ({ link }) =>
      `Länk ${id(link)} och den del som låser upp den, bara i den här flikens minne.`,
    relayCredentials: () => "Inloggningsuppgifter till reläet, från vår server.",
    browserToken: ({ link }) =>
      `Ett slumpmässigt värde från vår server för den här sidans plats i överföringen på länk-ID ${id(link)}, i minnet.`,
    addressBar: () =>
      "Länken, med den del som låser upp den, i adressfältet och webbläsarens historik.",
    received: ({ secret }) =>
      secret ? "Hemligheten, i den här sidans minne." : "Filen, där du sparade den.",
    newTransfer: () => "En ny överföring börjar här.",
    delivered: ({ secret }) =>
      secret
        ? "Hemligheten, kontrollerad mot det den här sidan skickade."
        : "Filen, kontrollerad mot det den här sidan skickade.",
    path: ({ path }) => `Väg: ${traces.paths[path]}.`,
  },
  stated: {
    connection: "under anslutningen",
    dropped: "ungefär 1 min",
    log14d: "14 dagar, oftast borta inom 17 dagar",
    notKept: "sparas inte",
    tab: "tills fliken stängs",
    credential5m: "5 min",
    relayNoLog: "sparas inte; en fellogg högst 7 dagar",
    relayAllocation: "medan allokeringen finns; en fellogg högst 7 dagar",
    history: "tills historiken rensas",
    peerConnection: "under anslutningen",
    attempt: "tills överföringen slutar",
    cdnReports: "upp till 60 dagar i CloudFronts rapporter",
  },
  lasted: (span) => `varade ${span}`,
  stays: "tills den raderas",
  refused: {
    used: "länken var redan använd",
    busy: "avsändaren var upptagen med en annan mottagare",
    unknown: "länken är inte öppen",
    drop: "avsändaren gav upp det försöket",
    starting: "vår server hade precis startat",
  },
  errors: {
    "bad-message": "ett meddelande som servern inte kunde läsa",
    "wrong-role": "ett meddelande som den här sidans roll inte skickar",
    "already-hosted": "en länk som en annan anslutning har",
    "already-joined": "en anslutningsbegäran för en annan länk på samma anslutning",
    "not-on-link": "ett meddelande för en länk som den här sidan inte är ansluten till",
  },
  paths: {
    direct: "direkt, utan relä",
    stun: "direkt, via de offentliga adresser som vårt relä hjälpte till att hitta",
    relay: "via vårt relä",
    failed: "misslyckades",
  },
};

// The Slack app's rows under "What our server and the CDN see", which /apps/slack shows too.
const slackFacts = {
  command: [
    "Ett Slack-kommando",
    "Om du kör ett av våra Slack-kommandon berättar Slack för oss vilken Slack-användare som körde det, och när. Slack skickar också användarens, kanalens och arbetsytans namn och id, och det du skrev efter kommandot. Den texten använder eller sparar vi aldrig. Bara kanalens och arbetsytans namn, ditt användar-id, Slacks adress för att svara där och tiden går tillbaka till dig, i svarets länk, efter tecknet # och signerade. Vi sparar och loggar inget av det. Om du klickar på ”Posta i #kanal” på sidan som öppnas skickar din webbläsare länken du skapade för kanalen, med nyckeln, direkt till Slack, efter en rad som nämner dig och en rad om att den fungerar en gång. Slack postar den i konversationen och sparar den. Länken går aldrig via oss. Anropet berättar också för Slack din IP-adress och webbläsaruppgifter, att det kom från fidant.se, och när.",
  ],
  install: [
    "Att lägga till vår Slack-app",
    "När någon lägger till vår Slack-app i en arbetsyta från fidant.se skickar Slack tillbaka deras webbläsare till vår server med en engångskod, och webbläsarens historik kan spara den adressen. Vår server skickar koden till Slack en gång, med vår apps egen hemlighet, för att lägga till appen. Slack svarar med en token för arbetsytan, arbetsytans namn och ID (och dess enterprises, i Enterprise Grid), Slack-användar-ID:t för den som lade till appen, bot-användarens ID och appens ID. Vår server läser inget av det utom om installationen lyckades, och kastar allt direkt utan att använda, spara eller logga det: vi sparar ingen Slack-token. Vår logg noterar bara om appen lades till, och när. Slack sparar vem som lade till appen i vilken arbetsyta, och när.",
  ],
} as const;

export const sv: Messages = {
  product: "Fidant",
  tabTitles: {
    landing: "Fidant: privat filöverföring",
    send: "Skicka en fil – Fidant",
    secret: "Dela en hemlighet – Fidant",
    receive: "Ta emot – Fidant",
    ask: "Be om en fil – Fidant",
    privacy: "Integritet – Fidant",
    how: "Så fungerar det – Fidant",
    about: "Om Fidant – Fidant",
    terms: "Användarvillkor – Fidant",
    security: "Säkerhet – Fidant",
    apps: "Appar – Fidant",
    cli: "Kommandot fidant – Fidant",
    slack: "Slack-appen – Fidant",
    slackInstalled: "Tillagd i Slack – Fidant",
    slackNotInstalled: "Inte tillagd i Slack – Fidant",
    notFound: "Sidan finns inte – Fidant",
    insecure: "Säker anslutning krävs – Fidant",
  },
  notFound: {
    title: "Sidan finns inte",
    body: "Det finns ingen sida på den här adressen. Den kan ha flyttats, eller så är länken felskriven.",
    home: "Till startsidan",
  },
  noscript:
    "Krypteringen sker i din webbläsare, så Fidant behöver JavaScript. Slå på det för att skicka eller ta emot en fil.",
  openTransfer: {
    send: "En filöverföring är fortfarande öppen i den här fliken.",
    secret: "En hemlighet delas fortfarande från den här fliken.",
    receive: "En överföring till dig är fortfarande öppen i den här fliken.",
    ask: "En förfrågan om en fil är fortfarande öppen i den här fliken.",
    back: "Gå tillbaka",
  },
  menu: {
    language: "Språk",
    theme: "Tema",
    themes: { system: "System", light: "Ljust", dark: "Mörkt" },
    label: "Huvudmeny",
    send: "Skicka",
    secret: "Dela en hemlighet",
    how: "Så fungerar det",
    privacy: "Integritet",
  },
  landing: {
    title: "Skicka en fil som bara mottagaren kan öppna.",
    lede: "Fidant krypterar filen i din webbläsare innan den går till personen du väljer. Filen sparas aldrig på vägen, och bara den som har länken kan öppna den.",
    cta: "Skicka en fil",
    how: "Läs hur det fungerar",
    noAccount: "Inget konto. Ingen uppladdning.",
    linkHeading: "Hela knepet sitter i länken",
    linkId:
      "Länk-ID. Vår server använder det för att koppla ihop de två webbläsarna. CDN:et som levererar våra sidor ser det också.",
    linkKey:
      "Nyckel. Webbläsare skickar aldrig det som står efter # till någon server när de öppnar länken.",
    stepsHeading: "Så går det till",
    steps: [
      ["Välj en fil", "Den stannar på din dator. Inget laddas upp."],
      ["Lägg till vem den är till", "Varje person får en egen länk som fungerar en gång."],
      [
        "Dela länken",
        "När de öppnar den går filen från din webbläsare till deras, krypterad hela vägen.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    serverHeading: "Vad vår server och CDN:et vet",
    neverHeading: "Vår server får aldrig",
    seesHeading: "Vår server och CDN:et ser",
    relayNote:
      "Om de två webbläsarna inte kan ansluta direkt kan avsändaren tillåta vårt relä. Om reläet är tillgängligt går filen då via det i stället, fortfarande krypterad. Reläet ser då ungefär hur stor filen är, men kan inte låsa upp den. Hur filen än går frågar varje webbläsare reläet om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop.",
    caveat:
      "Haken: eftersom filen inte sparas på vägen måste fliken vara öppen tills den har kommit fram.",
    tryHeading: "Prova på dig själv",
    tryBody:
      "Skicka en fil till dig själv, öppna länken på mobilen och se den komma fram. Det tar ungefär en minut.",
    tryCta: "Skicka en fil till dig själv",
    trySecret: "Eller dela en hemlighet",
    appsHeading: "Även från Slack och terminalen",
    apps: [
      [
        "Slack",
        "Sluta lämna lösenord i Slack: dela dem från valfri konversation med en länk som fungerar en gång.",
        "/apps/slack",
      ],
      [
        "Kommandot fidant",
        "Skicka en fil eller en hemlighet från en terminal på din egen dator.",
        "/apps/cli",
      ],
    ],
  },
  how: {
    title: "Så fungerar det",
    lede: "Vad som händer med din fil, steg för steg. Kort sagt: den låses på din dator. Bara den som har länken kan låsa upp den.",
    sections: {
      stays: {
        heading: "Din fil stannar på din dator",
        body: [
          "Du väljer en fil i webbläsaren. Den laddas inte upp någonstans.",
          "Webbläsaren låser filen innan den lämnar din dator.",
        ],
      },
      link: {
        heading: "Du får en länk med nyckeln i",
        body: [
          "Du får en länk per person. Varje länk fungerar en gång. Du skickar den själv, till exempel via mejl eller chatt.",
          "Nyckeln som låser upp filen är delen efter tecknet #. Webbläsare skickar aldrig den delen till oss. Därför ser vi aldrig nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          "Alla som har länken kan öppna filen. Skicka varje länk bara till personen den är avsedd för.",
        ],
      },
      open: {
        heading: "De öppnar länken medan din sida är öppen",
        body: [
          "Filen sparas inte på vägen, så din sida måste vara öppen tills de har fått den.",
          "Vår server hjälper de två webbläsarna att hitta varandra. Den är som en telefonist som kopplar ett samtal. Den skickar vidare några små meddelanden. De som kopplar upp anslutningen är låsta, så den kan inte läsa dem.",
          "De ser filens namn och storlek och väljer om de vill ladda ner den.",
        ],
      },
      direct: {
        heading: "Filen går direkt till dem, låst",
        body: [
          "När nätverken tillåter det går filen direkt från din dator till deras. Den är låst hela vägen.",
          "Deras webbläsare låser upp den och kontrollerar att det är exakt den fil du skickade.",
          "Precis som i ett videosamtal kan varje enhet se den andras internetadress.",
        ],
      },
      relay: {
        heading: "Ibland går den via vårt relä",
        body: [
          "Vissa nätverk kan inte ansluta direkt till varandra. Det är vanligt på mobildata och på kontorsnätverk.",
          "Då kan avsändaren tillåta vårt relä i Stockholm. Om reläet är tillgängligt går filen via det i stället, fortfarande låst.",
          "Reläet kan inte öppna filen och sparar den inte.",
          "Det ser varje enhets internetadress och ungefär hur stor filen är.",
        ],
      },
      never: {
        heading: "Det här lämnas kvar",
        body: [
          "Vi ser aldrig din fil, dess namn eller nyckeln som låser upp den, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. Vårt relä ser aldrig nyckeln alls.",
          "Vår server och vårt relä har det de ser i minnet eller i korta loggar, förutom månatliga trafiksummor. CDN:et som levererar våra sidor och lastbalanseraren framför vår server har sina loggar över förfrågningar avstängda, och CDN:ets brandvägg har AWS:s säkerhetsanalys avstängd, som AWS slår på som standard och som sparar fullständiga loggar över förfrågningar. Förfrågningar till våra sidor under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i säkerhetsanalysens loggar tills AWS raderar dem efter 30 dagar. AWS sparar hur många förfrågningar CDN:et och lastbalanseraren har haft. CDN:ets egna rapporter sparar sammanfattningar av sidladdningar i 60 dagar, till exempel de mest hämtade sidadresserna, utan IP-adresser. CDN:ets abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter. Några spår finns också kvar i de två webbläsarna, och mottagaren har filen.",
        ],
      },
      encryption: {
        heading: "Den låses två gånger",
        body: [
          "Din webbläsare låser filen med en nyckel som kommer från länken. Utan länken kan ingen låsa upp den.",
          "Anslutningen mellan de två webbläsarna är också låst, så filen är låst två gånger på vägen.",
        ],
      },
      transfer: {
        heading: "Den skickas i små numrerade delar",
        body: [
          "Din webbläsare skickar filen i lika stora delar, var och en låst och numrerad.",
          "Ingen del skickas förrän mottagaren har tackat ja till filen.",
        ],
      },
      verification: {
        heading: "Mottagarens webbläsare kontrollerar den",
        body: [
          "När sista delen har kommit fram kontrollerar mottagarens webbläsare att filen är exakt den du skickade.",
          "Saknas eller ändras något kastas filen. Du ser att den kommit fram först när kontrollen har gått igenom.",
        ],
      },
      masking: {
        heading: "Storleken suddas ut",
        body: [
          "Den som ser trafiken ser ungefär hur mycket som skickas, men inte filens exakta storlek.",
          "En delad hemlighet ser alltid lika stor ut, hur lång den än är.",
        ],
      },
      protection: {
        heading: "Det som skyddar dig, och det som inte gör det",
        body: [
          "Varje risk, och vad i Fidant som står emot den.",
          "Och riskerna Fidant inte kan skydda dig mot, till exempel att någon annan får tag på länken.",
        ],
      },
      tech: {
        heading: "Orden förklarade",
        body: [
          "Fidant bygger på WebRTC, tekniken webbläsare använder för videosamtal. Den här sidan förklarar den och de andra tekniska orden på de här sidorna, till exempel STUN och TURN.",
        ],
      },
    },
    more: "Vill du veta mer? På integritetssidan står vad vår server och CDN:et ser, och vad som loggas och sparas.",
    moreLink: "Läs integritetssidan",
    readMore: "Läs mer",
    steps: "Steg",
    overview: "Översikt",
    next: "Nästa",
    copyLink: "Kopiera länk till den här delen",
    copied: "Länken kopierad",
    copyFailed: "Det gick inte att kopiera länken. Kopiera den från adressfältet i stället.",
    nav: {
      stays: "Filen",
      encryption: "Kryptering",
      link: "Länken",
      open: "Uppkoppling",
      direct: "Direkt",
      relay: "Relä",
      transfer: "Överföring",
      verification: "Kontroll",
      masking: "Maskering",
      never: "Spår",
      protection: "Skydd",
      tech: "Ordlista",
    },
  },
  insecure: {
    title: "Sidan behöver en säker anslutning",
    body: "Filer krypteras i din webbläsare, och det fungerar bara över en säker anslutning. Öppna sidan med en adress som börjar med https://.",
  },
  common: {
    close: "Stäng",
    size: "Storlek",
    type: "Typ",
    typeMissing: "Inte angiven",
    you: "Du",
    sender: "Avsändare",
    localhost:
      "Sidan är öppnad på localhost, så länkarna fungerar inte på andra datorer. Öppna i stället nätverksadressen som servern skrev ut.",
  },
  connection: {
    more: "Mer om hur det fungerar",
    direct: {
      label: "Direkt anslutning",
      explain:
        "Filen går direkt mellan de två enheterna. Varje sida kan se den andras internetadress, precis som i ett videosamtal.",
    },
    relay: {
      label: "Via vårt relä",
      place: "Relä i Stockholm",
      explain:
        "De två nätverken kunde inte ansluta direkt till varandra, vilket är vanligt på mobildata och kontors-wifi. Därför går filen via vårt relä i Stockholm. Den är låst hela vägen: reläet kan inte öppna den och sparar den inte. Reläet ser båda enheternas internetadresser och ungefär hur stor filen är.",
    },
  },
  format: {
    bytes: (n: number) => `${n.toLocaleString("sv")} byte`,
    progress: (percent: string, done: string, total: string) => `${percent} · ${done} av ${total}`,
    timeLeft: (duration: string) => `Ungefär ${duration} kvar`,
  },
  send: {
    mode: {
      label: "Vad du vill skicka",
      file: "Fil",
      secret: "Hemlighet",
      locked:
        "Du kan bara skicka en sak i taget. För att byta vad du skickar, ta bort alla mottagare, eller välj Skicka ny fil eller hemlighet när alla länkar har levererat.",
    },
    continue: "Fortsätt",
    title: "Skicka en fil",
    lede: "Välj en fil och lägg sedan till varje person du vill skicka den till. Din fil går från den här webbläsaren till dem, krypterad, och laddas aldrig upp eller sparas på vägen.",
    step: (n: number) => `Steg ${n} av 3`,
    peopleHeading: "Lägg till mottagare",
    peopleLede:
      "Lägg till varje person du vill skicka till. Var och en får en egen länk, som fungerar en gång.",
    linksHeading: "Dela länkarna",
    linksLede:
      "Skicka varje person deras egen länk, till exempel i en chatt eller ett mejl. Håll den här sidan öppen tills alla har tagit emot den.",
    change: "Byt",
    connectionOptions: "Anslutningsalternativ",
    addEmail: "Lägg till mottagare och mejla länk",
    addEmailCheck: "Lägg till mottagare och mejla länk med kontrollnummer",
    linkKind: {
      label: "Verifiering",
      plain: "Länk",
      check: "Kontrollnummer",
    },
    share: "Dela",
    shareFor: (name: string) => `Dela länken till ${name}`,
    // No-break spaces keep the count on one line.
    sendingBar: (delivered: number, total: number) =>
      `${delivered}\u00a0av\u00a0${total}\u00a0levererade`,
    keepOpen: "Håll fliken öppen",
    // The bar shows these as two lines without full stops; a sentence built from them adds its own.
    allDone: "Alla länkar har levererat filen",
    closeTab: "Du kan stänga fliken",
    summary: (done: number, total: number) => `${done} av ${total} länkar har levererat filen`,
    delivered: "Levererad",
    doneTitle: "Allt levererat",
    notifyMe: "Meddela mig",
    notifyOn: "Notiser på",
    notifyBlocked: "Notiser blockerade",
    lostServer:
      "Anslutningen till servern bröts. Försöker ansluta igen… Filer som redan är på väg kan komma fram. Ingen ny kan ansluta förrän den är tillbaka, så håll sidan öppen.",
    fromLabel: "Ditt namn",
    optional: "(valfritt)",
    fromHint: "Visas för dem du skickar till.",
    fromHintEmail:
      "Om vi mejlar en länk står ditt namn också i mejlet, markerat som inte verifierat. Vår server lägger in det där och sparar det inte.",
    allowRelay: "Använd vårt relä vid behov",
    allowRelayHint: (kind: Kind) =>
      `Vissa nätverk stoppar direkta anslutningar. Om du bockar i det här går ${items[kind].the} då via vårt relä i Stockholm, fortfarande ${items[kind].encrypted}. Reläet ser båda IP-adresserna${kind === "file" ? " och ungefär storleken" : ""}, men kan inte öppna ${items[kind].it}. Om du låter rutan vara tom frågar sidan dig när en länk inte kan ansluta direkt och vårt relä är tillgängligt. Då kan du tillåta reläet för just den länken. Reläet ser i båda fallen varje IP-adress, eftersom varje webbläsare får veta sin offentliga adress från reläet.`,
    ask: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta direkt. Den väntar på att du tillåter vårt relä.`,
    allowRelayFor: (name: string) => `Tillåt vårt relä för ${name}`,
    askTitle: "En länk väntar på dig",
    askBody: "Den kunde inte ansluta direkt. Öppna Fidant för att tillåta vårt relä.",
    fromError: {
      unsafe:
        "Ditt namn innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Ta bort dem och försök igen.",
      tooLong:
        "Ditt namn och filnamnet är för långa tillsammans. Korta ditt namn eller byt namn på filen.",
    },
    chooseFile: "Välj en fil",
    orDrop: "eller släpp den här",
    fileError: {
      unsafe:
        "Filnamnet innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Byt namn på filen och försök igen.",
      tooLong: "Filnamnet är för långt för att kunna skickas. Byt namn på filen och försök igen.",
      tooBig: "Filen är för stor för att kunna skickas. Fidant skickar filer upp till 4 PiB.",
      local: "Filen från kommandot fidant kom inte fram. Kör kommandot igen, eller välj filen här.",
      localLost:
        "Kommandot fidant avslutades, så filen det lämnade över kan inte skickas längre. Kör kommandot igen, eller välj filen här.",
      localSafari:
        "Safari kan inte ta emot en fil från kommandot fidant. Stoppa kommandot och välj sedan filen här, eller kör det igen utan --browser för att skicka filen från terminalen.",
    },
    fileChosen: (name: string, size: string) => `Vald fil: ${name}, ${size}`,
    preparing: "Gör i ordning filen…",
    readFailed: "Det gick inte att läsa filen. Välj den igen.",
    hashPending: "Inte klar än",
    locked: "Ta bort alla mottagare för att ändra ditt namn eller din fil.",
    newSend: "Skicka ny fil eller hemlighet",
    recipientLabel: "Vem ska få den?",
    recipientPlaceholder: "Mottagarens namn",
    add: "Lägg till mottagare",
    addCheck: "Lägg till mottagare med kontrollnummer",
    nameError: {
      missing: "Skriv ett namn.",
      taken: "Det namnet finns redan på listan.",
    },
    emailChoice: "Mejla länken åt mig (mindre privat)",
    emailMore: "Vad det innebär att mejla en länk",
    emailLabel: "Mottagarens mejladress",
    emailError: "Skriv en giltig mejladress, till exempel namn@example.se.",
    emailNotice:
      "Vår server ser den här länkens nyckel en gång, för att skriva mejlet. Den sparar eller loggar inte nyckeln, men vår mejltjänst och den som läser mejlet på vägen kan också se nyckeln. Länken, med nyckeln, ligger kvar i mottagarens inkorg: den som kan läsa den inkorgen kan ta emot filen. Vår server skulle också kunna ställa sig mellan er för den här länken. Välj Kontrollnummer och jämför numret med mottagaren, så ser du om servern gör det. Om du skickar länken själv slipper du allt detta.",
    check: {
      hint: (kind: Kind) =>
        `Med kontrollnummer jämför ni sex siffror i telefon eller på plats innan ${items[kind].the} skickas, så att du vet att ingen är emellan.`,
      ask: (name: string, channel?: string) =>
        `Be ${channel ? `den som öppnade den i ${channel}` : name} läsa upp numret på sin skärm. Stämmer det?`,
      matches: "Det stämmer",
      differs: "Det skiljer sig",
      matchesFor: (name: string) => `Det stämmer för ${name}`,
      differsFor: (name: string) => `Det skiljer sig för ${name}`,
      titleFor: (name: string) => `Kontrollnummer för ${name}`,
      later: "Inte nu",
      compare: "Jämför nummer",
      compareFor: (name: string) => `Jämför nummer för ${name}`,
      waiting: "Du sa att det stämmer. Det skickas när mottagaren också har bekräftat.",
      differed:
        "Numren stämde inte, så inget skickades. Någon kan ha varit emellan. Länken fungerar fortfarande om du vill försöka igen.",
      expired:
        "Kontrollnumret bekräftades inte inom 5 minuter, så inget skickades. Länken fungerar fortfarande om du vill försöka igen.",
      limit: (times: number, channel?: string) =>
        `Kontrollen misslyckades ${times} gånger, så länken fungerar inte längre. Någon kan försöka ta sig in mellan er. ${channel ? `Skapa en ny länk till ${channel}.` : "Lägg till mottagaren igen för en ny länk."}`,
    },
    fileFirst: "Välj en fil först.",
    full: (max: number) => `Du kan skicka till högst ${max} personer åt gången.`,
    recipients: "Mottagare",
    steps: {
      waiting: "Väntar",
      checking: "Kontrollerar",
      opened: "Öppnad",
      receiving: "Tar emot",
      delivered: "Klar",
    },
    status: {
      waiting: (name: string) => `Väntar på att länken till ${name} ska öppnas`,
      connecting: (name: string) => `Ansluter via länken till ${name}…`,
      checking: (name: string) => `Länken till ${name} har öppnats. Jämför kontrollnumret.`,
      offered: (name: string) => `Länken till ${name} har öppnats`,
      declined: (name: string) =>
        `Länken till ${name} öppnades och filen avböjdes. Länken fungerar fortfarande.`,
      receiving: (name: string) => `Skickar via länken till ${name}`,
      delivered: (name: string) => `Levererad via länken till ${name}`,
      interrupted: (name: string) =>
        `Överföringen via länken till ${name} avbröts. Länken kan öppnas igen för att försöka på nytt.`,
      failed: (name: string) =>
        `Filen kom inte fram oskadd via länken till ${name}. Länken kan öppnas igen för att försöka på nytt.`,
      senderOutdated: (name: string, channel?: string) =>
        `Länken till ${name} öppnades i en nyare version av Fidant. Ladda om sidan och ${channel ? "skapa länken igen" : `lägg till ${name} igen`} för att skicka via en ny länk. När du laddar om försvinner alla länkar på sidan.`,
      recipientOutdated: (name: string, channel?: string) =>
        `Länken till ${name} öppnades i en äldre version av Fidant. Det är inget fel på filen. Be ${channel ? `den som öppnade den i ${channel}` : "mottagaren"} att ladda om den sidan.`,
    },
    noConnect: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta till din dator. Länken fungerar fortfarande om de försöker igen.`,
    noRelay: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta direkt, och vårt relä är inte tillgängligt just nu. Länken fungerar fortfarande om de försöker igen.`,
    mail: {
      sending: (to: string) => `Skickar mejl till ${to}…`,
      sent: (to: string) => `Mejl skickat till ${to}`,
      failed: (to: string) =>
        `Mejlet till ${to} skickades inte. Ta bort mottagaren och lägg till den igen för att försöka på nytt, eller lägg till den utan mejladress och dela länken själv.`,
      limit: (to: string) =>
        `Mejlet till ${to} skickades inte: för många mejl just nu. Kopiera länken nedan och dela den själv. Det är en ny länk, eftersom vår server hade sett den första länkens hemlighet.`,
      verifying: (to: string) => `Kod skickad till ${to}`,
      verified: (to: string) => `Verifierad med koden som skickades till ${to}`,
      lost: (to: string) =>
        `Länken som mejlades till ${to} slutade fungera när anslutningen till vår server bröts. Ta bort mottagaren och lägg till den igen för att skicka den på nytt.`,
    },
    progressFor: (name: string) => `Förlopp för ${name}`,
    copy: "Kopiera länk",
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    copyNote: {
      copied: "Kopierad",
      failed: "Det gick inte att kopiera. Markera länken nedan och kopiera den själv.",
    },
    remove: "Ta bort",
    removeFor: (name: string, channel?: string) =>
      channel ? `Ta bort länken till ${name}` : `Ta bort ${name}`,
    linkFor: (name: string) => `Länk till ${name}`,
    chatLine:
      "Öppna länken nu. Den fungerar en gång, och bara medan avsändarens Fidant-sida är öppen.",
    post: {
      to: (where: string) => `Posta i ${where}`,
      toFor: (where: string, name: string) => `Posta i ${where}, länken till ${name}`,
      failed: (where: string) => `Det gick inte att posta i ${where}. Kopiera länken i stället.`,
      over: "Slack tar inte emot fler inlägg från det här kommandot. Kopiera länken i stället.",
    },
    chat: {
      title: (kind: Kind, channel: string) =>
        kind === "file" ? `Skicka en fil i ${channel}` : `Dela en hemlighet i ${channel}`,
      heading: (channel: string) => `Posta den i ${channel}`,
      lede: (kind: Kind, channel: string) =>
        `Varje länk går till ${channel}, och bara den första som öppnar den får ${items[kind].the}. Skapa en länk för varje person som ska få ${items[kind].it}.`,
      create: (channel: string) => `Skapa en länk till ${channel}`,
      closed:
        "Slack tar inte emot fler inlägg från det här kommandot, så ge varje mottagare ett namn och skicka dem deras länk.",
      linksLede: (channel: string) =>
        `Posta varje länk i ${channel}, eller kopiera den. Håll sidan öppen tills alla har fått den.`,
      unposted: "Inte postad än",
      waiting: (channel: string) => `Väntar på att någon i ${channel} öppnar den`,
      opened: (channel: string) => `Öppnad i ${channel}`,
      checking: (channel: string) => `Öppnad i ${channel}. Jämför kontrollnumret.`,
      posted: (channel: string, time: string) => `Postad i ${channel} kl. ${time}`,
      lead: (kind: Kind) =>
        kind === "file" ? "delade en fil med Fidant:" : "delade en hemlighet med Fidant:",
    },
  },
  receive: {
    connecting: "Ansluter till avsändaren…",
    askingRelay: "Det gick inte att ansluta direkt. Väntar på att avsändaren tillåter vårt relä.",
    waiting: {
      title: "Väntar på avsändaren",
      body: "Det finns ingen tidsgräns. Håll fliken öppen: om du stänger eller laddar om den slutar förfrågningslänken att fungera.",
    },
    waitAgain: "Vänta på en ny avsändare",
    verify: {
      title: "Bekräfta din mejladress för att öppna länken",
      body: (to: string) => `Vi mejlar en kod till ${to}.`,
      send: "Skicka en kod till mig",
      sending: "Skickar en kod…",
      codeLabel: "Koden från mejlet",
      submit: "Fortsätt",
      results: {
        sent: "Koden har skickats. Titta i din e-post.",
        wait: "Ingen ny kod än. Försök igen om en minut, eller efter en timme om det fortsätter.",
        limit: "För många koder för den här länken. Be avsändaren att skicka länken till dig igen.",
        failed: "Vi kunde inte skicka koden. Försök igen om en stund.",
        wrong: "Koden stämmer inte. Försök igen.",
        expired: "Koden har gått ut. Be om en ny.",
        tries: "För många felaktiga försök. Be om en ny kod.",
      },
    },
    offerTitle: "Du har fått en fil",
    from: (name: string) => `Från ${name}`,
    notVerified: "inte verifierat",
    memoryWarning:
      "Den här webbläsaren håller hela filen i minnet tills du sparar den, vilket kan göra fliken långsam eller få den att krascha. Chrome eller Edge på en dator sparar direkt till disk.",
    download: "Ladda ner",
    decline: "Tacka nej",
    offerCaption: (from: string) =>
      `Skickas från ${from ? `datorn hos ${from}` : "avsändarens dator"} till din. Krypterad, och sparas aldrig på vägen.`,
    receivingTitle: "Laddar ner…",
    progressLabel: "Förlopp för nedladdningen",
    receivingCaption: "Tar emot från avsändaren. Ha fliken öppen tills det är klart.",
    doneTitle: "Nedladdningen är klar",
    verified: "Vi har kontrollerat den: det här är exakt den fil som skickades.",
    autoDownload: "Webbläsaren bör spara den nu. Syns den inte?",
    onceNotice: "Länken fungerar en gång, och bara medan avsändaren är ansluten.",
    savedWhereChosen: "Den är sparad där du valde.",
    saveFile: "Spara filen",
    doneCaption: "Skickad från avsändarens dator till din. Krypterad hela vägen.",
    declinedTitle: "Du tackade nej till filen",
    declinedBody:
      "Du kan stänga fliken. Om du ändrar dig fungerar länken fortfarande medan avsändaren är ansluten.",
    showAgain: "Visa filen igen",
    tryAgain: "Försök igen",
    check: {
      heading: "Kontrollnummer",
      read: "Läs upp numret för avsändaren.",
      matches: "Avsändaren sa att det stämmer",
      differs: "Avsändaren sa att det skiljer sig",
      waiting: "Väntar på att avsändaren också säger att det stämmer.",
      why: "Numret kommer från den här anslutningen. Om någon satt mellan dig och avsändaren skulle era skärmar visa olika nummer.",
      expires: "Kontrollnumret går ut efter 5 minuter.",
    },
    bar: {
      connecting: "Ansluter till avsändaren",
      waiting: "Väntar på avsändaren",
      verify: "Bekräfta din e-post",
      check: "Jämför kontrollnumret",
      checkWaiting: "Väntar på avsändaren",
      offer: "Redo när du är",
      checked: "Kontrollerad, exakt som skickad",
      stopped: "Inte mottaget",
    },
    notify: {
      checkTitle: "Kontrollnumret är klart",
      checkBody: "Läs upp det för avsändaren.",
      offerTitle: "Redo när du är",
      offerBody: (secret: boolean) =>
        secret ? "En hemlighet väntar på dig." : "En fil väntar på dig.",
      doneBody: (secret: boolean) =>
        secret
          ? "Öppna fliken för att se den."
          : "Vi har kontrollerat den: det är exakt filen som skickades.",
      stoppedTitle: "Inte mottaget",
      stoppedBody: "Öppna fliken för att se varför.",
    },
    whatHappened: "Vad som hände",
    encryptionLabel: "Kryptering",
    encryption:
      "AES-256-GCM, hela vägen från avsändaren till dig. Nyckeln finns i din länk och lämnar aldrig den här webbläsaren.",
    encryptionEmailed:
      "AES-256-GCM. Fidant mejlade den här länken, så vår server hade nyckeln en gång.",
    sha256Checked: "SHA-256, kontrollerad",
    problems: {
      badLink: {
        title: "Länken fungerar inte",
        body: "En del av den kanske saknas. Kontrollera att du har kopierat hela länken, eller be avsändaren att skicka den igen.",
      },
      unknown: {
        title: "Länken är inte aktiv",
        body: "Filen kommer direkt från avsändaren, så länken fungerar bara medan avsändaren är ansluten. Be om en ny länk.",
      },
      unbound: {
        title: "Länken fungerar inte längre",
        body: "Be avsändaren att skicka den igen.",
      },
      used: {
        title: "Länken har redan använts",
        body: "Varje länk fungerar en gång. Om du fortfarande behöver filen kan du be avsändaren om en ny länk.",
      },
      busy: {
        title: "Länken är upptagen",
        body: "Varje länk kan bara vara öppen på ett ställe i taget och tillåter bara några få anslutningsförsök på kort tid. Stäng andra flikar med länken, vänta en halv minut och ladda om den här sidan.",
      },
      offline: {
        title: "Avsändaren är inte längre ansluten",
        body: "Filen kommer direkt från avsändaren, så avsändaren måste vara ansluten tills du har fått den. Be om en ny länk.",
      },
      offlineReceiving: {
        title: "Avsändaren är inte längre ansluten",
        body: "Filen kommer direkt från avsändaren, så avsändaren måste vara ansluten tills du har fått den. Filen kanske inte sparades. Be om en ny länk.",
      },
      lost: {
        title: "Anslutningen till avsändaren bröts",
        body: "Ingenting sparades.",
      },
      differed: {
        title: "Numren stämde inte",
        body: "Så ingenting togs emot. Någon kan ha varit emellan. Försök igen för att få ett nytt nummer.",
      },
      lostReceiving: {
        title: "Anslutningen till avsändaren bröts",
        body: "Försök igen. Nedladdningen fortsätter där den avbröts om det går.",
      },
      senderBusy: {
        title: "Länken är upptagen",
        body: "Avsändaren har kanske inte märkt att anslutningen bröts, eller så är länken öppen i en annan flik. Stäng andra flikar med länken, vänta en stund och försök igen. Nedladdningen fortsätter där den avbröts om det går.",
      },
      checksum: {
        title: "Filen kom inte fram oskadd",
        body: "Den ändrades eller skadades på vägen, så den sparades inte. Försök igen, och säg till avsändaren om det fortsätter att hända.",
        detail: "SHA-256-kontrollsumman för den mottagna filen stämde inte med avsändarens.",
      },
      invalid: {
        title: "Något gick fel med överföringen",
        body: "Avsändaren skickade data som vi inte kunde läsa, så ingenting sparades.",
        detail:
          "En del av överföringen från avsändaren gick inte att dekryptera eller följde inte överföringsformatet.",
      },
      save: {
        title: "Filen kunde inte sparas",
        body: "Kontrollera att det finns tillräckligt med utrymme på disken.",
      },
      create: {
        title: "Filen kunde inte skapas",
        body: "Försök igen, eller välj ett annat ställe att spara den på.",
      },
      connect: {
        title: "Det gick inte att ansluta till avsändarens dator",
        body: "Era två datorer kunde inte nå varandra.",
      },
      browser: {
        title: "Den här webbläsaren kan inte ansluta till avsändaren",
        body: "WebRTC kan vara avstängt, eller så är webbläsaren för gammal. Prova en annan webbläsare.",
      },
      noRelay: {
        title: "Det gick inte att ansluta direkt till avsändaren",
        body: "Era nätverk kunde troligen inte ansluta direkt till varandra, och vårt relä användes inte: avsändaren har inte tillåtit det, eller så är det inte tillgängligt just nu. Försök igen, eller prova ett annat nätverk, till exempel mobildata i din telefon.",
      },
      server: {
        title: "Det gick inte att nå servern",
        body: "Servern kopplar ihop dig med avsändaren. Kontrollera din internetanslutning.",
      },
      outdated: {
        title: "Den här sidan är inaktuell",
        body: "Ladda om sidan för att ta emot filen.",
      },
      senderOutdated: {
        title: "Avsändarens Fidant är inaktuell",
        body: "Det är inget fel på filen. Be avsändaren att ladda om sin Fidant-sida, eller uppgradera kommandot fidant (brew upgrade fidant, eller git pull i en utcheckning), och skicka en ny länk till dig.",
      },
      taken: {
        title: "En annan avsändare svarade på förfrågan",
        body: "Det var inte avsändaren som sidan först anslöt till, så den fick inget svar. Om jobbet som skickar filen till dig har körts igen kan du vänta på en ny avsändare. Annars kan du ladda om sidan för att göra en ny förfrågan. Den gamla förfrågningslänken slutar då att fungera.",
      },
      oldServer: {
        title: "Servern kan inte hålla förfrågningar än",
        body: "Servern som kopplar ihop dig med avsändaren kan inte vänta på en avsändare än. Ladda om sidan senare för att försöka igen. Då görs en ny förfrågningslänk och den här slutar att fungera.",
      },
      badSender: {
        title: "Avsändarens svar fungerade inte",
        body: "Avsändaren skickade ingen nyckel som sidan kunde använda, så den fick inget svar och inget togs emot. Försök igen för att vänta på avsändaren, och säg till om det fortsätter att hända.",
      },
    },
  },
  /** Sidan Be om en fil, som gör en förfrågningslänk och väntar på en avsändare (beslut 0063). */
  ask: {
    title: "Be om en fil",
    lede: "Den här sidan gör en länk som ber någon skicka en fil till dig, till exempel från ett CI-jobb. Inget vi har släppt svarar på den ännu: kommandot fidant kommer att göra det. När en avsändare svarar på länken går filen från deras dator till den här fliken, krypterad hela vägen och utan att sparas någonstans på vägen.",
    linkLabel: "Din förfrågningslänk",
    copy: "Kopiera länk",
    copyNote: {
      copied: "Kopierad",
      failed: "Det gick inte att kopiera. Markera länken ovanför och kopiera den själv.",
    },
    making: "Gör länken…",
    keepOpen:
      "Håll fliken öppen tills filen har kommit fram. Länken fungerar bara så länge fliken är öppen: om du stänger eller laddar om den slutar länken att fungera, och likaså om webbläsaren söver fliken för att spara minne medan den ligger i bakgrunden.",
    fingerprint: {
      label: "Nyckelns fingeravtryck (valfritt)",
      help: "Om avsändaren ger dig fingeravtrycket för sin nyckel, klistra in det här för att kontrollera att avsändaren som sidan ansluter till är just den.",
      results: {
        "no-sender": "Ingen avsändare än. Fingeravtrycket kontrolleras när en avsändare svarar.",
        incomplete:
          "Det är bara en del av fingeravtrycket. Ladda ner och Visa är avstängda tills hela finns här.",
        match:
          "Det stämmer: sidan är ansluten till avsändaren som det här fingeravtrycket hör till.",
        "no-match":
          "Det stämmer inte med avsändaren som sidan är ansluten till. Ladda ner och Visa är avstängda tills du rättar eller tömmer fältet.",
      },
    },
    used: "Förfrågningslänken har använts. Gör en ny länk för att få en fil till.",
    askAgain: "Be om en fil till",
  },
  secret: {
    lede: "Klistra in ett lösenord, en API-nyckel eller en annan kort hemlighet. Den går från den här webbläsaren till dem du väljer, krypterad, och laddas aldrig upp eller sparas på vägen.",
    label: "Din hemlighet",
    hint: (max: number) => `Högst ${max.toLocaleString("sv")} tecken.`,
    count: (length: number, max: number) =>
      `${length.toLocaleString("sv")} av ${max.toLocaleString("sv")} tecken.`,
    tooLong: "Korta hemligheten för att kunna dela den.",
    lostServer:
      "Anslutningen till servern bröts. Försöker ansluta igen… Hemligheter som redan är på väg kan komma fram. Ingen ny kan ansluta förrän den är tillbaka, så håll sidan öppen.",
    problems: {
      offline: {
        title: "Avsändarens sida är stängd",
        body: "Hemligheten kommer direkt från avsändarens webbläsare, så sidan måste vara öppen. Be om en ny länk.",
      },
      offlineReceiving: {
        title: "Avsändarens sida är stängd",
        body: "Hemligheten kommer direkt från avsändarens webbläsare, så sidan måste vara öppen. Hemligheten visades inte. Be om en ny länk.",
      },
      lost: {
        title: "Anslutningen till avsändaren bröts",
        body: "Hemligheten visades inte.",
      },
      lostReceiving: {
        title: "Anslutningen till avsändaren bröts",
        body: "Hemligheten visades inte. Försök igen för att vara säker på att du får den.",
      },
      checksum: {
        title: "Hemligheten kom inte fram oskadd",
        body: "Den ändrades eller skadades på vägen, så den visades inte. Försök igen, och säg till avsändaren om det fortsätter att hända.",
        detail: "SHA-256-kontrollsumman för den mottagna hemligheten stämde inte med avsändarens.",
      },
      invalid: {
        title: "Något gick fel med överföringen",
        body: "Avsändarens webbläsare skickade data som vi inte kunde läsa, så ingenting visades.",
        detail:
          "En del av överföringen från avsändaren gick inte att dekryptera eller följde inte överföringsformatet.",
      },
      save: {
        title: "Hemligheten kunde inte visas",
        body: "Webbläsaren kunde inte läsa hemligheten den tog emot. Be avsändaren att skicka den igen.",
      },
    },
    first: "Skriv eller klistra in hemligheten först.",
    locked: "Ta bort alla mottagare för att ändra ditt namn eller din hemlighet.",
    allDone: "Alla länkar har levererat hemligheten",
    summary: (done: number, total: number) =>
      `${done} av ${total} länkar har levererat hemligheten`,
    emailNotice:
      "Vår server ser den här länkens nyckel en gång, för att skriva mejlet. Den sparar eller loggar inte nyckeln, men vår mejltjänst och den som läser mejlet på vägen kan också se nyckeln. Länken, med nyckeln, ligger kvar i mottagarens inkorg: den som kan läsa den inkorgen kan ta emot hemligheten. Vår server skulle också kunna ställa sig mellan er för den här länken. Välj Kontrollnummer och jämför numret med mottagaren, så ser du om servern gör det. Om du skickar länken själv slipper du allt detta.",
    status: {
      declined: (name: string) =>
        `Länken till ${name} öppnades och hemligheten avböjdes. Länken fungerar fortfarande.`,
      failed: (name: string) =>
        `Hemligheten kom inte fram oskadd via länken till ${name}. Länken kan öppnas igen för att försöka på nytt.`,
      recipientOutdated: (name: string, channel?: string) =>
        `Länken till ${name} öppnades i en äldre version av Fidant. Det är inget fel på hemligheten. Be ${channel ? `den som öppnade den i ${channel}` : "mottagaren"} att ladda om den sidan.`,
    },
    unsendable: (name: string) =>
      `Hemligheten skickades inte via länken till ${name}, eftersom dess längd skulle ha synts på den här anslutningen. Länken fungerar fortfarande.`,
    offerTitle: "Du har fått en hemlighet",
    show: "Visa",
    receivingTitle: "Öppnar hemligheten…",
    doneTitle: "Här är hemligheten",
    textLabel: "Hemligheten",
    notSaved: "Den sparas inte någonstans. Kopiera den innan du stänger fliken.",
    copy: "Kopiera hemligheten",
    copyNote: {
      copied: "Kopierad",
      failed:
        "Det gick inte att kopiera. Markera hemligheten i rutan ovanför och kopiera den själv.",
    },
    declinedTitle: "Du tackade nej till hemligheten",
    showAgain: "Visa hemligheten igen",
  },
  traces,
  footer: {
    file: "Skicka en fil",
    label: "Webbplats",
    tagline: "Filer krypteras hela vägen. Bara länken kan låsa upp dem.",
    about: "Om Fidant",
    terms: "Villkor",
    security: "Säkerhet",
    apps: "Appar",
    source: "Källkod",
    license: "Öppen källkod, MIT-licens",
  },
  preview: {
    receiveTitle: "Skickat till dig med Fidant",
    receiveDescription:
      "Öppna länken för att ta emot det. Det är krypterat hela vägen, och länken fungerar bara medan avsändaren är ansluten.",
  },
  about: {
    title: "Om Fidant",
    lede: "Fidant skickar en fil från din dator till någon annans, krypterad hela vägen.",
    sections: [
      {
        heading: "Vem som driver det",
        body: [
          "Fidant är ett projekt med öppen källkod och har inget företag bakom sig ännu. Det är ett konceptbevis, inte en kommersiell tjänst.",
          "Det finns inga annonser, inga konton och ingen spårning.",
        ],
      },
      {
        heading: "Kontrollera själv",
        body: [
          "All kod som kör den här webbplatsen är öppen under MIT-licensen. Allt som står på integritets- och säkerhetssidorna går att kontrollera mot den, och du kan köra en egen kopia.",
        ],
        link: ["Koden på GitHub", "https://github.com/fidant-labs/fidant"],
      },
      {
        heading: "Kontakt",
        body: [
          "Frågor, fel och idéer hör hemma i projektets ärendelista. Ärenden är offentliga, så skriv aldrig filer, länkar eller personuppgifter där. Följ säkerhetssidan om du vill rapportera ett säkerhetsproblem.",
        ],
        link: ["Skapa ett ärende", "https://github.com/fidant-labs/fidant/issues"],
      },
    ] as Sections,
  },
  terms: {
    title: "Användarvillkor",
    lede: "Kort sagt: Fidant är gratis, levereras i befintligt skick och du ansvarar för det du skickar.",
    sections: [
      {
        heading: "I befintligt skick",
        body: [
          "Fidant är ett konceptbevis som erbjuds gratis och utan garantier. Tjänsten kan vara otillgänglig, ändras eller läggas ner när som helst. Lita inte på den som enda sätt att få fram en viktig fil.",
        ],
      },
      {
        heading: "Dina filer är dina",
        body: [
          "Filerna går från avsändarens dator till mottagarens webbläsare, krypterade hela vägen. Vi har aldrig nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, och vi sparar den aldrig (utom i ett sådant mejl, tills 30 dagar efter att det kommit, varefter Amazon S3 tar bort det), så vi kan inte återskapa, radera eller granska dina filer åt dig. Skicka bara filer som du har rätt att dela, och bara till dem du vill dela dem med.",
          "Använd inte Fidant till något olagligt.",
        ],
      },
      {
        heading: "Länkar",
        body: [
          "Den som har en länk kan öppna filen den leder till. Varje länk fungerar en gång, och bara medan avsändarens sida är öppen.",
        ],
      },
      {
        heading: "Ändringar",
        body: ["Villkoren kan ändras. Varje ändring syns i projektets offentliga historik."],
        link: ["Historiken för texten", "https://github.com/fidant-labs/fidant/commits/main"],
      },
    ] as Sections,
  },
  apps: {
    title: "Appar",
    lede: "Förutom fidant.se i webbläsaren kan du börja skicka från Slack eller skicka från en terminal på din egen dator.",
    sections: [
      {
        heading: "Slack",
        body: [
          "Dela en hemlighet eller skicka en fil från en konversation i Slack, utan att klistra in den i Slack. Tre kommandon öppnar Dela en hemlighet eller Skicka en fil, och svaret som bara du ser länkar till sidan. Lägg till appen i din arbetsyta från dess sida.",
        ],
        link: ["Fidant i Slack", "/apps/slack"],
      },
      {
        heading: "Kommandot fidant",
        body: [
          "fidant skickar en fil eller en hemlighet från en terminal på din egen dator, med samma kryptering som skicka-sidan. Mottagaren öppnar länken i sin webbläsare som vanligt.",
        ],
        link: ["Kommandot fidant", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "Kommandot fidant",
    lede: "fidant skickar en fil eller en hemlighet från en terminal på din egen dator, med samma kod som skicka-sidan. Den här sidan tar upp vad det gör annorlunda än webbappen och vad det lämnar efter sig.",
  },
  security: {
    title: "Säkerhet",
    lede: "Hur din fil skyddas, vad Fidant inte skyddar mot och hur du berättar för oss om ett problem.",
    sections: [
      {
        heading: "Så skyddas filen",
        body: [
          "Din webbläsare krypterar filen med AES-256-GCM innan den lämnar din dator. Nyckeln finns i den del av länken som står efter #. Den delen skickar webbläsare aldrig till någon server när de öppnar länken. En förfrågningslänk från sidan Be om en fil innehåller ingen nyckel: sidan och dess avsändare gör var sitt nyckelpar och räknar fram nyckeln ur dem, och bara de publika nycklarna passerar vår server.",
          "Filen går direkt mellan de två webbläsarna. Om ett nätverk stoppar det kan avsändaren tillåta vårt relä. Om reläet är tillgängligt går filen då i stället krypterad via det. Mellan de två webbläsarna skickar vår server vidare några små meddelanden. De som kopplar upp anslutningen är krypterade så att servern inte kan läsa dem, utom avsändarens publika nyckel på sidan Be om en fil, som inte är hemlig.",
          "Mottagarens webbläsare kontrollerar filens SHA-256-kontrollsumma, så en fil som ändrats eller skadats på vägen sparas inte.",
          "Sidorna får bara ansluta till vår egen webbplats och vår servers egen adress. Sidan Skicka en fil får också ansluta till 127.0.0.1 på din egen dator, för en fil som kommandot fidant lämnar över och för att säga till kommandot när du har valt något annat. Skicka-sidan får också ansluta till Slacks hooks.slack.com, vilket den bara gör när du klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, för att posta länken, med nyckeln, i konversationen efter en rad som nämner dig.",
        ],
        link: ["Så fungerar det, steg för steg", "/how"],
      },
      {
        heading: "Det här skyddar den inte mot",
        body: [
          "Den som får tag på en länk kan öppna filen. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte.",
          "På sidan Be om en fil kan den som har din förfrågningslänk skicka en egen fil till dig. Sidan svarar den första avsändare som ansluter utan att fråga dig, så den avsändaren får veta din IP-adress och att sidan är öppen, vem den än är. En fientlig server kan ta den väntade avsändarens plats på samma sätt. Det valfria fingeravtrycket för nyckeln är det enda sättet att se om avsändaren är den du väntar dig. Ingen av dem kan läsa filen som den väntade avsändaren skickar.",
          "De två webbläsarna ser varandras IP-adress, precis som i ett videosamtal. Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop, även när filen går direkt. När filen går via reläet ser det också ungefär hur stor filen är.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "En dator som redan är kapad kan läsa filen innan den krypteras eller efter att den låsts upp.",
          "Fidant har ännu inte granskats av någon oberoende part.",
          "Du kan köra ett kommando på din egen dator som bygger koden i grenen production på GitHub, som fidant.se byggs från, och ber fidant.se om samma filer. Det visar att fidant.se, på de adresser kommandot frågade efter och just då, svarade med samma filinnehåll. Det visar inte vad andra besökare eller webbläsare får, andra adresser, HTTP-huvudena som skickas med filerna eller vår server, och inte att koden är säker. Kommandot kör koden på din dator och litar på GitHubs svar om vilken version fidant.se kör.",
        ],
        link: [
          "Så kontrollerar du vad fidant.se levererar",
          "https://github.com/fidant-labs/fidant/blob/main/docs/how-fidant-works.md#checking-what-fidantse-serves",
        ],
      },
      {
        heading: "Kommandot fidant",
        body: [
          "Den här sidan gäller webbappen. Kommandot fidant skickar från en terminal med samma kryptering. Dess egen sida säger vad det gör annorlunda och vad det lämnar efter sig.",
        ],
        link: ["Kommandot fidant", "/apps/cli"],
      },
      {
        heading: "Rapportera en sårbarhet",
        body: [
          "Rapportera säkerhetsproblem privat via GitHub, inte i ett offentligt ärende. Vi svarar där.",
        ],
        link: [
          "Rapportera privat på GitHub",
          "https://github.com/fidant-labs/fidant/security/advisories/new",
        ],
      },
    ] as Sections,
  },
  slack: {
    eyebrow: "Fidant för Slack",
    title: "Sluta lämna lösenord i Slack.",
    lede: "Ett lösenord som klistras in i Slack ligger kvar i historiken, sökningen och exporterna, på betalda planer som standard så länge arbetsytan finns. Fidant postar i stället en länk som fungerar en gång, och lösenordet går från din webbläsare till mottagarens, krypterat hela vägen.",
    approval:
      "Slack visar ”App not approved by Slack” eftersom Fidant inte finns i Slacks katalog.",
    leavesHeading: "Det här lämnar ett lösenord efter sig",
    pastedHeading: "Inklistrat i Slack",
    pasted: [
      "Ligger kvar i historiken och sökningen så länge Slack sparar meddelanden.",
      "Kan hamna i exporter, och i varje app som kan läsa kanalen.",
      "Dyker upp när någon som har kapat ett konto söker efter lösenord.",
      "Går genom Slacks servrar till varje enhet som visar det.",
    ],
    fidantHeading: "Skickat med Fidant",
    fidant: [
      "Lämnar en länk som inte öppnar något när den väl har levererat, eller när du har stängt sidan.",
      "Så länge den fungerar kan vem som helst som kan läsa kanalen, även en app, öppna den först.",
      "Kontrollnumret, som är på från början, håller tillbaka hemligheten tills den som öppnade länken läser upp sitt nummer för dig och ni båda bekräftar, så bekräfta bara med den du menade den för.",
      "Går från din webbläsare till mottagarens, krypterat, utan att passera Slack.",
    ],
    leavesNote:
      "På betalda planer sparar Slack meddelanden så länge arbetsytan finns, om inte en administratör ställer in en kortare lagringstid, och på gratisplanen i ett år. Ägare och administratörer kan exportera offentliga kanaler på alla planer, och privata kanaler och direktmeddelanden också på Business+ och Enterprise. Att söka efter lösenord i chattar är attacktekniken T1552.008 i MITRE ATT&CK.",
    incidentHeading: "Ett hackat konto läckte Disneys Slack",
    incidentFigure: "1,1 TB",
    incident:
      "Slack-data från tusentals av Disneys kanaler laddades ner 2024 via en enda anställds konto, sedan skadlig kod på personens privata dator hade gett angriparen inloggningen. Han publicerade det, och Disney beslutade sedan att flytta större delen av verksamheten från Slack.",
    sourcesLabel: "Källor:",
    sources: [
      [
        "Slack om lagringstid",
        "https://slack.com/help/articles/203457187-Customize-message-and-file-retention-policies",
      ],
      ["Slack om export", "https://slack.com/help/articles/201658943-Export-your-workspace-data"],
      ["MITRE ATT&CK T1552.008", "https://attack.mitre.org/techniques/T1552/008/"],
      [
        "USA:s justitiedepartement",
        "https://www.justice.gov/usao-cdca/pr/santa-clarita-man-agrees-plead-guilty-hacking-disney-employees-computer-downloading",
      ],
      ["Fortune", "https://fortune.com/2024/09/20/disney-slack-data-breach-nullbulge/"],
    ],
    stepsHeading: "Så fungerar det",
    steps: [
      [
        "Skriv /fidant",
        "I valfri konversation. Slack visar svaret bara för dig, med en länk till sidan.",
      ],
      [
        "Skriv hemligheten på sidan",
        "Eller välj en fil, med /fidant-file. Posta sedan en länk som fungerar en gång med ”Posta i #kanal”, eller kopiera den. Inlägget nämner dig.",
      ],
      [
        "Jämför kontrollnumret",
        "Mottagaren öppnar länken och läser upp sitt nummer för dig i telefon eller på plats. Numret är på från början, och inget skickas förrän ni båda har bekräftat att det stämmer.",
      ],
    ],
    commandsHeading: "Tre kommandon",
    commands: [
      [
        "/fidant",
        "öppnar Dela en hemlighet, för ett lösenord, en nyckel eller någon annan hemlighet",
      ],
      ["/fidant-secret", "gör samma sak"],
      ["/fidant-file", "öppnar Skicka en fil"],
    ],
    warning:
      "Skriv aldrig en hemlighet, ett filnamn eller en länk efter kommandot: Slack skickar det till oss.",
    adminHeading: "För administratören som lägger till den",
    admin: [
      [
        "Den kan inte läsa era meddelanden",
        "Den ber Slack bara om sina kommandon, och vi sparar ingen Slack-token.",
      ],
      [
        "Inget att rulla ut",
        "Inga konton, varken för ert team eller för dem de skickar till. De behöver bara länken.",
      ],
      [
        "Öppen källkod",
        "Koden för sidorna, servern och Slack-appen är öppen under MIT-licensen, så ert säkerhetsteam kan granska den.",
      ],
    ],
    securityLink: ["Hur Fidant skyddas, på säkerhetssidan", "/security"],
    seesHeading: "Vad Slack och vi ser",
    sees: [slackFacts.command, slackFacts.install],
    addHeading: "Lägg till Fidant i er arbetsyta",
    addBody:
      "Sedan kan ert team skriva /fidant i valfri konversation. Fidant är inte listat: appen finns inte i Slack Marketplace.",
    privacyLink: ["Vad vi ser och sparar, på integritetssidan", "/privacy"],
    add: "Lägg till i Slack",
  },
  slackInstalled: {
    title: "Fidant lades till i Slack",
    lede: "Skriv /fidant i valfri konversation i den arbetsytan för att dela en hemlighet, eller /fidant-file för att skicka en fil.",
    body: [
      "Slack visar svaret bara för dig, med en länk till sidan. Skriv aldrig en hemlighet, ett filnamn eller en länk efter kommandot: Slack skickar det till oss.",
    ],
  },
  slackNotInstalled: {
    title: "Fidant lades inte till i Slack",
    lede: "Att lägga till appen avbröts, eller så blev det inte klart.",
    added: "Om /fidant redan svarar i din arbetsyta lades Fidant till ändå.",
    again: "Försök igen",
  },
  privacy: {
    title: "Integritet",
    lede: "Vi får aldrig din fil eller delade hemlighet, dess namn eller nyckeln som låser upp den, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. Här nedan står vad vi ser och sparar, och hur länge.",
    neverHeading: "Det här får vi aldrig",
    never: [
      [
        "Din fil",
        "Varken innehållet, storleken, filtypen eller filnamnet, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
      ],
      [
        "Din hemlighet",
        "Varken hemligheten du delar från sidan Dela en hemlighet, om du inte skriver den efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, eller dess längd: varje delad hemlighet fylls ut till samma storlek innan den lämnar din webbläsare.",
      ],
      [
        "Nyckeln",
        "Den del av länken som låser upp filen eller den delade hemligheten når aldrig oss, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
      ],
      [
        "Mottagarnas namn",
        "Inte namnen du ger dem du skickar till, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
      ],
    ],
    seesHeading: "Det här ser vår server och CDN:et",
    sees: [
      [
        "Din IP-adress och uppgifter om din webbläsare",
        "Amazon CloudFront, nätverket för innehållsleverans (CDN) som levererar våra sidor, ser dem och vilken sida du öppnar, som för alla webbplatser. Sidans adress visar vilket språk du har valt. Din webbläsare hämtar skripten till Skicka-sidan och Så fungerar det, texten till Så fungerar det och till sidan om kommandot fidant, och texten på det språk du använder, från CDN:et första gången den behöver dem, så CDN:et ser också när du första gången öppnar någon av de sidorna inne i appen, när du byter språk och vilket språk mottagarens sida visar. Skriptförfrågningarna visar inte om du skickar en fil eller en hemlighet. Vår server ser din IP-adress och uppgifterna om din webbläsare när en sida som skickar, tar emot eller ber om en fil ansluter till den, och det gör också AWS:s lastbalanserare framför vår server, som dekrypterar anslutningen och ser allt som vår server ser. Vi använder dem för att visa dig sidan, koppla ihop er och begränsa missbruk. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, och vår server skriver aldrig in dem i sina loggar. Vårt relä loggar dem inte heller, utom medan vi åtgärdar ett fel eller stoppar missbruk (se nedan).",
      ],
      [
        "Ett länk-ID",
        "Varje länk har ett slumpmässigt ID, som ett nummer på en kölapp, så att rätt två webbläsare kan hitta varandra. Det kan inte låsa upp något. Adressen till mottagarens sida innehåller det, så CDN:et ser det också. Vår server glömmer det inom en minut efter att avsändarens sida har stängts, eller, för en förfrågningslänk från sidan Be om en fil, när sidan som väntar på den stängs, förutom de första tecknen i våra loggrader. CloudFronts rapporter över varje dags mest hämtade sidadresser kan ta med det i 60 dagar.",
      ],
      [
        "Uppkopplingsmeddelanden",
        "Några små, låsta meddelanden som hjälper de två webbläsarna att ansluta. Vi skickar dem vidare och sparar dem inte. Vi kan inte läsa dem, utom avsändarens publika nyckel på sidan Be om en fil, som inte är låst och inte är hemlig.",
      ],
      [
        "Avsändarens val om reläet",
        "Om avsändaren tillåter vårt relä, för hela sändningen eller för enskilda länkar, så att vi bara ger mottagare tillgång till det när avsändaren gör det. Vi glömmer det inom en minut efter att avsändarens sida har stängts, och skriver aldrig in det i våra loggar.",
      ],
      [
        "Hur varje anslutning gick",
        "Avsändarens sida berättar för oss om varje anslutning gick direkt, via vårt relä eller misslyckades. Vi skriver in det i våra loggar, för att veta hur ofta anslutningar behöver vårt relä.",
      ],
      [
        "Varför en mottagare nekades",
        "När avsändarens sida nekar en mottagare berättar den för oss varför: länken har redan använts, en annan sida är ansluten till den, avsändarens sida har inte länken eller så avbröt avsändarens sida försöket. Därför kan vi se att en länk har levererats om den öppnas igen. Vi skriver in orsaken i våra loggar.",
      ],
      [
        "När varje sida ansluter och kopplar ner",
        "Vi ser när varje sida ansluter till vår server och när den kopplar ner, så vi kan se när någon öppnar en länk. Våra loggrader noterar när en avsändares sida registrerar eller ändrar sina länkar och när den stängs, och när en mottagare ansluter eller kopplar ner.",
      ],
      [
        "När en överförings anslutning bryts",
        "Om anslutningen mellan de två webbläsarna bryts under en överföring ber mottagarens sida vår server att hjälpa dem hitta en väg igen. Då ser vi att den här överföringens anslutning bröts, och när. Vår logg noterar det som ytterligare en rad om att en mottagare anslöt eller nekades, och storleken på de nya uppkopplingsmeddelandena. Vi ser inte varför den bröts eller hur långt överföringen hade kommit. Om också en sidas anslutning till vår server bryts, som när en dator byter nätverk, ansluter sidan igen och tar tillbaka sin plats i överföringen. Då ser vi också att sidans nya IP-adress hör till samma överföring. Vår logg noterar att en sida tog tillbaka sin plats, eller nekades.",
      ],
      [
        "En förfrågan om en fil",
        "Om du ber om en fil på sidan Be om en fil håller vår server kvar din sidas förfrågan tills en avsändare ansluter till dess länk, så länge sidan är öppen: länk-ID:t, ett slumpat försöks-ID och hur många sidor som väntar från din IP-adress. Vår logg noterar varje gång sidan börjar vänta, med de första tecknen i länk-ID:t. Avsändarens publika nyckel passerar vår server okrypterad. Den är ingen hemlighet och kan inte låsa upp något.",
      ],
      slackFacts.command,
      slackFacts.install,
    ],
    keepHeading: "Vad vi sparar",
    keep: "Vi har inga konton, ingen databas över personer eller överföringar, inga cookies och ingen spårning. När avsändarens sida har stängts, och varje sida Be om en fil som fortfarande väntar på en avsändare, sparas ingenting om dig, inom högst två minuter, förutom loggraderna nedan, en relälogg medan vi åtgärdar ett fel eller stoppar missbruk, våra månatliga trafiksummor, det som AWS själv räknar och rapporterar, eventuella loggar från säkerhetsanalysen under vår flytt och mejl du skickar till limit@relay.fidant.se, som beskrivs nedan. Summorna räknar ihop all trafik in och ut genom vårt relä och, tills vi tog bort den, vår gamla appmaskin, och vi sparar dem i upp till 15 månader. De pekar inte ut någon överföring. Men vi sparar en ny summa var 5:e minut, så på ett lugnt relä kan skillnaden mellan två summor visa ungefär hur stor en överföring var och när den skedde. AWS räknar CDN:ets och lastbalanserarens trafik, till exempel förfrågningar och fel, och sparar antalen i upp till 15 månader. CloudFronts egna rapporter, som ingen inställning stänger av, sparar i 60 dagar de 150 mest hämtade sidadresserna för varje dag, besökarnas länder, webbläsare, operativsystem och enheter, och de webbplatser som skickar flest besökare. Ingen av dem innehåller en IP-adress. CDN:ets brandvägg har AWS:s säkerhetsanalys avstängd, som AWS slår på som standard och som sparar fullständiga loggar över förfrågningar, med besökarens IP-adress och sidans adress. Förfrågningar till våra sidor under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i de loggarna tills AWS raderar dem efter 30 dagar. CloudFronts abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
    logFields,
    logRetention:
      "Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar.",
    relayLog:
      "Vårt relä, som kan föra den låsta filen vidare när två webbläsare inte kan ansluta direkt, för ingen logg över trafiken. Vi slår bara på en för att åtgärda ett fel eller stoppa missbruk. Loggen sparar då för varje vidarebefordrad anslutning båda IP-adresserna och portarna, när anslutningen började och slutade och hur mycket data som gick igenom. Aldrig namn, nycklar eller fildata. Vi stänger av den och raderar den inom 7 dagar. Dessutom loggar reläet adresserna som når det på port 80 medan det förnyar sitt certifikat, några sekunder ungefär varannan månad. Det är Let's Encrypts kontroller och skannrar på internet, aldrig webbläsarna i en överföring, och de raderas inom ungefär fem veckor.",
    relayMail:
      "Mejl du skickar till limit@relay.fidant.se går till Amazons mejltjänst, Amazon SES, som söker igenom det efter skräppost och virus och sparar det åt oss i AWS:s region i Stockholm. SES sparar hela meddelandet: din e-postadress och ditt namn så som ditt mejl visar dem, det du skriver, eventuella bilagor och de uppgifter din mejlleverantör lägger till, till exempel vilka servrar det passerade och vilken nätverksadress den använde. Det är inte krypterat från ände till ände, så AWS kan läsa det, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Vi läser det för att hantera din begäran. Skriv inga Fidant-länkar, filnamn eller hemligheter i mejlet. Vi skickar inget automatiskt svar. Det sparade mejlet finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar också antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Din egen mejlleverantör sparar också en kopia, i mappen Skickat.",
    limitsHeading: "Det här kan vi inte skydda dig mot",
    limits: [
      "Den som har länken kan öppna filen. Skicka varje länk bara till personen den är avsedd för.",
      "Om du ber om en fil på sidan Be om en fil kan den som har din förfrågningslänk skicka en egen fil till dig, och den första avsändare som ansluter får veta din IP-adress och att din sida är öppen, vem den än är.",
      "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
      "Den andra webbläsaren ser din IP-adress, precis som i ett videosamtal. Vår server ser båda IP-adresserna, vilken mottagare som ansluter till vilken avsändare och när, och hur många mottagare en avsändare har. AWS:s lastbalanserare framför vår server ser allt detta också, eftersom den dekrypterar anslutningen. CDN:et ser vilka sidor varje IP-adress hämtar, även länk-ID:t i adressen till en mottagares sida. Så vår server får veta vem som skickar till vem, men inte vad.",
      "Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser varje IP-adress och kan oftast se vilka två som hör ihop. Nätverken på vägen, och vårt relä när filen går via det, ser båda IP-adresserna, när överföringen sker och ungefär hur stor filen är.",
    ],
    limitsLink: ["Varje risk, och vad Fidant gör åt den", "/how/protection"] as readonly [
      string,
      string,
    ],
    checkHeading: "Kontrollera själv",
    check:
      "Den här sidan är den korta versionen. Så fungerar det förklarar varje steg, och varje påstående här går att kontrollera mot den offentliga koden.",
    checkLinks: [
      ["Så fungerar det, steg för steg", "/how"],
      ["Det som ses och sparas i varje steg", "/how/traces"],
      ["Koden på GitHub", "https://github.com/fidant-labs/fidant"],
    ] as ReadonlyArray<readonly [string, string]>,
    contactHeading: "Kontakt",
    contact:
      "Fidant är ett projekt med öppen källkod, och inget företag eller ingen person ansvarar för det än. Frågor om integritet och dina uppgifter skickas till",
  },
};
