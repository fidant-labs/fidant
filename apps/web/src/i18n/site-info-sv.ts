// Swedish text of the info pages. Same keys as site-info-en.ts.

import type { LogFields } from "@fidant/protocol";
import type { Sections } from "./site-en.ts";
import type { InfoText } from "./site-info-en.ts";

// Samma fält som logFields i site-info-en.ts, inklusive `event`.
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
    "om varje anslutning gick direkt, via vårt relä eller misslyckades, om avsändarens sida kan avgöra det",
    "För att veta hur ofta anslutningar behöver vårt relä, vilket visar hur stort det måste vara.",
  ],
  port: [
    "platsen på datorn där servern kan nås (dess portnummer)",
    "För att bekräfta att servern startade där den ska.",
  ],
  relay: [
    "vilket av våra reläer en rad om ett reläs certifikat gäller",
    "För att veta vilket relä vi ska titta på. Den säger aldrig att en överföring använde reläet.",
  ],
  keySha256: [
    "en kontrollsumma av den publika nyckeln i vårt reläs certifikat, när vår server startar och när nyckeln ändras",
    "För att se om någon annan har svarat i vårt reläs ställe, och när. Det är inte nyckeln till någon fil.",
  ],
  returned: [
    "att vårt reläs certifikat gick tillbaka till en nyckel det hade tidigare",
    "För att varna oss, eftersom någon annan kan ha tagit vårt reläs plats ett tag.",
  ],
  daysLeft: [
    "hur många dagar vårt reläs certifikat har kvar, ungefär en gång om dagen",
    "För att varna oss i tid om det inte förnyas, eftersom reläet slutar fungera när det går ut.",
  ],
};

export const info: InfoText = {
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
          "Filerna går från avsändarens enhet till mottagarens enhet, krypterade hela vägen. Vi har aldrig nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till oss, och vi sparar den aldrig (utom i ett sådant mejl), så vi kan inte återskapa, radera eller granska dina filer åt dig. Skicka bara filer som du har rätt att dela, och bara till dem du vill dela dem med.",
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
    lede: "Förutom fidant.se i webbläsaren kan du börja skicka från Slack, eller skicka och ta emot i en terminal på din egen dator.",
    sections: [
      {
        heading: "Slack",
        body: [
          "Dela en hemlighet eller skicka en fil från en konversation i Slack, utan att klistra in den i Slack. Tre kommandon öppnar Skicka-sidan, redo för en hemlighet eller en fil, och svaret som bara du ser länkar till sidan. Lägg till appen i din arbetsyta från dess sida.",
        ],
        link: ["Fidant i Slack", "/apps/slack"],
      },
      {
        heading: "CLI:t",
        body: [
          "fidant skickar och tar emot filer och hemligheter i en terminal på din egen dator, med samma kryptering som webbappen. Mottagarna kan öppna en länk i webbläsaren eller i CLI:t.",
        ],
        link: ["CLI:t", "/apps/cli"],
      },
    ] as Sections,
  },
  cli: {
    title: "CLI:t",
    lede: "Skicka och ta emot filer och hemligheter direkt i terminalen, krypterade hela vägen.",
    points: [
      [
        "Skicka där du jobbar",
        "fidant send <fil>... skickar filer, fidant send --secret en hemlighet, eller flera av varje på en gång. I en meny lägger du till mottagare och kopierar var och ens länk.",
      ],
      [
        "Samma länkar som webbappen",
        "CLI:t kör samma kod som Skicka-sidan, med samma länkar, nycklar och kryptering. Mottagarna öppnar sin länk i webbläsaren som vanligt, eller i CLI:t.",
      ],
      [
        "Ta emot utan webbläsare",
        "fidant receive frågar efter länken du har fått och sparar filerna i en mapp du väljer. Det visar hemligheter bara i en terminal när du inte anger någon mapp. Annars sparar det dem: en ensam hemlighet som secret.txt, flera som secret-1.txt, secret-2.txt och så vidare. Länken innehåller nyckeln, så klistra in den när CLI:t frågar eller skicka in den via en pipe: pbpaste | fidant receive.",
      ],
      [
        "Gjort för skript också",
        "Med --print-links skriver det ut länkarna i stället för att öppna menyn, så att ett skript kan skicka dem vidare.",
      ],
      [
        "Be om en fil",
        "fidant request skriver ut en förfrågningslänk och sparar filen som någon skickar till den i en mapp du väljer. Med --group kan många skicka filer på samma länk.",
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
          "Filen går direkt mellan de två webbläsarna. Om ett nätverk stoppar det kan avsändaren tillåta vårt relä. Om reläet är tillgängligt går filen då i stället krypterad via det. Mellan de två webbläsarna skickar vår server vidare några små meddelanden. De som kopplar upp anslutningen är krypterade så att servern inte kan läsa dem, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till oss. På sidan Be om en fil skickas avsändarens publika nyckel okrypterad, men den är inte hemlig.",
          "Mottagarens webbläsare kontrollerar filens SHA-256-kontrollsumma, så en fil som ändrats eller skadats på vägen sparas inte.",
          "Sidorna får bara ansluta till vår egen webbplats och vår servers egen adress. Skicka-sidan får också, öppnad på adressen som CLI:t öppnar, ansluta till 127.0.0.1 på din egen dator, för en fil som CLI:t lämnar över och för att säga till CLI:t när du har valt något annat. Skicka-sidan får också ansluta till Slacks hooks.slack.com, vilket den bara gör när du klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, för att posta länken, med nyckeln, i konversationen efter en rad som nämner dig.",
        ],
        link: ["Så fungerar det, steg för steg", "/how/overview"],
      },
      {
        heading: "Det här skyddar den inte mot",
        body: [
          "Den som får tag på en länk kan öppna filen. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte, och inte heller namnet som någon anger i en förfrågan.",
          "På sidan Be om en fil kan den som har din förfrågningslänk skicka en egen fil till dig. Sidan tar emot varje avsändare som ansluter, utan att fråga dig, tills den har tagit emot ett svar eller, på en länk för en person, tills 5 anslutningar har tagit slut, så var och en av dem får veta din IP-adress, att sidan är öppen, etiketterna och alternativen i det du bad om och ditt namn, om du har angett det, vem den än är. En fientlig server kan ta den väntade avsändarens plats på samma sätt. Det valfria fingeravtrycket för nyckeln, eller kontrollnumret på en länk som ber om ett, är det enda sättet att se om avsändaren är den du väntar dig. Ingen av dem kan läsa filen som den väntade avsändaren skickar. Sidan tar emot det första svaret med upp till 32 MiB filer utan att fråga dig, från den som skickar det, utom när du klistrade in ett fingeravtryck innan avsändaren svarade och det inte stämmer, eller när länken ber om ett kontrollnummer som du inte har bekräftat och inget inklistrat fingeravtryck stämmer, och behåller det i fliken tills du trycker på Ladda ner. En gruppförfrågan, som samlar in texter, val och filer från alla som har länken, har inget fingeravtryck: alla som har länken kan skicka in så ofta de vill, och varje avsändare som ansluter medan länken samlar in får veta detsamma, varje gång.",
          "De två webbläsarna ser varandras IP-adress, precis som i ett videosamtal. Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop, även när filen går direkt. När filen går via reläet ser det också ungefär hur stor filen är.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "En dator som redan är kapad kan läsa filen innan den krypteras eller efter att den låsts upp.",
          "Fidant har ännu inte granskats av någon oberoende part.",
          "Du kan köra ett kommando på din egen dator som bygger koden i grenen production på GitHub, som fidant.se byggs från, och ber fidant.se om samma filer. Det visar att fidant.se, på de adresser kommandot frågade efter och just då, svarade med samma filinnehåll och säkerhetshuvuden. Det visar inte vad andra besökare eller webbläsare får, andra adresser, andra HTTP-huvuden eller vår server, och inte att koden är säker. Kommandot kör koden på din dator och litar på GitHubs svar om vilken version fidant.se kör.",
          "Våra versioner kommer normalt med en signerad lista över sina filer, och en offentlig logg som vi inte kan ändra innehåller varje listas fingeravtryck. Du kan jämföra det som fidant.se levererar med listan utan att bygga vår kod. Vissa versioner kan sakna en lista.",
        ],
        link: [
          "Så kontrollerar du vad fidant.se levererar",
          "https://github.com/fidant-labs/fidant/blob/main/docs/how-fidant-works/the-web-app-and-the-server.md#checking-what-fidantse-serves",
        ],
      },
      {
        heading: "CLI:t",
        body: [
          "Den här sidan gäller webbappen. CLI:t skickar och tar emot i en terminal med samma kryptering. Dess egen sida säger vad det gör annorlunda och vad det lämnar efter sig.",
          "fidant send, submit, receive och request kör kod som är installerad på din dator, inte kod från vår webbplats. Om ni båda använder dem beror krypteringen inte på vad fidant.se levererar. Om du behöver det starkaste skyddet rekommenderar vi att ni båda använder dem. Du måste fortfarande lita på vår kod och paketen den använder, som når dig via GitHub, Homebrew och npm.",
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
        "öppnar Skicka-sidan för en hemlighet: ett lösenord, en nyckel eller någon annan hemlighet",
      ],
      ["/fidant-secret", "gör samma sak"],
      ["/fidant-file", "öppnar Skicka-sidan för en fil"],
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
    lede: "Vi får aldrig din fil eller delade hemlighet, dess namn eller nyckeln som låser upp den, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till oss, eller klistrar in länken på något av de ställena. Här nedan står vad vi ser och sparar, och hur länge.",
    neverHeading: "Det här får vi aldrig",
    seesHeading: "Det här ser vår server och CDN:et",
    countries:
      "Vår server och vårt relä finns i Stockholm. Våra sidor kommer från Amazon CloudFront, som har servrar över hela världen och oftast svarar från en nära dig. Vi har inte begränsat det till EU. Därför kan din IP-adress, uppgifterna om din webbläsare och adressen till sidan du öppnar hanteras utanför EU, även om du är i EU.",
    keepHeading: "Vad vi sparar",
    keep: "Vi har inga konton, ingen databas över personer eller överföringar, inga cookies och ingen spårning. När avsändarens sida har stängts, och varje sida Be om en fil som fortfarande väntar på en avsändare, sparas ingenting om dig, inom högst två minuter, förutom din IP-adress i vårt reläs minne, i upp till 10 minuter, om en reserverad adress där inte släpps (se nedan), loggraderna nedan, en relälogg i högst 7 dagar om vi slår på en för att åtgärda ett fel eller stoppa missbruk, våra månatliga trafiksummor, vårt antal nekade anslutningar, det som AWS själv räknar och rapporterar, eventuella loggar från säkerhetsanalysen under vår flytt och mejl du skickar till limit@relay.fidant.se eller privacy@fidant.se, som beskrivs nedan. Summorna räknar ihop all trafik in och ut genom vårt relä och, tills vi tog bort den, vår gamla appmaskin, och vi sparar dem i upp till 15 månader. De pekar inte ut någon överföring. Men vi sparar en ny summa var 5:e minut, så på ett lugnt relä kan skillnaden mellan två summor visa ungefär hur stor en överföring var och när den skedde. AWS räknar CDN:ets och lastbalanserarens trafik, till exempel förfrågningar och fel, och sparar antalen i upp till 15 månader. Vi sparar också antalet anslutningar som vår server nekade för att den var full, i upp till 15 månader. Vi får ett mejl när det händer och när servern närmar sig sina gränser, och vi sparar de mejlen tills vi raderar dem. Antalet och mejlen pekar inte ut någon. CloudFronts egna rapporter, som ingen inställning stänger av, sparar i 60 dagar de 150 mest hämtade sidadresserna för varje dag, besökarnas länder, webbläsare, operativsystem och enheter, och de webbplatser som skickar flest besökare. Ingen av dem innehåller en IP-adress. CDN:ets brandvägg har AWS:s säkerhetsanalys avstängd, som AWS slår på som standard och som sparar fullständiga loggar över förfrågningar, med besökarens IP-adress och sidans adress. Förfrågningar till våra sidor under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i de loggarna tills AWS raderar dem efter 30 dagar. CloudFronts abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
    logFields,
    logRetention:
      "Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar.",
    relayLog:
      "Vårt relä, som kan föra den låsta filen vidare när två webbläsare inte kan ansluta direkt, för ingen logg över trafiken. Vi slår bara på en för att åtgärda ett fel eller stoppa missbruk. Loggen sparar då för varje webbläsare som kontaktar reläet dess IP-adress och port (anslutningens nummer), när den kom och försvann och hur mycket data som gick igenom. Din webbläsare kontaktar reläet också vid en direkt överföring, för att fråga vilken internetadress den har. Om din webbläsare lade till reläet i överföringen sparar loggen också den andra sidans IP-adress och port, även om filen sedan gick direkt. Aldrig namn, nycklar eller fildata. Loggen stänger av sig själv och raderas inom 7 dagar, även om vi glömmer den. Dessutom loggar reläet adresserna som når det på port 80 medan det förnyar sitt certifikat, några sekunder ungefär varannan månad. Det är Let's Encrypts kontroller och skannrar på internet, aldrig webbläsarna i en överföring, och de raderas inom ungefär fem veckor. När din webbläsare lägger till vårt relä i en överföring reserverar den en adress där. Om adressen inte släpps, till exempel för att webbläsaren kraschade eller tappade nätverket, eller för att reläet nekade begäran om att släppa den, vilket kan hända när anslutningen varade i mer än 10 minuter, har reläet kvar din och den andra sidans IP-adress i minnet i upp till 10 minuter efter det.",
    relayMail:
      "Mejl du skickar till limit@relay.fidant.se går till Amazons mejltjänst, Amazon SES, som söker igenom det efter skräppost och virus och sparar det åt oss i AWS:s region i Stockholm. SES sparar hela meddelandet: din e-postadress och ditt namn så som ditt mejl visar dem, det du skriver, eventuella bilagor och de uppgifter din mejlleverantör lägger till, till exempel vilka servrar det passerade och vilken nätverksadress den använde. Det är inte krypterat från ände till ände, så AWS kan läsa det, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Vi läser det för att hantera din begäran. Skriv inga Fidant-länkar, filnamn eller hemligheter i mejlet. Vi skickar inget automatiskt svar. Det sparade mejlet finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar också antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Din egen mejlleverantör sparar också en kopia, i mappen Skickat.",
    browserHeading: "Det här sparar din webbläsare",
    browserChoices:
      "Om du väljer språk eller tema längst ner på en sida sparar din webbläsare valet, så att webbplatsen ser likadan ut nästa gång. Valet finns kvar i webbläsaren tills du eller webbläsaren rensar det. Om du väljer System som tema tas det sparade temat bort.",
    browserRelay:
      "Om du tar emot något och det inte går att ansluta direkt kan avsändaren tillåta vårt relä. Din webbläsare sparar då att avsändaren har gjort det, med länkens ID, så att reläet fortfarande fungerar om du laddar om sidan. Det sparas för den fliken, längst tills du stänger den.",
    browserOwn:
      "Din webbläsare sparar också saker på egen hand, som för alla webbplatser: adresserna du har öppnat, sidornas ikoner, kopior av våra sidors kod och flikar som den kan öppna igen. Den kan också spara en lista över det du har laddat ner, med filnamn. Om du öppnar en länk för att ta emot något finns hela länken i webbläsarens historik tills du eller webbläsaren rensar den. Länken slutar fungera när avsändarens sida stängs, om inte tidigare.",
    limitsHeading: "Det här kan vi inte skydda dig mot",
    limits: [
      "Den som har länken kan öppna filen. Skicka varje länk bara till personen den är avsedd för.",
      "Om du ber om en fil på sidan Be om en fil kan den som har din förfrågningslänk skicka en egen fil till dig, och varje avsändare som ansluter innan sidan har tagit emot ett svar får veta din IP-adress, att din sida är öppen, etiketterna och alternativen i det du bad om och ditt namn, om du har angett det, vem den än är. Sidan tar emot det första svaret med upp till 32 MiB filer utan att fråga dig, utom när ett fingeravtryck eller kontrollnummer som du kontrollerar håller kvar det, och behåller det i fliken tills du trycker på Ladda ner. Vid en gruppförfrågan kan alla som har länken skicka in så ofta de vill, och varje avsändare som ansluter medan länken samlar in får veta detsamma, varje gång.",
      "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
      "Den andra webbläsaren ser din IP-adress, precis som i ett videosamtal. Vår server ser båda IP-adresserna, vilken mottagare som ansluter till vilken avsändare och när, och hur många mottagare en avsändare har. AWS:s lastbalanserare framför vår server ser allt detta också, eftersom den dekrypterar anslutningen. CDN:et ser vilka sidor varje IP-adress hämtar, även länk-ID:t i adressen till en mottagares sida eller till en förfrågningslänks sida. Så vår server får veta vem som skickar till vem, men inte vad, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till oss.",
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
    contactMail:
      "Mejl till den adressen finns hos Proton, ett schweiziskt mejlföretag. Proton säger att det lagrar mejl i Schweiz, Tyskland eller Norge. Mejl från en annan mejltjänst är oftast inte krypterat från ände till ände, så Proton kan läsa det när det kommer in. Proton säger att det sedan krypterar mejlet och inte kan läsa innehållet efter det, men det ser fortfarande ämnesraden och bilagornas namn. Vi har ännu ingen regel för när vi raderar mejlen. Skriv inga Fidant-länkar, filnamn eller hemligheter i mejlet.",
  },
};
