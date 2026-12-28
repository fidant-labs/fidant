// Swedish text of the transfer pages. Same keys as site-transfer-en.ts.

import type { TraceTexts, TransferText } from "./site-transfer-en.ts";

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
      `Skickade vidare ${plural(count, "krypterat uppkopplingsmeddelande", "krypterade uppkopplingsmeddelanden")} (${size(bytes)}) för länk-ID ${id(link)}, som servern inte kan läsa, om inte någon har klistrat in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.`,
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
        ? "En rad om att den här sidans anslutning stängdes, med hur många länkar den fortfarande hade då, utan deras ID. Ingen rad om den inte hade några."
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
    addressBar: ({ request }) =>
      request
        ? "Förfrågningslänken, med mottagarens publika nyckel, i adressfältet och webbläsarens historik. Den innehåller ingen hemlighet."
        : "Länken, med den del som låser upp den, i adressfältet och webbläsarens historik.",
    received: ({ secret, count }) =>
      secret
        ? `${count === 1 ? "Hemligheten" : "Hemligheterna"}, i den här sidans minne.`
        : "Det du sparar, där du sparar det. En fil du inte har sparat finns bara i den här sidans minne.",
    newTransfer: () => "En ny överföring börjar här.",
    delivered: ({ secret, count }) =>
      (count === 1
        ? `${secret ? "Hemligheten" : "Filen den här sidan skickade"}, kontrollerad när den kom fram.`
        : `${secret ? "Hemligheterna" : "Filerna den här sidan skickade"}, kontrollerade när de kom fram.`) +
      (secret
        ? ""
        : " En fil som mottagaren inte har sparat finns bara i minnet på mottagarens sida."),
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
  stays: "fram till radering",
  refused: {
    used: "länken var redan använd",
    busy: "länken var upptagen eller hade fått för många försök på kort tid, eller så väntade redan för många länkar från samma adress",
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

const goBack =
  "Be avsändaren kontrollera att länken finns kvar och ha Fidant öppet på skärmen, och försök sedan igen. Om länken är borta, be om en ny.";
const connectFirst = "Anslut till internet och försök sedan igen.";
const continues = "Om länken fortfarande fungerar kan nedladdningen fortsätta där den avbröts.";
const goBackFirst =
  "Om avsändaren använder en telefon, be avsändaren gå tillbaka till Fidant innan du försöker igen.";
const senderGone = "Avsändaren är inte längre ansluten";
const senderLost = "Anslutningen till avsändaren bröts";
const unconfirmed = (continues = "") => ({
  title: "Kontrollnumret bekräftades inte",
  body: `Anslutningen avslutades innan båda hade bekräftat det, vilket måste ske inom 5 minuter. Försök igen för att jämföra ett nytt nummer.${continues} Om länken inte längre fungerar kan du be avsändaren om en ny.`,
  offline: `Kontrollnumret bekräftades inte. Anslut till internet och försök sedan igen för att jämföra ett nytt nummer.${continues}`,
});
const requestEnds =
  "Om du stänger eller laddar om fliken upphör förfrågan. I bakgrunden kan webbläsaren pausa fliken tills du kommer tillbaka, och ibland laddas den om.";

export const transfer: TransferText = {
  send: {
    continue: "Fortsätt",
    title: "Skicka säkert",
    lede: "Lägg till filer, hemligheter eller båda delarna, och gör sedan en länk för varje person. Allt går från den här webbläsaren till dem, krypterat, och laddas aldrig upp eller sparas på vägen.",
    addFile: "Lägg till fil",
    addSecret: "Lägg till hemlighet",
    step: (n: number, of: number) => `Steg ${n} av ${of}`,
    peopleHeading: "Lägg till mottagare",
    peopleLede:
      "Lägg till varje person du vill skicka till. Var och en får en egen länk, som fungerar en gång.",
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
    maybeArrived: (count: number) => `, ${count}\u00a0kan\u00a0ha\u00a0kommit\u00a0fram`,
    keepOpen: "Håll fliken öppen",
    keepOnScreen: "Ha sidan framme",
    // The bar shows these as two lines without full stops; a sentence built from them adds its own.
    allDone: "Alla länkar har levererat det du skickade",
    closeTab: "Du kan stänga fliken",
    summary: (done: number, total: number) =>
      `${done} av ${total} länkar har levererat det du skickade`,
    delivered: "Levererat",
    doneTitle: "Allt levererat",
    notifyMe: "Meddela mig",
    notifyOn: "Notiser på",
    notifyBlocked: "Notiser blockerade",
    lostServer:
      "Anslutningen till servern bröts. Försöker ansluta igen… Det som redan är på väg kan komma fram. Ingen ny kan ansluta förrän den är tillbaka, så håll sidan öppen.",
    fromLabel: "Ditt namn",
    optional: "(valfritt)",
    fromHint: "Visas för dem du skickar till.",
    fromHintEmail:
      "Om vi mejlar en länk står ditt namn också i mejlet, markerat som inte verifierat. Vår server lägger in det där och sparar det inte.",
    allowRelay: "Använd vårt relä vid behov",
    allowRelayHint: (sized: boolean) =>
      `Vissa nätverk stoppar direkta anslutningar. Om du bockar i det här skickas allt via vårt relä i Stockholm när det händer, fortfarande krypterat. Reläet ser båda IP-adresserna${sized ? " och ungefär storleken" : ""}, men kan inte öppna det. Om du låter rutan vara tom frågar sidan dig när en länk inte kan ansluta direkt och vårt relä är tillgängligt. Då kan du tillåta reläet för just den länken. Om du bockar i rutan medan länkar väntar på ditt svar tillåts reläet för alla de länkarna. Reläet ser i båda fallen varje IP-adress, eftersom varje webbläsare får veta sin offentliga adress från reläet.`,
    ask: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta direkt. Den väntar på ditt svar: vill du tillåta vårt relä?`,
    allowRelayFor: (name: string) => `Tillåt vårt relä för ${name}`,
    askTitle: "En länk väntar på dig",
    askBody: "Den kunde inte ansluta direkt. Öppna Fidant för att tillåta vårt relä.",
    fromError: {
      unsafe:
        "Ditt namn innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Ta bort dem och försök igen.",
      tooLong:
        "Ditt namn och ett av filnamnen är för långa tillsammans. Korta ditt namn eller byt namn på den filen.",
    },
    chooseFile: "Välj en fil",
    orDrop: "eller släpp här",
    fileError: {
      unsafe:
        "Filnamnet innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Byt namn på filen och försök igen.",
      tooLong: "Filnamnet är för långt för att kunna skickas. Byt namn på filen och försök igen.",
      tooBig: "Filen är för stor för att kunna skickas. Fidant skickar filer upp till 4 PiB.",
      groupTooBig:
        "En gruppförfrågan tar emot upp till 32 MiB filer. Be den som frågade om en förfrågningslänk för en person om du vill skicka mer.",
      tooMany:
        "En sändning rymmer upp till 10 saker, filer och hemligheter tillsammans. Välj färre filer, eller ta bort några.",
      local: "Filen från CLI:t kom inte fram. Kör CLI:t igen, eller välj filen här.",
      localBlocked:
        "Sidan kunde inte nå CLI:t på den här datorn. Din webbläsare kan ha blockerat den: om den frågade om webbplatsen får komma åt andra appar och tjänster på den här enheten och du valde Blockera, hjälper det inte att köra CLI:t igen förrän du tillåter det. I Chrome klickar du på ikonen till vänster om adressen och ställer in Åtkomst till lokalt nätverk på Tillåt. Firefox frågar igen nästa gång, om du inte bad den komma ihåg ditt val; ta då bort det valet från ikonen till vänster om adressen. Stoppa CLI:t och kör det sedan igen, eller välj filen här.",
      localLost:
        "CLI:t avslutades, så filen det lämnade över kan inte skickas längre. Kör CLI:t igen, eller välj filen här.",
      localLostLinks:
        "CLI:t avslutades, så filen det lämnade över kan inte skickas längre, och länkar som inte har fått den fungerar inte längre. Kör CLI:t igen, eller ta bort alla mottagare och välj filen här.",
      pickedLost:
        "Sidan kan inte läsa en fil du valde, så den finns inte längre i listan. Den kan ha ändrats, flyttats eller raderats. Välj den igen.",
      pickedLostLinks:
        "Sidan kan inte läsa en fil du valde, så länkar som inte har fått den fungerar inte längre. Den kan ha ändrats, flyttats eller raderats. Ta bort alla mottagare och välj sedan på nytt vad du vill skicka.",
      pickedLostField:
        "Sidan kan inte läsa filen du valde. Den kan ha ändrats, flyttats eller raderats. Välj den igen.",
      pickedLostSubmitted:
        "Sidan kan inte läsa filen du valde, så inskickningen stoppades. Filen kan ha ändrats, flyttats eller raderats. Välj den igen och skicka in på nytt.",
      localSafari:
        "Safari kan inte ta emot en fil från CLI:t. Stoppa CLI:t och välj sedan filen här, eller kör fidant send <fil> för att skicka filen från terminalen.",
      localNewTab:
        "Sidan behåller det du redan har lagt till, så öppna CLI:ts adress i en ny flik för att skicka den filen.",
    },
    noneAdded: "Ingen av filerna du just valde lades till.",
    fileChosen: (name: string, size: string) => `Vald fil: ${name}, ${size}`,
    filesChosen: (count: number, size: string) => `${count} filer valda, ${size}`,
    removeSecret: "Ta bort hemligheten",
    fromCommand:
      "Hämtar filen från CLI:t… Din webbläsare kan först fråga om webbplatsen får komma åt andra appar och tjänster på den här enheten. Välj Tillåt, annars kan filen inte komma fram.",
    handed: {
      title: "Ta emot den här filen från CLI:t?",
      body: "Ett program på den här datorn lämnade över den. Ta bara emot den om du nyss körde fidant browser för den. Sidan kan inte avgöra om det programmet är CLI:t.",
      take: "Ta emot filen",
      other: "Välj en annan fil",
    },
    preparing: "Förbereder…",
    readFailed: "Det gick inte att läsa en fil du valde. Välj den igen.",
    lostLink: "Det du valde kan inte skickas längre, så den här länken fungerar inte längre.",
    hashPending: "Inte klar än",
    locked: "Ta bort alla mottagare för att ändra ditt namn eller det du skickar.",
    lockedDone:
      "Om du vill ändra ditt namn eller det du skickar väljer du Skicka ny fil eller hemlighet i den gröna raden längst ner.",
    newSend: "Skicka ny fil eller hemlighet",
    cleared: "Redo för en ny fil eller hemlighet. De gamla länkarna är borta från sidan.",
    recipientLabel: "Vem ska få det?",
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
      "Vår server ser den här länkens nyckel en gång, för att skriva mejlet. Den sparar eller loggar inte nyckeln, men vår mejltjänst och den som läser mejlet på vägen kan också se nyckeln. Länken, med nyckeln, ligger kvar i mottagarens inkorg: den som kan läsa den inkorgen kan ta emot det du skickar. Vår server skulle också kunna ställa sig mellan er för den här länken. Välj Kontrollnummer och jämför numret med mottagaren, så ser du om servern gör det. Om du skickar länken själv slipper du allt detta.",
    check: {
      hint: "Med kontrollnummer jämför ni sex siffror i telefon eller på plats innan något skickas, så att du vet att ingen är emellan.",
      ask: (name: string, channel?: string, posted = false) =>
        `Be ${channel ? (posted ? `den som öppnade länken i ${channel}` : "den som länken är till för") : name} läsa upp numret på sin skärm. Stämmer det?`,
      tip: "Gör det i ett samtal eller öga mot öga, så att du vet vem du pratar med.",
      matches: "Det stämmer",
      differs: "Det skiljer sig",
      matchesFor: (name: string) => `Det stämmer för ${name}`,
      differsFor: (name: string) => `Det skiljer sig för ${name}`,
      titleFor: (name: string) => `Kontrollnummer för ${name}`,
      later: "Inte nu",
      compare: "Jämför nummer",
      compareFor: (name: string) => `Jämför nummer för ${name}`,
      waiting: "Väntar på att de också bekräftar",
      differed: (sent: boolean) =>
        `${sent ? "Om det inte kom fram, be" : "Länken fungerar fortfarande. Be"} dem trycka på Försök igen eller öppna länken igen, och jämför sedan det nya numret.`,
      mismatched:
        "Kontrollnumret markerades som felaktigt. En siffra kan ha hörts fel, eller så kan någon ha varit emellan.",
      cut: "En tidigare anslutning bröts innan kontrollnumret hade bekräftats.",
      mismatchedBefore:
        "Numret markerades som felaktigt förut. Någon kan vara emellan, så jämför varje siffra.",
      expired:
        "Kontrollnumret bekräftades inte inom 5 minuter. Länken fungerar fortfarande om du vill försöka igen.",
      limit: (times: number, channel: string | undefined, warned: boolean) =>
        `Kontrollen misslyckades ${times} gånger, så länken fungerar inte längre. ${warned ? "" : "Någon kan försöka ta sig in mellan er. "}${channel ? `Skapa en ny länk till ${channel}.` : "Lägg till mottagaren under ett annat namn för en ny länk."}`,
    },
    fileFirst: "Lägg till en fil eller en hemlighet först.",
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
      waiting: (name: string, again = false) =>
        `Väntar på att länken till ${name} ska öppnas${again ? " igen" : ""}`,
      connecting: (name: string) => `Ansluter via länken till ${name}…`,
      offered: (name: string) => `Länken till ${name} har öppnats`,
      declined: (name: string) =>
        `Länken till ${name} öppnades, men mottagaren tackade nej. Länken fungerar fortfarande.`,
      receiving: (name: string) => `Skickar via länken till ${name}`,
      delivered: (name: string) => `Levererat via länken till ${name}`,
      interrupted: (name: string) =>
        `Överföringen via länken till ${name} avbröts. Länken kan öppnas igen för att försöka på nytt.`,
      interruptedMaybe: (atEnd: boolean, name: string) =>
        `Överföringen via länken till ${name} avbröts${atEnd ? " i slutet" : ""}. Om det inte kom fram kan länken öppnas igen.`,
      failed: (name: string) =>
        `Det du skickade kom inte fram oskadat via länken till ${name}. Länken kan öppnas igen för att försöka på nytt.`,
      unconfirmed: (name: string, channel?: string, posted = false) =>
        `Det du skickade kan ha kommit fram, så fråga ${channel ? (posted ? `i ${channel}` : "den som länken är till för") : name} innan du skickar igen.`,
      earlier: (name: string, channel?: string, posted = false) =>
        `Ett tidigare försök kan ha kommit fram, så fråga ${channel ? (posted ? `i ${channel}` : "den som länken är till för") : name} innan du skickar igen.`,
      senderOutdated: (name: string, channel?: string) =>
        `Länken till ${name} öppnades i en nyare version av Fidant. Ladda om sidan och ${channel ? "skapa länken igen" : `lägg till ${name} igen`} för att skicka via en ny länk. När du laddar om försvinner alla länkar på sidan.`,
      recipientOutdated: (name: string, channel?: string, posted = false) =>
        `Länken till ${name} öppnades i en äldre version av Fidant. Det är inget fel på det du skickar. Be ${channel ? `den som öppnade länken${posted ? ` i ${channel}` : ""}` : "mottagaren"} att ladda om den sidan.`,
    },
    straight: {
      status: "Levererat direkt till deras enhet",
      through: (name: string) => `, via länken till ${name}`,
    },
    noConnect: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta till din enhet. Länken fungerar fortfarande om de försöker igen.`,
    badLink: (name: string) =>
      `Länken till ${name} öppnades, men en del av den verkar vara fel. Länken fungerar fortfarande, så skicka hela länken igen.`,
    noRelay: (name: string) =>
      `Länken till ${name} öppnades men kunde inte ansluta direkt, och vårt relä är inte tillgängligt just nu. Länken fungerar fortfarande om de försöker igen.`,
    mail: {
      sending: (to: string) => `Mejlar ${to}`,
      sent: (to: string) => `Mejl skickat till ${to}`,
      failed: (to: string) =>
        `Mejlet till ${to} skickades inte. Ta bort mottagaren och lägg till den igen för att försöka på nytt, eller lägg till den utan mejladress och dela länken själv.`,
      limit: (to: string) =>
        `Mejlet till ${to} skickades inte: för många mejl just nu. Kopiera länken nedan och dela den själv. Det är en ny länk, eftersom vår server hade sett den första länkens hemlighet.`,
      verifying: (to: string) => `Kod mejlad till ${to}`,
      verified: (to: string) => `Kod angiven: ${to}`,
      lost: (to: string) =>
        `Länken som mejlades till ${to} slutade fungera när anslutningen till vår server bröts. Ta bort mottagaren och lägg till den igen för att skicka den på nytt.`,
    },
    progressFor: (name: string) => `Förlopp för ${name}`,
    copy: "Kopiera länk",
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    shareTip:
      "Skicka varje länk i ett privat meddelande, inte i en grupp. Den som har en länk kan öppna den tills den har använts.",
    comeBack:
      "Kom tillbaka hit när du har delat länken. Den kan pausas medan du använder en annan app.",
    copyNote: {
      copied: "Kopierad",
      failed: "Det gick inte att kopiera. Markera länken nedan och kopiera den själv.",
    },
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
      title: (channel: string) => `Skicka säkert i ${channel}`,
      heading: (channel: string) => `Posta den i ${channel}`,
      lede: (channel: string) =>
        `Varje länk går till ${channel}, och bara den första som öppnar den får det du skickar. Skapa en länk för varje person som ska få det.`,
      create: (channel: string) => `Skapa en länk till ${channel}`,
      closed:
        "Slack tar inte emot fler inlägg från det här kommandot, så ge varje mottagare ett namn och skicka dem deras länk.",
      unposted: "Inte postad än",
      waiting: (channel: string, again = false) =>
        `Väntar på att någon i ${channel} öppnar den${again ? " igen" : ""}`,
      opened: (channel: string) => `Öppnad i ${channel}`,
      posted: (channel: string, time: string) => `Postad i ${channel} kl. ${time}`,
      lead: "delade något via Fidant:",
    },
  },
  receive: {
    connecting: "Ansluter till avsändaren…",
    ownNetwork: {
      title: "Du är inte ansluten till internet",
      connecting: "Du är inte ansluten till internet. Anslut för att fortsätta.",
      back: { title: "Du är online igen", body: "Tryck på Försök igen för att fortsätta." },
    },
    askingRelay:
      "Det gick inte att ansluta direkt. Väntar på att avsändaren tillåter vårt relä. Avsändaren måste ha Fidant öppet och svara där.",
    askingLong: "Det här tar tid. Kontakta avsändaren och be om ett svar i Fidant.",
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
    from: (name: string) => `Från ${name}`,
    notVerified: "inte verifierat",
    memoryWarning:
      "Den här webbläsaren håller allt du tar emot i minnet tills du sparar det, vilket kan göra fliken långsam eller få den att krascha. Chrome eller Edge på en dator sparar direkt till disk.",
    download: "Ladda ner",
    notSaved: (files: number) =>
      files > 1
        ? `${files} filer är inte sparade än. Ladda ner dem innan du stänger fliken.`
        : "En fil är inte sparad än. Ladda ner den innan du stänger fliken.",
    noneLeft: "Inget kvar att ladda ner.",
    downloaded: "Nedladdad",
    held: "Visas när du har kontrollerat vem som skickade det.",
    bundle: {
      title: "Avsändaren har svarat på din förfrågan",
      receive: "Ta emot",
      folderNext:
        "Det här svaret är stort. När du trycker på Ta emot frågar webbläsaren efter en mapp att spara filerna i.",
      verified:
        "Vi har kontrollerat det: det här är exakt det som skickades, och det svarar på din förfrågan.",
      answersTitle: "Här är svaren",
      answersNotSaved:
        "Textsvar sparas inte någonstans. Kopiera dem innan du stänger fliken eller börjar om.",
    },
    sent: {
      title: "Du har fått något",
      what: "En eller flera filer eller hemligheter",
      save: (name: string) => `Spara ${name}`,
      saveBody: "Välj var filen ska sparas. Den kommer när du har gjort det.",
      chooseFolder: "Välj en mapp",
      folderBody: "Välj en mapp att spara filerna i. De kommer när du har gjort det.",
      savedInFolder: "Sparad i mappen du valde",
      savedInFolderAs: "Sparad i mappen du valde, som",
      verified: "Vi har kontrollerat det: det här är exakt det som skickades.",
      stop: "Avbryt",
      declinedTitle: "Du tackade nej",
      showAgain: "Visa det igen",
      problems: {
        lost: {
          title: senderLost,
          body: `Ingenting togs emot. ${goBackFirst}`,
          offline: `Ingenting togs emot. ${connectFirst}`,
        },
        invalid: {
          title: "Något gick fel med överföringen",
          body: "Avsändaren skickade data som vi inte kunde läsa, så ingenting togs emot.",
          detail:
            "En del av överföringen från avsändaren gick inte att dekryptera eller följde inte överföringsformatet.",
        },
      },
    },
    decline: "Tacka nej",
    offerCaption: (from: string) =>
      `Skickas från ${from ? `enheten hos ${from}` : "avsändarens enhet"} till din. Krypterat, och sparas aldrig på vägen.`,
    receivingTitle: "Laddar ner…",
    progressLabel: "Förlopp för nedladdningen",
    stillTrying: "Inget nytt på ett tag. Vi försöker fortfarande.",
    receivingCaption: (keepOpen: string) =>
      `Tar emot från avsändaren. ${keepOpen} tills det är klart.`,
    doneTitle: "Nedladdningen är klar",
    unsavedTitle: "Mottaget men inte sparat än",
    verified: "Vi har kontrollerat den: det här är exakt den fil som skickades.",
    autoDownload: "Webbläsaren bör spara den nu. Syns den inte?",
    onceNotice: "Länken fungerar en gång, och bara medan avsändaren är ansluten.",
    offerTip:
      "Väntar du dig inte det här? Fråga avsändaren på ett annat sätt, till exempel i ett samtal, innan du trycker på Ta emot.",
    openTip:
      "Öppna bara filer från personer du litar på. Fidant söker inte igenom dem efter virus.",
    savedWhereChosen: "Den är sparad där du valde.",
    savedWhereChosenAs: "Sparad där du valde, som",
    untold:
      "Det här kom fram, men anslutningen bröts innan vi hann meddela avsändaren. På deras sida kan det stå att överföringen avbröts, så berätta för dem att det kom fram. Du behöver inte försöka igen.",
    saveFile: "Spara filen",
    straight: "Det kom direkt från avsändarens enhet",
    doneCaption: "Skickat från avsändarens enhet till din. Krypterat hela vägen.",
    declinedBody:
      "Du kan stänga fliken. Om du ändrar dig fungerar länken fortfarande medan avsändaren är ansluten.",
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
      save: "Välj var du vill spara",
      checked: "Kontrollerat och oförändrat",
      unsaved: (files: number) =>
        files > 1 ? "Tryck på Ladda ner för varje fil" : "Tryck på Ladda ner för att spara filen",
      stopped: "Inte mottaget",
      link: "Länken går inte att använda",
    },
    notify: {
      checkTitle: "Kontrollnumret är klart",
      checkBody: "Läs upp det för avsändaren.",
      offerTitle: "Redo när du är",
      sentBody: "Något väntar på dig.",
      saveTitle: "Välj var du vill spara",
      saveBody: "Nedladdningen börjar när du har valt.",
      unsavedBody: (files: number) =>
        `Öppna fliken för att ladda ner ${files > 1 ? "filerna" : "filen"}.`,
      doneBody: (secrets: number) =>
        secrets > 1
          ? "Öppna fliken för att se dem."
          : secrets === 1
            ? "Öppna fliken för att se den."
            : "Vi har kontrollerat det: det här är exakt det som skickades.",
      stoppedBody: "Öppna fliken för att se varför.",
    },
    whatHappened: "Vad som hände",
    encryptionLabel: "Kryptering",
    encryption:
      "AES-256-GCM, hela vägen från avsändaren till dig. Nyckeln finns i din länk och lämnar aldrig den här webbläsaren.",
    encryptionEmailed:
      "AES-256-GCM. Fidant mejlade den här länken, så vår server hade nyckeln en gång.",
    sha256Checked: "SHA-256, kontrollerad",
    requestProblems: {
      lostReceiving: {
        title: senderLost,
        body: `Försök igen. Nedladdningen kan fortsätta där den avbröts. ${goBackFirst}`,
        offline: `${connectFirst} Nedladdningen kan fortsätta där den avbröts.`,
      },
    },
    problems: {
      badLink: {
        title: "Länken fungerar inte",
        body: "En del av den kanske saknas eller är fel. Kopiera hela länken igen, eller be avsändaren att skicka den igen.",
      },
      unknown: {
        title: "Länken är inte aktiv",
        body: `Antingen gäller den inte längre, eller så är avsändaren inte ansluten just nu. ${goBack}`,
      },
      unbound: {
        title: "Länken fungerar inte längre",
        body: "Be avsändaren att skicka den igen.",
      },
      used: {
        title: "Länken har redan använts",
        body: "Varje länk fungerar en gång. Om du fortfarande behöver det som skickades kan du be avsändaren om en ny länk.",
      },
      busy: {
        title: "Länken är upptagen",
        body: "Varje länk kan bara vara öppen på ett ställe i taget och tillåter bara några få anslutningsförsök på kort tid. Stäng andra flikar med länken, vänta en halv minut och ladda om den här sidan.",
      },
      offline: {
        title: senderGone,
        body: goBack,
        offline: connectFirst,
      },
      offlineReceiving: {
        title: senderGone,
        body: `Nedladdningen kan vara ofullständig. ${goBack}`,
        offline: `${connectFirst} ${continues}`,
      },
      lost: {
        title: senderLost,
        body: `Ingenting sparades. ${goBackFirst}`,
        offline: `Ingenting sparades. ${connectFirst}`,
      },
      differed: {
        title: "Numren stämde inte",
        body: "Så ingenting togs emot. Någon kan ha varit emellan. Försök igen för att få ett nytt nummer.",
      },
      unconfirmed: unconfirmed(),
      unconfirmedReceiving: unconfirmed(" Nedladdningen fortsätter där den avbröts om det går."),
      noNumber: {
        title: "Kontrollnumret saknas",
        body: "Länken hade ett tidigare, så ingenting togs emot. Någon kan vara emellan. Försök igen, eller be avsändaren om en ny länk.",
      },
      lostReceiving: {
        title: senderLost,
        body: `Försök igen. ${continues} ${goBackFirst}`,
        offline: `${connectFirst} ${continues}`,
      },
      senderBusy: {
        title: "Länken är upptagen",
        body: "Avsändaren har kanske inte märkt att anslutningen bröts, eller så är länken öppen i en annan flik. Stäng andra flikar med länken, vänta en stund och försök igen. Nedladdningen fortsätter där den avbröts om det går.",
      },
      checksum: {
        title: "Det som skickades kom inte fram oskadat",
        body: "Det ändrades eller skadades på vägen, så det sparades inte. Försök igen, och säg till avsändaren om det fortsätter att hända.",
        detail: "SHA-256-kontrollsumman för det som kom fram stämde inte med avsändarens.",
      },
      invalid: {
        title: "Något gick fel med överföringen",
        body: "Avsändaren skickade data som vi inte kunde läsa, så ingenting sparades.",
        detail:
          "En del av överföringen från avsändaren gick inte att dekryptera eller följde inte överföringsformatet.",
      },
      save: {
        title: "Det gick inte att spara på disken",
        body: "Kontrollera att det finns tillräckligt med utrymme på disken.",
      },
      stopped: {
        title: "Du avbröt nedladdningen",
        body: "Inget sparades. Avsändaren kanske inte ser det, så berätta det för dem.",
      },
      connect: {
        title: "Det gick inte att ansluta till avsändarens enhet",
        body: `Era två enheter kunde inte nå varandra. ${goBackFirst}`,
        offline: connectFirst,
      },
      browser: {
        title: "Den här webbläsaren kan inte ansluta till avsändaren",
        body: "WebRTC kan vara avstängt, eller så är webbläsaren för gammal. Prova en annan webbläsare.",
      },
      noRelay: {
        title: "Det gick inte att ansluta direkt till avsändaren",
        body: "Era nätverk kunde troligen inte ansluta direkt till varandra, och vårt relä användes inte: avsändaren har inte tillåtit det, eller så är det inte tillgängligt just nu. Försök igen, eller prova ett annat nätverk, till exempel mobildata i din telefon.",
        offline: connectFirst,
      },
      server: {
        title: "Det gick inte att nå servern",
        body: "Det kan bero på vår server eller din internetanslutning. Vänta en stund och försök igen.",
        offline: connectFirst,
      },
      outdated: {
        title: "Den här sidan är inaktuell",
        body: "Ladda om sidan för att ta emot det som skickades.",
      },
      requestOutdated: {
        title: "Den här sidan är inaktuell",
        body: "När du laddar om sidan avslutas den här förfrågan och alla andra på sidan, och det de har tagit emot försvinner från den. Spara först det du vill behålla. Ladda sedan om sidan, gör en ny förfrågningslänk och skicka den i stället. Den gamla länken slutar att fungera.",
      },
      senderOutdated: {
        title: "Avsändarens Fidant är inaktuell",
        body: "Det är inget fel på det som skickas. Be avsändaren att ladda om sin Fidant-sida, eller uppgradera CLI:t (brew upgrade fidant-labs/tap/fidant, eller git pull i en utcheckning), och skicka en ny länk till dig.",
      },
      taken: {
        title: "En annan avsändare anslöt till förfrågan",
        body: "Det var inte avsändaren som du tog emot en fil eller text från, eller vars kontrollnummer du svarade på, så sidan släppte inte in den. Om avsändaren är ett jobb som har körts igen kan du vänta på en ny avsändare. Annars kan du ladda om sidan för att göra en ny förfrågan. Den gamla förfrågningslänken slutar då att fungera.",
      },
      senderLeft: {
        title: senderGone,
        body: "Det som skickades kanske inte sparades. Tryck på Vänta på en ny avsändare och be sedan avsändaren gå tillbaka till Fidant, eller skicka det igen med samma förfrågningslänk.",
      },
      requestSenderOutdated: {
        title: "Avsändarens Fidant är inaktuell",
        body: "Be avsändaren att ladda om sin Fidant-sida, eller uppgradera CLI:t (brew upgrade fidant-labs/tap/fidant, eller git pull i en utcheckning). Tryck sedan på Vänta på en ny avsändare, så kan avsändaren skicka det igen med samma förfrågningslänk.",
      },
      oldServer: {
        title: "Servern kan inte hålla förfrågningar än",
        body: "Servern som kopplar ihop dig med avsändaren kan inte vänta på en avsändare än. Ladda om sidan senare för att försöka igen. Då görs en ny förfrågningslänk och den här slutar att fungera.",
      },
      mismatch: {
        title: "Avsändarens svar passar inte förfrågan",
        body: "Förfrågan ber om något annat, så sidan avvisade svaret och inget sparades. Försök igen för att vänta på avsändaren.",
      },
      badSender: {
        title: "Avsändarens anslutning fungerade inte",
        body: "Avsändaren skickade ingen nyckel som sidan kunde använda, så sidan släppte inte in den och inget togs emot. Försök igen för att vänta på avsändaren, och säg till om det fortsätter att hända.",
      },
    },
  },
  /** Sidan Be om en fil, som gör en förfrågningslänk och väntar på en avsändare (beslut 0063). */
  request: {
    title: "Be om en fil",
    lede: "Gör en länk som ber någon om filer eller texter. Det de skickar går direkt från deras enhet till den här fliken, krypterat hela vägen och utan att sparas på vägen. Ett skript kan skicka in med fidant submit.",
    linksHeading: "Dina förfrågningslänkar",
    linkFor: (name: string) => `Förfrågningslänk för ${name}`,
    copy: "Kopiera länk",
    copyNote: {
      copied: "Kopierad",
      failed: "Det gick inte att kopiera. Markera länken ovanför och kopiera den själv.",
    },
    making: "Gör länken…",
    keepOpen: `Håll fliken öppen tills det har kommit fram. ${requestEnds}`,
    fingerprint: {
      label: "Nyckelns fingeravtryck (valfritt)",
      help: "Om avsändaren ger dig fingeravtrycket för sin nyckel, klistra in det här för att kontrollera att avsändaren som sidan ansluter till är just den. Klistra in det innan avsändaren svarar: utan det tar sidan emot ett svar med upp till 32 MiB filer direkt.",
      results: {
        "no-sender": "Ingen avsändare än. Fingeravtrycket kontrolleras när en avsändare ansluter.",
        incomplete:
          "Det är bara en del av fingeravtrycket. Sidan tar inte emot något förrän hela finns här.",
        match:
          "Det stämmer: sidan är ansluten till avsändaren som det här fingeravtrycket hör till.",
        "no-match":
          "Det stämmer inte med avsändaren som sidan är ansluten till. Sidan tar inte emot något förrän du rättar eller tömmer fältet.",
      },
    },
    number: {
      ask: (name: string) =>
        `Be ${name} läsa upp kontrollnumret som deras sida eller fidant submit visar. Stämmer det?`,
      unanswered: "Jämför kontrollnumret med avsändaren innan du tar emot det de skickar.",
      matched: "Du sa att kontrollnumret stämmer.",
      differed: "Det de skickar hålls kvar. Avböj det, eller vänta på en ny avsändare.",
    },
    used: "Förfrågningslänken har använts. Gör en ny länk för att be om något mer.",
    askAgain: "Be om en fil till",
    bar: {
      count: (done: number, total: number) => `${done}\u00a0av\u00a0${total} länkar klara`,
      done: "Alla länkar klara",
      held: "Svaret hålls kvar",
      show: "Visa",
      showFor: (name: string) => `Visa ${name}`,
    },
    /** A one-person card's hidden status line, for screen readers, by the sender's typed name. */
    reply: {
      offer: (name: string) => `Ett svar från ${name} väntar.`,
      receiving: (name: string) => `Tar emot svaret från ${name}…`,
      done: (name: string) => `Svaret från ${name} har kommit fram.`,
    },
    /** A group request's collecting (decision 0108). */
    group: {
      keepOpen: `Håll fliken öppen medan du samlar in. ${requestEnds} Svaren finns bara i den här fliken.`,
      heading: "Svar",
      count: (n: number, max: number) => `${n} av högst ${max} svar`,
      latest: (name: string) => `Nytt svar från ${name}.`,
      stop: "Sluta samla in",
      confirm: "Sluta samla in? Länken slutar fungera, och det går inte att ångra.",
      stopYes: "Sluta samla in",
      keep: "Fortsätt samla in",
      stopped:
        "Du har slutat samla in, så länken fungerar inte längre. Svaren finns kvar på sidan tills du tar bort länken, stänger fliken eller gör en ny förfrågan.",
      full: (max: number) =>
        `Förfrågan har fått ${max} svar, det högsta den tar emot, så länken fungerar inte längre. Svaren finns kvar på sidan tills du tar bort länken, stänger fliken eller gör en ny förfrågan.`,
      fullTab: (size: string) =>
        `Grupplänkarna på sidan har fått så många filer som ryms i de ${size} av flikens minne som de delar på, så länken fungerar inte längre. Svaren finns kvar på sidan tills du tar bort länken, stänger fliken eller gör en ny förfrågan.`,
      tells:
        "Fram till dess talar sidan också om för sena avsändare att länken har stängts, när den kan nå dem.",
      noRoom:
        "Grupplänkarna på sidan har inte plats för fler avsändare i flikens minne just nu. Länken tar emot nästa av sig själv när det blir plats: när ett pågående svar är klart, en länk slutar samla in eller du tar bort en länk.",
      again: "Gör en ny förfrågan",
    },
    form: {
      fromHint: "Visas för den som öppnar din förfrågningslänk, markerat som inte verifierat.",
      fromTooLong:
        "Ditt namn och formuläret är för långa tillsammans. Korta ditt namn, en etikett eller ett alternativ.",
      heading: "Vad du ber om",
      fromTemplate:
        "Formuläret kommer från en mallänk. Kontrollera fälten här och vem som skickar in i steg 2 innan du skapar en länk.",
      badTemplate: "Mallänken går inte att läsa, så formuläret börjar tomt.",
      copyTemplate: "Kopiera mallänk",
      templateFormat: "Bygger du formuläret åt någon annan? Mallänkens format finns på",
      templateNote: {
        copied: "Kopierad",
        failed: "Det gick inte att kopiera. Markera mallänken nedanför och kopiera den själv.",
      },
      createHeading: "Skapa länkarna",
      addLink: "Lägg till länk",
      name: "Namn",
      nameHint: "Bara du ser det, på den här sidan.",
      defaultName: (group: boolean, n: number) => `${group ? "Grupp" : "Person"} ${n}`,
      add: {
        file: "Lägg till ett filfält",
        text: "Lägg till ett textfält",
        choice: "Lägg till ett valfält",
      },
      kinds: { file: "Fil", text: "Text", choice: "Val" },
      label: "Etikett",
      placeholder: {
        file: "Till exempel Påskrivet avtal",
        text: "Till exempel API-nyckel",
        choice: "Till exempel T-shirtstorlek",
      },
      labelError: {
        missing: "Ge fältet en etikett.",
        unsafe:
          "Etiketten innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Ta bort dem.",
      },
      remove: (n: number) => `Ta bort, fält ${n}`,
      moveUp: (n: number) => `Flytta upp, fält ${n}`,
      moveDown: (n: number) => `Flytta ner, fält ${n}`,
      several: "Låt dem välja flera",
      options: "Alternativ",
      option: (n: number) => `Alternativ ${n}`,
      addOption: "Lägg till alternativ",
      removeOption: (n: number) => `Ta bort alternativ ${n}`,
      moveOptionUp: (n: number) => `Flytta upp alternativ ${n}`,
      moveOptionDown: (n: number) => `Flytta ner alternativ ${n}`,
      optionError: {
        unsafe:
          "Alternativet innehåller tecken som inte kan skickas, eller tre eller fler mellanslag i rad. Ta bort dem.",
        same: "Ett annat alternativ i fältet säger samma sak.",
      },
      optionsFull: "Ett valfält kan ha högst 50 alternativ.",
      full: "En förfrågan kan be om högst 10 fält.",
      needField: "Lägg till ett fält för att skapa länken.",
      needLabel: "Ge fältet en etikett för att skapa länken.",
      noOptions: "Lägg till ett alternativ i varje valfält för att skapa länken.",
      needOption: "Fyll i eller ta bort de tomma alternativen för att skapa länken.",
      badOption:
        "Ett alternativ innehåller tecken som inte kan skickas. Ändra det för att skapa länken.",
      sameOption: "Två alternativ i ett fält är likadana. Ändra ett av dem för att skapa länken.",
      tooBig:
        "Formuläret är för långt för att skickas. Korta eller ta bort några alternativ för att skapa länken.",
      /** Who submits (decision 0108). */
      who: "Vem som skickar in",
      whoOne: "En person",
      whoGroup: "En grupp",
      numberHint:
        "Med kontrollnummer jämför ni sex siffror i telefon eller på plats innan du tar emot det avsändaren skickar, så att du vet vem det kom från.",
      groupNote:
        "Alla som har länken kan skicka in, så ofta de vill, och namnen de anger kontrolleras inte. En gruppförfrågan har inget nyckelfingeravtryck att kontrollera. Den tar emot upp till 32 MiB filer per svar och håller dem bara i den här fliken: inget hamnar på din disk förrän du trycker på Ladda ner, och tar du bort länken försvinner de.",
      max: "Sluta efter",
      maxUnit: "svar",
      maxHint:
        "Länken stängs av sig själv vid det antalet. Det räknar svar, inte personer: den som skickar in två gånger använder två, så lämna plats för några extra.",
      maxError: (max: number) => `Ange ett heltal från 1 till ${max}.`,
      linksFull: (max: number) =>
        `Du kan ha upp till ${max} länkar som väntar samtidigt. Vår server håller högst ${max} väntande länkar från en nätverksadress, och alla på den adressen delar på dem, till exempel dina andra flikar eller andra i ditt nätverk.`,
      tabFull: (size: string) =>
        `Grupplänkarna på sidan delar på ${size} av flikens minne, och deras filer fyller det. Ta bort en länk vars filer du har sparat för att lägga till en grupplänk. Du kan fortfarande lägga till en länk för en person.`,
    },
  },
  /** Sidan som en förfrågningslänk öppnar, /s/<länk-ID> (beslut 0105 och 0137). */
  submit: {
    title: "Skicka in till en förfrågan",
    lede: "Någon har bett dig om det här med en förfrågningslänk. Det du skickar in går krypterat från den här webbläsaren direkt till deras öppna sida och sparas aldrig på vägen.",
    script: "Från ett skript eller ett CI-jobb använder du",
    fromHint: "Visas för den som bad om det.",
    from: (name: string) => `Förfrågan från ${name}`,
    formReady: "Formuläret är klart.",
    outdated: "Förfrågan behöver en nyare version av sidan. Ladda om sidan för att fylla i den.",
    tooBig:
      "Tillsammans är det här för stort för att kunna skickas. Fidant skickar upp till 4 PiB.",
    pickSeveral: "Välj ett eller flera.",
    formChanged:
      "Förfrågan ändrades medan sidan visade den, så inget skickades. Ladda om sidan för att se den nya förfrågan.",
    formChangedUnconfirmed:
      "Förfrågan ändrades medan sidan visade den. Ladda om sidan för att se den nya förfrågan.",
    groupNote:
      "Den här förfrågan är öppen för alla som har länken. Den som frågade ser ditt namn märkt som inte verifierat. Den tar emot upp till 32 MiB filer, eller mindre om den som frågade har satt en lägre gräns. Flera kan skicka in samtidigt. Om många gör det går ditt svar fram när någon av dem är klar.",
    submit: "Skicka in",
    statusHeading: "Det du skickar in",
    statusLede: "Det går iväg så fort deras sida är ansluten.",
    locked: "Ta bort det nedan för att ändra vad du skickar in.",
    remove: "Ta bort det du skickar in",
    waitingHint:
      "Deras sida måste vara öppen. Den här sidan kan inte se om den är stängd, upptagen eller borta för gott. Håll sidan öppen, eller fråga den som skickade länken.",
    lostServer:
      "Anslutningen till servern bröts. Försöker ansluta igen… Det som redan är på väg kan komma fram. Håll sidan öppen.",
    fingerprint: "Din nyckels fingeravtryck:",
    fingerprintHint: "Ge dem det om de vill kontrollera att det är du.",
    number: "Kontrollnummer:",
    numberHint: "De ska se samma nummer på sin skärm.",
    steps: { opened: "Ansluten", receiving: "Skickar" },
    progress: "Hur mycket av det du skickar in som har gått iväg",
    status: {
      waiting: "Väntar på sidan hos den som bad om det…",
      connecting: "Ansluter till sidan hos den som bad om det…",
      offered: "Ansluten. Väntar på att deras sida ska ta emot det…",
      receiving: "Skickar till sidan hos den som bad om det",
      delivered: "Levererat till sidan hos den som bad om det",
      declined: "Den som bad om det avböjde.",
      interrupted: "Överföringen avbröts. Den görs om när deras sida ansluter igen.",
      unconfirmed: "Det kan ha kommit fram, så fråga den som bad om det innan du skickar igen.",
      earlier:
        "Ett tidigare försök kan ha kommit fram, så fråga den som bad om det innan du skickar igen.",
      failed: "Det kom inte fram oskadat.",
      unsendable:
        "Hemligheten skickades inte, eftersom dess längd skulle ha synts på den här anslutningen.",
      requesterOutdated:
        "Sidan hos den som bad om det kör en äldre version av Fidant, så inget skickades. Be dem ladda om den och skicka en ny förfrågningslänk.",
      tooSlow:
        "Mottagarsidan avbröt innan allt hade kommit fram, troligen för att det tog för lång tid.",
      tooSlowOrBig:
        "Mottagarsidan avbröt innan allt hade kommit fram: det tog för lång tid, eller så är filerna större än vad mottagaren tar emot.",
      nothingDelivered: "Inget levererades.",
      closed: "Länken har stängts. Den som bad om det tar inte emot fler svar på den.",
      closedUnconfirmed: "Det finns ingen bekräftelse på att ditt kom fram.",
      closedNext: "Be om en ny länk om du fortfarande behöver skicka in.",
      next: {
        declined: "Om de väntar på svar på länken igen erbjuds det på nytt.",
        failed: "Det skickas igen när deras sida ansluter igen.",
        unsendable: "Den skickas igen när deras sida ansluter igen.",
        tooSlow: "Ta bort det här och försök igen.",
        tooSlowOrBig:
          "Om filerna kan vara för stora, fråga hur mycket mottagaren tar emot. Ta annars bort det här och försök igen.",
      },
      usedUp: (times: number) =>
        `Anslutningen till sidan hos den som bad om det tog slut ${times} gånger, så den här sidan ansluter inte igen. Ladda om den och skicka in på nytt.`,
      usedUpUnconfirmed: (times: number) =>
        `Anslutningen till sidan hos den som bad om det tog slut ${times} gånger, så den här sidan ansluter inte igen. Om det du skickade in inte kom fram, ladda om sidan och skicka in på nytt.`,
      ask: "Det gick inte att ansluta direkt till sidan hos den som bad om det, så inget har levererats än. Vill du tillåta vårt relä?",
      askAgain:
        "Det gick inte att ansluta direkt till sidan hos den som bad om det. Vill du tillåta vårt relä?",
      noRelay:
        "Det gick inte att ansluta direkt till sidan hos den som bad om det, och vårt relä är inte tillgängligt just nu. Ett nytt försök görs när deras sida ansluter igen.",
      noConnect:
        "Det gick inte att ansluta till sidan hos den som bad om det. Ett nytt försök görs när deras sida ansluter igen.",
    },
    allowRelay: "Tillåt vårt relä",
    askTitle: "Förfrågan väntar på dig",
    bar: { sending: "Skickar in", done: "Inskickat" },
    broken: {
      title: "Länken är trasig",
      body: "En del av den kanske saknas eller är fel. Kopiera hela länken igen, eller be om en ny förfrågningslänk.",
    },
  },
  secret: {
    label: "Din hemlighet",
    numbered: (n: number) => `Hemlighet ${n}`,
    hint: (max: number) => `Högst ${max.toLocaleString("sv")} tecken.`,
    count: (length: number, max: number) =>
      `${length.toLocaleString("sv")} av ${max.toLocaleString("sv")} tecken.`,
    tooLong: "Korta hemligheten för att kunna dela den.",
    problems: {
      offlineReceiving: {
        title: senderGone,
        body: `Hemligheten visades inte. ${goBack}`,
        offline: `Hemligheten visades inte. ${connectFirst}`,
      },
      lost: {
        title: senderLost,
        body: `Hemligheten visades inte. ${goBackFirst}`,
        offline: `Hemligheten visades inte. ${connectFirst}`,
      },
      lostReceiving: {
        title: senderLost,
        body: `Hemligheten visades inte. Försök igen för att vara säker på att du får den. ${goBackFirst}`,
        offline: `Hemligheten visades inte. ${connectFirst}`,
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
    unsendable: (name: string) =>
      `Hemligheten skickades inte via länken till ${name} den här gången, eftersom dess längd skulle ha synts på den här anslutningen. Länken fungerar fortfarande.`,
    receivingTitle: "Öppnar hemligheten…",
    doneTitle: (secrets: number) => (secrets > 1 ? "Här är hemligheterna" : "Här är hemligheten"),
    textLabel: "Hemligheten",
    notSaved: (secrets: number) =>
      secrets > 1
        ? "Hemligheterna sparas inte någonstans. Kopiera dem innan du stänger fliken."
        : "Hemligheten sparas inte någonstans. Kopiera den innan du stänger fliken.",
    copy: "Kopiera hemligheten",
    copyNote: {
      copied: "Kopierad",
      failed:
        "Det gick inte att kopiera. Markera hemligheten i rutan ovanför och kopiera den själv.",
    },
  },
  activity: {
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
  },
  traces,
};
