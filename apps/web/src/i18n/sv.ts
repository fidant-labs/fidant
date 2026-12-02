// Swedish text. Same keys as en.ts.

import type { LogFields } from "@fidant/protocol";
import type { Kind, Messages, Nouns, Section, Sections, TraceTexts } from "./en.ts";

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

// Samma fält som logFields i en.ts, inklusive `event`.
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
    serverToken: ({ link }) =>
      `Ett slumpmässigt värde för den här sidans plats i överföringen på länk-ID ${id(link)}, som servern inte loggar.`,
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

export const sv: Messages = {
  product: "Fidant",
  tabTitles: {
    landing: "Fidant: privat filöverföring",
    send: "Skicka en fil – Fidant",
    secret: "Dela en hemlighet – Fidant",
    receive: "Ta emot – Fidant",
    privacy: "Integritet – Fidant",
    how: "Så fungerar det – Fidant",
    about: "Om Fidant – Fidant",
    terms: "Användarvillkor – Fidant",
    security: "Säkerhet – Fidant",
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
    lede: "Fidant krypterar filen i din webbläsare innan den går till personen du väljer. Filen sparas aldrig, och bara den som har länken kan öppna den.",
    cta: "Skicka en fil",
    how: "Läs hur det fungerar",
    noAccount: "Inget konto. Inget sparas.",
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
    caveat: "Haken: eftersom inget sparas måste fliken vara öppen tills filen har kommit fram.",
    tryHeading: "Prova på dig själv",
    tryBody:
      "Skicka en fil till dig själv, öppna länken på mobilen och se den komma fram. Det tar ungefär en minut.",
    tryCta: "Skicka en fil till dig själv",
    trySecret: "Eller dela en hemlighet",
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
          "Om du arbetar i en terminal kan kommandot fidant skicka en fil direkt därifrån, eller lämna över den till webbläsaren på samma dator. Inget av dem laddar upp den.",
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
          "Inget sparas, så din sida måste vara öppen tills de har fått filen.",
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
    lede: "Välj en fil och lägg sedan till varje person du vill skicka den till. Din fil skickas från den här webbläsaren till dem. Den är krypterad hela vägen och laddas aldrig upp eller sparas.",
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
      local: "Filen från kommandot fidant kom inte fram. Kör kommandot igen, eller välj filen här.",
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
      ask: (name: string) => `Be ${name} läsa upp numret på sin skärm. Stämmer det?`,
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
      limit: (times: number) =>
        `Kontrollen misslyckades ${times} gånger, så länken fungerar inte längre. Någon kan försöka ta sig in mellan er. Lägg till mottagaren igen för en ny länk.`,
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
      senderOutdated: (name: string) =>
        `Länken till ${name} öppnades i en nyare version av Fidant. Ladda om sidan och lägg till ${name} igen för att skicka via en ny länk. När du laddar om försvinner alla länkar på sidan.`,
      recipientOutdated: (name: string) =>
        `Länken till ${name} öppnades i en äldre version av Fidant. Det är inget fel på filen. Be mottagaren att ladda om den sidan.`,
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
    removeFor: (name: string) => `Ta bort ${name}`,
    linkFor: (name: string) => `Länk till ${name}`,
    chatLine:
      "Öppna länken nu. Den fungerar en gång, och bara medan avsändarens Fidant-sida är öppen.",
    post: {
      to: (where: string) => `Posta i ${where}`,
      toFor: (where: string, name: string) => `Posta i ${where}, länken till ${name}`,
      posted: (where: string) => `Postad i ${where}.`,
      failed: (where: string) => `Det gick inte att posta i ${where}. Kopiera länken i stället.`,
      over: "Slack tar inte emot fler inlägg från det här kommandot. Kopiera länken i stället.",
    },
  },
  receive: {
    connecting: "Ansluter till avsändaren…",
    askingRelay: "Det gick inte att ansluta direkt. Väntar på att avsändaren tillåter vårt relä.",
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
      `Skickas från ${from ? `datorn hos ${from}` : "avsändarens dator"} till din. Krypterad, sparas aldrig på någon server.`,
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
        body: "Det är inget fel på filen. Be avsändaren att ladda om sin Fidant-sida, eller uppdatera kommandot fidant, och skicka en ny länk till dig.",
      },
    },
  },
  secret: {
    lede: "Klistra in ett lösenord, en API-nyckel eller en annan kort hemlighet. Den går från den här webbläsaren till dem du väljer, krypterad hela vägen, och laddas aldrig upp eller sparas.",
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
      recipientOutdated: (name: string) =>
        `Länken till ${name} öppnades i en äldre version av Fidant. Det är inget fel på hemligheten. Be mottagaren att ladda om den sidan.`,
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
    tagline: "Filer krypteras i din webbläsare. Bara länken kan låsa upp dem.",
    about: "Om Fidant",
    terms: "Villkor",
    security: "Säkerhet",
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
    lede: "Fidant är ett sätt att skicka en fil till någon utan att behöva lita på någon på vägen, inte heller på oss.",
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
          "Filerna går från avsändarens webbläsare, eller kommandot fidant, till mottagarens webbläsare, krypterade hela vägen. Vi har aldrig nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, och vi sparar den aldrig (utom i ett sådant mejl, tills 30 dagar efter att det kommit, varefter Amazon S3 tar bort det), så vi kan inte återskapa, radera eller granska dina filer åt dig. Skicka bara filer som du har rätt att dela, och bara till dem du vill dela dem med.",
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
  security: {
    title: "Säkerhet",
    lede: "Hur din fil skyddas, vad Fidant inte skyddar mot och hur du berättar för oss om ett problem.",
    sections: [
      {
        heading: "Så skyddas filen",
        body: [
          "Din webbläsare, eller kommandot fidant när det själv skickar filen, krypterar filen med AES-256-GCM innan den lämnar din dator. Nyckeln finns i den del av länken som står efter #. Den delen skickar webbläsare aldrig till någon server när de öppnar länken.",
          "Filen går direkt mellan de två ändarna: de två webbläsarna, eller kommandot fidant och mottagarens webbläsare. Om ett nätverk stoppar det kan avsändaren tillåta vårt relä. Om reläet är tillgängligt går filen då i stället krypterad via det. Mellan de två ändarna skickar vår server vidare några små meddelanden. De som kopplar upp anslutningen är krypterade så att servern inte kan läsa dem.",
          "Mottagarens webbläsare kontrollerar filens SHA-256-kontrollsumma, så en fil som ändrats eller skadats på vägen sparas inte.",
          "Sidorna får bara ansluta till vår egen webbplats och vår servers egen adress. Sidan Skicka en fil får också ansluta till 127.0.0.1 på din egen dator, för en fil som kommandot fidant lämnar över och för att säga till kommandot när du har valt något annat. Skicka-sidan får också ansluta till Slacks hooks.slack.com, vilket den bara gör när du klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, för att posta mottagarens länk, med nyckeln, i konversationen.",
        ],
        link: ["Så fungerar det, steg för steg", "/how"],
      },
      {
        heading: "Det här skyddar den inte mot",
        body: [
          "Den som får tag på en länk kan öppna filen. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte.",
          "De två webbläsarna ser varandras IP-adress, precis som i ett videosamtal. Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop, även när filen går direkt. När filen går via reläet ser det också ungefär hur stor filen är.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "En dator som redan är kapad kan läsa filen innan den krypteras eller efter att den låsts upp.",
          "Fidant har ännu inte granskats av någon oberoende part.",
        ],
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
  // En läsarversion av docs/how-fidant-works.md, som är källan. Ändra båda tillsammans.
  technical: {
    sections: {
      parts: {
        heading: "Delarna",
        body: [
          "Webbappen körs i avsändarens och mottagarens webbläsare och sköter all kryptering, utom när kommandot fidant själv skickar filen och då sköter avsändarens sida på den egna datorn. Amazon CloudFront, nätverket för innehållsleverans (CDN) hos Amazon Web Services (AWS), levererar webbappens filer från en plats nära varje besökare. Vår server i Stockholm skickar vidare meddelanden för att koppla upp avsändare och mottagare, över en WebSocket, och levererar inga sidor. Den körs hos AWS, bakom en lastbalanserare från AWS som dekrypterar anslutningen till vår server och skickar den vidare. Vårt relä, på en egen maskin i Stockholm, talar om för båda sidor vilken offentlig adress de har (STUN). Om avsändaren tillåter det och reläet är tillgängligt skickar reläet också vidare krypterad trafik (TURN). Det sker när de två sidorna inte har nått varandra direkt 3 sekunder efter att mottagaren har svarat.",
          "Det finns inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se, som finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Webbappens filer ligger i en lagringsplats hos AWS som inte innehåller något annat. Servern har det den vet om sidor och överföringar bara i minnet. Hemligheten som reläets hemlighet kommer från förvaras i AWS:s tjänst för hemligheter, som lämnar den till servern varje gång den startar, och servern har den bara i minnet. Reläet har sin nuvarande och sin förra hemlighet i en liten databasfil.",
          "Allt är öppen källkod, så varje påstående på den här sidan går att kontrollera mot koden.",
        ],
        link: ["Koden på GitHub", "https://github.com/fidant-labs/fidant"],
      },
      link: {
        heading: "Länken",
        body: [
          "För varje mottagare skapar avsändarens webbläsare en länk av formen https://fidant.se/r/<länk-ID>#<hemlighet>. Länk-ID:t är 16 slumpmässiga byte och hemligheten 32 slumpmässiga byte, båda från webbläsarens kryptografiska slumptalsgenerator.",
          'Länk-ID:t är bara ett namn på länken: vår server använder det för att koppla ihop avsändaren med mottagaren, och CDN:et ser det i adressen till mottagarens sida. Hemligheten står i fragmentet, delen efter #, som webbläsare inte skickar till servrar när de öppnar adressen. Webbplatsen säger också åt webbläsare att inte skicka sidans adress vidare till andra webbplatser. Appen skickar aldrig hemligheten någonstans, om du inte klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, som skickar länken till Slack. Annars tar den bara fram nycklar ur hemligheten och håller mottagarsidans första adress, med hemligheten, i minnet. Det gör att fältet "Gå tillbaka" kan föra dig tillbaka till en överföring som inte är klar. Länken i fältet har bara sökvägen; när du följer den hamnar hemligheten i adressfältet igen.',
          "Varje mottagare får ett eget länk-ID och en egen hemlighet, så en mottagares länk säger ingenting om någon annans.",
        ],
      },
      keys: {
        heading: "Nycklar",
        body: [
          "Två nycklar tas fram ur hemligheten med HKDF-SHA-256. Båda är AES-256-GCM-nycklar som webbläsaren markerar som icke-exporterbara: sidan kan använda dem men inte läsa ut dem.",
          "Signalnyckeln krypterar meddelandena för uppkopplingen. Dess salt är länk-ID:t.",
          "Filnyckeln krypterar varje ram mellan de två ändarna utom den första, INIT, som bara innehåller det slumpmässiga överförings-ID:t. Filnyckelns salt består av två slumpmässiga värden: det överförings-ID:t, som avsändaren väljer för varje försök, och ett försöks-ID som mottagarens sida väljer för varje ny anslutning. Därför använder varken en omstartad överföring eller en återuppspelad första ram samma nyckel och nonce två gånger.",
        ],
      },
      signal: {
        heading: "Så kopplas webbläsarna ihop",
        body: [
          "Avsändarens sida öppnar en WebSocket mot vår server och anmäler sina länk-ID:n. När mottagaren öppnar sin länk ansluter deras sida med länk-ID:t och ett slumpmässigt försöks-ID, nytt för varje sidladdning och varje nytt försök. Servern kopplar ihop högst en mottagarsida med en länk åt gången och meddelar båda sidor.",
          "Sedan sätter webbläsarna upp en WebRTC-anslutning. Erbjudandet, svaret och nätverkskandidaterna krypteras med signalnyckeln innan de når vår server. Varje meddelande är knutet till sin länk, sitt försök och sin riktning, så servern kan inte läsa eller ändra meddelandena. Servern kan inte heller skicka tillbaka ett meddelande till den sida som skickade det, flytta det till en annan länk eller spela upp det i ett annat försök. Att spela upp gamla meddelanden kan som mest få ett försök att misslyckas, vilket en server ändå kan åstadkomma genom att kasta dem.",
          "Det betyder mer än integritet: meddelandena innehåller fingeravtrycken för WebRTC:s egen DTLS-kryptering. Eftersom servern inte kan ändra dem kan den inte ställa sig mellan de två webbläsarna. Allt det här bygger på att vår server inte har nyckeln.",
          "Det är vad kontrollnumret är till för. Varje webbläsare gör ett nytt certifikat för varje anslutning. Mottagarens webbläsare skickar ett åtagande för sitt fingeravtryck, en hash, innan avsändarens webbläsare gör sitt erbjudande. Båda webbläsarna räknar sedan fram sex siffror ur de två fingeravtrycken i sin egen anslutning. Med någon emellan finns det två anslutningar, så de två skärmarna visar olika nummer. Tack vare åtagandet kan den som står emellan bara gissa: en chans på miljonen per anslutning. Numret visas bara på skärmen och skickas eller sparas aldrig.",
          "Med kontrollnummer läser mottagaren upp sitt nummer och avsändaren jämför. Ingenting om filen skickas förrän båda har sagt att det stämmer, och ”Det skiljer sig” på någon av sidorna stoppar försöket. När mottagarens webbläsare har svarat på ett erbjudande gör den en ny anslutning bara när mottagaren klickar på Försök igen, förutom att den ansluter igen av sig själv när avsändaren har tillåtit vårt relä, högst 4 gånger per klick. Någon som sitter emellan kan förfalska det meddelandet, så upp till 4 gissningar till per klick kommer utan att något misslyckande visas och utan klick. När en bruten väg återställs, som beskrivs nedan, behålls samma anslutning och samma nummer. Avsändarens sida slutar erbjuda en länk efter 5 försök som tog slut innan båda bekräftat, vart och ett begränsat till 5 minuter. Ett försök som avsändarens sida stoppade för att de två sidorna kör olika versioner räknas inte: inget kontrollnummer visades. Kontrollen visar att ingen satt mellan de två webbläsarna. Den kan inte visa att själva sidans kod är ärlig.",
          "Om anslutningen till vår server bryts försöker båda sidorna ansluta igen av sig själva. Avsändarens sida anmäler sina länkar på nytt. En mottagare som ännu höll på att ansluta försöker igen några gånger innan den ger upp. Under den första minuten efter att vår server har startat ber den en mottagare vars länk den ännu inte känner till att vänta. Då fortsätter mottagaren försöka medan avsändarens sida anmäler länken igen. En överföring som redan har börjat behöver inte vår server och fortsätter, så länge vägen mellan webbläsarna håller.",
          "Om vägen mellan de två webbläsarna bryts medan deras anslutning är öppen försöker sidorna få tillbaka en väg utan att börja om. Mottagarens sida skickar sin anslutningsbegäran till vår server igen, och servern ger båda sidorna uppgifterna för uppkopplingen på nytt. Avsändarens webbläsare söker sedan en väg igen på samma anslutning, med ett nytt erbjudande och svar, krypterade precis som de första och kontrollerade mot samma två certifikat. Nycklarna och kontrollnumret är desamma, och överföringen fortsätter där den stannade, utan något klick. Det här lägger aldrig till reläet på en anslutning som inte redan använde det. Om ingen väg kommer tillbaka inom 30 sekunder slutar försöket som en bruten anslutning, och Försök igen fortsätter nedladdningen av en fil. Det kräver att båda sidorna är anslutna till vår server. Ett byte av nätverk kan också bryta en sidas anslutning till vår server. När webbläsarnas anslutning har öppnats ger vår server varje sida ett slumpmässigt värde, och en sida vars anslutning till vår server bryts ansluter igen och tar tillbaka sin plats i överföringen med det. Vår server håller kvar platsen i upp till 30 sekunder efter att en anslutning brutits utan att stängas, och en sida som stängs släpper den direkt. Om sidan inte kommer tillbaka i tid slutar överföringen som en bruten anslutning. Den upprepade anslutningsbegäran visar vår server att överföringens anslutning bröts, och när. En sida som tar tillbaka sin plats visar den att sidans nya IP-adress hör till samma överföring. Vi har bara testat återställningen i Chromium, med en väg som var bruten i ungefär 6 till 8 sekunder. Firefox och Safari är otestade. Att ta tillbaka en plats har vi testat med en anslutning som bröts inne i webbläsaren, och i Chromium med en sida vars offentliga IP-adress byttes bakom en simulerad hemrouter mitt i en överföring. Ett riktigt byte av nätverk, till exempel från wifi till mobildata, är otestat.",
          "Det första meddelandet som varje webbläsare skickar för uppkopplingen anger vilken version av överföringsformatet sidan använder. Om versionerna skiljer sig kopplas webbläsarna inte ihop och ingenting om filen skickas. Sidor som har den här kontrollen säger då vilken av dem som behöver laddas om. Alla sidor i samma utgåva skickar samma version, så versionen avslöjar ingenting om överföringen.",
        ],
      },
      layers: {
        heading: "Två lager kryptering",
        body: [
          "WebRTC krypterar anslutningen mellan de två ändarna med DTLS. Fidant litar inte bara på det: varje ram efter INIT krypteras också med AES-256-GCM under filnyckeln, som bara de två ändarna har: webbläsarna, eller kommandot fidant och mottagarens webbläsare.",
          "Varje ram börjar med ett huvud på 10 byte med version, typ och löpnummer. Huvudet autentiseras tillsammans med ramen, och nonce byggs av riktningen och löpnumret, så de två riktningarna delar aldrig nonce. En webbläsare tar bara emot nästa löpnummer, så en ram som tappas, kastas om, upprepas eller ändras stoppar överföringen.",
        ],
      },
      frames: {
        heading: "Överföringen, ram för ram",
        body: [
          "När avsändaren väljer filen räknar webbläsaren ut dess SHA-256-kontrollsumma.",
          "INIT: avsändaren skickar överförings-ID:t. Det är den enda ramen som inte krypteras. Om den ändras blir filnyckeln en annan, och nästa ram går inte att dekryptera. Att spela upp den igen i ett senare försök fungerar inte heller, eftersom mottagarens nya försöks-ID ger en annan nyckel.",
          "CHECK: med kontrollnumret på, varje sidas svar, krypterat, när personen på den sidan har jämfört numren: stämmer eller skiljer sig. META väntar på båda svaren.",
          "META: filens namn, storlek och typ och det namn avsändaren skrev, krypterat. Mottagaren ser dem och väljer.",
          "ACCEPT eller DECLINE: mottagarens svar, krypterat. ACCEPT anger också var avsändaren ska börja: från början, eller efter det som hann komma fram innan en anslutning bröts. ACCEPT visar dessutom att mottagaren har nyckeln. Inga fildata skickas före det.",
          "CREDIT: hur många delar avsändaren får skicka, krypterat. Mottagaren ger 128 i taget och fler allteftersom de skrivs, så en långsam mottagare har aldrig mer än ungefär 6 MiB som väntar. En avsändare som kommer längre före än så stoppas.",
          "CHUNK: filen i lika stora ramar, högst 48 KiB var, från den punkt som ACCEPT anger.",
          "END: hela filens exakta storlek och kontrollsumman som räknades ut när filen valdes.",
          "RECEIPT: kontrollsumman som mottagaren räknade ut på det som kom fram. Avsändaren räknar filen som levererad först när den stämmer. Det är inget bevis för att filen kom fram: END innehåller redan kontrollsumman, så en modifierad mottagarsida, som ju har nyckeln, kan hoppa över alla delar och skicka tillbaka kontrollsumman.",
        ],
      },
      check: {
        heading: "Kontrollen av filen",
        body: [
          "Mottagarens webbläsare räknar kontrollsumman medan filen kommer fram och kontrollerar storleken, antalet delar, utfyllnaden och kontrollsumman mot END. Filen blir färdig först när allt stämmer. En ram som inte går att dekryptera, en kontrollsumma som inte stämmer eller någon annan kontroll som inte går igenom kastar det som har skrivits.",
          "En bruten anslutning som inte kommer tillbaka (se Så kopplas webbläsarna ihop) är något annat. Om varje ram hittills har gått igenom kontrollerna behåller mottagarens sida det som har kommit fram, i minnet eller i filen som mottagaren valde att spara till, och Försök igen fortsätter därifrån. Försök igen gör en ny anslutning med en ny nyckel. Om avsändaren erbjuder samma fil igen, där namn, storlek, typ, delstorlek och avsändarens namn är desamma, visar sidan inte erbjudandet eller någon sparadialog igen. Den talar om för avsändaren hur mycket den redan har, så bara resten skickas. Med kontrollnumret på jämförs numret ändå först. Kontrollsumman gäller hela filen, så om resten inte hör ihop med det som redan har kommit fram går kontrollen inte igenom. Ett annat erbjudande börjar från början, och det gör också en delad hemlighet. Bara den fliken kan fortsätta nedladdningen, och sidan kastar det som har kommit fram om överföringen slutar på något annat sätt. När fliken stängs eller laddas om försvinner det som låg i minnet. Vad webbläsaren då gör med en ofärdig fil från sparadialogen har vi inte testat än.",
          "Chromium-webbläsare på datorn, som Chrome och Edge, kan skriva filen direkt till en plats på disken som mottagaren väljer. Andra webbläsare samlar den i minnet och startar nedladdningen i slutet, och för en fil över 256 MiB varnas mottagaren först. Nedladdningen märks alltid som rena binärdata, vilken typ avsändaren än anger, så en fil kan inte köras som en webbsida på Fidants webbplats.",
          "Namn nekas om de innehåller styrtecken, radavgränsare, Unicodes styrtecken för textriktning, tomma utfyllnadstecken eller långa följder av mellanslag. Därför kan ett namn som slutar på .exe inte se ut att sluta på .pdf.",
        ],
      },
      padding: {
        heading: "Den exakta storleken döljs",
        body: [
          "Den som kan se den krypterade trafiken, till exempel nätverken på vägen eller vårt relä, ser hur stora ramarna är. Därför avrundas storleken uppåt med metoden Padmé, som lägger till högst 12 %, och sedan till hela delar. Alla ramar med fildata är lika stora, och utfyllnaden är nollor som mottagaren kontrollerar. En nedladdning som fortsätter efter en bruten anslutning skickar bara resten, i ramar av samma storlekar, så den som ser båda försöken kan lägga ihop dem till minst den avrundade storleken för en hel överföring, mer om några delar skickades två gånger.",
          "Den exakta storleken finns bara i de krypterade META och END. META är alltid lika stor, så inte heller filnamnets längd syns.",
          "En delad hemlighet är högst 32 KiB, och varje delad hemlighet fylls ut till exakt en del. Appen ser till det: om en anslutning bara tillåter meddelanden som är för små för en del på 32 KiB skickas hemligheten inte över den, och avsändaren ser att den inte skickades. Utan kontrollnummer skickas ingenting alls över en sådan anslutning. Med kontrollnummer jämför de två först numret, som för en fil, så den som har länken kan inte skilja en hemlighet från en fil innan båda har bekräftat. Med alla webbläsare vi testade i november 2026 (Chromium, Firefox och WebKit) är delen 48 KiB. Så varje delad hemlighet ser likadan ut på nätet, oavsett längd, och likadan som vilken fil som helst på upp till 48 KiB som skickas i ett försök. En fil vars nedladdning fortsätter efter ett avbrott behöver ibland ingen del alls i det nya försöket, vilket aldrig händer en delad hemlighet, eftersom den alltid börjar om.",
        ],
      },
      travel: {
        heading: "Så färdas filen",
        body: [
          "Båda webbläsarna börjar med bara vår STUN-tjänst, så WebRTC provar de direkta vägarna först, utan reläet. De direkta vägarna går över det lokala nätverket, eller via varje sidas offentliga adress, som webbläsaren får veta från vår STUN-tjänst. Filen går då direkt mellan webbläsarna. Avsändarens sida visar vilken väg varje anslutning tog.",
          "På båda de direkta vägarna visar varje webbläsares fråga vår STUN-tjänst dess offentliga IP-adress. De två webbläsarna frågar ungefär samtidigt, så vår STUN-tjänst kan oftast se vilka två adresser som hör ihop. Webbläsarna lägger till reläet om du tillåter det, reläet är tillgängligt och ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat. Reläet kan då få veta att de två adresserna hör ihop.",
          "På alla vägar ser varje webbläsare den andras IP-adress, precis som i ett videosamtal.",
        ],
      },
      relaying: {
        heading: "När reläet används",
        body: [
          "När ingen direkt väg fungerar, vilket är vanligt på mobildata och kontorsnätverk, kan trafiken gå via vårt TURN-relä i Stockholm. Reläet är avstängt tills avsändaren tillåter det. Webbläsarna lägger till reläet bara om avsändaren tillät det innan den anslutningen började, om reläet är tillgängligt och om ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat. En sida som öppnades innan vi började lägga till reläet på det här sättet reserverar fortfarande reläadresser från början, tills den laddas om.",
          "För att lägga till reläet börjar webbläsarna koppla upp på nytt, med ett nytt erbjudande och svar, krypterade precis som de första. En direkt väg kan fortfarande vinna efter det. En anslutning som behöver reläet kommer alltså i gång ungefär 3 sekunder senare. En direkt väg som ännu inte är uppkopplad 3 sekunder efter att mottagaren har svarat, till exempel på ett nätverk som tappar många paket, kan hamna på reläet när avsändaren har tillåtit det.",
          "Reläet för vidare krypterade paket. Det kan inte dekryptera dem och sparar dem inte.",
          "För att använda reläet behöver en webbläsare inloggningsuppgifter, som vår server skapar bara medan avsändaren tillåter reläet: varje gång den kopplar ihop två sidor, och på nytt varje gång en mottagares sida frågar igen efter en bruten väg, och bara ger till de två ihopkopplade sidorna. Med dem kan en reläanslutning starta i 5 minuter, och den kan sedan pågå längre. Vår server kontrollerar varje minut att reläet kan föra vidare trafik och erbjuder det när en kontroll lyckas. Servern slutar erbjuda det efter två misslyckade kontroller i rad. Reläet får hemligheten bakom inloggningsuppgifterna från vår server, via CDN:et och lastbalanseraren, förseglad så att bara reläet kan öppna den.",
          "Webbläsare når reläet över UDP, eller över TLS på port 443 där ett nätverk bara släpper igenom webbtrafik. Reläet skickar bara vidare över UDP, och bara från sin egen adress. Det vägrar skicka till andra datorer på privata eller interna nätverk, med ett godtaget undantag: reläets egen server (se beslut 0007). Det begränsar också hur många anslutningar som går via det samtidigt.",
          "När den uppskattade kostnaden för månadens trafik genom vårt relä och, tills vi tog bort den, vår gamla appmaskin når vår budget, stängs reläet och vår STUN-tjänst av. De förblir avstängda till månadens slut, om vi inte slår på dem igen tidigare, till exempel genom att höja budgeten. Till dess kan en ny överföring bara ansluta där den klarar sig utan dem, till exempel på samma lokala nätverk, och misslyckas ofta annars.",
        ],
      },
      norelay: {
        heading: "Att tillåta reläet",
        body: [
          'Reläet är avstängt tills avsändaren tillåter det. Att bocka i "Använd vårt relä vid behov" före sändningen tillåter det för hela den sändningen. Annars ger vår server inga inloggningsuppgifter till reläet för sändningen, bara STUN-adressen, så en omodifierad webbläsare kan inte använda reläet.',
          "När en länk inte har anslutit 3 sekunder efter att mottagaren har svarat och reläet är tillgängligt frågar avsändarens sida om avsändaren vill tillåta reläet för just den länken, med ett ljud och, om aviseringar är på, en avisering. Om avsändaren har bockat i rutan innan dess tillåter sidan reläet direkt i stället för att fråga. Vår server har talat om för båda sidorna att reläet är tillgängligt, så mottagarens sida väntar i stället för att ge upp. När avsändaren tillåter det talar sidan om för vår server vilken länk det gäller, mottagarens sida ansluter igen av sig själv, och den nya anslutningen får inloggningsuppgifter till reläet. Vår server har de tillåtna länkarna i minnet medan avsändarens sida är ansluten och loggar dem aldrig.",
          "Avsändarens webbläsare upprätthåller också själv valet: den startar anslutningen utan inloggningsuppgifter till reläet, vad vår server än skickar. Som extra skydd avslutar avsändarens webbläsare anslutningen om den ändå ser att den går via reläet. Det extra skyddet är inte heltäckande: en modifierad mottagare kan dölja att dess sida går via ett relä.",
          "Gränsen: en modifierad mottagare kan ändå skicka sin del via vårt relä med uppgifter från en annan ihopkoppling, eller via vilket offentligt relä som helst. Den mottagaren har ju nyckeln ändå. Valet avgör vilken infrastruktur som bär den krypterade trafiken, inte vem som kan läsa filen.",
        ],
      },
      recipients: {
        heading: "Flera mottagare och engångslänkar",
        body: [
          "En sändning kan gå till upp till 256 personer. Var och en har en egen länk, nyckel, anslutning och överföring.",
          "En länk räknas som använd först när mottagarens RECEIPT stämmer. Därefter nekas den. En länk som redan är ansluten i en flik nekas i en annan, och så gör en länk som har haft 10 anslutningsförsök under den pågående perioden på 30 sekunder. En mottagares sida som frågar igen efter en bruten väg räknas som ett försök, men behåller sin anslutning om den nekas.",
          "Fram till dess kan länken öppnas igen: efter att mottagaren tackat nej, efter en bruten anslutning eller efter en misslyckad kontroll. Efter en bruten anslutning fortsätter Försök igen i samma flik en fils nedladdning där den avbröts, om det går. Varje nytt försök har ett nytt överförings-ID och ett nytt försöks-ID, och därmed en ny filnyckel. En länk med kontrollnummer slutar fungera efter 5 försök som tog slut innan båda hade bekräftat numret. Ett försök som avsändarens sida stoppade för att de två sidorna kör olika versioner räknas inte.",
          "Ingenting sparas, så en länk fungerar bara medan avsändarens sida är öppen. När den stängs glömmer vår server dess länkar inom en minut.",
        ],
      },
      secret: {
        heading: "Att dela en hemlighet",
        body: [
          "Sidan Dela en hemlighet skickar en hemlighet som avsändaren skriver eller klistrar in. Den delade hemligheten skickas på samma sätt som en fil: samma nycklar, ramar, kontroller och engångslänkar. Ingenting sparas, så avsändarens sida måste vara öppen tills varje mottagare har fått den delade hemligheten.",
          "Avsändarens webbläsare gör om den delade hemligheten till en fil som bara finns i minnet, med ett fast namn och en typ som visar att det är en delad hemlighet. Precis som för en fil finns namnet och typen bara i den krypterade META. En delad hemlighet kan ha upp till 10 000 tecken, vilket är högst 30 000 byte.",
          "Textrutan säger åt webbläsaren att stänga av stavningskontroll, autokorrigering, automatisk stor bokstav, autofyll, skrivförslag och översättning för den.",
          "Mottagarens webbläsare behandlar ett erbjudande som en delad hemlighet bara om det har exakt den typen och är högst 32 KiB. Allt annat erbjuds som en fil. För en delad hemlighet ser mottagaren namnet som avsändaren skrev men inte storleken, och väljer Visa eller Tacka nej. Efter Tacka nej fungerar länken fortfarande.",
          "Visa håller den delade hemligheten i webbläsarens minne, aldrig i en sparadialog eller en nedladdning. Först när kontrollerna mot END stämmer avkodas den och visas, som ren text med översättning avstängd. Sidan lägger in den som text och tolkar den aldrig som HTML. Den ligger inte i ett formulärfält, vars innehåll en webbläsare kan spara med sessionen. Knappen Kopiera hemligheten lägger den i urklippet.",
          "Vår server och vårt relä hanterar en delad hemlighet som vilken fil som helst. När sidan Dela en hemlighet laddas, genom att någon skriver adressen, laddar om sidan eller följer en länk, ser CDN:et som levererar den att någon har öppnat den, och från vilken IP-adress. Vår server ser inga sidladdningar. Sidan öppnar sedan en signaleringsanslutning till vår server som varje avsändarsida gör, och när man går till den inne i appen öppnas också en. Servern får aldrig den delade hemligheten eller dess längd, om inte någon skriver den efter ett av våra Slack-kommandon, som Slack skickar till oss. En anslutning säger inte vilken sida som öppnade den. Men AWS driver både CDN:et och vår lastbalanserare och ser båda. Efter en full laddning skulle AWS kunna koppla anslutningen som följer från samma adress till besöket, och dra slutsatsen att den som besöker sidan delar en hemlighet, och med hur många länkar. Varje avsändarsida ansluter när den visas första gången och förblir ansluten medan fliken är öppen. Om två avsändaranslutningar är öppna samtidigt från samma adress har besökaren alltså troligen öppnat både sidan Skicka en fil och sidan Dela en hemlighet i samma flik. CDN:et, dess brandvägg och vår lastbalanserare har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, men CloudFronts egna rapporter sparar varje dags mest hämtade sidadresser, där den här sidans adress kan finnas med, utan IP-adresser. CloudFronts abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
        ],
      },
      slack: {
        heading: "Att börja i Slack",
        body: [
          "Vår Slack-app har tre kommandon: /fidant och /send-secret öppnar sidan Dela en hemlighet, och /send-file sidan Skicka en fil. Appen ber Slack bara om sina kommandon: den kan inte läsa meddelanden och har inga knappar. Dess botanvändare, som Slack kräver för kommandon, ger den bara ett namn i Slack, och ingen kan skicka meddelanden till den. Slack skickar varje kommando till vår server på sto.signal.fidant.se i Stockholm, som först kontrollerar Slacks signatur och inte loggar något om anropet. Den läser bara vilket kommando det var, kanalens och arbetsytans namn och Slacks adress för att svara där. Svaret, som bara du ser, länkar till sidan med de namnen, den adressen och tiden efter tecknet #, signerade av vår server. Webbläsare skickar aldrig den delen till oss, men adressfältet och historiken sparar den.",
          "Slack skickar också användarens, kanalens och arbetsytans namn och id, och det som skrevs efter kommandot. En hemlighet, ett filnamn eller en länk som skrivs där av misstag når vår lastbalanserare och server i Slacks anrop. Servern använder, loggar eller skickar aldrig tillbaka den, men Slack sparar den, så svaret säger att man aldrig ska skriva något sådant där.",
          "När sidan öppnas från svaret kontrollerar den signaturen med vår servers publika nyckel, att länken är yngre än 30 minuter och att Slacks adress ligger på hooks.slack.com. Sedan erbjuder varje mottagares kort ”Posta i #kanal”, med kanalens och arbetsytans namn, om inte kanalen heter directmessage, namnet som Slack ger ett direktmeddelande, eller privategroup, namnet som Slack enligt uppgift ger vissa privata kanaler, eftersom de namnen inte säger vart inlägget skulle gå. Då kopierar du länken i stället. Knappen skickar mottagarens länk, efter en rad om att den fungerar en gång och bara medan din sida är öppen, från din webbläsare direkt till Slack, som postar den i konversationen för alla där. Inlägget går aldrig via våra servrar, men Slack sparar det, med nyckeln. Aldrig filen, dess namn eller hemligheten: de lämnar din webbläsare bara krypterade. Slack tar emot fem inlägg per kommando inom 30 minuter, så efter det, eller när ett inlägg misslyckas, erbjuder kortet bara kopiering.",
        ],
      },
      command: {
        heading: "Att börja från kommandot",
        body: [
          "Kommandot fidant <fil> skickar själv en fil från din egen dator, med samma kod som sidan Skicka en fil: samma länkar, nycklar och kryptering, över en direkt anslutning till mottagarens webbläsare, eller, om du tillåter det och ingen direkt väg ansluter, genom vårt relä. Mottagaren öppnar länken på den vanliga sidan. Vår server ser det den ser av en sida som skickar, förutom att kommandot inte uppger någon webbläsare. Med --signaling kan du ange en annan signalserver, vår eller någon annans, som då ser det i stället; en länk ansluter bara om mottagarens sida använder samma server. I en terminal öppnar det en meny där du väljer relä, kan ange ditt namn, som mottagaren ser som på sidan, utan att det är verifierat, lägger till mottagare och följer varje överföring. Det kopierar en mottagares länk till urklipp när du trycker på c och visar den när du trycker på s, tills du trycker på s igen, trycker på Esc eller går vidare. När du avslutar sparar terminalen bara mottagarnas namn och hur det gick, men en inspelning av terminalen, till exempel med script eller asciinema, sparar en länk som visades. Med --print-links öppnar det ingen meny utan skriver ut en länk som ett skript kan skicka vidare, bara till en pipe eller en fil, aldrig i terminalen, och i CI bara till en fil. Utan terminal, eller med -y, kräver det --print-links och stoppar annars.",
          "Det lämnar spår på din dator: kommandot med filens sökväg, mottagarnas namn, ditt eget namn om du angav det med --from och den signalserver du angav med --signaling, om du angav någon, i skalets historik och, medan det körs, i listan över program som körs, som andra användare på samma dator kan läsa; en kopierad länk, med nyckeln, i urklipp tills du kopierar något annat, eller längre med en urklippshanterare; en länk som menyn visade, i en inspelning av terminalen; med --print-links den utskrivna länken i den pipe eller fil den gick till, och dit den skickas vidare. Några saker som sidan gör saknas fortfarande i kommandot. fidant --help listar dem.",
          "Med fidant --browser <fil> lämnar kommandot i stället över den filen till sidan Skicka en fil i din standardwebbläsare. Det pratar inte med någon av våra servrar. Det delar ut filen på 127.0.0.1, en adress som bara din egen dator når, och öppnar sidan med ett portnummer och ett slumpmässigt värde på 32 byte efter tecknet #, som webbläsare aldrig skickar till oss. Sidan tar genast bort dem ur adressen och byter värdet mot ett nytt, som kommandot gör bara för den här sidan och som aldrig hamnar i en adress, så värdet i adressen fungerar bara en gång. Sedan hämtar sidan filen från den porten med det nya värdet och skickar den som om du hade valt den själv. Kommandot svarar bara Fidants sida, bara med det nya värdet och bara en gång, och avslutas sedan. Om du väljer en fil, lägger till en mottagare eller börjar skicka något nytt innan filen har kommit fram behåller sidan ditt val och säger till kommandot med det nya värdet, och kommandot avslutas och säger att skicka-sidan gick vidare utan filen. Hade kommandot redan skickat hela filen säger det i stället att det har lämnat över filen, men sidan behåller filen du valde. Används värdet i adressen en andra gång avslutas kommandot och säger det, eftersom någon annan kan ha använt det. Det avslutas också efter 5 anrop med fel värde eller utan värde, eller efter 10 minuter. Andra anrop som inte hör dit, till exempel från en annan webbplats, räknas aldrig in bland de 5. Safari låter inte en sida på fidant.se nå 127.0.0.1, så den kan inte ta emot filen, och sidan säger det.",
          "Det lämnar spår på din dator. Skalets historik sparar kommandot med filens sökväg. Medan programmet som öppnar webbläsaren körs kan andra användare på samma dator läsa adressen med värdet i listan över program som körs, och skulle kunna använda det innan sidan har laddats och hämta filen. Då får din sida ingen fil, och om kommandot fortfarande körs avslutas det och säger att adressen användes två gånger. I Safari byter sidan aldrig ut värdet, så det fungerar tills kommandot stoppas, och sidan kan inte avslöja att någon annan har använt det först. En annan användare på samma dator skulle också kunna köra ett eget program på 127.0.0.1 och få dig att öppna en adress till Skicka en fil som pekar på det. Sidan skulle då visa deras fil som den du valde, och skicka den om du fortsatte. I Safari når sidan inte heller deras program, så ingen fil kommer fram. Det godtar vi tills vidare, så kontrollera filens namn och storlek innan du skickar. Webbläsarens historik sparar troligen också adressen, med ett värde som slutar fungera så snart sidan har laddats (i Safari när kommandot stoppas). Sidan läser in hela filen i webbläsarens minne innan den skickar den, och en stor fil kan webbläsaren spara som kopia på disken i sin profil tills sidan släpper den eller webbläsaren startas om. Chrome kan också fråga om webbplatsen får nå tjänster på den här enheten, och komma ihåg ditt svar.",
          "Webbläsaren och filen måste finnas på samma dator, så det fungerar inte över SSH. Våra tester kör det mot en lokal kopia av Fidant i Chromium och Firefox, och i WebKit kontrollerar de Safaris meddelande. Hur Chrome och Firefox beter sig mot fidant.se är ännu inte testat.",
        ],
      },
      site: {
        heading: "Själva webbplatsen",
        body: [
          "Webbplatsen levereras bara över HTTPS, och webbläsare får besked om att aldrig använda vanlig HTTP för den. Att skicka och ta emot går inte utan en säker anslutning.",
          "En Content Security Policy låter sidorna hämta kod, stilar och typsnitt bara från vår egen webbplats och ansluta bara till vår egen webbplats och vår servers egen adress, och hindrar andra webbplatser från att visa dem i en ram. Skicka-sidan, på svenska eller engelska, får också ansluta till hooks.slack.com, för ”Posta i #kanal”. Sidan Skicka en fil, på svenska eller engelska, när den öppnas genom att sidan läses in (adressen som kommandot fidant öppnar, eller den svenska adress som en svensk webbläsare skickas vidare till), får också ansluta till 127.0.0.1 på din egen dator, och en sida du går vidare till därifrån utan att läsa in om behåller det. Den använder 127.0.0.1 bara för att hämta en fil som kommandot lämnar över och för att säga till kommandot när du har valt något annat, men regeln skulle låta vår kod på den sidan nå vilken tjänst som helst på din egen dator som svarar på sådana anrop. Det finns inga cookies, inga skript från tredje part och ingen spårning.",
          "WebSocketen för uppkopplingen nekar anslutningar som öppnas från andra webbplatser. Gränser skyddar servern mot överbelastning: antal anslutningar totalt och per adress, meddelanden per anslutning, kopplingar per länk, länkar per avsändare och storleken på varje meddelande.",
        ],
      },
      limits: {
        heading: "Det här skyddar den inte mot",
        body: [
          "Länken är nyckeln. Den som får tag på en länk kan öppna filen eller den delade hemligheten bakom den tills länken har använts. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte.",
          "Den andra webbläsaren ser din IP-adress. Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop. Nätverken på vägen, och vårt relä när filen går via det, ser också när överföringen sker och ungefär hur stor filen är. Vår server ser båda IP-adresserna, vilken mottagare som ansluter till vilken avsändare och när, och hur många mottagare en avsändare har. Om en överförings anslutning bryts och mottagarens sida frågar vår server igen ser servern det också, och när. Om en sidas anslutning till vår server bryts och sidan tar tillbaka sin plats ser servern att den nya IP-adressen hör till samma överföring. AWS:s lastbalanserare framför vår server ser allt detta också, eftersom den dekrypterar anslutningen. CDN:et ser vilka sidor varje IP-adress hämtar, även länk-ID:t i adressen till en mottagares sida. Så vår server får veta vem som skickar till vem, men inte vad.",
          "Skadlig kod på någon av datorerna kan läsa filen innan den krypteras eller efter att den dekrypterats.",
          "När mottagaren kopierar en delad hemlighet hamnar den i enhetens urklipp, där urklippshistorik, synkning av urklippet till andra enheter och andra appar kan läsa den. När en delad hemlighet väl har visats kan Fidant inte nå den: den går varken att ta tillbaka eller radera.",
          "Fidant har ännu inte granskats av någon oberoende part.",
        ],
      },
      planned: {
        heading: "Planerat: verifierade överföringar",
        body: [
          "Inte byggt ännu. Planen: mottagaren skriver under ett kvitto med BankID innan filen går att öppna, och kvittot namnger filen. Nyckeln delas, och vår server lämnar ut sin halva först när kvittot är underskrivet. Händelser hamnar i en granskningslogg där manipulation syns, förankrad med betrodda tidsstämplar.",
          "När det finns beskriver den här sidan det som ett nytt läge.",
        ],
        link: [
          "Designbesluten på GitHub",
          "https://github.com/fidant-labs/fidant/tree/main/docs/decisions",
        ],
      },
    } satisfies Record<string, Section>,
    modes: {
      send: {
        heading: "Vad som skickas",
        items: {
          file: {
            heading: "En fil",
            body: "Vilken fil som helst. Namn, storlek och typ skickas krypterade, och mottagaren ser dem och väljer att ladda ner filen eller tacka nej.",
          },
          secret: {
            heading: "En delad hemlighet",
            body: "Upp till 10 000 tecken som avsändaren skriver eller klistrar in, till exempel ett lösenord. Den skickas som en fil, utfylld till en fast storlek, och mottagarens sida visar den som text och laddar aldrig ner den.",
          },
        },
      },
      link: {
        heading: "Hur länken når mottagaren",
        items: {
          link: {
            heading: "Avsändaren skickar den vidare",
            body: "Avsändaren kopierar varje länk och skickar den själv, till exempel i en chatt eller ett mejl. Nyckeln i länken når aldrig vår server, om den inte klistras in efter ett av våra Slack-kommandon.",
          },
        },
      },
      route: {
        heading: "Vägen trafiken tar",
        items: {
          local: {
            heading: "Direkt, på samma nätverk",
            body: "När båda webbläsarna är på samma lokala nätverk ansluter de över sina lokala adresser. Filen går direkt mellan dem, och vår server och vårt relä ser ingenting av den. Varje webbläsare frågar ändå vår STUN-tjänst om sin offentliga adress. Ett test i vår testsvit sätter båda webbläsarna på ett simulerat nätverk och kontrollerar att de ansluter över sina lokala adresser och att inget lämnar det nätverket utom webbläsarnas anslutningar till vår server och deras STUN-frågor.",
          },
          stun: {
            heading: "Direkt, via offentliga adresser",
            body: "Varje webbläsare frågar vår STUN-tjänst om sin offentliga adress. Filen går sedan direkt mellan webbläsarna över internet.",
          },
          relay: {
            heading: "Via vårt relä",
            body: "När avsändaren har tillåtit det, reläet är tillgängligt och ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat, lägger webbläsarna till vårt TURN-relä i Stockholm. Om inte en direkt väg ändå vinner går den krypterade trafiken sedan via reläet, över UDP eller över TLS på port 443. Reläet för vidare paket som det inte kan dekryptera och sparar dem inte.",
          },
          norelay: {
            heading: "Reläet inte tillåtet",
            body: "Reläet är avstängt tills avsändaren tillåter det, för hela sändningen eller för en länk när avsändaren tillfrågas. Till dess ger vår server inga inloggningsuppgifter till reläet. En anslutning utan direkt väg väntar då på att avsändaren tillåter reläet om det är tillgängligt, och misslyckas annars.",
          },
        },
      },
    },
    glossary: {
      webrtc: [
        "WebRTC",
        "Tekniken som finns i alla moderna webbläsare för att koppla ihop två webbläsare direkt, mest känd från videosamtal. Fidant använder den för att skicka filen mellan webbläsarna. Orden nedan är dess delar, och de som Fidant lägger till.",
      ],
      signaling: [
        "Signalering",
        "Att skicka meddelandena för uppkopplingen mellan två webbläsare innan de når varandra. WebRTC lämnar det till appen. Fidant skickar dem via vår server, krypterade så att servern inte kan läsa eller ändra dem.",
      ],
      websocket: [
        "WebSocket",
        "En bestående anslutning åt båda hållen mellan en sida och en server. Fidants sidor håller en öppen mot vår server för att skicka meddelandena för uppkopplingen.",
      ],
      cdn: [
        "CDN",
        "Ett nätverk för innehållsleverans: en tjänst med datorer runt om i världen som levererar en webbplats filer från en dator nära varje besökare. Fidants sidor kommer från Amazon CloudFront, AWS:s CDN. Det ser vilka sidor varje IP-adress hämtar, men aldrig delen av en länk efter #.",
      ],
      balancer: [
        "Lastbalanserare",
        "En tjänst som tar emot anslutningarna till en server och skickar dem vidare. Vår server står bakom en från AWS. Den dekrypterar anslutningen och ser därför vad sidorna och vår server skickar till varandra. Uppkopplingsmeddelandena förblir krypterade.",
      ],
      sdp: [
        "Erbjudande och svar",
        "Meddelandena som beskriver varje sida av en WebRTC-anslutning, bland annat fingeravtrycket för dess DTLS-certifikat. Avsändarens webbläsare gör erbjudandet och mottagarens webbläsare svaret.",
      ],
      ice: [
        "Kandidater",
        "Adresserna där en webbläsare kanske kan nås: på det lokala nätverket, dess offentliga adress eller en adress på ett relä. De två webbläsarna byter kandidater och provar par av dem tills ett fungerar. WebRTC kallar den här processen ICE.",
      ],
      stun: [
        "STUN",
        "En tjänst som talar om för en webbläsare vilken offentlig adress den har: adressen som internet ser när webbläsaren sitter bakom en router. Vår STUN-tjänst körs på samma maskin som vårt relä.",
      ],
      turn: [
        "TURN",
        "Ett relä som för vidare trafiken mellan två webbläsare som inte når varandra direkt. Vårt relä är en TURN-server. Det för vidare krypterade paket som det inte kan läsa.",
      ],
      dtls: [
        "DTLS",
        "Krypteringen som WebRTC alltid lägger på anslutningen mellan två webbläsare, ungefär som TLS som HTTPS använder. Varje webbläsare kontrollerar den andras certifikat mot fingeravtrycket i erbjudandet eller svaret.",
      ],
      channel: [
        "Datakanal",
        "En WebRTC-anslutning som bär data i stället för ljud och bild. Fidant skickar sina ramar över en sådan.",
      ],
      aes: [
        "AES-256-GCM",
        "Krypteringen som Fidant lägger till ovanpå DTLS, med en nyckel på 256 bitar. Den upptäcker också varje ändring av det den krypterat.",
      ],
      hkdf: [
        "HKDF-SHA-256",
        "Ett standardsätt att ta fram flera nycklar ur en hemlighet. Fidant tar fram signalnyckeln och filnyckeln ur hemligheten i länken.",
      ],
      sha: [
        "SHA-256",
        "En kontrollsumma: varje ändring av en fil, hur liten den än är, ger ett helt annat värde. Mottagarens webbläsare jämför filens kontrollsumma med avsändarens.",
      ],
      nonce: [
        "Nonce",
        "Ett tal som aldrig får användas två gånger med samma nyckel. Fidant bygger det av riktningen och ramens löpnummer.",
      ],
      fragment: [
        "Fragment",
        "Delen av en adress efter tecknet #. Webbläsare skickar den inte till servrar när de öppnar adressen, så det är där länken har sin hemlighet.",
      ],
      padme: [
        "Padmé",
        "Ett sätt att avrunda en storlek uppåt så att den bara syns ungefär. Det lägger till högst 12 %.",
      ],
      hmac: [
        "HMAC",
        "En kontrollsumma gjord med en nyckel. Bara den som har nyckeln kan göra eller kontrollera den.",
      ],
    },
    linkRisks: {
      heading: "Vem som kan se nyckeln",
      body: ["Vem mer som kan se nyckeln beror på kanalen som länken skickas i."],
      columns: ["Hur länken skickas", "Vem mer som kan se nyckeln", "Det här begränsar risken"],
      rows: [
        [
          "Avsändaren skickar den vidare",
          "Den som kan läsa kanalen avsändaren använder, till exempel chatt- eller mejltjänsten.",
          "Länken fungerar bara tills dess fil har levererats, och bara medan avsändarens sida är öppen. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
        ],
      ],
    },
    protect: {
      heading: "Så skyddar Fidant dig",
      body: ["De tidigare stegen förklarar varje del."],
      columns: ["Risken", "Det här gör Fidant"],
      rows: [
        [
          "Vår server eller vårt värdföretag läser filen",
          "Filen krypteras i din webbläsare, eller i kommandot fidant när det själv skickar filen, med en nyckel ur den del av länken som står efter #. Den delen skickar webbläsare aldrig till en server när de öppnar länken. Bara den som har länken kan dekryptera filen. Allt detta bygger på att koden vi levererar är den publicerade koden (se Det här skyddar den inte mot), eller, när kommandot fidant skickar, på koden i din egen kopia av det och dess beroenden.",
        ],
        [
          "Vår server ställer sig mellan de två webbläsarna",
          "Meddelandena för uppkopplingen är krypterade och knutna till sin länk, sitt försök och sin riktning. De innehåller fingeravtrycken för WebRTC-krypteringen, som servern därför inte kan byta mot sina egna.",
        ],
        [
          "Nätverken på vägen eller vårt relä läser trafiken",
          "Två lager kryptering: WebRTC:s DTLS, och AES-256-GCM under en filnyckel som bara de två ändarna har, ny för varje försök.",
        ],
        [
          "Trafiken avslöjar filnamnet, den exakta storleken eller en hemlighets längd",
          "Namn, typ och storlek skickas bara krypterade, i en ram med fast storlek. En fil fylls ut så att storleken bara syns ungefär, och varje delad hemlighet fylls ut till samma enda del.",
        ],
        [
          "En del av filen ändras, tappas, upprepas eller kastas om",
          "Varje ram är autentiserad och numrerad, och mottagaren kontrollerar storleken och SHA-256-kontrollsumman. En ram eller kontrollsumma som inte stämmer stoppar överföringen och kastar det som har skrivits.",
        ],
        [
          "En länk öppnas två gånger, eller av någon annan efter leveransen",
          "En länk nekas när dess fil har levererats, och i en andra flik medan en flik är ansluten till den.",
        ],
        [
          "En fil som utger sig för något annat genom sitt namn, eller som körs som en sida",
          "Namn som döljer sin verkliga ändelse med tecken för textriktning nekas, och nedladdningar är alltid rena binärdata.",
        ],
        [
          "En delad hemlighet blir kvar i webbläsaren",
          "Hos mottagaren laddas den aldrig ner och läggs aldrig i ett formulärfält, och översättning är avstängd. Avsändarens textruta säger åt webbläsaren att hålla stavningskontroll, autokomplettering, skrivförslag och översättning borta från den. Den delade hemligheten kan ändå bli kvar på två sätt: en webbläsare kan spara avsändarens textruta med sessionen, och en kopierad hemlighet ligger kvar i urklippet (se Det här skyddar den inte mot).",
        ],
        [
          "Data som blir kvar på våra maskiner",
          "Inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se. Amazon SES sparar det som det är, med din adress, ditt namn, din text, dina bilagor och dina rubrikfält, i AWS:s region i Stockholm. En underhållare läser det för hand, och det kan Amazon också. Det finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Servern har det den vet om sidor bara i minnet och glömmer en sida inom en minut efter att sidan kopplat ner. Serverns loggar har fasta fält och innehåller aldrig namn, nycklar, filinnehåll eller IP-adresser. Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad. Vad AWS ändå sparar om dem står under Det här lämnas kvar. Reläet för som standard ingen logg över trafiken. Medan reläet förnyar sitt certifikat loggar det adresserna som når det på port 80, aldrig webbläsarnas, och sparar dem i ungefär fem veckor.",
        ],
        [
          "Spårning, eller kod från andra webbplatser",
          "Bara HTTPS, inga cookies, inga skript eller spårare från tredje part, och en Content Security Policy som bara tillåter kod från vår egen webbplats.",
        ],
        [
          "Du vill inte att din trafik går via vårt relä",
          "Reläet är avstängt tills avsändaren tillåter det. Fram till dess ger vår server inga inloggningsuppgifter till reläet, och avsändarens webbläsare avslutar en anslutning som den ser går via det.",
        ],
      ],
    },
    explorer: {
      heading: "Se vad din överföring lämnar efter sig",
      body: [
        "Välj hur du skickar, så ser du varje plats som sparar ett spår av det: vad den sparar och hur länge. Platser som din väg inte använder säger det.",
      ],
      questions: {
        what: { legend: "Vad skickar du?", options: { file: "En fil", secret: "En hemlighet" } },
        link: {
          legend: "Hur når länken mottagaren?",
          options: { self: "Jag skickar den själv" },
        },
        route: {
          legend: "Vilken väg tar den krypterade trafiken?",
          options: {
            direct: "Direkt, med vårt relä tillåtet",
            relay: "Via vårt relä",
            norelay: "Direkt, med vårt relä inte tillåtet",
          },
        },
      },
      kept: "Sparas",
      never: "Aldrig",
      notUsed: "Ingår inte i den här vägen.",
      link: ["Alla loggfält, på integritetssidan", "/privacy"] as readonly [string, string],
      places: {
        sender: {
          name: "Din webbläsare",
          kept: "Mest tills du stänger fliken",
          never:
            "Fidant sparar ingen hemlighet, länk eller nyckel på din enhet, och ingen fil, utom den kopia som en webbläsare kan spara av en stor fil som kommandot fidant lämnar över.",
          lines: [
            [
              "",
              "Länkarna, deras nycklar och överföringarna, bara i den här flikens minne, tills du stänger den.",
            ],
            [
              "",
              "En länk du kopierar, i ditt urklipp tills du kopierar något annat. Urklippshistorik, synkade urklipp och andra appar kan spara den längre.",
            ],
            [
              "",
              "Om du öppnade sidan från en länk i svaret på ett chattkommando: #chat-delen efter sökvägen, som inte innehåller någon nyckel till din fil eller hemlighet, i den här flikens minne tills du stänger den, och i webbläsarens historik tills du rensar den.",
            ],
            [
              "file",
              "En fil du väljer ligger kvar där den är. Sidan läser den för att kryptera den och kopierar den ingenstans.",
            ],
            [
              "file",
              "Om kommandot fidant lämnade över filen till den här sidan: hela filen i den här flikens minne, och en stor fil kan webbläsaren spara på disken i sin profil tills sidan släpper den eller webbläsaren startas om. Adressen som kommandot öppnade, med ett värde som slutar fungera så snart sidan har laddats, troligen i webbläsarens historik tills du rensar den. Kommandots andra värde, i den här flikens minne medan sidan hämtar filen eller, om du valde något annat först, tills sidan har sagt till kommandot. I Chrome kanske ditt svar på om webbplatsen får nå tjänster på den här enheten, tills du återställer det. I Safari kommer ingen fil fram, och adressens värde fungerar tills kommandot stoppas.",
            ],
            [
              "file",
              "Om du skickade med kommandot fidant: kommandot med filens sökväg, mottagarnas namn, ditt eget namn om du angav det med --from och den signalserver du angav med --signaling, om du angav någon, i skalets historik, tills du rensar den, och i listan över program som körs medan det körs, som andra användare på din dator kan läsa. Varje länk och nyckel i kommandots minne tills det avslutas. En länk du kopierade, med nyckeln, i urklipp tills du kopierar något annat, eller längre med en urklippshanterare. En länk som menyn visade, i en inspelning av terminalen, till exempel med script eller asciinema, tills du raderar den. Med --print-links den utskrivna länken i den pipe eller fil den gick till, så länge det som läser eller sparar den behåller den.",
            ],
            [
              "secret",
              "Om du skickade med fidant --secret: kommandot med mottagarnas namn, ditt eget namn om du angav det med --from och den signalserver du angav med --signaling, om du angav någon, i skalets historik, tills du rensar den, och i listan över program som körs medan det körs, som andra användare på din dator kan läsa. Hemligheten ingår inte i kommandoraden, så den finns i ingen av dem, utom en sen del av en inklistrad text (se nedan). Om du skickade den via en pipe, till exempel pass show db | fidant --secret --print-links, sparar historiken det kommandot, men inte hemligheten, och programmet som skrev den, eller filen du läste med <, behåller sina egna spår. Hemligheten i kommandots minne tills det avslutas. Den dolda inmatningen visar inget den läser. Om du klistrar in en lång hemlighet i en terminal som inte markerar inklistringar, visas en del som kommer efter att inmatningen har avslutats, till exempel över en långsam anslutning eller efter att du stoppat kommandot, på skärmen och kan nå skalet, och med det skalets historik. Varje länk och nyckel i kommandots minne tills det avslutas. En länk du kopierade, med nyckeln, i urklipp tills du kopierar något annat, eller längre med en urklippshanterare. En länk som menyn visade, i en inspelning av terminalen, till exempel med script eller asciinema, tills du raderar den. Med --print-links den utskrivna länken i den pipe eller fil den gick till, så länge det som läser eller sparar den behåller den.",
            ],
            [
              "file",
              "Om du körde fidant --browser: kommandot med filens sökväg i skalets historik, tills du rensar den. Medan programmet som öppnar webbläsaren körs, adressen med värdet i listan över program som körs, som andra användare på din dator kan läsa och använda tills sidan har laddats (i Safari tills kommandot stoppas). I kommandots minne tills det avslutas filens sökväg, namn, storlek och ändringstid, de två värdena och ett öppet handtag till filen, och medan det skickar filen en bit av den. I Safari troligen adressen i webbläsarens historik, med ett värde som fungerar tills kommandot stoppas.",
            ],
            [
              "file",
              "Om du installerade kommandot fidant från dess release-paket: npm-registret såg din dators adress när du installerade det. npm:s cache på din dator behåller paketen tills du rensar den, och npm:s logg behåller installationens kommandorad och arbetskatalog tills npm har skrivit 10 nyare loggar och körs igen. Om du installerade det med npm ci i det uppackade paketet behåller den mappen kommandot och paketen som npm lade där tills du raderar den.",
            ],
            [
              "secret",
              "Hemligheten, i sin textruta tills du stänger fliken. Webbläsaren kan också spara den med sessionen, för att återställa den efter en krasch eller en återöppnad flik.",
            ],
            [
              "",
              "Flikens ikon som den senast var, en grön prick medan en överföring pågick, en bock när den var klar eller en röd stoppskylt där sidan behövde en säker anslutning, bland webbläsarens sparade webbplatsikoner, bredvid historikposten för varje sida fliken visade, tills du rensar historiken. I vårt test på en dator sparade Chrome den senaste ikonen, Firefox och Safari verkade bara spara den som en sida öppnades med, och ett privat fönster i dem sparade ingen. Andra webbläsare har inte testats. Om du valt Ljust eller Mörkt under Tema visar en logga som sparas där det valet, som webbläsaren ändå sparar.",
            ],
            ["", "Ditt val av tema och språk, i webbläsarens lokala lagring, tills du rensar den."],
            [
              "",
              "Om du tillåter notiser: en notis för varje leverans, som din enhets notislista visar och sparar. Den säger bara om en fil eller en hemlighet skickades och hur många länkar som har levererat, aldrig ett filnamn, en persons namn, en länk eller en nyckel. Medan en länk väntar på att du tillåter vårt relä, upp till tre till, med en fast text som inte nämner någon länk, person eller fil.",
            ],
            [
              "direct,relay",
              "Så länge avsändaren tillåter vårt relä och det är tillgängligt: inloggningsuppgifter till reläet, gjorda för det här paret av webbläsare, i minnet medan sidan är öppen. Med dem kan en reläanslutning starta i 5 minuter.",
            ],
            [
              "",
              "När en mottagares anslutning öppnas: ett slumpmässigt värde från vår server för den länken, bara i den här flikens minne, så att sidan kan ta tillbaka sin plats om dess anslutning till vår server bryts. Ett nytt ersätter det varje gång sidan tar tillbaka sin plats. Det finns kvar tills sidans nästa anslutning till vår server använder det, länken ansluter igen eller du stänger fliken.",
            ],
            [
              "",
              "En logg över spåren efter den här överföringen, under Spår: när den här sidan såg varje händelse, vilken del som har vad, de första 6 tecknen i varje länk-ID och vägen. Aldrig ett filnamn, en nyckel eller en IP-adress. Bara i den här flikens minne och skickas aldrig, tills du lämnar webbplatsen, stänger fliken eller laddar om den.",
            ],
          ],
        },
        channel: {
          name: "Där du klistrar in länken",
          kept: "Så länge den tjänsten sparar meddelanden",
          never:
            "Fidant ser aldrig det meddelandet, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          lines: [
            [
              "self",
              "Hela länken, nyckeln också, i den chatt-, mejl- eller meddelandetjänst du skickar den med. Tjänstens förhandsvisning av länken kan öppna adressen men får aldrig nyckeln, som står efter #. Om du kopierar eller delar den med kortets knapp på en sida som öppnats från svaret på ett chattkommando står en fast rad före länken. Raden säger att länken fungerar en gång och bara medan din sida är öppen.",
            ],
          ],
        },
        server: {
          name: "Vår server, i minnet",
          kept: "Medan sidorna är öppna, och upp till en minut efter",
          never:
            "Din fil, dess namn, storlek eller typ, eller hemligheten eller dess längd, om inte någon skriver dem efter ett av våra Slack-kommandon.",
          lines: [
            [
              "",
              "Båda IP-adresserna, länkens ID och vilken sida som är ihopkopplad med vilken länk.",
            ],
            [
              "",
              "Om avsändaren tillåter vårt relä, och länkarna som avsändaren tillät det för var för sig. Den skriver aldrig in dem i sin logg.",
            ],
            [
              "",
              "Krypterade uppkopplingsmeddelanden passerar och sparas inte. Den kan inte läsa dem.",
            ],
            [
              "direct,relay",
              "Så länge avsändaren tillåter vårt relä och det är tillgängligt skapar den inloggningsuppgifter till reläet för det här paret av webbläsare, som en reläanslutning kan starta med i 5 minuter, och skickar dem till båda sidorna utan att spara dem. Den skapar nya varje gång mottagarens sida frågar igen efter en bruten väg.",
            ],
            [
              "",
              "När webbläsarnas anslutning öppnas: ett slumpmässigt värde för varje sida, så att en sida vars anslutning till vår server bryts kan ta tillbaka sin plats i överföringen. Om en sidas anslutning bryts utan att stängas: sidans plats, i upp till 30 sekunder. Värdena skrivs aldrig till loggen.",
            ],
            [
              "",
              "Om du skickade med kommandot fidant och angav en annan signalserver med --signaling: den servern, inte vår, får de här spåren i stället, din IP-adress medräknad. En länk ansluter bara om mottagarens sida använder samma server.",
            ],
          ],
        },
        cdn: {
          name: "Amazon CloudFront, som levererar våra sidor",
          kept: "Loggar över förfrågningar avstängda. Eventuella loggar från säkerhetsanalysen under minuterna då vi flyttade den 1 december 2026: 30 dagar. Rapporter: 60 dagar. Antal: upp till 15 månader. Antal automatiserade och andra förfrågningar: anges inte av AWS",
          never: "Delen av länken efter #, som webbläsare aldrig skickar när de öppnar den.",
          lines: [
            [
              "",
              "Den dekrypterar HTTPS och ser därför varje sida som någon av webbläsarna hämtar, med den webbläsarens IP-adress och webbläsaruppgifter, på en av AWS:s platser nära den. Adressen till mottagarens sida innehåller länk-ID:t.",
            ],
            [
              "",
              "Dess åtkomst- och brandväggsloggar är avstängda, dess brandvägg är inställd på att inte spara några stickprov av förfrågningar, och brandväggens säkerhetsanalys, som AWS slår på som standard och som sparar fullständiga loggar över förfrågningar, är avstängd. Ändå har CloudFronts abonnemang räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter. Förfrågningar under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i säkerhetsanalysens loggar tills AWS raderar dem efter 30 dagar.",
            ],
            [
              "",
              "CloudFronts egna rapporter, som ingen inställning stänger av, sparar i 60 dagar de 150 mest hämtade sidadresserna för varje dag, besökarnas länder, webbläsare, operativsystem och enheter, och de webbplatser som skickar flest besökare. Ingen av dem innehåller en IP-adress.",
            ],
            [
              "",
              "AWS sparar också hur många förfrågningar, byte och fel den har haft, i upp till 15 månader.",
            ],
            [
              "",
              "Inte kontrollerat än: om adresserna i de rapporterna är de som webbläsarna bad om, som för en mottagares sida innehåller länk-ID:t, eller namnen på de lagrade sidorna som skickas i stället, som inte innehåller länk-ID:t.",
            ],
          ],
        },
        balancer: {
          name: "AWS:s lastbalanserare framför vår server",
          kept: "Ingen logg över förfrågningar. Antal: upp till 15 månader",
          never:
            "Din fil, dess namn, storlek eller typ, eller hemligheten eller dess längd, om inte någon skriver dem efter ett av våra Slack-kommandon.",
          lines: [
            [
              "",
              "Den dekrypterar anslutningen till vår server och ser därför, bara i minnet, varje webbläsares IP-adress och webbläsaruppgifter och alla meddelanden som sidorna utbyter med vår server. Uppkopplingsmeddelandena förblir krypterade.",
            ],
            [
              "",
              "Dess åtkomst- och anslutningsloggar är avstängda. AWS sparar hur många förfrågningar, anslutningar och fel den har haft, i upp till 15 månader.",
            ],
          ],
        },
        log: {
          name: "Vår serverlogg",
          kept: "14 dagar, sedan raderar AWS dem, oftast inom 72 timmar",
          never: "Namn, nycklar, IP-adresser eller filinnehåll.",
          lines: [
            [
              "",
              "Korta rader med en fast lista med fält: att en avsändare registrerade sig och hur många länkar, att en mottagare anslöt eller nekades och varför, storleken på varje uppkopplingsmeddelande och vilken väg anslutningen tog. En länk syns bara med sina 6 första tecken.",
            ],
            [
              "",
              "Att en mottagare lämnade, och att din sida stängdes, med hur många länkar den hade.",
            ],
            [
              "direct,relay",
              "Om vårt relä är tillgängligt och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat, lägger de till reläet. Det ger rader för ytterligare ett dussintal uppkopplingsmeddelanden, som antyder att du tillät reläet.",
            ],
            ["norelay", "Om din sida ändå ser en anslutning via reläet: att den avslutade den."],
            [
              "direct,relay",
              "Om du tillät vårt relä först när din sida frågade dig, eller genom att bocka i rutan medan länken anslöt: en rad om att den första anslutningen misslyckades och sedan en andra rad om att mottagaren anslöt, som antyder att du tillät det. Ditt svar och nekandet som får mottagarens sida att ansluta igen loggas inte.",
            ],
            [
              "",
              "Om vägen mellan webbläsarna bryts under överföringen och mottagarens sida frågar vår server igen: ytterligare en rad om att en mottagare anslöt, eller om att den nekades som upptagen om länken hade haft 10 anslutningsförsök under den halvminuten, eller, om avsändaren just hade gett upp, en om att den anslöt och en om att avsändaren nekade den, och rader för de nya uppkopplingsmeddelandena. Tillsammans visar de att den här länkens anslutning bröts, och när. De visar inte varför, på vems sida eller om den kom tillbaka.",
            ],
            [
              "",
              "Om en sidas anslutning till vår server bryts under överföringen och sidan ansluter igen: en rad om att den tog tillbaka sin plats, eller om att den nekades. Den visar att en sidas anslutning bröts, och när, men inte vems.",
            ],
          ],
        },
        relay: {
          name: "Vårt relä",
          kept: "Inget när trafiken har passerat. En tillfällig logg, bara om vi slår på en: högst 7 dagar",
          never:
            "Nyckeln, filen eller hemligheten. Reläet kan inte låsa upp något av det som passerar.",
          lines: [
            [
              "",
              "Varje webbläsares publika IP-adress, när webbläsaren frågar efter den. De två webbläsarna frågar ungefär samtidigt, så reläet kan oftast se vilka två adresser som hör ihop.",
            ],
            [
              "direct",
              "Om vårt relä är tillgängligt och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat: båda IP-adresserna tillsammans, även om en direkt väg vinner till slut. Båda webbläsarna reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen. När kommandot fidant skickar och reläet är tillåtet ansluter mottagaren på nytt efter ett sådant stopp, och i det försöket och senare försök på samma länk, tills filen är levererad, är det bara kommandot som reserverar en reläadress, redan från början. En mottagare som bara når reläet över TCP kan då inte ansluta.",
            ],
            [
              "relay",
              "Båda IP-adresserna, och den krypterade trafiken, som det skickar vidare och inte sparar.",
            ],
            [
              "",
              "Om vägen mellan webbläsarna bryts och de söker en ny kan var och en fråga efter sin publika IP-adress igen.",
            ],
            [
              "direct,relay",
              "Om vägen bryts efter att webbläsarna har lagt till reläet, och vårt relä fortfarande är tillgängligt, får de nya inloggningsuppgifter och kan reservera reläadresser igen. Webbläsare som aldrig lade till reläet lägger inte till det då heller.",
            ],
            ["relay file", "Filens storlek, bara ungefär."],
            ["relay secret", "Inte hemlighetens längd: varje hemlighet är lika stor på nätet."],
            [
              "",
              "Ingen logg över trafiken. Vi slår bara på en för att rätta ett fel eller stoppa missbruk, i högst 7 dagar, med anslutningstider, IP-adresser och datamängder.",
            ],
            [
              "",
              "Medan reläet förnyar sitt certifikat, några sekunder ungefär varannan månad, loggar det adresserna som når det på port 80. De kommer från Let's Encrypts kontroller och skannrar på internet, aldrig från webbläsare, och raderas inom ungefär fem veckor.",
            ],
            [
              "",
              "Sin egen nuvarande och förra hemlighet, som inte innehåller några spår av din överföring.",
            ],
          ],
        },
        relayCap: {
          name: "Vår mätning av månadens trafik",
          kept: "Upp till 15 månader; hos Amazon Lightsail 455 dagar",
          never:
            "Vilken överföring trafiken hör till, IP-adresser, nyckeln, filen eller hemligheten.",
          lines: [
            [
              "",
              "Din webbläsares frågor till vårt relä. De räknas ihop med all annan trafik genom vårt relä och, tills vi tog bort den, vår gamla appmaskin, så att vi kan stänga av reläet när den uppskattade kostnaden når vår budget.",
            ],
            [
              "relay",
              "Din överförings krypterade storlek, avrundad uppåt, räknas in i trafiken för reläet som bar den. Vi sparar var 5:e minut månadens summor för vårt relä och, tills vi tog bort den, vår gamla appmaskin, så på ett lugnt relä kan steget mellan två sparade värden motsvara din överförings storlek och tid.",
            ],
            [
              "",
              "Månadens summor tills nästa månad börjar, och deras senaste 100 versioner, som täcker ungefär 8 timmar.",
            ],
            [
              "",
              "Månadens summa som den såg ut var 5:e minut, i 63 dagar, och varje timme, i 15 månader. Mätningens egen logg sparar den i 30 dagar.",
            ],
            [
              "",
              "Amazon Lightsail, som kör vårt relä, sparar hur mycket trafik reläet har burit, i 455 dagar.",
            ],
          ],
        },
        recipient: {
          name: "Mottagarens webbläsare",
          kept: "Mest tills fliken stängs",
          never:
            "Fidant sparar ingen nyckel på deras enhet, utöver det webbläsaren sparar med sin historik: länken och flikens ikon som sparas för den.",
          lines: [
            [
              "",
              "Länken, nyckeln också, i webbläsarens historik som vilken adress som helst. Länken slutar fungera när leveransen är klar, och länken fungerar bara medan din sida är öppen.",
            ],
            [
              "file",
              "Filen, där de sparar den: Chromium-webbläsare på datorn, som Chrome och Edge, skriver den dit mottagaren väljer, andra webbläsare till sina nedladdningar.",
            ],
            [
              "file",
              "Om anslutningen bryts medan filen kommer fram: det som hann komma fram, i sidans minne eller i filen de valde att spara till, så att Försök igen, eller en ny anslutning som sidan själv gör efter avbrottet, kan fortsätta därifrån. Sidan kastar det om överföringen slutar på något annat sätt. När fliken stängs eller laddas om försvinner det som låg i minnet. Vad webbläsaren då gör med en ofärdig fil från sparadialogen har vi inte testat än.",
            ],
            [
              "secret",
              "Hemligheten, bara i sidans minne tills de kopierar den. Då ligger den också i deras urklipp, där urklippshistorik, synkade urklipp och andra appar kan läsa den.",
            ],
            [
              "direct,relay",
              "Så länge avsändaren tillåter vårt relä och det är tillgängligt: inloggningsuppgifter till reläet, gjorda för det här paret av webbläsare, i minnet medan sidan är öppen. Med dem kan en reläanslutning starta i 5 minuter.",
            ],
            [
              "",
              "När anslutningen öppnas: ett slumpmässigt värde från vår server, bara i sidans minne, så att sidan kan ta tillbaka sin plats om dess anslutning till vår server bryts. Ett nytt ersätter det varje gång sidan tar tillbaka sin plats, och det försvinner när överföringen slutar eller fliken stängs.",
            ],
            [
              "",
              "En logg över spåren efter den här överföringen, under Spår: när deras sida såg varje händelse, vilken del som har vad, de första 6 tecknen i länk-ID:t och vägen. Aldrig ett filnamn, en nyckel eller en IP-adress. Bara i sidans minne och skickas aldrig, tills de lämnar webbplatsen, stänger fliken eller laddar om den.",
            ],
            [
              "",
              "Flikens ikon som den senast var, en grön prick medan överföringen pågick, en bock när den kommit fram eller en röd stoppskylt där sidan behövde en säker anslutning, bland webbläsarens sparade webbplatsikoner, bredvid historikposten för varje sida fliken visade, länken också, tills historiken rensas. I vårt test på en dator sparade Chrome den senaste ikonen, Firefox och Safari verkade bara spara den som en sida öppnades med, och ett privat fönster i dem sparade ingen. Andra webbläsare har inte testats. Om de valt Ljust eller Mörkt under Tema visar en logga som sparas där det valet, som webbläsaren ändå sparar.",
            ],
            [
              "",
              "Om de tillåter notiser: en notis när filen eller hemligheten är redo, när kontrollnumret är klart, när den har kommit fram och när den inte togs emot, som deras enhets notislista visar och sparar. Den säger bara vilket av dessa tillfällen det är och om det är en fil eller en hemlighet, aldrig ett filnamn, en persons namn, en länk eller en nyckel.",
            ],
            ["", "Deras val av tema och språk, i webbläsarens lokala lagring, tills de rensas."],
          ],
        },
        networks: {
          name: "Näten på vägen",
          kept: "Okänt",
          never: "Något läsbart: all trafik är krypterad.",
          lines: [
            ["", "Båda IP-adresserna och tidpunkterna."],
            ["file", "Filens storlek, bara ungefär."],
            ["secret", "Inte hemlighetens längd: varje hemlighet är lika stor på nätet."],
          ],
        },
      },
    },
    data: {
      heading: "Steg för steg",
      body: [
        "Samma sak i den ordning en överföring sker: vad vår server ser, sparar och loggar i varje steg, och vad vårt relä ser. En delad hemlighet går igenom samma steg som en fil. CDN:et levererar varje sida och ser varje sidladdning, med IP-adressen, webbläsaruppgifterna och sidans adress, som för en mottagares sida innehåller länk-ID:t. AWS:s lastbalanserare framför vår server ser, bara i minnet, det som vår server ser.",
      ],
      columns: ["Steg", "Vår server ser", "Vår server sparar", "Vår server loggar", "Vårt relä"],
      rows: [
        [
          "Du öppnar webbplatsen",
          "Inte sidladdningen, som CDN:et ser. En avsändarsida ansluter sedan till vår server, som ser din IP-adress och dina webbläsaruppgifter.",
          "En avsändarsidas anslutning, i minnet, medan sidan är öppen.",
          "Ingenting.",
          "Ingenting.",
        ],
        [
          "Du väljer fil eller skriver hemligheten, och lägger till mottagare",
          "Ingenting. Din webbläsare läser filen, räknar ut kontrollsumman och skapar länkarna själv.",
          "Ingenting.",
          "Ingenting.",
          "Ingenting.",
        ],
        [
          "Din sida anmäler sina länkar",
          "Länk-ID:na, ditt val om reläet, länkarna du har tillåtit reläet för och din IP-adress.",
          "Länk-ID:na, ditt val om reläet och länkarna du har tillåtit reläet för, i minnet, medan din sida är öppen.",
          "Att en avsändare anmälde sig, och hur många länkar.",
          "Ingenting.",
        ],
        [
          "En mottagare öppnar sin länk",
          "Länk-ID:t, ett slumpmässigt försöks-ID och mottagarens IP-adress och webbläsaruppgifter. Om din sida nekar mottagaren, varför: länken har redan använts, en annan sida är ansluten till den, din sida har inte länken eller din sida avbröt försöket. Eller att du tillät reläet för den länken, så att mottagarens sida ansluter igen.",
          "Vilken mottagarsida som är ihopkopplad med vilken länk, i minnet.",
          "Att en mottagare anslöt eller nekades och varför, med de 6 första tecknen i länk-ID:t.",
          "Ingenting än. Om du tillät reläet innan mottagaren öppnade länken, och det är tillgängligt, ger vår server de två sidorna inloggningsuppgifter till det, som en reläanslutning kan starta med i 5 minuter.",
        ],
        [
          "Webbläsarna kopplar upp sig",
          "Krypterade meddelanden för uppkopplingen och deras storlek. Den kan inte läsa dem.",
          "Ingenting. Den skickar dem vidare.",
          "Varje meddelandes storlek, med de 6 första tecknen i länk-ID:t.",
          "Varje webbläsares IP-adress, när den frågar efter sin offentliga adress (STUN). Om du tillät reläet innan den här anslutningen började och det är tillgängligt, och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat, lägger de till reläet. Båda reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen, även om en direkt väg vinner till slut.",
        ],
        [
          "Filen eller hemligheten skickas",
          "Ingenting av den. Din sida rapporterar vägen en gång, som den var när den öppnades: direkt, STUN, relä eller misslyckad. Om vägen bryts och mottagarens sida frågar igen: att den frågade, vilket visar att anslutningen bröts. Om en sidas anslutning till vår server bryts och sidan tar tillbaka sin plats: att den kom tillbaka, och från vilken IP-adress.",
          "Ett slumpmässigt värde för varje sida, så att en sida vars anslutning till vår server bryts kan ta tillbaka sin plats. Om en sidas anslutning bryts utan att stängas: sidans plats, i upp till 30 sekunder.",
          "Vägen. Om mottagarens sida frågade igen efter en bruten väg: att en mottagare anslöt eller nekades som upptagen, eller, om avsändaren just hade gett upp, anslöt och sedan nekades av avsändaren, och storleken på varje nytt uppkopplingsmeddelande. Om en sida försökte ta tillbaka sin plats: att den gjorde det, eller nekades.",
          "På vägen via reläet: de krypterade paketen, som det för vidare och inte sparar. Båda IP-adresserna så fort webbläsarna har lagt till reläet. Om vägen bryts kan varje webbläsare fråga efter sin offentliga adress igen, och webbläsare som hade lagt till reläet kan reservera reläadresser igen.",
        ],
        [
          "Mottagaren bekräftar leveransen",
          "Ingenting från kvittot, som går mellan webbläsarna. Om länken öppnas igen nekar din sida den som använd. När du väljer Skicka ny fil eller hemlighet, som tömmer både fil- och hemlighetssidan och öppnar filsidan, skickar din sida sin lista med länkar igen, nu tom, så vår server nekar länken som okänd.",
          "Ingenting.",
          'Ett senare nekande, med orsaken "used", eller "unknown" efter att du valt Skicka ny fil eller hemlighet. Själva valet: att din sida nu inte erbjuder några länkar.',
          "Ingenting.",
        ],
        [
          "En sida stängs",
          "Att sidan kopplade ner.",
          "Ingenting om den sidan, inom en minut.",
          "Att en avsändare lämnade och hur många länkar den hade, eller att en mottagare lämnade, med de 6 första tecknen i länk-ID:t.",
          "Ingenting.",
        ],
        [
          "Efteråt",
          "Ingenting.",
          "Ingenting.",
          "Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar.",
          "Ingen logg över trafiken. Vi slår bara på en för att rätta ett fel eller stoppa missbruk, i högst 7 dagar, med anslutningstider, IP-adresser och datamängder. Medan reläet förnyar sitt certifikat loggar det också adresserna som når det på port 80, aldrig webbläsares, i ungefär fem veckor.",
        ],
      ],
    },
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
        "Inte namnen du ger dem du skickar till, om du inte skriver dem i ett mejl till limit@relay.fidant.se.",
      ],
    ],
    seesHeading: "Det här ser vår server och CDN:et",
    sees: [
      [
        "Din IP-adress och uppgifter om din webbläsare",
        "Amazon CloudFront, nätverket för innehållsleverans (CDN) som levererar våra sidor, ser dem och vilken sida du öppnar, som för alla webbplatser. Sidans adress visar vilket språk du har valt. Vår server ser dem när en avsändar- eller mottagarsida ansluter till den, och det gör också AWS:s lastbalanserare framför vår server, som dekrypterar anslutningen och ser allt som vår server ser. Vi använder dem för att visa dig sidan, koppla ihop er och begränsa missbruk. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, och vår server skriver aldrig in dem i sina loggar. Vårt relä loggar dem inte heller, utom medan vi åtgärdar ett fel eller stoppar missbruk (se nedan).",
      ],
      [
        "Ett länk-ID",
        "Varje länk har ett slumpmässigt ID, som ett nummer på en kölapp, så att rätt två webbläsare kan hitta varandra. Det kan inte låsa upp något. Adressen till mottagarens sida innehåller det, så CDN:et ser det också. Vår server glömmer det inom en minut efter att avsändarens sida har stängts, förutom de första tecknen i våra loggrader. CloudFronts rapporter över varje dags mest hämtade sidadresser kan ta med det i 60 dagar.",
      ],
      [
        "Uppkopplingsmeddelanden",
        "Några små, låsta meddelanden som hjälper de två webbläsarna att ansluta. Vi skickar dem vidare och sparar dem inte. Vi kan inte läsa dem.",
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
        "Ett Slack-kommando",
        "Om du kör ett av våra Slack-kommandon berättar Slack för oss att någon i din arbetsyta körde det, och när. Slack skickar också användarens, kanalens och arbetsytans namn och id, och det du skrev efter kommandot, som vi aldrig använder eller sparar. Bara kanalens och arbetsytans namn, Slacks adress för att svara där och tiden går tillbaka till dig, i svarets länk, efter tecknet # och signerade. Vi sparar och loggar inget av det. Om du klickar på ”Posta i #kanal” på sidan som öppnas skickar din webbläsare mottagarens länk, med nyckeln, med en kort rad före, direkt till Slack, som postar den i konversationen och sparar den. Länken går aldrig via oss. Anropet berättar också för Slack din IP-adress och webbläsaruppgifter, att det kom från fidant.se, och när.",
      ],
    ],
    keepHeading: "Vad vi sparar",
    keep: "Vi har inga konton, ingen databas över personer eller överföringar, inga cookies och ingen spårning. När avsändarens sida har stängts sparas ingenting om dig, inom högst två minuter, förutom loggraderna nedan, en relälogg medan vi åtgärdar ett fel eller stoppar missbruk, våra månatliga trafiksummor, det som AWS själv räknar och rapporterar, eventuella loggar från säkerhetsanalysen under vår flytt och mejl du skickar till limit@relay.fidant.se, som beskrivs nedan. Summorna räknar ihop all trafik in och ut genom vårt relä och, tills vi tog bort den, vår gamla appmaskin, och vi sparar dem i upp till 15 månader. De pekar inte ut någon överföring. Men vi sparar en ny summa var 5:e minut, så på ett lugnt relä kan skillnaden mellan två summor visa ungefär hur stor en överföring var och när den skedde. AWS räknar CDN:ets och lastbalanserarens trafik, till exempel förfrågningar och fel, och sparar antalen i upp till 15 månader. CloudFronts egna rapporter, som ingen inställning stänger av, sparar i 60 dagar de 150 mest hämtade sidadresserna för varje dag, besökarnas länder, webbläsare, operativsystem och enheter, och de webbplatser som skickar flest besökare. Ingen av dem innehåller en IP-adress. CDN:ets brandvägg har AWS:s säkerhetsanalys avstängd, som AWS slår på som standard och som sparar fullständiga loggar över förfrågningar, med besökarens IP-adress och sidans adress. Förfrågningar till våra sidor under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i de loggarna tills AWS raderar dem efter 30 dagar. CloudFronts abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
    logFields,
    logRetention:
      "Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar.",
    relayLog:
      "Vårt relä, som kan föra den låsta filen vidare när två webbläsare inte kan ansluta direkt, för ingen logg över trafiken. Vi slår bara på en för att åtgärda ett fel eller stoppa missbruk. Loggen sparar då för varje vidarebefordrad anslutning båda IP-adresserna och portarna, när anslutningen började och slutade och hur mycket data som gick igenom. Aldrig namn, nycklar eller fildata. Vi stänger av den och raderar den inom 7 dagar. Dessutom loggar reläet adresserna som når det på port 80 medan det förnyar sitt certifikat, några sekunder ungefär varannan månad. Det är Let's Encrypts kontroller och skannrar på internet, aldrig webbläsare, och de raderas inom ungefär fem veckor.",
    relayMail:
      "Mejl du skickar till limit@relay.fidant.se går till Amazons mejltjänst, Amazon SES, som söker igenom det efter skräppost och virus och sparar det åt oss i AWS:s region i Stockholm. SES sparar hela meddelandet: din e-postadress och ditt namn så som ditt mejl visar dem, det du skriver, eventuella bilagor och de uppgifter din mejlleverantör lägger till, till exempel vilka servrar det passerade och vilken nätverksadress den använde. Det är inte krypterat från ände till ände, så AWS kan läsa det, och vi läser det för att hantera din begäran. Skriv inga Fidant-länkar, filnamn eller hemligheter i mejlet. Vi skickar inget automatiskt svar. Det sparade mejlet finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar också antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Din egen mejlleverantör sparar också en kopia, i mappen Skickat.",
    limitsHeading: "Det här kan vi inte skydda dig mot",
    limits: [
      "Den som har länken kan öppna filen. Skicka varje länk bara till personen den är avsedd för.",
      "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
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
