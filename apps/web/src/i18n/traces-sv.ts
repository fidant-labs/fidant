import type { TracesText } from "./traces-en.ts";

export const traces: TracesText = {
  explorer: {
    heading: "Se vad din överföring lämnar efter sig",
    body: [
      "Välj hur du skickar, så ser du varje plats som sparar ett spår av det: vad den sparar och hur länge. Platser som din väg inte använder säger det.",
      "Det här gäller webbappen. Kommandot fidant lämnar andra spår, på din dator och på andra ställen, som dess egen sida räknar upp.",
    ],
    questions: {
      what: { legend: "Vad skickar du?", options: { file: "En fil", secret: "En hemlighet" } },
      link: {
        legend: "Hur når länken mottagaren?",
        options: {
          self: "Jag skickar den själv",
          slack: "Jag postar den i Slack från sidan som vårt Slack-kommando öppnade",
        },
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
    commandLink: ["Spåren från kommandot fidant", "/how/cli#part-9"] as readonly [string, string],
    places: {
      sender: {
        name: "Din webbläsare",
        kept: "Mest tills du stänger fliken",
        never:
          "Fidant själv sparar ingen hemlighet, länk eller nyckel på din enhet, och ingen fil.",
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
            "Om du svarade på en förfrågningslänk i fältet Svara på en förfrågningslänk: förfrågningslänken, den publika nyckeln som sidan gjorde för den (sidan behåller ingen referens till den privata nyckeln när hemligheten väl är framräknad), den hemligheten och nycklarna ur den, och nyckelns fingeravtryck på kortet, bara i den här flikens minne, tills du stänger den. Förfrågningslänken innehåller ingen hemlighet, och det finns ingen länk från dig att kopiera.",
          ],
          [
            "",
            "Om du öppnade sidan från en länk i svaret på ett chattkommando: #chat-delen efter sökvägen, som inte innehåller någon nyckel till din fil eller hemlighet men kan innehålla kanalen, arbetsytan och ditt användar-id i Slack, i den här flikens minne tills du stänger den, och i webbläsarens historik tills du rensar den.",
          ],
          [
            "slack",
            "Varje inlägg med ”Posta i #kanal” skickar länken, nyckeln också, med en rad som nämner dig, från den här fliken direkt till Slack, aldrig till våra servrar, vilket ger Slack din IP-adress, dina webbläsaruppgifter och tiden. Fliken räknar inläggen i sitt minne tills du stänger den.",
          ],
          [
            "",
            "Om du lade till vår Slack-app i en arbetsyta från fidant.se: adressen som Slack skickade tillbaka din webbläsare till, med en engångskod som vår server förbrukar direkt om den inte är upptagen, kanske i webbläsarens historik tills du rensar den.",
          ],
          [
            "file",
            "En fil du väljer ligger kvar där den är. Sidan läser den för att kryptera den och kopierar den ingenstans.",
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
            "Hela länken, nyckeln också, i den chatt-, mejl- eller meddelandetjänst du skickar den med. Tjänstens förhandsvisning av länken kan hämta adressen, och den förfrågan innehåller aldrig nyckeln, som står efter #. En förhandsvisning som öppnar hela länken i en webbvy skulle ha den. Om du kopierar eller delar den med kortets knapp på en sida som öppnats från svaret på ett chattkommando står en fast rad före länken. Raden säger att länken fungerar en gång och bara medan din sida är öppen.",
          ],
        ],
      },
      slack: {
        name: "Slack",
        kept: "Så länge Slack sparar det",
        never:
          "Din fil, dess namn eller hemligheten, om inte någon skriver dem efter ett av våra Slack-kommandon.",
        lines: [
          [
            "",
            "Om du började med ett av våra Slack-kommandon: vem som körde det, i vilken kanal och arbetsyta och när, det som skrevs efter det, och vårt svar, som bara du ser, med länken till Skicka-sidan.",
          ],
          [
            "slack",
            "Länken, nyckeln också, efter en rad som nämner dig och en rad om att den fungerar en gång och bara medan din sida är öppen, i konversationen för alla där, även efter leveransen, när länken inte längre fungerar. Inlägget stänger av förhandsvisning av länken.",
          ],
          [
            "",
            "Om någon lade till vår Slack-app i arbetsytan från fidant.se: vem som lade till den, i vilken arbetsyta och när, och den token som Slack skapade för den. Slack ser också vår servers adress och tiden när den gör klart installationen.",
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
            "Krypterade uppkopplingsmeddelanden passerar och sparas inte. Den kan inte läsa dem, utom avsändarens publika nyckel på sidan Be om en fil, som passerar okrypterad och inte är hemlig.",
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
            "Om du började med ett av våra Slack-kommandon: hela Slacks anrop, med det som skrevs efter kommandot, medan den svarar, högst 10 sekunder. Den läser bara kommandot, kanalens och arbetsytans namn, ditt användar-id i Slack och Slacks adress för att svara.",
          ],
          [
            "",
            "Om någon lade till vår Slack-app från fidant.se: Slacks engångskod, som den skickar tillbaka till Slack en gång med appens egen hemlighet, och Slacks svar, som innehåller arbetsytans token, arbetsytans namn och ID (och dess enterprises, i Enterprise Grid), Slack-användar-ID:t för den som lade till appen, bot-användarens ID och appens ID. Den läser bara om installationen lyckades, sparar och loggar inget av det och kastar båda när den har svarat, inom ungefär 5 sekunder.",
          ],
          [
            "",
            "Om mottagaren bad om filen på sidan Be om en fil: sidans förfrågan om att vänta tills en avsändare ansluter, med länkens ID och sidans försöks-ID, medan dess anslutning är öppen, och hur många sidor som väntar från dess adress. Avsändarens publika nyckel, som passerar okrypterad före uppkopplingsmeddelandena.",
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
            "Den dekrypterar HTTPS och ser därför varje sida som någon av webbläsarna hämtar, med den webbläsarens IP-adress och webbläsaruppgifter, på en av AWS:s platser nära den. Adressen till mottagarens sida innehåller länk-ID:t. Adressen till sidan Be om en fil, /sv/a, gör det inte.",
          ],
          [
            "",
            "Varje sida hämtar sina skript från den första gången den behöver dem, så den ser också när du första gången öppnar Skicka-sidan, Så fungerar det, någon av dess sidor om kommandot fidant, spåren, ordlistan eller vad som skyddar dig inne i appen, när någon av er byter språk och vilket språk mottagarens sida visar. Skriptförfrågningarna visar inte om du skickar en fil eller en hemlighet: båda lägena använder ett skript.",
          ],
          [
            "",
            "Varje sida hämtar samma typsnittsfil, vad den än visar, så typsnittsförfrågningarna säger inget om en fils namn eller vad du skriver.",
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
            "Den dekrypterar anslutningen till vår server och ser därför, bara i minnet, varje webbläsares IP-adress och webbläsaruppgifter och alla meddelanden som sidorna utbyter med vår server. Uppkopplingsmeddelandena förblir krypterade, utom avsändarens publika nyckel på sidan Be om en fil, som passerar okrypterad och inte är hemlig.",
          ],
          [
            "",
            "Dess åtkomst- och anslutningsloggar är avstängda. AWS sparar hur många förfrågningar, anslutningar och fel den har haft, i upp till 15 månader.",
          ],
          [
            "",
            "Om du började med ett av våra Slack-kommandon: Slacks anrop, med det som skrevs efter kommandot. Om någon lade till vår Slack-app från fidant.se: adressen som Slack skickar tillbaka deras webbläsare till, med engångskoden.",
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
          [
            "",
            "Om någon lade till vår Slack-app från fidant.se: en rad om att den lades till eller inte, och när, utan något annat.",
          ],
          [
            "",
            "Om mottagaren bad om filen på sidan Be om en fil: en rad varje gång sidan börjar vänta på en avsändare, med länkens 6 första tecken. Stängs sidan innan en avsändare ansluter säger ingen rad det.",
          ],
        ],
      },
      relay: {
        name: "Vårt relä",
        kept: "Inget när trafiken har passerat. En tillfällig logg, bara om vi slår på en: högst 7 dagar. Adresser som når det på port 80 medan det förnyar sitt certifikat: ungefär fem veckor",
        never:
          "Nyckeln, filen eller hemligheten. Reläet kan inte låsa upp något av det som passerar.",
        lines: [
          [
            "",
            "Varje webbläsares publika IP-adress, när webbläsaren frågar efter den. De två webbläsarna frågar ungefär samtidigt, så reläet kan oftast se vilka två adresser som hör ihop.",
          ],
          [
            "direct",
            "Om vårt relä är tillgängligt och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat: båda IP-adresserna tillsammans, även om en direkt väg vinner till slut. Båda webbläsarna reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen. Om du tillät reläet för en länk när din sida frågade reserverar mottagarens webbläsare en reläadress så fort den ansluter igen, så reläet kan få veta båda IP-adresserna även då.",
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
            "Medan reläet förnyar sitt certifikat, några sekunder ungefär varannan månad, loggar det adresserna som når det på port 80. De kommer från Let's Encrypts kontroller och skannrar på internet, aldrig från webbläsarna i en överföring, och raderas inom ungefär fem veckor.",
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
            "relay",
            "Om avsändaren tillät vårt relä för deras länk efter att webbläsarna inte kunde ansluta direkt: att den gjorde det, bredvid länkens id, i flikens sessionslagring tills fliken stängs, så att sidan använder reläet igen efter en omladdning.",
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
          [
            "",
            "Om de bad om filen på sidan Be om en fil: förfrågans nycklar, förfrågningslänken, avsändarens publika nyckel och dess fingeravtryck, bara i flikens minne, tills fliken stängs eller laddas om eller de gör en ny förfrågan. En förfrågningslänk de kopierade ligger kvar i urklippet. Sidans adress, /sv/a, innehåller inget länk-ID och ingen nyckel.",
          ],
          [
            "",
            "Om de bad om filen på sidan Be om en fil: den första avsändare som ansluter till förfrågningslänken får veta deras IP-adresser och att sidan är öppen, vem den än är.",
          ],
          ["", "Deras val av tema och språk, i webbläsarens lokala lagring, tills de rensas."],
        ],
      },
      networks: {
        name: "Näten på vägen",
        kept: "Okänt",
        never: "Filen, hemligheten eller uppkopplingsmeddelandena, som alla är krypterade.",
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
        "Varje webbläsares IP-adress, när den frågar efter sin offentliga adress (STUN). Om du tillät reläet innan den här anslutningen började och det är tillgängligt, och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat, lägger de till reläet. Båda reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen, även om en direkt väg vinner till slut. Om du tillät reläet för en länk när din sida frågade reserverar mottagarens webbläsare en reläadress så fort den ansluter igen, så reläet kan få veta båda IP-adresserna även då.",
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
        "Någon väntar på sidan Be om en fil",
        "Länk-ID:t, ett slumpat försöks-ID och den sidans IP-adress och webbläsaruppgifter. När en avsändare ansluter till länken, avsändarens publika nyckel, okrypterad.",
        "Den väntande sidans länk-ID, försöks-ID och anslutning, och hur många sidor som väntar från dess adress, i minnet, medan dess anslutning är öppen.",
        "Att en sida väntar, med de 6 första tecknen i länk-ID:t.",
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
        "Ingen logg över trafiken. Vi slår bara på en för att rätta ett fel eller stoppa missbruk, i högst 7 dagar, med anslutningstider, IP-adresser och datamängder. Medan reläet förnyar sitt certifikat loggar det också adresserna som når det på port 80, aldrig webbläsarnas i en överföring, i ungefär fem veckor.",
      ],
    ],
  },
};
