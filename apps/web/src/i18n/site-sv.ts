// Swedish text every page loads, apart from the technical text of /how in sv.ts and the transfer
// pages' text in site-transfer-sv.ts. Same keys as site-en.ts.

import type { LogFields } from "@fidant/protocol";
import type { BaseMessages, Sections } from "./site-en.ts";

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
    send: "Skicka en fil – Fidant",
    secret: "Dela en hemlighet – Fidant",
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
  openTransfer: {
    send: "En filöverföring är fortfarande öppen i den här fliken.",
    secret: "En hemlighet delas fortfarande från den här fliken.",
    receive: "En överföring till dig är fortfarande öppen i den här fliken.",
    request: "En förfrågan om en fil är fortfarande öppen i den här fliken.",
    submit: "Det du skickar in är fortfarande på väg från den här fliken.",
    back: "Gå tillbaka",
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
    submitTitle: "Någon ber dig om en fil",
    submitDescription: "Skicka in den krypterad, direkt till deras öppna sida.",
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
        heading: "CLI:t",
        body: [
          "fidant skickar en fil eller en hemlighet från en terminal på din egen dator, med samma kryptering som skicka-sidan. Mottagaren öppnar länken i sin webbläsare som vanligt.",
        ],
        link: ["CLI:t", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "CLI:t",
    lede: "Skicka en fil eller en hemlighet direkt från terminalen, krypterad på din egen dator.",
    points: [
      [
        "Skicka där du jobbar",
        "fidant send <fil> skickar en fil, och fidant send --secret en hemlighet. I en meny lägger du till mottagare och kopierar var och ens länk.",
      ],
      [
        "Samma länkar som webbappen",
        "CLI:t kör samma kod som Skicka en fil, med samma länkar, nycklar och kryptering. Mottagarna öppnar sin länk i webbläsaren som vanligt.",
      ],
      [
        "Gjort för skript också",
        "Med --print-links skriver det ut länkarna i stället för att öppna menyn, så att ett skript kan skicka dem vidare.",
      ],
    ] as ReadonlyArray<readonly [string, string]>,
    installHeading: "Installera med Homebrew",
    install: "brew install fidant-labs/tap/fidant",
    docsLink: ["Läs hur CLI:t fungerar", "/how/cli"] as readonly [string, string],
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
          "Sidorna får bara ansluta till vår egen webbplats och vår servers egen adress. Sidan Skicka en fil får också ansluta till 127.0.0.1 på din egen dator, för en fil som CLI:t lämnar över och för att säga till CLI:t när du har valt något annat. Skicka-sidan får också ansluta till Slacks hooks.slack.com, vilket den bara gör när du klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, för att posta länken, med nyckeln, i konversationen efter en rad som nämner dig.",
        ],
        link: ["Så fungerar det, steg för steg", "/how/overview"],
      },
      {
        heading: "Det här skyddar den inte mot",
        body: [
          "Den som får tag på en länk kan öppna filen. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte.",
          "På sidan Be om en fil kan den som har din förfrågningslänk skicka en egen fil till dig. Sidan tar emot den första avsändare som ansluter, utan att fråga dig, så den avsändaren får veta din IP-adress och att sidan är öppen, vem den än är. En fientlig server kan ta den väntade avsändarens plats på samma sätt. Det valfria fingeravtrycket för nyckeln är det enda sättet att se om avsändaren är den du väntar dig. Ingen av dem kan läsa filen som den väntade avsändaren skickar.",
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
        heading: "CLI:t",
        body: [
          "Den här sidan gäller webbappen. CLI:t skickar från en terminal med samma kryptering. Dess egen sida säger vad det gör annorlunda och vad det lämnar efter sig.",
        ],
        link: ["CLI:t", "/how/cli"],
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
      "Exporter och appar får bara länken.",
      "Med säkerhetsnumret, som är på från början, skickas inget förrän ni båda har bekräftat att numret mottagaren läser upp för dig stämmer.",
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
        "Jämför säkerhetsnumret",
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
    docsLink: ["Läs hur Fidant fungerar i Slack", "/how/slack"],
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
        "Amazon CloudFront, nätverket för innehållsleverans (CDN) som levererar våra sidor, ser dem och vilken sida du öppnar, som för alla webbplatser. Sidans adress visar vilket språk du har valt. Din webbläsare hämtar skripten till Skicka-sidan och Så fungerar det, texten till Så fungerar det, som dess sidor om CLI:t, spåren, ordlistan och vad som skyddar dig bygger på, och texten på det språk du använder, från CDN:et första gången den behöver dem, så CDN:et ser också när du första gången öppnar någon av de sidorna inne i appen, när du byter språk och vilket språk mottagarens sida visar. Skriptförfrågningarna visar inte om du skickar en fil eller en hemlighet. Vår server ser din IP-adress och uppgifterna om din webbläsare när en sida som skickar, tar emot eller ber om en fil ansluter till den, och det gör också AWS:s lastbalanserare framför vår server, som dekrypterar anslutningen och ser allt som vår server ser. Vi använder dem för att visa dig sidan, koppla ihop er och begränsa missbruk. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, och vår server skriver aldrig in dem i sina loggar. Vårt relä loggar dem inte heller, utom medan vi åtgärdar ett fel eller stoppar missbruk (se nedan).",
      ],
      [
        "Ett länk-ID",
        "Varje länk har ett slumpmässigt ID, som ett nummer på en kölapp, så att rätt två webbläsare kan hitta varandra. Det kan inte låsa upp något. Adressen till mottagarens sida innehåller det, och det gör även adressen till sidan där en avsändare öppnar en förfrågningslänk, så CDN:et ser det också. Vår server glömmer det inom en minut efter att avsändarens sida har stängts, eller, för en förfrågningslänk från sidan Be om en fil, när sidan som väntar på den stängs, förutom de första tecknen i våra loggrader. CloudFronts rapporter över varje dags mest hämtade sidadresser kan ta med det i 60 dagar.",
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
      "Den andra webbläsaren ser din IP-adress, precis som i ett videosamtal. Vår server ser båda IP-adresserna, vilken mottagare som ansluter till vilken avsändare och när, och hur många mottagare en avsändare har. AWS:s lastbalanserare framför vår server ser allt detta också, eftersom den dekrypterar anslutningen. CDN:et ser vilka sidor varje IP-adress hämtar, även länk-ID:t i adressen till en mottagares sida eller till en förfrågningslänks sida. Så vår server får veta vem som skickar till vem, men inte vad.",
      "Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser varje IP-adress och kan oftast se vilka två som hör ihop. Nätverken på vägen, och vårt relä när filen går via det, ser båda IP-adresserna, när överföringen sker och ungefär hur stor filen är.",
    ],
    limitsLink: ["Varje risk, och vad Fidant gör åt den", "/how/risks"] as readonly [
      string,
      string,
    ],
    checkHeading: "Kontrollera själv",
    check:
      "Den här sidan är den korta versionen. Så fungerar det förklarar varje steg, och varje påstående här går att kontrollera mot den offentliga koden.",
    checkLinks: [
      ["Så fungerar det, steg för steg", "/how/overview"],
      ["Det som ses och sparas i varje steg", "/how/traces"],
      ["Koden på GitHub", "https://github.com/fidant-labs/fidant"],
    ] as ReadonlyArray<readonly [string, string]>,
    contactHeading: "Kontakt",
    contact:
      "Fidant är ett projekt med öppen källkod, och inget företag eller ingen person ansvarar för det än. Frågor om integritet och dina uppgifter skickas till",
  },
};
