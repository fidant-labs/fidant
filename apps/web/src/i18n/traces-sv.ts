import type { TracesText } from "./traces-en.ts";

export const traces: TracesText = {
  explorer: {
    heading: "Se vad din överföring lämnar efter sig",
    body: [
      "Välj hur du skickar, så ser du varje plats som sparar ett spår av det: vad den sparar och hur länge. Platser som din väg inte använder säger det.",
      "Det här gäller webbappen. CLI:t lämnar andra spår, på din dator och på andra ställen, som dess egen sida räknar upp.",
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
    commandLink: ["Spåren från CLI:t", "/how/cli#part-11"] as readonly [string, string],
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
            "Med kontrollnumret på, numret för varje anslutning som har visat ett, bara i den här flikens minne, tills den anslutningen stängs.",
          ],
          [
            "",
            "Om du skickade in till en förfrågningslänk på dess egen sida: förfrågningslänken, den publika nyckeln som sidan gjorde för den (sidan behåller ingen referens till den privata nyckeln när hemligheten väl är framräknad), den hemligheten och nycklarna ur den, nyckelns fingeravtryck, under Skicka in och på kortet för det du skickar in efter det, och, när förfrågan ber om det, varje anslutnings kontrollnummer, det förfrågan ber om, med sina etiketter och alternativ och namnet på den som bad om det, om hen har angett det, och storleken på varje svar du har skickat in, bara i den här flikens minne, tills du stänger den. Förfrågningslänken innehåller ingen hemlighet, och det finns ingen länk från dig att kopiera.",
          ],
          [
            "",
            "Om du öppnade en förfrågningslänk i din webbläsare, på dess egen sida (/s/ och länk-ID:t): förfrågningslänken, sannolikt i webbläsarens historik, som vilken adress som helst. Den innehåller länk-ID:t och den publika nyckeln hos den som bad om filen, och ingen hemlighet och aldrig det förfrågan ber om. Inget här testar om historiken sparar den. Det förfrågan ber om, med sina etiketter och alternativ, och namnet på den som bad om det, om hen har angett det, kommer krypterat från hens sida när den har anslutit, och finns bara i den här flikens minne, tills du stänger den.",
          ],
          [
            "",
            "Om du öppnade sidan från en länk i svaret på ett chattkommando: delen efter sökvägen, #file eller #secret och sedan #chat-delen, som inte innehåller någon nyckel till din fil eller hemlighet men kan innehålla kanalen, arbetsytan och ditt användar-id i Slack, i den här flikens minne tills du stänger den, och i webbläsarens historik tills du rensar den.",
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
            "En fil du väljer ligger kvar där den är. Sidan läser den för att kryptera den och räkna ut dess kontrollsumma, och kopierar den ingenstans.",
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
            "Om du tillåter notiser: en notis för varje leverans, som din enhets notislista visar och sparar. Den säger bara hur många länkar som har levererat (på en förfrågningslänks sida bara att det inskickade levererades till sidan hos den som bad om det), aldrig ett filnamn, en persons namn, en länk eller en nyckel. Medan en länk väntar på att du tillåter vårt relä, upp till tre till, med en fast text som inte nämner någon länk, person eller fil.",
          ],
          [
            "direct,relay",
            "Så länge avsändaren tillåter vårt relä och det är tillgängligt: inloggningsuppgifter till reläet, gjorda för det här paret av webbläsare, i minnet medan sidan är öppen. Med dem kan en reläanslutning starta i 5 minuter.",
          ],
          [
            "",
            "Ett slumpmässigt värde som din sida har skapat, bara i den här flikens minne, som den skickar till vår server med sina länkar, så att den genast kan ta tillbaka dem när dess anslutning till vår server har brutits. Det finns kvar tills du stänger fliken, eller går till en annan sida på webbplatsen och väljer Rensa det.",
          ],
          [
            "",
            "När en mottagares anslutning har öppnats och din sida kan avgöra vilken väg den går: ett slumpmässigt värde från vår server för den länken, bara i den här flikens minne, så att sidan kan ta tillbaka sin plats om dess anslutning till vår server bryts. Ett nytt ersätter det varje gång sidan tar tillbaka sin plats. Det finns kvar tills sidans nästa anslutning till vår server använder det, länken ansluter igen eller du stänger fliken.",
          ],
          [
            "",
            "En logg över spåren efter den här överföringen, under Spår: när den här sidan såg varje händelse, vilken del som har vad, de första 6 tecknen i varje länk-ID och vägen. Aldrig ett filnamn, en nyckel eller en IP-adress. Bara i den här flikens minne och skickas aldrig, tills du lämnar webbplatsen, stänger fliken eller laddar om den.",
          ],
          [
            "",
            "På sidan Skicka, en logg för varje länk, under Logg på dess kort: när den öppnades, anslöt, misslyckades eller levererades. Aldrig ett namn, en länk, ett filnamn, en nyckel eller en IP-adress. Bara i den här flikens minne och skickas aldrig, tills du tar bort länken, börjar skicka något nytt, stänger fliken eller laddar om den.",
          ],
          [
            "",
            "När en överföring är avslutad och du går till en annan sida på webbplatsen erbjuder en rad längst ner där Rensa det. Då försvinner redan där allt ovan som finns i den här flikens minne: länkarna, deras nycklar, namnen, hemligheten, loggarna och, från ett chattkommando, kanalen. Den rör inte det som webbläsaren sparar: historik, webbplatsikoner, sparad session, ditt urklipp, notiser och, tills du laddar om eller stänger fliken, en lista över adresser som fliken har använt, med delen efter # och, efter ett chattkommando, Slacks svarsadress. Ett länk-ID, utan sin nyckel, kan också finnas kvar i flikens minne tills dess, till exempel det i en förfrågningslänk som fliken öppnades på.",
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
          "Din fil, dess namn, storlek eller typ, eller hemligheten eller dess längd, om inte någon skriver dem, eller klistrar in länken, efter ett av våra Slack-kommandon, eller klistrar in länken i ett mejl till limit@relay.fidant.se.",
        lines: [
          [
            "",
            "Båda IP-adresserna och webbläsaruppgifterna, länkens ID och vilken sida som är ihopkopplad med vilken länk. Varje mottagares sida skickar också ett slumpmässigt försöks-ID.",
          ],
          [
            "",
            "Om avsändaren tillåter vårt relä, och länkarna som avsändaren tillät det för var för sig. Den skriver aldrig in dem i sin logg.",
          ],
          [
            "",
            "Ett slumpmässigt värde som avsändarens sida har skapat. Det visar vår server att en ny anslutning kommer från samma sida, så att den sidan genast får tillbaka sina länkar. Vår server skriver aldrig in det i sin logg och ger det inte till någon.",
          ],
          [
            "",
            "Krypterade uppkopplingsmeddelanden passerar och sparas inte. Den kan inte läsa dem, om inte någon klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. På sidan Be om en fil passerar avsändarens publika nyckel okrypterad, men den är inte hemlig. Mottagarens bekräftelse av leveransen går mellan webbläsarna, och vår server ser ingenting av den.",
          ],
          [
            "direct,relay",
            "Så länge avsändaren tillåter vårt relä och det är tillgängligt skapar den inloggningsuppgifter till reläet för det här paret av webbläsare, som en reläanslutning kan starta med i 5 minuter, och skickar dem till båda sidorna utan att spara dem. Den skapar nya varje gång mottagarens sida frågar igen efter en bruten väg.",
          ],
          [
            "",
            "När webbläsarnas anslutning har öppnats och avsändarens sida kan avgöra vilken väg den går: ett slumpmässigt värde för varje sida, så att en sida vars anslutning till vår server bryts kan ta tillbaka sin plats i överföringen. Om en sidas anslutning bryts utan att stängas: sidans plats, i upp till 30 sekunder. När en sida tar tillbaka sin plats ser vår server från vilken IP-adress den kommer tillbaka. Värdena skrivs aldrig till loggen.",
          ],
          [
            "",
            "Om du började med ett av våra Slack-kommandon: hela Slacks anrop, med det som skrevs efter kommandot, medan den svarar, högst 10 sekunder. Den läser bara kommandot, kanalens och arbetsytans namn, ditt användar-id i Slack och Slacks adress för att svara. Tills den har svarat håller den också kvar IP-adressen som anropet kom från, som är Slacks, inte din, för att räkna anrop. Adressen skrivs aldrig till loggen.",
          ],
          [
            "",
            "Om någon lade till vår Slack-app från fidant.se: Slacks engångskod, som den skickar tillbaka till Slack en gång med appens egen hemlighet, och Slacks svar, som innehåller arbetsytans token, arbetsytans namn och ID (och dess enterprises, i Enterprise Grid), Slack-användar-ID:t för den som lade till appen, bot-användarens ID och appens ID. Den läser bara om installationen lyckades, sparar och loggar inget av det och kastar båda när den har svarat, inom ungefär 5 sekunder.",
          ],
          [
            "",
            "Om mottagaren bad om filen på sidan Be om en fil: sidans förfrågan om att vänta tills en avsändare ansluter, med länkens ID och sidans försöks-ID, medan dess anslutning är öppen, och hur många länkar som väntar från dess adress. Vid en gruppförfrågan att länken är till en grupp, varje avsändare som är ansluten till den samtidigt, varje avsändare som väntar i kö till den och i vilken ordning och, medan sidan svarar sena avsändare på en länk som slutat samla in (högst 2 länkar per sida), att länken har stängts och vilka sena avsändare sidan har sagt det till. Avsändarens publika nyckel, som passerar okrypterad före uppkopplingsmeddelandena.",
          ],
          [
            "",
            "Om avsändarens anslutning till vår server tar slut innan mottagaren har tryckt på Ta emot: mottagarens förfrågan om att vänta på avsändaren, med länkens ID och ett nytt försöks-ID, i upp till 15 sekunder, och hur många länkar som väntar från mottagarens adress.",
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
            "Den dekrypterar HTTPS och ser därför varje sida som någon av webbläsarna hämtar, med den webbläsarens IP-adress och webbläsaruppgifter, på en av AWS:s platser nära den. Adressen till mottagarens sida innehåller länk-ID:t, och det gör adressen till en förfrågningslänk som öppnats i en webbläsare, /s/ och länk-ID:t. Adressen till sidan Be om en fil, /sv/be-om, gör det inte.",
          ],
          [
            "",
            "Varje sida hämtar sina skript från den första gången den behöver dem, så den ser också när du första gången öppnar Skicka-sidan, sidan Be om en fil, Så fungerar det, någon av dess sidor om CLI:t, spåren, ordlistan eller vad som skyddar dig, eller någon av sidorna Integritet, Om Fidant, Villkor, Säkerhet och Appar eller sidan om Slack inne i appen, när någon av er byter språk och vilket språk mottagarens sida eller en förfrågningslänks sida visar. Sidorna Integritet, Om Fidant, Villkor, Säkerhet, Appar och Slack delar en text, så den ser att du öppnade någon av dem, inte vilken. Sidorna som skickar, ber om och tar emot en fil delar också en text, så den texten visar inte vilken av dem du öppnade, men varje sidas eget skript gör det. Varken skriptförfrågningarna eller adressen /sv/skicka visar om du skickar en fil eller en hemlighet: en och samma sida skickar båda, och den hämtar samma skript när den öppnas. Det finns ett undantag. Sidan använder ett litet skript för att kontrollera stora filer, och din webbläsare har det normalt kvar från när sidan öppnades. Om den inte har det hämtar den skriptet igen när du lägger till mer än 4 MiB. Hemligheter är aldrig så stora, så CDN:et ser att du lägger till en fil.",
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
            "Inte kontrollerat än: om adresserna i de rapporterna är de som webbläsarna bad om, som för en mottagares sida eller en förfrågningslänks sida innehåller länk-ID:t, eller namnen på de lagrade sidorna som skickas i stället, som inte innehåller länk-ID:t.",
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
            "Den dekrypterar anslutningen till vår server och ser därför, bara i minnet, varje webbläsares IP-adress och webbläsaruppgifter och alla meddelanden som sidorna utbyter med vår server. Uppkopplingsmeddelandena förblir krypterade, om inte någon klistrar in länken efter ett av våra Slack-kommandon. På sidan Be om en fil passerar avsändarens publika nyckel okrypterad, men den är inte hemlig.",
          ],
          [
            "",
            "Dess åtkomst- och anslutningsloggar är avstängda. AWS sparar hur många förfrågningar, anslutningar och fel den har haft, i upp till 15 månader.",
          ],
          [
            "",
            "Om du började med ett av våra Slack-kommandon: Slacks anrop, med det som skrevs efter kommandot. Om någon lade till vår Slack-app från fidant.se: adressen som Slack skickar tillbaka deras webbläsare till, med engångskoden.",
          ],
          [
            "",
            "Varje minut vårt reläs begäran om sin hemlighet, med reläets adress och publika nyckel, och vår servers svar, som bara reläet kan öppna. Inget av dem innehåller något spår av din överföring.",
          ],
        ],
      },
      log: {
        name: "Vår serverlogg",
        kept: "14 dagar, sedan raderar AWS dem, oftast inom 72 timmar. Antal anslutningar som nekades för att vår server var full: upp till 15 månader",
        never: "Namn, nycklar, IP-adresser eller filinnehåll.",
        lines: [
          [
            "",
            "Korta rader med en fast lista med fält: att en avsändare registrerade sig och hur många länkar, att en mottagare anslöt eller nekades och varför, storleken på varje uppkopplingsmeddelande och vilken väg anslutningen tog. Orsaken till ett nekande är en av: länken har redan använts, den var upptagen (den har kvar en annan sidas anslutning eller en som nyss bröts, en annan sida väntar på den, den har fått för många försök på kort tid eller så väntar redan för många länkar från samma adress), din sida har inte länken, din sida avbröt försöket eller vår server hade precis startat. En länk som öppnas igen efter leveransen nekas som använd. Din sida rapporterar vägen en gång per anslutning, när den öppnas eller så snart sidan kan avgöra den: direkt, STUN, relä eller misslyckad. En länk syns bara med sina 6 första tecken.",
          ],
          [
            "",
            "Att en mottagare lämnade, och att din sida stängdes eller att du rensade en avslutad överföring från den, med hur många länkar den hade. En länk som öppnas efter det nekas som okänd.",
          ],
          [
            "",
            "Om du väljer Skicka ny fil eller hemlighet: en rad om att din sida nu inte erbjuder några länkar. Om en gammal länk öppnas efter det nekar vår server den som okänd, och loggar det.",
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
            "Om vägen mellan webbläsarna bryts under överföringen och mottagarens sida frågar vår server igen: ytterligare en rad varje gång den frågar, en eller två gånger per avbrott, om att en mottagare anslöt, eller om att den nekades som upptagen om länken hade haft 10 anslutningsförsök under den halvminuten eller vår server fortfarande höll kvar avsändarens brutna anslutning, eller, om avsändaren just hade gett upp, en om att den anslöt och en om att avsändaren nekade den, och rader för de nya uppkopplingsmeddelandena. Tillsammans visar de att den här länkens anslutning bröts, och när. De visar inte varför, på vems sida eller om den kom tillbaka.",
          ],
          [
            "",
            "Om en sidas anslutning till vår server bryts under överföringen och sidan ansluter igen: en rad om att den tog tillbaka sin plats, eller om att den nekades. Den visar att en sidas anslutning bröts, och när, men inte vems. Om mottagaren avbröt eller tackade nej innan avsändarens sida var tillbaka kan en rad till följa, om att mottagaren lämnade eller om att avsändaren nekade den, som antyder att det var avsändarens.",
          ],
          [
            "",
            "Om någon lade till vår Slack-app från fidant.se: en rad om att den lades till eller inte, och när, utan något annat.",
          ],
          [
            "",
            "Om vår server är full och nekar en anslutning: en rad om det, och när, utan något om vems den var. Vi sparar antalet nekade anslutningar i upp till 15 månader.",
          ],
          [
            "",
            "När vår server startar eller vårt reläs certifikat får en annan nyckel: en rad med reläets ID, en kontrollsumma av den publika nyckeln och, om vår server hade sett nyckeln där tidigare sedan den startade, en markering om att den kom tillbaka. Ungefär en gång om dagen: en rad med reläets ID och hur många dagar dess certifikat har kvar. De innehåller inga spår av din överföring.",
          ],
          [
            "",
            "Om mottagaren bad om filen på sidan Be om en fil: en rad varje gång sidan börjar vänta på en avsändare, med länkens 6 första tecken. Stängs sidan innan en avsändare ansluter säger ingen rad det. Vid en gruppförfrågan, som samlar in från alla som har länken, kommer samma rader igen för varje svar, under samma 6 tecken: när en avsändares sida öppnas och ansluter, när mottagarens sida väntar på nästa avsändare, när avsändarens sida släpper länken medan personen fyller i formuläret eller när mottagarens sida har stoppat svaret och när avsändaren trycker på Skicka in. Upp till 4 avsändare ansluter samtidigt, så deras rader blandas. Så kan vår server räkna de sidor för att skicka in som öppnats och svaren, och se när vart och ett kom och hur många som skickar samtidigt. Är sidan öppen efter att den slutat samla in kommer samma rader för varje sen avsändare som den säger till att länken har stängts. Länk-ID:n och tidpunkter är inte hemliga.",
          ],
          [
            "",
            "Om avsändarens anslutning till vår server tar slut innan mottagaren har tryckt på Ta emot: en rad om att mottagaren väntar på avsändaren, med länkens 6 första tecken, eller att den nekades som upptagen om någon annan redan väntar på länken. Måste mottagaren ansluta igen under tiden kommer raderna igen. Kommer avsändaren tillbaka i tid följer raderna för en ny anslutning.",
          ],
        ],
      },
      relay: {
        name: "Vårt relä",
        kept: "Inget när trafiken har passerat, utom båda IP-adresserna i minnet om en reläadress som en webbläsare har reserverat inte släpps, till exempel för att webbläsaren kraschade eller tappade nätverket, eller för att reläet nekade begäran om att släppa den: upp till 10 minuter efter det. En tillfällig logg, bara om vi slår på en: högst 7 dagar. Adresser som når det på port 80 medan det förnyar sitt certifikat: ungefär fem veckor",
        never:
          "Nyckeln, filen eller hemligheten. Reläet kan inte låsa upp något av det som passerar.",
        lines: [
          [
            "",
            "Varje webbläsares publika IP-adress, när webbläsaren frågar efter den. De två webbläsarna frågar ungefär samtidigt, så reläet kan oftast se vilka två adresser som hör ihop.",
          ],
          [
            "direct",
            "Om vårt relä är tillgängligt och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat: båda IP-adresserna tillsammans, även om en direkt väg vinner till slut. Båda webbläsarna reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen. Om du tillät reläet för en länk när din sida frågade reserverar mottagarens webbläsare en reläadress så fort den ansluter igen, så reläet kan få veta båda IP-adresserna även då. Om du tillät reläet och din webbläsare har letat klart efter egna adresser inom en halv sekund utan att hitta någon, till exempel för att den är inställd på att bara ansluta via ett relä, reserverar den en reläadress direkt, så reläet kan få veta båda IP-adresserna även då, också om en direkt väg vinner.",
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
          [
            "relay secret",
            "Inte längden på en hemlighet som skickas ensam: de är alla lika stora på nätet. Längden på en som skickas med något annat, eller i ett formulär med fler fält, ingår bara i den avrundade totalstorleken.",
          ],
          [
            "",
            "Ingen logg över trafiken. Vi slår bara på en för att rätta ett fel eller stoppa missbruk, med anslutningstider, IP-adresser och datamängder, också för webbläsare som bara frågar efter sin adress. Den stänger av sig själv och raderas inom 7 dagar.",
          ],
          [
            "",
            "Medan reläet förnyar sitt certifikat, några sekunder ungefär varannan månad, loggar det adresserna som når det på port 80. De kommer från Let's Encrypts kontroller och skannrar på internet, aldrig från webbläsarna i en överföring, och raderas inom ungefär fem veckor.",
          ],
          [
            "",
            "Sin egen nuvarande och förra hemlighet, som inte innehåller några spår av din överföring.",
          ],
          [
            "",
            "Den privata nyckeln till sitt certifikat, som den skyddar sina krypterade anslutningar med och som ger den dess hemlighet från vår server. Den innehåller inga spår av din överföring.",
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
            "AWS:s loggar över de anrop vi gör till dess tjänster registrerar varje gång summorna sparas och behåller det i 90 dagar. AWS säger inte om loggarna också innehåller själva summorna, så vi utgår från att de gör det.",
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
            "Om anslutningen bryts medan filen kommer fram: det som hann komma fram, i sidans minne eller i filen eller mappen de valde att spara till, så att Försök igen, eller en ny anslutning som sidan själv gör efter avbrottet, kan fortsätta därifrån. Om allt hade kommit fram och kontrollsumman stämde behåller sidan det som mottaget. En del av filen behåller sidan också medan avsändaren är borta eller länken inte är aktiv, och kastar den till exempel om en kontroll inte går igenom eller länken redan har använts. När fliken stängs eller laddas om försvinner det som låg i minnet. Vad webbläsaren då gör med en ofärdig fil från sparadialogen har vi inte testat än.",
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
            "När anslutningen har öppnats och avsändarens sida kan avgöra vilken väg den går: ett slumpmässigt värde från vår server, bara i sidans minne, så att sidan kan ta tillbaka sin plats om dess anslutning till vår server bryts. Ett nytt ersätter det varje gång sidan tar tillbaka sin plats, och det försvinner när överföringen slutar eller fliken stängs.",
          ],
          [
            "",
            "En logg över spåren efter den här överföringen, under Spår: när deras sida såg varje händelse, vilken del som har vad, de första 6 tecknen i länk-ID:t och vägen. Aldrig ett filnamn, en nyckel eller en IP-adress. Bara i sidans minne och skickas aldrig, tills de lämnar webbplatsen, stänger fliken eller laddar om den.",
          ],
          [
            "",
            "När en överföring är avslutad och de går till en annan sida på webbplatsen erbjuder en rad längst ner där Rensa det. Då försvinner redan där allt här som finns i sidans minne eller flikens sessionslagring, också en fil eller hemlighet som de inte har sparat. Den rör inte det som webbläsaren sparar: historik, med länken, webbplatsikoner, sparad session, nedladdningar, deras urklipp, notiser och, tills de laddar om eller stänger fliken, adressen som fliken öppnades på, för en länk med dess nyckel. Länkens ID finns också kvar i flikens minne tills dess.",
          ],
          [
            "",
            "Flikens ikon som den senast var, en grön prick medan överföringen pågick eller en fil väntade på att laddas ner, en bock därefter, loggan medan sidan höll kvar ett svar på en förfrågan, eller en röd stoppskylt där sidan behövde en säker anslutning, bland webbläsarens sparade webbplatsikoner, bredvid historikposten för varje sida fliken visade, länken också, tills historiken rensas. I vårt test på en dator sparade Chrome den senaste ikonen, Firefox och Safari verkade bara spara den som en sida öppnades med, och ett privat fönster i dem sparade ingen. Andra webbläsare har inte testats. Om de valt Ljust eller Mörkt under Tema visar en logga som sparas där det valet, som webbläsaren ändå sparar.",
          ],
          [
            "",
            "Om de tillåter notiser: en notis när något är redo att tas emot, när de ska välja var det ska sparas, när kontrollnumret är klart, när det har kommit fram och när det inte togs emot, som deras enhets notislista visar och sparar. Den säger bara vilket av dessa tillfällen det är och, när det har kommit fram, om det fanns en fil med och, om inte, om det var en hemlighet, flera eller svaren på en förfrågan, aldrig ett filnamn, en persons namn, en länk eller en nyckel.",
          ],
          [
            "",
            "Om de bad om filen på sidan Be om en fil: förfrågans nycklar, förfrågningslänken, det den ber om med sina etiketter och alternativ, deras namn om de har angett det, avsändarens publika nyckel och dess fingeravtryck, på en länk med kontrollnummer den aktuella anslutningens nummer och deras svar för den avsändaren och, när sidan tog emot svaret utan deras klick, allt som avsändaren skickade, eller av ett större svar texterna och, i en webbläsare som inte kan spara direkt till disk, filerna, eller, vid en gruppförfrågan, varje svars texter och filer med avsändarens namn, bara i flikens minne, tills fliken stängs eller laddas om, de tar bort länken eller de gör en ny förfrågan. Deras namn finns kvar tills fliken stängs eller laddas om. En fil som sidan tog emot utan deras klick, eller en grupps fil, hamnar på deras disk först när de trycker på Ladda ner, och då där webbläsaren sparar nedladdningar. Filerna i ett större svar sparas där de valde, eller i mappen de valde, eller, i en webbläsare som inte kan spara direkt till disk, där webbläsaren sparar nedladdningar. En förfrågningslänk eller mallänk de kopierade ligger kvar i urklippet. Sidans adress, /sv/be-om, innehåller inget länk-ID och ingen nyckel. Om de öppnade sidan från en mallänk finns också mallens etiketter och alternativ och, om den är för en grupp, det valet och ett eventuellt antal svar den slutar efter, efter #t= i adressfältet och webbläsarens historik. Var de än sparar eller delar en mallänk, till exempel i ett bokmärke, en anteckning eller en chatt, kan alla som läser den läsa allt det, men den innehåller varken deras namn eller någon nyckel och kan inte öppna en förfrågan. Om de tillåter notiser säger en också när ett svar hålls kvar tills de har kontrollerat avsändaren, utan att säga något om svaret.",
          ],
          [
            "",
            "Om de bad om filen på sidan Be om en fil: en logg för varje förfrågningslänk, under Logg på dess kort: när den öppnades, anslöt, misslyckades eller tog emot något och, vid en gruppförfrågan, vilken avsändare det var, som ett nummer, med den publika nyckeln för varje avsändare som öppnade länken medan den samlade in, även om den sedan inte anslöt, så att numret förblir detsamma. Loggen innehåller aldrig ett namn, en länk, ett filnamn eller en IP-adress. Vid en gruppförfrågan minns sidan också varje avsändares nyckel med kontrollsumman och avsändarens namn för det senaste svar den listade från den nyckeln, så att ett svar som kommer igen listas en gång. Allt detta finns bara i flikens minne och skickas aldrig, tills de tar bort länken, gör en ny förfrågan, stänger fliken eller laddar om den.",
          ],
          [
            "",
            "Om de bad om filen på sidan Be om en fil: den första avsändare som ansluter till förfrågningslänken får veta deras IP-adresser, att sidan är öppen, förfrågans etiketter och alternativ och deras namn, om de har angett det, vem den än är. Tills sidan tar emot ett svar, av sig själv för ett med upp till 32 MiB filer eller när de trycker på Ta emot, gäller det också varje avsändare som ansluter efter den. Vid en gruppförfrågan gäller det varje avsändare som ansluter medan länken samlar in, varje gång. Därefter får en sen avsändare bara veta att länken har stängts, att sidan är öppen och om den har avsändarens eget senaste svar.",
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
          [
            "secret",
            "Inte längden på en hemlighet som skickas ensam: de är alla lika stora på nätet. Längden på en som skickas med något annat, eller i ett formulär med fler fält, ingår bara i den avrundade totalstorleken.",
          ],
          [
            "",
            "Om mottagaren bad om filen på sidan Be om en fil: ett krypterat meddelande av fast storlek från deras sida varje gång en avsändare ansluter, som visar att det är en förfrågan men inget om dess etiketter eller alternativ eller om mottagaren har angett ett namn.",
          ],
        ],
      },
    },
  },
};
