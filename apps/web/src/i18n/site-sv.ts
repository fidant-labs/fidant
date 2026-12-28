// Swedish text every page loads, apart from the technical text of /how in sv.ts and the text of
// the transfer pages in site-transfer-sv.ts and of the info pages in site-info-sv.ts. Same keys
// as site-en.ts.

import type { BaseMessages } from "./site-en.ts";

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

export const sv: BaseMessages = {
  product: "Fidant",
  tabTitles: {
    landing: "Fidant: privat filöverföring",
    send: "Skicka säkert – Fidant",
    receive: "Ta emot – Fidant",
    request: "Be om en fil – Fidant",
    submit: "Skicka in en fil – Fidant",
    privacy: "Integritet – Fidant",
    how: "Så fungerar det – Fidant",
    about: "Om Fidant – Fidant",
    terms: "Användarvillkor – Fidant",
    security: "Säkerhet – Fidant",
    apps: "Appar – Fidant",
    cli: "CLI:t – Fidant",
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
  loadFailed: {
    text: "Sidan kunde inte laddas. Det kan bero på vår webbplats eller din anslutning, så vänta en stund och försök igen.",
    retry: "Försök igen",
  },
  openTransfer: {
    send: "En fil eller hemlighet du skickar är fortfarande på väg från den här fliken.",
    receive: "En överföring till dig är fortfarande öppen i den här fliken.",
    request: "Din förfrågan är fortfarande öppen i den här fliken.",
    submit: "Det du skickar in är fortfarande på väg från den här fliken.",
    back: "Gå tillbaka",
    done: {
      send: "Det du skickade finns kvar i den här fliken.",
      receive: "Det du tog emot finns kvar i den här fliken.",
      request: "Det du bad om finns kvar i den här fliken.",
      submit: "Ditt svar på förfrågan finns kvar i den här fliken.",
    },
    clear: "Rensa det",
    unsaved: {
      receive: "Det du tog emot men inte har sparat går förlorat.",
      request: "Det du bad om men inte har sparat går förlorat.",
    },
    clearAnyway: "Rensa ändå",
    cleared: "Överföringen har rensats.",
  },
  menu: {
    language: "Språk",
    theme: "Tema",
    themes: { system: "System", light: "Ljust", dark: "Mörkt" },
    label: "Huvudmeny",
    send: "Skicka",
    request: "Be om",
    secret: "Dela en hemlighet",
    how: "Så fungerar det",
    privacy: "Integritet",
  },
  landing: {
    title: "Skicka en fil som bara mottagaren kan öppna.",
    lede: "Som att lämna över en låst låda personligen. Din webbläsare krypterar filen innan den lämnar din dator, och bara den som har länken kan öppna den.",
    cta: "Skicka en fil",
    how: "Läs hur det fungerar",
    noAccount: "Inget konto. Ingen uppladdning.",
    request:
      "En förfrågan samlar in filer, texter eller val från en person eller en grupp, till exempel en lunchbeställning, en omröstning eller en anmälan.",
    requestLink: "Gör en förfrågan",
    postHeading: "Inget postkontor emellan",
    post: [
      "Många filtjänster låter filen ligga på en server tills någon hämtar den, som ett paket på postkontoret.",
      "Med Fidant står lådan kvar hos dig tills mottagaren är där och kan ta emot den, och den sparas aldrig på vägen. Nyckeln skickar du separat, i länken.",
    ],
    linkHeading: "Hela knepet sitter i länken",
    linkId:
      "Länk-ID, som ett nummer på lådan. Vår server använder det för att koppla ihop de två webbläsarna. CDN:et som levererar våra sidor ser det också.",
    linkKey:
      "Nyckeln till lådan. Webbläsare skickar aldrig det som står efter # till någon server när de öppnar länken.",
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
      "Om de två webbläsarna inte kan ansluta direkt kan avsändaren tillåta vårt relä, som fungerar som ett bud utan nyckel. Om reläet är tillgängligt går filen då via det i stället, fortfarande krypterad, och reläet ser ungefär hur stor den är. Hur filen än går frågar varje webbläsare reläet om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop.",
    caveat:
      "Haken: det finns inget postkontor som förvarar lådan, så fliken måste vara öppen tills den har kommit fram.",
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
        "CLI:t",
        "Skicka en fil eller en hemlighet från en terminal på din egen dator.",
        "/apps/cli",
      ],
    ],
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
    more: "Mer",
    about: "om hur det fungerar",
    direct: {
      label: "Direkt anslutning",
      explain:
        "Det går direkt mellan de två enheterna. Varje sida kan se den andras internetadress, precis som i ett videosamtal.",
      noRelay: "Det gick inte via vårt relä.",
      saw: "Varje sida kunde se den andras internetadress, precis som i ett videosamtal.",
    },
    relay: {
      label: "Via vårt relä",
      place: "Relä i Stockholm",
      explain:
        "De två nätverken kunde inte ansluta direkt till varandra, vilket är vanligt på mobildata och kontors-wifi. Därför går allt eller en del av det via vårt relä i Stockholm. Det är låst hela vägen: reläet kan inte öppna det och sparar det inte. Reläet ser båda enheternas internetadresser och som mest ungefär hur mycket som skickas.",
    },
  },
  format: {
    bytes: (n: number) => `${n.toLocaleString("sv")} byte`,
    progress: (percent: string, done: string, total: string) => `${percent} · ${done} av ${total}`,
    timeLeft: (duration: string) => `Ungefär ${duration} kvar`,
  },
  footer: {
    file: "Skicka en fil",
    label: "Webbplats",
    tagline: "Filer krypteras hela vägen. Bara länken kan låsa upp dem.",
    about: "Om Fidant",
    terms: "Villkor",
    security: "Säkerhet",
    apps: "Appar",
    source: "Källkod",
    agents: "För AI-agenter",
    license: "Öppen källkod, MIT-licens",
  },
  preview: {
    receiveTitle: "Skickat till dig med Fidant",
    receiveDescription:
      "Öppna länken för att ta emot det. Det är krypterat hela vägen, och länken fungerar bara medan avsändaren är ansluten.",
    submitTitle: "Någon ber dig om en fil",
    submitDescription: "Skicka in den krypterad, direkt till deras öppna sida.",
  },
  serverFacts: {
    never: [
      [
        "Din fil",
        "Varken innehållet, storleken, filtypen eller filnamnet, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, eller klistrar in länken på något av de ställena.",
      ],
      [
        "Din hemlighet",
        "Varken hemligheten du delar från Skicka-sidan eller dess längd, om du inte skriver den efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, eller klistrar in länken på något av de ställena. Innan den lämnar din webbläsare fylls en delad hemlighet som skickas ensam ut till samma storlek som alla andra, och det som skickas tillsammans fylls ut tillsammans.",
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
    sees: [
      [
        "Din IP-adress och uppgifter om din webbläsare",
        "Amazon CloudFront, nätverket för innehållsleverans (CDN) som levererar våra sidor, ser dem och vilken sida du öppnar, som för alla webbplatser. Sidans adress visar vilket språk du har valt. Din webbläsare hämtar skripten till Skicka-sidan, sidan Be om en fil och Så fungerar det, texten till Så fungerar det, som dess sidor om CLI:t, spåren, ordlistan och vad som skyddar dig bygger på, en text för sidorna som skickar, ber om eller tar emot en fil, en text för sidorna Integritet, Om Fidant, Villkor, Säkerhet och Appar och sidan om Slack i Så fungerar det, och texten på det språk du använder, från CDN:et första gången den behöver dem. Så CDN:et ser också när du första gången öppnar någon av de sidorna inne i appen, när du byter språk och vilket språk mottagarens sida eller en förfrågningslänks sida visar. En text som flera sidor delar visar bara att du öppnade någon av dem, inte vilken, om sidan inte har ett eget skript. Varken skriptförfrågningarna eller Skicka-sidans adress visar om du skickar en fil eller en hemlighet, med två undantag. Sidan använder ett litet skript för att kontrollera stora filer, och din webbläsare har det normalt kvar från när sidan öppnades. Om den inte har det hämtar den skriptet igen när du lägger till mer än 4 MiB. Hemligheter är aldrig så stora, så CDN:et ser att du lägger till en fil. Och om du börjar i vårt kommandoradsverktyg, CLI:t, med kommandot fidant browser öppnas Skicka-sidan på en egen adress, /send/file, på svenska /sv/skicka/fil. Ingen länk på vår webbplats leder dit, så CDN:et ser att du skickar en fil, men inte vilken. Vår server ser din IP-adress och uppgifterna om din webbläsare när en sida som skickar, tar emot eller ber om en fil ansluter till den, och det gör också AWS:s lastbalanserare framför vår server, som dekrypterar anslutningen och ser allt som vår server ser. Vi använder dem för att visa dig sidan, koppla ihop er och begränsa missbruk. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, och vår server skriver aldrig in dem i sina loggar. Vårt relä loggar dem inte heller, utom i en logg som vi slår på bara för att åtgärda ett fel eller stoppa missbruk, i högst 7 dagar (se nedan).",
      ],
      [
        "Ett länk-ID",
        "Varje länk har ett slumpmässigt ID, som ett nummer på en kölapp, så att rätt två webbläsare kan hitta varandra. Det kan inte låsa upp något. Adressen till mottagarens sida innehåller det, och det gör även adressen till sidan där en avsändare öppnar en förfrågningslänk, så CDN:et ser det också. Vår server glömmer det inom en minut efter att avsändarens sida har stängts, eller, för en förfrågningslänk från sidan Be om en fil, när sidan som väntar på den stängs, förutom de första tecknen i våra loggrader. CloudFronts rapporter över varje dags mest hämtade sidadresser kan ta med det i 60 dagar.",
      ],
      [
        "Uppkopplingsmeddelanden",
        "Några små, låsta meddelanden som hjälper de två webbläsarna att ansluta. Vi skickar dem vidare och sparar dem inte. Vi kan inte läsa dem, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. Avsändarens publika nyckel på sidan Be om en fil är inte låst, och den är inte heller hemlig.",
      ],
      [
        "Avsändarens val om reläet",
        "Om avsändaren tillåter vårt relä, för hela sändningen eller för enskilda länkar, så att vi bara ger mottagare tillgång till det när avsändaren gör det. Vi glömmer det inom en minut efter att avsändarens sida har stängts, och skriver aldrig in det i våra loggar.",
      ],
      [
        "Ett slumpmässigt värde från avsändarens sida",
        "Avsändarens sida skapar ett slumpmässigt värde och skickar det med sina länkar, så att den genast får tillbaka dem om dess anslutning till vår server bryts. Det visar oss att den nya anslutningen, och dess IP-adress, hör till samma sida. Det kan inte öppna en fil eller en hemlighet. Vi glömmer det inom en minut efter att avsändarens sida har stängts, och skriver aldrig in det i våra loggar.",
      ],
      [
        "Hur varje anslutning gick",
        "Avsändarens sida berättar för oss om varje anslutning gick direkt, via vårt relä eller misslyckades, om sidan kan avgöra det. Vi skriver in det i våra loggar, för att veta hur ofta anslutningar behöver vårt relä.",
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
        "Om du ber om en fil på sidan Be om en fil håller vår server kvar var och en av din sidas förfrågningar tills en avsändare ansluter till dess länk, så länge sidan är öppen: för varje länk länk-ID:t, ett slumpat försöks-ID och hur många länkar som väntar från din IP-adress. Sidan för en vanlig länk väntar också, i upp till 15 sekunder, om avsändaren försvinner före Ta emot. Vår logg noterar varje gång en länk börjar vänta, med de första tecknen i länk-ID:t. Vid en gruppförfrågan visar den också, under samma tecken, när varje avsändares sida ansluter och när varje svar kommer, så vi skulle kunna räkna dem. Är din sida öppen efter att en grupplänk har stängts kan vår server få veta det, eftersom din sida då väntar på att få tala om det för sena avsändare. Avsändarens publika nyckel passerar vår server okrypterad. Den är ingen hemlighet och kan inte låsa upp något. Etiketterna på det du ber om, och ditt namn om du anger det, når aldrig vår server: de går krypterade till avsändaren.",
      ],
      slackFacts.command,
      slackFacts.install,
    ],
    slack: [slackFacts.command, slackFacts.install],
  },
};
