// Swedish text of /how's technical detail, which only those pages load (cli-sv.ts, traces-sv.ts, glossary-sv.ts and protect-sv.ts hold the parts of /how/cli, /how/traces, /how/tech and /how/risks). The rest is in
// site-sv.ts, site-transfer-sv.ts and site-info-sv.ts.
// Same keys as en.ts.

import type { Technical } from "./en.ts";
import type { Section } from "./site-en.ts";

export const sv: { technical: Technical } = {
  // En läsarversion av docs/how-fidant-works/, som är källan. Ändra båda tillsammans.
  technical: {
    sections: {
      request: {
        heading: "Att be om en fil",
        body: [
          "Sidan Be om en fil vänder på länken. Mottagarens sida gör en förfrågningslänk av formen https://fidant.se/s/<länk-ID>#<publik nyckel> och väntar på den, och den som har länken, till exempel ett CI-jobb, skickar det förfrågan ber om till den, upp till 10 filer, texter och val, med fidant submit eller på förfrågningslänkens egen sida. Om du öppnar en förfrågningslänk i en webbläsare, på /s/<länk-ID>, ser CDN:et länk-ID:t, och länken, som inte innehåller någon hemlighet, blir troligen kvar i webbläsarens historik.",
          "Sidan gör ett eget nyckelpar, vars privata nyckel webbläsaren inte låter den läsa ut. Delen efter # är bara den publika nyckeln, så förfrågningslänken innehåller ingen hemlighet. Avsändaren gör ett eget nyckelpar och skickar sin publika nyckel till sidan via vår server, okrypterad, före alla andra uppkopplingsmeddelanden. Sedan räknar båda sidor fram samma hemlighet ur sin egen privata nyckel och den andras publika, med ECDH och HKDF-SHA-256, och därifrån går överföringen som med vilken länk som helst. Vår server skickar vidare avsändarens publika nyckel, men kan inte räkna fram hemligheten ur de två publika nycklarna.",
          "Vår server håller kvar var och en av sidans förfrågningar tills en avsändare ansluter till dess länk, utan tidsgräns, så länge sidans anslutning är öppen. Under tiden sparar den länk-ID:t, ett slumpat försöks-ID och hur många länkar som väntar från den IP-adressen, och den loggar en rad om att en länk väntar, med de 6 första tecknen i länk-ID:t. Ett formulär kan ha flera länkar, upp till 8 som väntar samtidigt, var och en en egen förfrågan med ett eget nyckelpar. Vår server ser då flera länk-ID:n som väntar från en IP-adress samtidigt, och kan se att de troligen hör till en person. Tar du bort en länk slutar den vänta, och länken fungerar inte längre. Förfrågningarna finns bara i fliken: stänger eller laddar du om den tar de slut, och likaså om webbläsaren söver fliken i bakgrunden.",
          "Innan sidan gör länken anger du vad du ber om: upp till 10 filer, texter och val ur en lista med alternativ som du skriver, var och en med en etikett som avsändaren ser. Du kan också ange ditt namn, som avsändaren ser markerat som inte verifierat. Namnet, etiketterna och alternativen finns inte i förfrågningslänken och passerar aldrig vår server. Varje gång en avsändare ansluter skickar sidan namnet, etiketterna och alternativen till den inne i den krypterade anslutningen, i ett meddelande av fast storlek, så att näten och vårt relä inte kan se hur många etiketterna och alternativen är, hur långa de är eller om du har angett ett namn. En förfrågningslänk som öppnas i en webbläsare ansluter så fort den öppnas och visar fälten att fylla i när etiketterna har kommit fram. Varje svar skickas som en krypterad fil med en kort lista före sig, som när en fil skickas. Ett svar med upp till 32 MiB filer, och en grupps svar, stannar i din sidas minne. När listan har visat att filerna i ett större svar är det du bad om hamnar de på en plats eller i en mapp som du väljer, i en webbläsare som kan det, som vid en vanlig sändning. Din sida kontrollerar varje svar mot det du bad om innan den talar om för avsändaren att det har kommit fram. Svaret på ett val skickas som en text med de valda alternativen, och din sida kontrollerar det mot alternativen du skrev innan den talar om för avsändaren att det har kommit fram. Om avsändaren svarar med något annat, till exempel en fil när du bad om en text, eller ett alternativ som du inte erbjöd, släpper sidan inte in svaret och behåller ingenting. För att be om samma saker igen kopierar sidan formuläret som en mallänk, som du sparar eller delar: /request#t= följt av etiketterna och alternativen och, om du har valt En grupp, det valet och antalet svar, om du har satt det under 100. Den innehåller ingen nyckel och kan inte öppna en förfrågan, webbläsare skickar aldrig delen efter #, och alla som läser länken kan läsa dina etiketter och alternativ och det antalet, och se om den är för en grupp, men inte läsa ditt namn.",
          "Sidan tar emot den första avsändare som ansluter, utan att fråga dig, så den avsändaren får veta dina IP-adresser från uppkopplingen, att sidan är öppen, dina etiketter och alternativ och ditt namn, om du har angett det, vem den än är. Den som kan läsa förfrågningslänken kan ansluta först, läsa dina etiketter och alternativ och ditt namn och skicka en egen fil till dig. Sidan tar också emot det första svaret med upp till 32 MiB filer till sitt minne utan att fråga dig, utom när ett fingeravtryck eller kontrollnummer som du kontrollerar håller kvar det, och listar varje fil med en knapp, Ladda ner, och visar varje text. En fil hamnar på din disk först när du trycker på Ladda ner, och tills dess frågar sidan innan du stänger fliken. Ett större svar väntar på att du trycker på Ta emot eller Tacka nej.",
          "När sidan tar emot ett svar, av sig själv eller när du trycker på Ta emot, eller du svarar på kontrollnumret på en länk som ber om det, kopplar den bara ihop sig med den avsändarens nyckel. Innan dess hindrar en avsändare som ansluter och försvinner, till exempel en förfrågningslänk som öppnats av misstag, ingenting, och nästa avsändare som ansluter får också dina etiketter och alternativ och ditt namn, om du har angett det. När sidan har tagit emot ett svar eller du har svarat på kontrollnumret släpper den inte in en annan nyckel och säger att en annan avsändare anslöt. Om jobbet som skickar filen till dig kördes igen, med en ny nyckel, släpper Vänta på en ny avsändare in det. Om sidan inte släpper in ett svar kan vilken avsändare som helst ansluta igen. När 5 anslutningar har tagit slut på en länk för en person ansluter sidan igen först när du klickar på Försök igen, om sidan inte redan har tagit emot ett svar eller du har svarat på kontrollnumret. Då ansluter den fortfarande till den avsändaren, men visar inga fler kontrollnummer.",
          "En avsändare visar ett fingeravtryck av sin nyckel, 22 tecken långt: fidant submit skriver ut det, och förfrågningslänkens sida visar det under Skicka in, och därefter på kortet för det avsändaren skickar in. Klistra in det på sidan, så säger sidan om avsändaren den är ansluten till är just det jobbet. Så länge det inte stämmer, eller bara en del av det finns där, håller sidan svaret och Ta emot är avstängt. När det stämmer tar sidan emot ett svar med upp till 32 MiB filer, och det gör den också när du tömmer fältet, utom när länken ber om ett kontrollnummer som du inte har bekräftat. I samma fall slås Ta emot på för ett större. Klistra in det innan avsändaren svarar. Utan fingeravtrycket skulle en fientlig server, eller någon som läst förfrågningslänken, kunna ta jobbets plats utan att det syns. Inte ens då skulle de kunna läsa jobbets fil, eftersom jobbets hemlighet beror på båda publika nycklarna.",
          "För en länk till en person kan du också välja Kontrollnummer när du lägger till den, som på skicka-sidan. Avsändaren ser då sex siffror från just den anslutningen: förfrågningslänkens sida visar dem under Skicka in, och därefter på kortet för det avsändaren skickar in, och fidant submit skriver ut dem. Din sida visar sina egna sex siffror i en dialogruta och frågar om avsändaren ser samma. Om någon satt emellan skulle numren skilja sig. Tills du säger att de stämmer, eller det inklistrade fingeravtrycket stämmer, tar sidan inte emot något som den avsändaren skickar, inte ens ett svar med upp till 32 MiB filer, och Ta emot och Ladda ner är avstängda. Ditt svar gäller den avsändarens nyckel, så du får inte frågan igen när samma avsändare ansluter på nytt. En ny avsändare släpps inte in förrän du trycker på Vänta på en ny avsändare, och får då frågan. Din kontroll skyddar inte avsändaren: om förfrågningslänken byttes ut innan den nådde dem går det de skickar till den som bytte ut den, om de inte också jämför numret.",
          "Det kan avsändaren göra på varje länk till en person, oavsett om du valde Kontrollnummer. Förfrågningslänkens sida har samma val ovanför Skicka in, och börjar på Länk, eller på Kontrollnummer när din länk ber om ett. Med Kontrollnummer lämnar inget av det avsändaren fyller i deras sida, inte ens en fils namn eller storlek, förrän de säger att numren stämmer. fidant submit --check frågar samma sak i en terminal. Därför visar din sida numret för den aktuella anslutningen på varje kort för en person tills den tar emot ett svar: om avsändaren ber om det läser du upp det, i telefon eller på plats, inte i meddelandena som länken kom i. Om det stämmer går det de skickar bara till sidan eller CLI:t hos den de jämförde med. Det visar inte vem den personen är. Om länken byttes ut visar din sida ett annat nummer, eller inget, och då ska de inte skicka: de väljer Det skiljer sig och ber dig om en ny länk på ett annat sätt. Den som bytte ut den får ändå veta avsändarens IP-adresser. Med Länk, i ett CI-jobb och på en grupplänk kontrollerar inget detta.",
          "Namnet som avsändaren ger sig själv kontrolleras inte. När det du bad om har kommit fram slutar sidan vänta, och förfrågningslänken fungerar inte längre.",
          "För varje länk väljer du också vem som skickar in: en person, som ovan, eller en grupp. En gruppförfrågan passar till exempel för en lunchbeställning eller underskrivna blanketter från en klass: alla som har länken kan skicka in, så ofta de vill. Sidan tar emot varje svar utan att fråga dig, med upp till 32 MiB filer i det, och listar det med namnet som avsändaren skrev, markerat som inte kontrollerat: varje text som vanlig text, och varje fil med namn och storlek och en knapp, Ladda ner. Om anslutningen bryts just när sidan bekräftar ett svar kan avsändarens sida eller CLI skicka det igen. Sidan känner då igen det på avsändarens nyckel, svarets kontrollsumma och namnet, och listar det bara en gång. En fil stannar i sidans minne och hamnar på din disk först när du trycker på Ladda ner. Sidan tar emot upp till 4 avsändare samtidigt och väntar på fler tills du trycker på Sluta samla in, den har fått så många svar som du valde för länken, högst 100, flikens grupplänkar tillsammans har mer än 480 MiB filer, vilket stoppar dem alla, eller fliken stängs. Den har inget nyckelfingeravtryck och håller sig inte till en avsändare, så varje avsändare som ansluter medan länken samlar in får veta dina IP-adresser, dina etiketter och alternativ och ditt namn, om du har angett det, varje gång. En förfrågningslänk till en grupp som öppnas i en webbläsare släpper länken medan den som öppnat den fyller i formuläret och ansluter igen när hen trycker på Skicka in. En femte avsändare väntar tills någon av de fyra är klar. Vår server håller dem som väntar i kö, och i regel står den som har väntat längst på tur. En avsändare som ansluter har 2 minuter på sig att börja skicka, och sedan måste varje minut ge 1 MiB eller slutet av svaret. Annars stoppar sidan det, och platsen blir ledig igen. När länken har stängts talar sidan om det för sena avsändare, krypterat för var och en av dem och utan att ansluta till dem: varken vår server eller någon annan som har länken kan säga det i sidans ställe. Sidan slutar med det när du tar bort länken, gör en ny förfrågan eller stänger fliken, och bara de 2 nyaste stängda länkarna på en sida gör det, när de öppna länkarna lämnar plats. Vår server ser att länken inte tar emot fler svar. Sidan talar om för vår server att länken är till en grupp, så att den kan koppla ihop flera avsändare med den samtidigt. Serverns logg visar, under samma 6 första tecken i länk-ID:t, när varje sida för att skicka in öppnades och när varje svar kom, så vår server kan räkna dem och se hur många som skickar samtidigt. Länk-ID:n och tidpunkter är inte hemliga.",
        ],
      },
      connFind: {
        heading: "Så hittar de varandra",
        items: [
          "Din sida berättar för vår server vilka länkar den väntar på.",
          "När mottagaren öppnar sin länk frågar deras sida vår server efter den länken.",
          "Vår server kopplar ihop en mottagarsida i taget med en länk och säger till båda sidorna.",
        ],
        body: [],
      },
      connMessages: {
        heading: "Vad vår server skickar vidare",
        items: [
          "De två webbläsarna kommer överens om hur de ska ansluta genom några små meddelanden som vår server skickar vidare.",
          "Meddelandena är låsta med en nyckel från länken, så vår server kan inte läsa eller ändra dem, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          "Det hindrar också vår server från att ställa sig mellan de två webbläsarna, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
        ],
        body: [],
      },
      connNumber: {
        heading: "Kontrollnumret",
        items: [
          "Om du slår på det visar båda skärmarna sex siffror.",
          "Mottagaren läser upp sina, och du kontrollerar att de stämmer med dina.",
          "Om någon satt mellan de två webbläsarna skulle numren skilja sig.",
          "Ingenting om filen skickas förrän ni båda har sagt att numren stämmer.",
        ],
        body: [],
      },
      connDrop: {
        heading: "Om anslutningen bryts",
        items: [
          "Båda sidorna ansluter till vår server igen av sig själva.",
          "Om vägen mellan webbläsarna bryts letar de efter en ny och fortsätter där de var.",
          "Om ingen väg kommer tillbaka inom 30 sekunder fortsätter Försök igen nedladdningen av en fil, om inte allt redan hade kommit fram.",
        ],
        body: [],
      },
      dirLocal: {
        heading: "På samma nätverk",
        items: [
          "När båda webbläsarna är på samma lokala nätverk ansluter de över sina lokala adresser.",
          "Filen går direkt mellan dem. Vår server och vårt relä ser ingenting av den.",
          "Varje webbläsare frågar ändå vår STUN-tjänst om sin offentliga adress.",
        ],
        body: [],
      },
      dirPublic: {
        heading: "Via offentliga adresser",
        items: [
          "Varje webbläsare frågar vår STUN-tjänst om sin offentliga adress.",
          "Filen går sedan direkt mellan webbläsarna över internet.",
          "Din sida visar vilken väg en anslutning tar, om den kan avgöra det.",
        ],
        body: [],
      },
      dirSees: {
        heading: "Vad varje sida ser",
        items: [
          "Varje webbläsare ser den andras IP-adress, precis som i ett videosamtal.",
          "Vår STUN-tjänst ser varje webbläsares offentliga IP-adress och kan oftast se vilka två som hör ihop.",
          "Om ingen direkt väg ansluter inom 3 sekunder efter att mottagaren har svarat lägger webbläsarna till reläet, om du har tillåtit det.",
        ],
        body: [],
      },
      routesDirect: {
        heading: "De direkta vägarna",
        body: [
          "När båda webbläsarna är på samma lokala nätverk ansluter de över sina lokala adresser. Filen går direkt mellan dem, och vår server och vårt relä ser ingenting av den. Varje webbläsare frågar ändå vår STUN-tjänst om sin offentliga adress. Ett test i vår testsvit sätter båda webbläsarna på ett simulerat nätverk och kontrollerar att de ansluter över sina lokala adresser och att inget lämnar det nätverket utom webbläsarnas anslutningar till vår server och deras STUN-frågor.",
          "Varje webbläsare frågar vår STUN-tjänst om sin offentliga adress. Filen går sedan direkt mellan webbläsarna över internet.",
        ],
        subheads: ["På samma nätverk", "Via offentliga adresser"],
      },
      relWhen: {
        heading: "När det används",
        items: [
          "Vissa nätverk kan inte ansluta direkt till varandra. Det är vanligt på mobildata och kontorsnätverk.",
          "Då kan trafiken gå via vårt TURN-relä i stället.",
          "Webbläsarna lägger oftast till reläet när ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat. En direkt väg kan fortfarande vinna efter det.",
        ],
        body: [],
      },
      relAllow: {
        heading: "Du bestämmer",
        items: [
          "Reläet är avstängt tills du tillåter det.",
          "Bocka i ”Använd vårt relä vid behov” före sändningen för att tillåta det för hela sändningen.",
          "Annars frågar din sida dig, med ett ljud, när en länk inte kan ansluta direkt. Du kan tillåta det för just den länken.",
          "Din webbläsare upprätthåller också valet själv, så långt den kan. En modifierad mottagare kan fortfarande skicka sin egen sida via ett relä.",
        ],
        body: [],
      },
      relSees: {
        heading: "Vad reläet ser",
        items: [
          "Reläet skickar vidare krypterade paket. Det kan inte dekryptera dem och sparar dem inte.",
          "Det får aldrig nyckeln.",
          "Det ser varje webbläsares IP-adress och ungefär hur mycket som skickas.",
        ],
        body: [],
      },
      relOff: {
        heading: "När månadens budget tar slut",
        items: [
          "När den uppskattade kostnaden för månadens trafik genom reläet når vår budget stängs reläet och vår STUN-tjänst av.",
          "De förblir avstängda tills månaden är slut, om vi inte slår på dem igen tidigare.",
          "Till dess ansluter en ny överföring bara där den kan utan dem, till exempel på samma lokala nätverk.",
        ],
        body: [],
      },
      trServer: {
        heading: "Vår server och vårt relä",
        items: [
          "De har det de ser i minnet eller i korta loggar.",
          "Några summor sparas längre: trafiken per månad, och hur många anslutningar vår server nekade för att den var full.",
          "Vad de ser beror på hur du skickar. Utforskaren nedan visar varje spår och hur länge det sparas.",
        ],
        body: [],
      },
      trAws: {
        heading: "AWS",
        items: [
          "CDN:et som levererar våra sidor och lastbalanseraren framför vår server har sina loggar över förfrågningar avstängda.",
          "CDN:ets brandvägg har AWS:s säkerhetsanalys avstängd. AWS slår på den som standard, och den sparar fullständiga loggar över förfrågningar.",
          "Förfrågningar till våra sidor under minuterna då vi flyttade till CDN:et, den 1 december 2026, kan finnas kvar i säkerhetsanalysens loggar tills AWS raderar dem efter 30 dagar.",
          "AWS sparar hur många förfrågningar CDN:et och lastbalanseraren har haft.",
          "CDN:ets egna rapporter sparar sammanfattningar av sidladdningar i 60 dagar, till exempel de mest hämtade sidadresserna, utan IP-adresser.",
          "CDN:ets abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
        ],
        body: [],
      },
      trBrowsers: {
        heading: "De två webbläsarna",
        items: [
          "Varje webbläsare har några spår kvar av överföringen, som utforskaren nedan listar.",
          "Mottagaren har filen.",
        ],
        body: [],
      },
      protSafe: {
        heading: "Det som skyddar din fil",
        items: [
          "Din webbläsare krypterar filen med en nyckel från länken. Vår server, vår värd och vårt relä kan inte läsa den, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          "Meddelandena för uppkopplingen är också låsta, så vår server kan inte ställa sig mellan de två webbläsarna, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          "Filens namn och exakta storlek skickas bara krypterade.",
          "Varje del är numrerad och kontrolleras, och hela filen kontrolleras i slutet.",
        ],
        body: [],
      },
      protSite: {
        heading: "Själva webbplatsen",
        items: [
          "Bara HTTPS, inga kakor, inga spårare och ingen kod från andra webbplatser.",
          "Inga konton och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se.",
          "Reläet är avstängt tills du tillåter det.",
        ],
        body: [],
      },
      protLimits: {
        heading: "Det här kan den inte skydda mot",
        items: [
          "Den som får tag på en länk kan öppna det som finns bakom den tills den har använts.",
          "Din webbläsare kör den kod vi levererar. Annan kod skulle kunna läsa filer, och webbläsare kan ännu inte kontrollera att den stämmer med den publika koden.",
          "Skadlig kod på någon av datorerna kan läsa filen innan den krypteras eller efter att den dekrypterats.",
          "Den andra webbläsaren, vår server, vårt relä samt AWS:s CDN och lastbalanserare ser IP-adresser.",
          "Fidant har ännu inte granskats av någon oberoende part.",
        ],
        body: [],
      },
      protPlanned: {
        heading: "Kommer: verifierade överföringar",
        items: [
          "Inte byggt ännu.",
          "Mottagaren ska signera ett kvitto med BankID innan den kan öppna filen.",
          "Händelser ska sparas i en granskningslogg som gör manipulation synlig.",
        ],
        body: [],
      },
      linkParts: {
        heading: "Det här finns i länken",
        items: [
          "fidant.se/r/: adressen till mottagarsidan.",
          "Länk-ID:t, som vår server använder för att koppla ihop de två webbläsarna.",
          "Efter tecknet #, hemligheten som nycklarna görs av. Webbläsare skickar inte den delen till servrar när de öppnar länken.",
        ],
        body: [],
      },
      linkPerPerson: {
        heading: "En länk per person",
        items: [
          "Varje mottagare får en egen länk, med en egen nyckel.",
          "En sändning kan gå till upp till 256 personer.",
          "En länk fungerar tills filen har kommit fram, och bara medan din sida är öppen.",
          "Innan dess kan den öppnas igen, till exempel efter en bruten anslutning.",
        ],
        body: [],
      },
      linkWho: {
        heading: "Vem som kan se nyckeln",
        items: [
          "Alla som kan läsa kanalen du skickar länken via, till exempel en chatt- eller mejltjänst.",
          "Slack, när du lägger upp länken med ”Posta i #kanal” från en sida som öppnats i Slack.",
          "Vi, bara om du klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
        ],
        body: ["Skicka varje länk bara till den den är till, via en kanal du litar på."],
      },
      encLocks: {
        heading: "De två låsen",
        items: [
          "Fidants eget lås: din webbläsare krypterar filen med en nyckel från länken, och bara den som har länken kan dekryptera den.",
          "Anslutningens lås: WebRTC, tekniken webbläsare använder för videosamtal, krypterar också anslutningen mellan de två webbläsarna.",
          "Fidant litar inte bara på anslutningens lås, så filen är låst även genom vårt relä.",
        ],
        body: [],
      },
      encKey: {
        heading: "Var nyckeln kommer ifrån",
        items: [
          "Länken bär en hemlighet efter tecknet #. Webbläsare skickar inte den delen till någon server när de öppnar länken.",
          "Varje webbläsare gör två nycklar av den: en låser meddelandena för uppkopplingen, den andra låser filen.",
          "Sidan kan använda nycklarna men inte läsa ut dem.",
          "Varje nytt försök använder en ny filnyckel.",
        ],
        body: [],
      },
      encChanged: {
        heading: "Om något ändras på vägen",
        items: [
          "Filen skickas i numrerade delar, och varje del kontrolleras när den kommer fram.",
          "En del som saknas, kastas om, upprepas eller ändras stoppar överföringen.",
          "Ingen del skickas förrän mottagaren har sagt ja till filen.",
          "När den sista delen har kommit fram kontrollerar mottagarens webbläsare att filen är exakt den du skickade.",
        ],
        body: [],
      },
      onComputerSecret: {
        heading: "I din webbläsare",
        items: [
          "Du skriver eller klistrar in hemligheten. Den stannar på din dator och laddas inte upp någonstans.",
          "Textrutan ber din webbläsare att stänga av stavningskontroll, autokorrigering och förslag för den.",
          "Din webbläsare gör en länk till varje mottagare, med en slumpmässig nyckel i.",
          "När mottagaren väljer Ta emot krypterar din webbläsare hemligheten och skickar den.",
          "Nycklarna finns i din webbläsares minne och i länkarna du delar.",
        ],
        body: [],
      },
      onComputer: {
        heading: "I din webbläsare",
        items: [
          "Du väljer en fil. Den stannar på din dator och laddas inte upp någonstans.",
          "Din webbläsare gör en länk till varje mottagare, med en slumpmässig nyckel i.",
          "När mottagaren tackar ja läser din webbläsare filen i små delar, krypterar varje del och skickar den.",
          "Nycklarna finns i din webbläsares minne och i länkarna du delar.",
        ],
        body: [],
      },
      sentFile: {
        heading: "Det här skickas",
        items: [
          "Själva filen, i små krypterade delar.",
          "Dess namn, storlek och typ, krypterade.",
          "Namnet du angav som avsändare, krypterat.",
        ],
        body: [
          "Mottagaren ser ditt namn och storleken och väljer Ta emot eller Tacka nej. Först då ser de filens namn och typ och sparar den.",
        ],
      },
      sentSecret: {
        heading: "Det här skickas",
        items: [
          "Hemligheten, krypterad och utfylld: ensam till en fast storlek, så att dess längd inte syns, eller tillsammans med det du skickar med den.",
          "Ett fast namn och en typ som visar att det är en hemlighet, krypterade.",
          "Namnet du angav som avsändare, krypterat.",
        ],
        body: [
          "Mottagaren ser ditt namn och väljer Ta emot eller Tacka nej. Ta emot visar hemligheten som text.",
        ],
      },
      parts: {
        heading: "Delarna",
        body: [
          "Webbappen körs i avsändarens och mottagarens webbläsare och sköter krypteringen. Amazon CloudFront, nätverket för innehållsleverans (CDN) hos Amazon Web Services (AWS), levererar webbappens filer från en plats nära varje besökare. Vår server i Stockholm skickar vidare meddelanden för att koppla upp avsändare och mottagare, över en WebSocket, och levererar inga sidor. Den körs hos AWS, bakom en lastbalanserare från AWS som dekrypterar anslutningen till vår server och skickar den vidare. Vårt relä, på en egen maskin i Stockholm, talar om för båda sidor vilken offentlig adress de har (STUN). Om avsändaren tillåter det och reläet är tillgängligt skickar reläet också vidare krypterad trafik (TURN). Det sker oftast när de två sidorna inte har nått varandra direkt 3 sekunder efter att mottagaren har svarat.",
          "Det finns inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se, som finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Webbappens filer ligger i en lagringsplats hos AWS som inte innehåller något annat. Servern har det den vet om sidor och överföringar bara i minnet, förutom raderna den loggar. Hemligheten som reläets hemlighet kommer från förvaras i AWS:s tjänst för hemligheter, som lämnar den till servern varje gång den startar, och servern har den bara i minnet. Vi kan också läsa den i den tjänsten, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Den ger tillgång till vårt relä, inte till någon fil. Reläet har sin nuvarande och sin förra hemlighet i en liten databasfil.",
          "Allt är öppen källkod, så varje påstående på den här sidan går att kontrollera mot koden.",
        ],
        subheads: ["Vad som körs var", "Vad som sparas", "Öppen källkod"],
        link: ["Koden på GitHub", "https://github.com/fidant-labs/fidant"],
      },
      link: {
        heading: "Länken",
        body: [
          "För varje mottagare skapar avsändarens webbläsare en länk av formen https://fidant.se/r/<länk-ID>#<hemlighet>. Länk-ID:t är 16 slumpmässiga byte och hemligheten 32 slumpmässiga byte, båda från webbläsarens kryptografiska slumptalsgenerator.",
          'Länk-ID:t är bara ett namn på länken: vår server använder det för att koppla ihop avsändaren med mottagaren, och CDN:et ser det i adressen till mottagarens sida och till en förfrågningslänks sida. Hemligheten står i fragmentet, delen efter #, som webbläsare inte skickar till servrar när de öppnar adressen. Webbplatsen säger också åt webbläsare att inte skicka sidans adress vidare till andra webbplatser. Appen skickar aldrig hemligheten någonstans, om du inte klickar på ”Posta i #kanal” på en sida som öppnats från ett av våra Slack-kommandon, som skickar länken till Slack. Annars tar den bara fram nycklar ur hemligheten och håller mottagarsidans första adress, med hemligheten, i minnet. Det gör att fältet "Gå tillbaka" kan föra dig tillbaka till en överföring som inte är klar. Länken i fältet har bara sökvägen; när du följer den hamnar hemligheten i adressfältet igen.',
          "Varje mottagare får ett eget länk-ID och en egen hemlighet, så en mottagares länk säger ingenting om någon annans.",
        ],
        subheads: ["Formen", "Vad som ser vilken del", "En per mottagare"],
      },
      keys: {
        heading: "Nycklar",
        body: [
          "Två nycklar tas fram ur hemligheten med HKDF-SHA-256. Båda är AES-256-GCM-nycklar som webbläsaren markerar som icke-exporterbara: sidan kan använda dem men inte läsa ut dem.",
          "Signalnyckeln krypterar meddelandena för uppkopplingen. Dess salt är länk-ID:t.",
          "Filnyckeln krypterar varje ram mellan de två ändarna utom den första, INIT, som bara innehåller det slumpmässiga överförings-ID:t. Filnyckelns salt består av två slumpmässiga värden: det överförings-ID:t, som avsändaren väljer för varje försök, och ett försöks-ID som mottagarens sida väljer för varje ny anslutning. Därför använder varken en omstartad överföring eller en återuppspelad första ram samma nyckel och nonce två gånger.",
        ],
        subheads: ["Två nycklar", "Signalnyckeln", "Filnyckeln"],
      },
      signal: {
        heading: "Så kopplas webbläsarna ihop",
        body: [
          "Avsändarens sida öppnar en WebSocket mot vår server och anmäler sina länk-ID:n. När mottagaren öppnar sin länk ansluter deras sida med länk-ID:t och ett slumpmässigt försöks-ID, nytt för varje sidladdning och varje nytt försök. Servern kopplar ihop högst en mottagarsida med en länk åt gången och meddelar båda sidor.",
          "Sedan sätter webbläsarna upp en WebRTC-anslutning. Erbjudandet, svaret och nätverkskandidaterna krypteras med signalnyckeln innan de når vår server. Varje meddelande är knutet till sin länk, sitt försök och sin riktning, så servern kan inte läsa eller ändra meddelandena, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. Servern kan inte heller skicka tillbaka ett meddelande till den sida som skickade det, flytta det till en annan länk eller spela upp det i ett annat försök. Att spela upp gamla meddelanden kan som mest få ett försök att misslyckas, vilket en server ändå kan åstadkomma genom att kasta dem.",
          "Det betyder mer än integritet: meddelandena innehåller fingeravtrycken för WebRTC:s egen DTLS-kryptering. Eftersom servern inte kan ändra dem kan den inte ställa sig mellan de två webbläsarna. Allt det här bygger på att vår server inte har nyckeln.",
          "Det är vad kontrollnumret är till för. Varje webbläsare gör ett nytt certifikat för varje anslutning. Mottagarens webbläsare skickar ett åtagande för sitt fingeravtryck, en hash, innan avsändarens webbläsare gör sitt erbjudande. Båda webbläsarna räknar sedan fram sex siffror ur de två fingeravtrycken i sin egen anslutning. Med någon emellan finns det två anslutningar, så de två skärmarna visar olika nummer. Tack vare åtagandet kan den som står emellan bara gissa: en chans på miljonen per anslutning. Numret visas bara på skärmen och skickas eller sparas aldrig.",
          "Med kontrollnummer på en länk som avsändaren har gjort läser mottagaren upp sitt nummer och avsändaren jämför. Ingenting om filen skickas förrän båda har sagt att det stämmer, och ”Det skiljer sig” på någon av sidorna stoppar försöket. När mottagarens webbläsare har svarat på ett erbjudande på en sådan länk gör den en ny anslutning bara när mottagaren klickar på en knapp som börjar om, till exempel Försök igen, eller laddar om sidan, med två undantag: den ansluter igen av sig själv när avsändaren har tillåtit vårt relä, och när avsändaren kommer tillbaka efter att ha tappat anslutningen till vår server, tillsammans högst 4 gånger innan mottagaren måste göra det igen. Någon som sitter emellan kan förfalska de meddelandena, så varje gång mottagaren öppnar eller laddar om sidan eller klickar på en sådan knapp ger det upp till 4 gissningar till, utan att något misslyckande visas och utan fler klick. När ett erbjudande på en länk har haft kontrollnummer tar mottagarens sida inte emot något från en senare anslutning utan det förrän sidan laddas om, eftersom avsändaren inte kan stänga av det för en länk. När en bruten väg återställs, som beskrivs nedan, behålls samma anslutning och samma nummer. Avsändarens sida slutar erbjuda en länk efter 5 försök som tog slut innan båda bekräftat, vart och ett begränsat till 5 minuter. Ett försök som avsändarens sida stoppade för att de två sidorna kör olika versioner räknas inte: inget kontrollnummer visades. På en förfrågningslänk för en person visar varje sida högst 5 nummer, eftersom någon som sitter emellan kan få veta vart och ett av dem. Efter 5 anslutningar ansluter sidan hos den som bad om filen igen bara när den personen klickar, och sidan för att skicka in måste laddas om. Sidan hos den som bad om filen ansluter fortfarande till en avsändare vars nummer den personen har svarat på eller vars svar sidan har tagit emot. Sidan för att skicka in ansluter fortfarande om den som skickar in har sagt att numret stämmer, eller när svaret har tagits emot. Ingen av dem visar fler nummer då. Kontrollen visar att ingen satt mellan de två webbläsarna. Den kan inte visa att själva sidans kod är ärlig.",
          "Om anslutningen till vår server bryts försöker båda sidorna ansluta igen av sig själva. Avsändarens sida anmäler sina länkar på nytt. En mottagare som ännu höll på att ansluta försöker igen några gånger innan den ger upp. Om avsändarens anslutning till vår server bryts innan mottagaren har tryckt på Ta emot väntar mottagarens sida på avsändaren i upp till 15 sekunder och börjar sedan om på en ny anslutning, med ett nytt kontrollnummer om länken har ett. Under den första minuten efter att vår server har startat ber den en mottagare vars länk den ännu inte känner till att vänta. Då fortsätter mottagaren försöka medan avsändarens sida anmäler länken igen. En överföring som redan har börjat behöver inte vår server och fortsätter, så länge vägen mellan webbläsarna håller.",
          "Om vägen mellan de två webbläsarna bryts medan deras anslutning är öppen försöker sidorna få tillbaka en väg utan att börja om. Mottagarens sida skickar sin anslutningsbegäran till vår server igen, och servern ger båda sidorna uppgifterna för uppkopplingen på nytt. Avsändarens webbläsare söker sedan en väg igen på samma anslutning, med ett nytt erbjudande och svar, krypterade precis som de första och kontrollerade mot samma två certifikat. Nycklarna och kontrollnumret är desamma, och överföringen fortsätter där den stannade, utan något klick. Det här lägger aldrig till reläet på en anslutning som inte redan använde det. Om ingen väg kommer tillbaka inom 30 sekunder slutar försöket som en bruten anslutning, och Försök igen fortsätter nedladdningen av en fil, om inte allt redan hade kommit fram. Det kräver att båda sidorna är anslutna till vår server. Ett byte av nätverk kan också bryta en sidas anslutning till vår server. När webbläsarnas anslutning har öppnats och avsändarens sida kan avgöra vilken väg den går ger vår server varje sida ett slumpmässigt värde, och en sida vars anslutning till vår server bryts ansluter igen och tar tillbaka sin plats i överföringen med det. Vår server håller kvar platsen i upp till 30 sekunder efter att en anslutning brutits utan att stängas, och en sida som stängs släpper den direkt. Om sidan inte kommer tillbaka i tid slutar överföringen som en bruten anslutning. Den upprepade anslutningsbegäran visar vår server att överföringens anslutning bröts, och när. En sida som tar tillbaka sin plats visar den att sidans nya IP-adress hör till samma överföring. Vi har bara testat återställningen i Chromium, med en väg som var bruten i ungefär 6 till 8 sekunder. Firefox och Safari är otestade. Att ta tillbaka en plats har vi testat med en anslutning som bröts inne i webbläsaren, och i Chromium med en sida vars offentliga IP-adress byttes bakom en simulerad hemrouter mitt i en överföring. Ett riktigt byte av nätverk, till exempel från wifi till mobildata, är otestat.",
          "Det första meddelandet som varje webbläsare skickar för uppkopplingen anger vilken version av överföringsformatet sidan använder. Om versionerna skiljer sig kopplas webbläsarna inte ihop och ingenting om filen skickas. Sidor som har den här kontrollen säger då vilken av dem som behöver laddas om. Alla sidor i samma utgåva skickar samma version, så versionen avslöjar ingenting om överföringen.",
        ],
        subheads: [
          "Så kopplas sidorna ihop",
          "Meddelandena för uppkopplingen",
          "",
          "Kontrollnumret",
          "",
          "Om anslutningen till vår server bryts",
          "Om vägen bryts",
          "Olika versioner",
        ],
      },
      layers: {
        heading: "Två lager kryptering",
        body: [
          "WebRTC krypterar anslutningen mellan de två ändarna med DTLS. Fidant litar inte bara på det: varje ram efter INIT krypteras också med AES-256-GCM under filnyckeln, som bara de två ändarna har, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
          "Varje ram börjar med ett huvud på 10 byte med version, typ och löpnummer. Huvudet autentiseras tillsammans med ramen, och nonce byggs av riktningen och löpnumret, så de två riktningarna delar aldrig nonce. En webbläsare tar bara emot nästa löpnummer, så en ram som tappas, kastas om, upprepas eller ändras stoppar överföringen.",
        ],
        subheads: ["Två lager", "Ramar och nonce"],
      },
      frames: {
        heading: "Överföringen, ram för ram",
        body: [
          "När avsändaren väljer vad som ska skickas, upp till 10 filer och hemligheter tillsammans, lägger webbläsaren en kort lista före dem, med namn, typ och storlek för var och en, och räknar ut SHA-256-kontrollsumman för listan och det som skickas tillsammans. Båda sidorna visar den kontrollsumman, så den skiljer sig från vad ett kontrollsummeverktyg ger för en sparad fil. Ett svar på en förfrågan får också listan, med en rad för varje fil eller text.",
          "INIT: avsändaren skickar överförings-ID:t. Det är den enda ramen som inte krypteras. Om den ändras blir filnyckeln en annan, och nästa ram går inte att dekryptera. Att spela upp den igen i ett senare försök fungerar inte heller, eftersom mottagarens nya försöks-ID ger en annan nyckel.",
          "CHECK: med kontrollnumret på, varje sidas svar, krypterat, när personen på den sidan har jämfört numren: stämmer eller skiljer sig. META väntar på båda svaren.",
          "FORM: bara vid en förfrågan, det som sidan hos den som bad om filen ber om, upp till 10 filer, texter och val, var och en med sin etikett, varje val med sina alternativ, namnet på den som bad om filen, om hen har angett det, och om det är en gruppförfrågan, krypterat och utfyllt till en fast storlek, så att inte antalet och längden på etiketterna och alternativen, och inte heller om det finns ett namn eller om det är en gruppförfrågan, syns. Sidan skickar det vid varje försök, och avsändaren skickar META först efter det.",
          "META: namn, storlek och typ och det namn avsändaren skrev, krypterat. Eftersom en lista alltid kommer först säger namnet och typen bara det, så mottagaren ser namnet som avsändaren skrev och storleken och väljer Ta emot eller Tacka nej.",
          "ACCEPT eller DECLINE: mottagarens svar, krypterat. ACCEPT anger också var avsändaren ska börja: från början, eller efter det som hann komma fram innan en anslutning bröts. ACCEPT visar dessutom att mottagaren har nyckeln. Inga fildata skickas före det. DECLINE kan också komma efter ACCEPT: från den som bad om filen, för att stoppa ett svar som har stannat av på en gruppförfrågan, eller från CLI:t, när filerna är större än det tar emot.",
          "CREDIT: hur många delar avsändaren får skicka, krypterat. Mottagaren ger 128 i taget och fler allteftersom de skrivs, så en långsam mottagare har aldrig mer än ungefär 6 MiB som väntar. En avsändare som kommer längre före än så stoppas.",
          "CHUNK: listan och filerna eller hemligheten i lika stora ramar, högst 48 KiB var, från den punkt som ACCEPT anger. Mottagarens webbläsare får alltså veta hur många saker det är, deras namn och typer, och om en hemlighet finns bland dem, först efter Ta emot.",
          "END: den exakta storleken på allt som skickades och kontrollsumman som räknades ut när filen valdes.",
          "RECEIPT: kontrollsumman som mottagaren räknade ut på det som kom fram. Avsändaren räknar filen som levererad först när den stämmer. Det är inget bevis för att filen kom fram: END innehåller redan kontrollsumman, så en modifierad mottagarsida, som ju har nyckeln, kan hoppa över alla delar och skicka tillbaka kontrollsumman.",
        ],
      },
      check: {
        heading: "Kontrollen av filen",
        body: [
          "Mottagarens webbläsare räknar kontrollsumman medan filen kommer fram och kontrollerar storleken, antalet delar, utfyllnaden och kontrollsumman mot END. Filen blir färdig först när allt stämmer. En ram som inte går att dekryptera, en kontrollsumma som inte stämmer eller någon annan kontroll som inte går igenom kastar det som har skrivits. Innan den skriver något kontrollerar den listan: 1 till 10 saker, namn och typer som META skulle ta och storlekar som går jämnt ut. En lista som inte går igenom stoppar överföringen på samma sätt.",
          "En bruten anslutning som inte kommer tillbaka (se Så kopplas webbläsarna ihop) är något annat. Om allt hade kommit fram och kontrollsumman stämde gör sidan klart filen, visar den som mottagen och säger att avsändaren inte har fått veta det. Då finns inget att försöka igen med. Om bara en del hade kommit fram och varje ram hittills har gått igenom kontrollerna behåller mottagarens sida det som har kommit fram, i minnet eller i filen som mottagaren valde att spara till, och Försök igen fortsätter därifrån. Försök igen gör en ny anslutning med en ny nyckel. Om avsändaren erbjuder samma fil igen, där namn, storlek, typ, delstorlek och avsändarens namn är desamma, visar sidan inte erbjudandet eller någon sparadialog igen. Den talar om för avsändaren hur mycket den redan har, så bara resten skickas. Med kontrollnumret på jämförs numret ändå först. Kontrollsumman gäller hela filen, så om resten inte hör ihop med det som redan har kommit fram går kontrollen inte igenom. Ett annat erbjudande börjar från början, och det gör också en hemlighet som skickas ensam. Bara den fliken kan fortsätta nedladdningen, och sidan behåller det som har kommit fram också medan avsändaren är borta eller länken inte är aktiv. Den kastar det till exempel om en kontroll inte går igenom eller länken redan har använts. När fliken stängs eller laddas om försvinner det som låg i minnet. Vad webbläsaren då gör med en ofärdig fil från sparadialogen har vi inte testat än.",
          "Chromium-webbläsare på datorn, som Chrome och Edge, kan skriva filen direkt till en plats på disken som mottagaren väljer. Sidan öppnar sparadialogen direkt efter Ta emot, när listan har gett filens namn. För två eller fler filer ber den i stället om en mapp och sparar varje fil där under ett nytt namn, så att inget som redan finns i den skrivs över. Om webbläsaren inte längre tillåter det, eller om mottagaren stänger dialogen, visar sidan en knapp för Spara eller Välj en mapp, och Avbryt. Avbryt stoppar överföringen, och avsändaren ser att den inte kom fram. Andra webbläsare samlar den i minnet och startar nedladdningen i slutet, med en Ladda ner-knapp för varje fil när de är flera, och för en fil över 256 MiB varnas mottagaren först. Nedladdningen märks alltid som rena binärdata, vilken typ avsändaren än anger, så en fil kan inte köras som en webbsida på Fidants webbplats.",
          "Namn nekas om de innehåller styrtecken, radavgränsare, Unicodes styrtecken för textriktning, tomma utfyllnadstecken eller långa följder av mellanslag. Därför kan ett namn som slutar på .exe inte se ut att sluta på .pdf.",
        ],
      },
      padding: {
        heading: "Den exakta storleken döljs",
        body: [
          "Den som kan se den krypterade trafiken, till exempel nätverken på vägen eller vårt relä, ser hur stora ramarna är. Därför avrundas storleken uppåt med metoden Padmé, som lägger till högst 12 %, och sedan till hela delar. Alla ramar med fildata är lika stora, och utfyllnaden är nollor som mottagaren kontrollerar. En nedladdning som fortsätter efter en bruten anslutning skickar bara resten, i ramar av samma storlekar, så den som ser båda försöken kan lägga ihop dem till minst den avrundade storleken för en hel överföring, mer om några delar skickades två gånger.",
          "Den exakta storleken finns bara i de krypterade META och END. META är alltid lika stor. Namnet står i paketets lista, som räknas med i den avrundade storleken, så ett mycket långt namn kan sällan flytta upp den till nästa avrundade storlek, som en fil upp till omkring 1 KiB större.",
          "En delad hemlighet är högst 32 KiB, och en delad hemlighet som skickas ensam fylls ut till exakt en del. Den längsta, med listan före sig, håller sig ändå under 32 KiB. Appen ser till det: om en anslutning bara tillåter meddelanden som är för små för en del på 32 KiB skickas hemligheten inte över den, och avsändaren ser att den inte skickades. Utan kontrollnummer skickas ingenting alls över en sådan anslutning. Med kontrollnummer jämför de två först numret, som för en fil, så den som har länken kan inte skilja en hemlighet från en fil innan båda har bekräftat. Med alla webbläsare vi testade i november 2026 (Chromium, Firefox och WebKit) är delen 48 KiB. Så varje delad hemlighet som skickas ensam ser likadan ut på nätet, oavsett längd, och likadan som vilken fil som helst på upp till 48 KiB som skickas i ett försök. En överföring som fortsätter efter ett avbrott behöver ibland ingen del alls i det nya försöket. I en webbläsare fortsätter en delad hemlighet som skickas ensam aldrig: den börjar alltid om. En hemlighet som skickas med filer eller andra hemligheter fylls inte ut för sig: den färdas i samma delar som de andra, och bara den sammanlagda storleken avrundas, så dess längd döljs bara bland deras storlekar.",
        ],
      },
      travel: {
        heading: "Så färdas filen",
        body: [
          "Båda webbläsarna börjar oftast med bara vår STUN-tjänst, så WebRTC provar de direkta vägarna först, utan reläet. De direkta vägarna går över det lokala nätverket, eller via varje sidas offentliga adress, som webbläsaren får veta från vår STUN-tjänst. Filen går då direkt mellan webbläsarna. Båda sidorna visar om anslutningen är direkt eller går via vårt relä, eller ingenting om sidan inte kan avgöra det. Om en sida såg vårt relä bära en del av en överföring fortsätter den att säga det tills överföringen är klar och efteråt. Sidan går efter vad webbläsaren rapporterar, så den som tog över vår server eller vårt relä skulle kunna få en anslutning via ett relä att se direkt ut. Bara det skulle inte låta dem läsa filen.",
          "På båda de direkta vägarna visar varje webbläsares fråga vår STUN-tjänst dess offentliga IP-adress. De två webbläsarna frågar ungefär samtidigt, så vår STUN-tjänst kan oftast se vilka två adresser som hör ihop. Webbläsarna lägger oftast till reläet om du tillåter det, reläet är tillgängligt och ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat. Reläet kan då få veta att de två adresserna hör ihop.",
          "På alla vägar ser varje webbläsare den andras IP-adress, precis som i ett videosamtal.",
        ],
      },
      relaying: {
        heading: "När reläet används",
        body: [
          "När ingen direkt väg fungerar, vilket är vanligt på mobildata och kontorsnätverk, kan trafiken gå via vårt TURN-relä i Stockholm. Reläet är avstängt tills avsändaren tillåter det. Webbläsarna lägger till reläet bara om avsändaren tillät det innan den anslutningen började, om reläet är tillgängligt och om ingen anslutning har kommit till stånd 3 sekunder efter att mottagaren har svarat. Det finns två undantag. När avsändaren tillåter reläet för en länk som inte kunde ansluta direkt, eller när ett tidigare försök med reläet tillåtet inte kunde ansluta, lägger mottagarens webbläsare till reläet redan från början av den nya anslutningen. Och när avsändarens webbläsare har letat klart efter egna adresser inom en halv sekund utan att hitta någon, till exempel för att den är inställd på att bara ansluta via ett relä, lägger den till reläet direkt. En sida som öppnades innan vi började lägga till reläet på det här sättet reserverar fortfarande reläadresser från början, tills den laddas om.",
          "För att lägga till reläet efter de 3 sekunderna börjar webbläsarna koppla upp på nytt, med ett nytt erbjudande och svar, krypterade precis som de första. En direkt väg kan fortfarande vinna efter det. En anslutning som behöver reläet kommer alltså oftast i gång ungefär 3 sekunder senare. En direkt väg som ännu inte är uppkopplad 3 sekunder efter att mottagaren har svarat, till exempel på ett nätverk som tappar många paket, kan hamna på reläet när avsändaren har tillåtit det.",
          "Reläet för vidare krypterade paket. Det kan inte dekryptera dem och sparar dem inte.",
          "För att använda reläet behöver en webbläsare inloggningsuppgifter, som vår server skapar bara medan avsändaren tillåter reläet: varje gång den kopplar ihop två sidor, och på nytt varje gång en mottagares sida frågar igen efter en bruten väg, och bara ger till de två ihopkopplade sidorna. Med dem kan en reläanslutning starta i 5 minuter, och den kan sedan pågå längre. Vår server kontrollerar varje minut att reläet kan föra vidare trafik och erbjuder det när en kontroll lyckas. Servern slutar erbjuda det efter två misslyckade kontroller i rad. Reläet får hemligheten bakom inloggningsuppgifterna från vår server, via lastbalanseraren, förseglad till en nyckel som reläet signerar med sitt certifikats nyckel, så att bara reläet kan öppna den. Vår server lämnar ut den till varje nyckel som är signerad på det sättet, så den som styr reläets namn, dess adress eller certifikatets nyckel kan också få den. Hemligheten låter den som har den använda reläet, inte läsa dina filer.",
          "Webbläsare når reläet över UDP, eller över TLS på port 443 där ett nätverk bara släpper igenom webbtrafik. Reläet skickar bara vidare över UDP, och bara från sin egen adress. Det vägrar skicka till andra datorer på privata eller interna nätverk, med ett godtaget undantag: reläets egen server (se beslut 0007). Det begränsar också hur många anslutningar som går via det samtidigt.",
          "När den uppskattade kostnaden för månadens trafik genom vårt relä och, tills vi tog bort den, vår gamla appmaskin når vår budget, stängs reläet och vår STUN-tjänst av. De förblir avstängda till månadens slut, om vi inte slår på dem igen tidigare, till exempel genom att höja budgeten. Till dess kan en ny överföring bara ansluta där den klarar sig utan dem, till exempel på samma lokala nätverk, och misslyckas ofta annars.",
        ],
      },
      norelay: {
        heading: "Att tillåta reläet",
        body: [
          'Reläet är avstängt tills avsändaren tillåter det. Att bocka i "Använd vårt relä vid behov" före sändningen tillåter det för hela den sändningen. Annars ger vår server inga inloggningsuppgifter till reläet för sändningen, bara STUN-adressen, så en omodifierad webbläsare kan inte använda reläet.',
          "När en länk inte har anslutit 3 sekunder efter att mottagaren har svarat och reläet är tillgängligt frågar avsändarens sida om avsändaren vill tillåta reläet för just den länken, med ett ljud och, om aviseringar är på, en avisering. På ett långsamt nätverk kan avsändarens webbläsare då redan ta emot mottagarens anslutningskontroller på en direkt väg. Sidan fortsätter i så fall att försöka och frågar bara om den vägen misslyckas eller bryts, om ingen anslutning har kommit till stånd 10 sekunder efter att mottagaren har svarat, eller om anslutningen inte är klar 20 sekunder efter att vår server kopplade ihop sidorna. Firefox berättar inte för sidan om kontrollerna, så där frågar den efter 3 sekunder. Om avsändaren har bockat i rutan när sidan skulle ha frågat tillåter den reläet direkt i stället. Vår server har talat om för båda sidorna att reläet är tillgängligt, så mottagarens sida väntar i stället för att ge upp. När avsändaren tillåter det talar sidan om för vår server vilken länk det gäller, mottagarens sida ansluter igen av sig själv, och den nya anslutningen får inloggningsuppgifter till reläet. Vår server har de tillåtna länkarna i minnet medan avsändarens sida är ansluten och loggar dem aldrig.",
          "Avsändarens webbläsare upprätthåller också själv valet: den startar anslutningen utan inloggningsuppgifter till reläet, vad vår server än skickar. Som extra skydd avslutar avsändarens webbläsare anslutningen om den ändå ser att den går via reläet. Det extra skyddet är inte heltäckande: en modifierad mottagare kan dölja att dess sida går via ett relä. Avsändarens webbläsare säger också i det krypterade erbjudandet om avsändaren tillåter reläet. Om erbjudandet inte säger ja fortsätter mottagarens webbläsare utan relä och reserverar ingen adress på något, vad vår server än säger. Det gäller inte om du klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, och inte heller på en förfrågningslänk, där en fientlig server skulle kunna ta avsändarens plats. En avsändarsida som öppnades innan vi lade till detta säger ingenting, och det räknar mottagarens webbläsare som ett nej. Båda webbläsarna använder bara de reläer och den STUN-tjänst som sidan själv namnger. Ett undantag: medan vi har tagit bort vårt relä från den listan använder en sida den STUN-tjänst som vår server namnger. En sida som öppnades innan vi lade till någon av de här kontrollerna gör inte den kontrollen förrän den laddas om.",
          "Gränsen: en modifierad mottagare kan ändå skicka sin del via vårt relä med uppgifter från en annan ihopkoppling, eller via vilket offentligt relä som helst. Den mottagaren har ju nyckeln ändå. Valet avgör vilken infrastruktur som bär den krypterade trafiken, inte vem som kan läsa filen.",
        ],
      },
      recipients: {
        heading: "Flera mottagare och engångslänkar",
        body: [
          "En sändning kan gå till upp till 256 personer. Var och en har en egen länk, nyckel, anslutning och överföring.",
          "En länk räknas som använd först när mottagarens RECEIPT stämmer. Därefter nekas den. En länk som redan är ansluten i en flik nekas i en annan, och så gör en länk som har haft 10 anslutningsförsök under den pågående perioden på 30 sekunder. En mottagares sida som frågar igen efter en bruten väg räknas som ett försök, men behåller sin anslutning om den nekas.",
          "Fram till dess kan länken öppnas igen: efter att mottagaren tackat nej, efter en bruten anslutning eller efter en misslyckad kontroll. Efter en bruten anslutning fortsätter Försök igen i samma flik en fils nedladdning där den avbröts, om det går och inte allt redan hade kommit fram. Varje nytt försök har ett nytt överförings-ID och ett nytt försöks-ID, och därmed en ny filnyckel. En länk med kontrollnummer slutar fungera efter 5 försök som tog slut innan båda hade bekräftat numret. Ett försök som avsändarens sida stoppade för att de två sidorna kör olika versioner räknas inte.",
          "Filen eller den delade hemligheten sparas inte på vägen, så en länk fungerar bara medan avsändarens sida är öppen. När den stängs glömmer vår server dess länkar inom en minut. En telefon kan pausa sidan medan avsändaren använder en annan app. Då slutar länkarna att fungera inom ungefär en minut, och samma länkar fungerar igen när avsändaren är tillbaka på sidan. Om en fil som avsändaren valde ändras, flyttas eller raderas kan det hända att webbläsaren inte längre kan läsa den. När en läsning misslyckas säger skicka-sidan det, och länkarna som inte har fått filen slutar fungera: den som öppnar en av dem får veta att länken inte är aktiv. En överföring som redan pågår blir klar om den inte behöver mer av den förlorade filen och kontrollsumman var klar, och misslyckas annars. Sidan som en förfrågningslänk öppnar stoppar i stället det som skickas in, ber om den filen igen och behåller de andra svaren.",
        ],
        subheads: [
          "Upp till 256 personer",
          "När en länk är förbrukad",
          "Att öppna den igen",
          "Medan avsändarens sida är öppen",
        ],
      },
      secret: {
        heading: "Att dela en hemlighet",
        body: [
          "Skicka-sidan skickar varje hemlighet som avsändaren skriver eller klistrar in efter Lägg till hemlighet, upp till 10 på en länk. En delad hemlighet skickas på samma sätt som en fil: samma nycklar, ramar, kontroller och engångslänkar. Den delade hemligheten sparas inte på vägen, så avsändarens sida måste vara öppen tills varje mottagare har fått den. Förloppet den visar räknar bara filerna, så det visar inte en hemlighets längd. När flera hemligheter kommer på en länk numrerar mottagarens sida dem i den ordning avsändaren lade till dem.",
          "Avsändarens webbläsare gör om den delade hemligheten till en fil som bara finns i minnet, med ett fast namn och en typ som visar att det är en delad hemlighet. META säger bara att det är ett paket, och namnet och typen finns i listan i den första krypterade delen. En delad hemlighet kan ha upp till 10 000 tecken, vilket är högst 30 000 byte.",
          "Textrutan säger åt webbläsaren att stänga av stavningskontroll, autokorrigering, automatisk stor bokstav, autofyll, skrivförslag och översättning för den.",
          "Skicka-sidan skickar en delad hemlighet med listan före sig, som en fil, så mottagaren ser först bara namnet som avsändaren skrev och en storlek och väljer Ta emot eller Tacka nej. Efter Ta emot säger listan att det är en delad hemlighet, som mottagarens webbläsare tar emot bara med exakt den typen och högst 32 KiB. En delad hemlighet som svarar på en förfrågan kommer också med listan. Efter Tacka nej fungerar länken fortfarande.",
          "Ta emot håller den delade hemligheten i webbläsarens minne, aldrig i en sparadialog eller en nedladdning. Först när kontrollerna mot END stämmer avkodas den och visas, som ren text med översättning avstängd. Sidan lägger in den som text och tolkar den aldrig som HTML. Den ligger inte i ett formulärfält, vars innehåll en webbläsare kan spara med sessionen. Knappen Kopiera hemligheten lägger den i urklippet.",
          "Vår server och vårt relä hanterar en delad hemlighet som vilken fil som helst. Vår webbplats länkar till Skicka-sidan på en och samma adress, /sv/skicka, för en fil och för en hemlighet. En länk som öppnar den för en hemlighet lägger till #secret, som webbläsare aldrig skickar. När sidan laddas där, genom att någon skriver adressen, laddar om sidan eller följer en länk, ser CDN:et som levererar den alltså att någon har öppnat Skicka-sidan, och från vilken IP-adress, men inte om de skickar en fil eller en hemlighet. Det finns två undantag. CLI:ts fidant browser öppnar sidan på /send/file, på svenska /sv/skicka/fil, som ingen länk på vår webbplats leder till, så CDN:et ser att CLI:t lämnar över en fil. Och en webbläsare som inte har skriptet som beräknar kontrollsummor i sin cache hämtar det igen när mer än 4 MiB läggs till, och det visar att en fil lades till. Vår server ser inga sidladdningar. Sidan öppnar sedan en signaleringsanslutning till vår server, vad den än skickar, och när man går till den inne i appen öppnas den också. Servern får aldrig den delade hemligheten eller dess längd, om inte någon skriver den, eller klistrar in dess länk, efter ett av våra Slack-kommandon, som Slack skickar till oss. En anslutning säger inte om den bär en fil eller en hemlighet, och det gör inte adressen /sv/skicka heller, så AWS, som driver både CDN:et och vår lastbalanserare och ser båda, kan inte avgöra utifrån de två vilket besökaren skickar. CDN:et, dess brandvägg och vår lastbalanserare har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad, men CloudFronts egna rapporter sparar varje dags mest hämtade sidadresser, där den här sidans adress kan finnas med, utan IP-adresser. CloudFronts abonnemang har också räknat varje timme hur många förfrågningar som ser automatiserade ut och hur många som inte gör det. AWS säger inte hur länge det sparar de antalen, och vi vet ännu inte om det fortsätter räkna med säkerhetsanalysen avstängd. Det vi kan se av dem innehåller ingen IP-adress, ingen sidadress och inga webbläsaruppgifter.",
        ],
        subheads: [
          "Hur den skickas",
          "Storlek och typ",
          "Textrutan",
          "Vad mottagaren ser",
          "När den visas",
          "Vad våra servrar och AWS ser",
        ],
      },
      slack: {
        heading: "Att börja i Slack",
        body: [
          "Vår Slack-app har tre kommandon: /fidant och /fidant-secret öppnar Skicka-sidan med rutan för hemligheten framme, och /fidant-file Skicka-sidan redo för en fil. Appen ber Slack bara om sina kommandon: den kan inte läsa meddelanden och har inga knappar. Dess botanvändare, som Slack kräver för kommandon, ger den bara ett namn i Slack, och ingen kan skicka meddelanden till den. Slack skickar varje kommando till vår server på sto.signal.fidant.se i Stockholm, som kontrollerar Slacks signatur innan den läser kommandot och inte loggar något om anropet. Ur kommandot läser den bara vilket det var, kanalens och arbetsytans namn, ditt användar-id i Slack och Slacks adress för att svara där. Tills den har svarat håller den också kvar IP-adressen som anropet kom från, som är Slacks, inte din, för att räkna anrop. Svaret, som bara du ser, länkar till sidan med de namnen, ditt användar-id, den adressen och tiden efter tecknet #, signerade av vår server. Webbläsare skickar aldrig den delen till oss, men adressfältet och historiken sparar den.",
          "Slack skickar också användarens, kanalens och arbetsytans namn och id, och det som skrevs efter kommandot. En hemlighet, ett filnamn eller en länk som skrivs där av misstag når vår lastbalanserare och server i Slacks anrop. Servern använder, loggar eller skickar aldrig tillbaka den, men Slack sparar den, så svaret säger att man aldrig ska skriva något sådant där.",
          "När sidan öppnas från svaret kontrollerar den signaturen med vår servers publika nyckel, att länken är yngre än 30 minuter och att Slacks adress ligger på hooks.slack.com. Sedan skapar du en länk till kanalen för varje person som ska få den, och varje länks kort erbjuder ”Posta i #kanal”, med kanalens och arbetsytans namn, om inte kanalen heter directmessage, namnet som Slack ger ett direktmeddelande, eller privategroup, namnet som Slack enligt uppgift ger vissa privata kanaler, eftersom de namnen inte säger vart inlägget skulle gå. Då kopierar du länken i stället. Knappen skickar länken, efter en rad som nämner dig och en rad om att den fungerar en gång och bara medan din sida är öppen, från din webbläsare direkt till Slack, som postar den i konversationen för alla där. Inlägget går aldrig via våra servrar, men Slack sparar det, med nyckeln. Aldrig filen, dess namn eller hemligheten: de lämnar din webbläsare bara krypterade. Slack tar emot fem inlägg per kommando inom 30 minuter, så efter det, eller när ett inlägg misslyckas, erbjuder kortet bara kopiering. Efter en säkerhetsincident kan det under en tid bara erbjuda kopiering, tills sidan litar på en ny nyckel.",
          "Vem som helst kan lägga till appen i en arbetsyta från fidant.se/sv/appar/slack. Appen finns inte i Slacks Marketplace, så Slack visar ”App not approved by Slack”. När du har tillåtit den skickar Slack din webbläsare till vår server med en engångskod, och webbläsarens historik kan spara den adressen. Vår server skickar tillbaka koden till Slack en gång, med appens egen hemlighet, för att göra klart installationen. Det är det enda anrop våra servrar gör till Slack. Slack svarar med en token för arbetsytan, arbetsytans namn och ID (och dess enterprises, i Enterprise Grid), Slack-användar-ID:t för den som lade till appen, bot-användarens ID och appens ID. Vår server läser inget av det utom om installationen lyckades, och kastar allt utan att använda, spara eller logga det, så vi sparar ingen Slack-token. Vår server loggar bara om appen lades till, och skickar sedan din webbläsare till en sida som säger det. Slack sparar vem som lade till appen i vilken arbetsyta, och när.",
        ],
      },
      site: {
        heading: "Själva webbplatsen",
        body: [
          "Webbplatsen levereras bara över HTTPS, och webbläsare får besked om att aldrig använda vanlig HTTP för den. Att skicka och ta emot går inte utan en säker anslutning.",
          "En Content Security Policy låter sidorna hämta kod, stilar och typsnitt bara från vår egen webbplats och ansluta bara till vår egen webbplats och vår servers egen adress, och hindrar andra webbplatser från att visa dem i en ram. Skicka-sidan, på svenska eller engelska, får också ansluta till hooks.slack.com, för ”Posta i #kanal”. Skicka-sidan, på svenska eller engelska, när den öppnas genom att adressen som CLI:t öppnar läses in (eller den svenska adress som en svensk webbläsare skickas vidare till), får också ansluta till 127.0.0.1 på din egen dator, och en sida du går vidare till därifrån utan att läsa in om behåller det. Den använder 127.0.0.1 bara för att läsa en fil som CLI:t lämnar över och för att säga till CLI:t när du har valt något annat, men regeln skulle låta vår kod på den sidan nå vilken tjänst som helst på din egen dator som svarar på sådana anrop. Det finns inga cookies, inga skript från tredje part och ingen spårning.",
          "WebSocketen för uppkopplingen nekar anslutningar som öppnas från andra webbplatser. Gränser skyddar servern mot överbelastning: antal anslutningar totalt och per adress, meddelanden per anslutning, kopplingar per länk, länkar per avsändare och storleken på varje meddelande.",
        ],
      },
      limits: {
        heading: "Det här skyddar den inte mot",
        body: [
          "Länken är nyckeln. Den som får tag på en länk kan öppna filen eller den delade hemligheten bakom den tills länken har använts. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte, och inte heller namnet som någon anger i en förfrågan.",
          "En förfrågningslänk från sidan Be om en fil innehåller ingen nyckel, men den som läser den kan skicka en egen fil till dig, och varje avsändare som ansluter innan sidan har tagit emot ett svar får veta dina IP-adresser, att sidan är öppen, etiketterna och alternativen i det du bad om och ditt namn, om du har angett det. Sidan tar emot det första svaret med upp till 32 MiB filer utan att fråga dig, från den som skickar det, utom när du klistrade in ett fingeravtryck innan avsändaren svarade och det inte stämmer, eller när länken ber om ett kontrollnummer som du inte har bekräftat och inget inklistrat fingeravtryck stämmer. En fientlig server kan göra detsamma genom att byta ut avsändarens nyckel. Bara om du jämför nyckelns fingeravtryck eller kontrollnumret ser du om avsändaren är den du väntar dig. Vid en gruppförfrågan, som saknar fingeravtryck, kan alla som har länken skicka in så ofta de vill, och varje avsändare som ansluter medan länken samlar in får veta detsamma, varje gång.",
          "Om du skickar in till en förfrågningslänk går det du skickar in till den som skapade länken, och den får veta dina IP-adresser. Den som byter ut länken på väg till dig får det i stället. Välj Kontrollnummer på sidan för att skicka in, eller använd fidant submit --check, och jämför numret i telefon eller på plats, så märker du det innan något av det du skickar in har gått iväg. Skicka inte om de inte ser något nummer. Med Länk, i ett CI-jobb och på en grupplänk kontrollerar inget detta.",
          "Den andra webbläsaren ser din IP-adress. Varje webbläsare frågar vårt relä om sin offentliga adress, så reläet ser båda IP-adresserna och kan oftast se att de hör ihop. Nätverken på vägen, och vårt relä när filen går via det, ser också när överföringen sker och ungefär hur stor filen är. Vår server ser båda IP-adresserna, vilken mottagare som ansluter till vilken avsändare och när, och hur många mottagare en avsändare har. Om en överförings anslutning bryts och mottagarens sida frågar vår server igen ser servern det också, och när. Om en sidas anslutning till vår server bryts och sidan tar tillbaka sin plats ser servern att den nya IP-adressen hör till samma överföring. AWS:s lastbalanserare framför vår server ser allt detta också, eftersom den dekrypterar anslutningen. CDN:et ser vilka sidor varje IP-adress hämtar, även länk-ID:t i adressen till en mottagares sida eller till en förfrågningslänks sida. Så vår server får veta vem som skickar till vem, men inte vad, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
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
    how: {
      title: "Så fungerar det",
      lede: "Vad som händer med din fil, steg för steg. Kort sagt: din webbläsare låser in den i en låda, och nyckeln till lådan finns i länken du delar.",
      sections: {
        stays: {
          heading: "Din fil stannar på din dator",
          body: [
            "Ett paket lämnar du in på postkontoret. Här lämnar du inte in något: filen du väljer laddas inte upp någonstans.",
            "Webbläsaren låser in den i en låda innan den lämnar din dator.",
          ],
        },
        secret: {
          heading: "En hemlighet skickas som en fil",
          body: [
            "Lägg till hemlighet på Skicka-sidan tar upp till 10 000 tecken, till exempel ett lösenord, och skickar dem låsta i din webbläsare precis som en fil.",
            "Mottagarens sida visar den som text. Den blir aldrig en nedladdning.",
          ],
        },
        link: {
          heading: "Du får en länk med nyckeln i",
          body: [
            "Filen skickas i en låst låda, och med länken ger du någon nyckeln. Varje person får en egen länk, och varje länk fungerar en gång. Du skickar den själv, till exempel via mejl eller chatt.",
            "Nyckeln som låser upp filen är delen efter tecknet #. Webbläsare skickar aldrig den delen till oss. Därför ser vi aldrig nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
            "Alla som har länken kan öppna filen. Skicka varje länk bara till personen den är avsedd för.",
          ],
        },
        open: {
          heading: "De öppnar länken medan din sida är öppen",
          body: [
            "Att skicka en fil är som att lämna över en låst låda personligen. Det finns inget postkontor som förvarar den: filen sparas inte på vägen, så din sida måste vara öppen tills de har fått den.",
            "Vår server hjälper de två webbläsarna att hitta varandra. Den är som en telefonist som kopplar ett samtal. Den skickar vidare några små meddelanden. De som kopplar upp anslutningen är låsta, så den kan inte läsa dem, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se.",
            "De ser filens storlek och väljer om de vill ta emot den. Först då ser de vad den heter.",
          ],
        },
        direct: {
          heading: "Filen går direkt till dem, låst",
          body: [
            "När nätverken tillåter det går filen direkt från din dator till deras, som en låst låda du lämnar över personligen. Den är låst hela vägen.",
            "Deras webbläsare låser upp den och kontrollerar att det är exakt den fil du skickade.",
            "Precis som i ett videosamtal kan varje enhet se den andras internetadress.",
          ],
        },
        relay: {
          heading: "Ibland går den via vårt relä",
          body: [
            "Det går inte alltid att lämna över filen själv. Vissa nätverk kan inte ansluta direkt till varandra, vilket är vanligt på mobildata och på kontorsnätverk.",
            "Då kan avsändaren tillåta vårt relä, som fungerar som ett bud som bär en låst låda utan att ha nyckeln. Om reläet är tillgängligt går filen via det i stället, fortfarande låst.",
            "Reläet kan inte öppna lådan och behåller den inte.",
            "Precis som ett bud ser det båda adresserna, här varje enhets internetadress, och ungefär hur stor filen är.",
          ],
        },
        never: {
          heading: "Det här lämnas kvar",
          body: [
            "Vi ser aldrig din fil, dess namn eller nyckeln som låser upp den, om du inte skriver dem efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se, eller klistrar in länken på något av de ställena. Vårt relä ser aldrig nyckeln alls.",
            "Vår server, vårt relä, AWS och de två webbläsarna har några spår kvar, och mottagaren har filen.",
          ],
        },
        encryption: {
          heading: "Den låses två gånger",
          body: [
            "Din webbläsare låser in filen i en låda, med en nyckel som kommer från länken. Utan länken kan ingen låsa upp den.",
            "Anslutningen mellan de två webbläsarna är också låst. På vägen ligger filen alltså i en låst låda inuti en annan låst låda.",
          ],
        },
        protection: {
          heading: "Det som skyddar dig, och det som inte gör det",
          body: [
            "Varje risk, och vad i Fidant som står emot den.",
            "Och riskerna Fidant inte kan skydda dig mot, till exempel att någon annan får tag på länken.",
          ],
        },
      },
      more: "Vill du veta mer? På integritetssidan står vad vår server och CDN:et ser, och vad som loggas och sparas.",
      moreLink: "Läs integritetssidan",
      readMore: "Läs mer",
      overview: "Översikt",
      next: "Nästa",
      previous: "Föregående",
      readMoreIn: (title: string) => `Läs mer: ${title}`,
      pages: "Föregående och nästa sida",
      menu: {
        label: "Dokumentation",
        skip: "Hoppa över menyn",
        start: "Kom igång",
        apps: "Appar",
        depth: "Så fungerar det",
        details: "Detaljer",
        intro: "Introduktion",
        send: "Skicka",
        request: "Be om",
        slack: "Slack",
        cli: "CLI",
      },
      intro: {
        title: "Vad Fidant är",
        lede: "Fidant skickar en fil eller en hemlighet direkt till den du väljer, som när du lämnar över en låst låda personligen. Inget konto, och inget laddas upp.",
        sections: [
          {
            id: "direct",
            heading: "Direkt från dig till dem",
            body: [
              "Det finns inget postkontor emellan som behåller lådan. Filen går från din webbläsare till mottagarens webbläsare och sparas inte på vägen, varken hos oss eller hos någon annan.",
            ],
          },
          {
            id: "link",
            heading: "Bara länken öppnar den",
            body: [
              "Din webbläsare låser lådan innan den lämnar din dator. Nyckeln finns i länken du delar.",
              "Låset är kryptering: din webbläsare krypterar filen, och den är krypterad hela vägen. Nyckeln står efter tecknet # i länken, och webbläsare skickar aldrig den delen till någon server när de öppnar länken.",
            ],
          },
          {
            id: "for",
            heading: "För det som inte ska ligga kvar i mejl eller chatt",
            body: [
              "Avtal, id-handlingar, lösenord, API-nycklar: allt som inte borde ligga kvar i någons mejl eller en chatthistorik i flera år.",
            ],
          },
          {
            id: "know",
            heading: "Bra att veta",
            body: [
              "Du lämnar över lådan själv, så fliken måste vara öppen tills filen har kommit fram. Varje mottagare får en egen länk som fungerar en gång.",
              "Fidant är ett konceptbevis med öppen källkod, utan annonser, konton och spårning. Vem som helst kan läsa koden.",
            ],
          },
        ],
        send: "Skicka en fil",
        secret: "Dela en hemlighet",
      },
      detailPages: {
        tech: {
          title: "Orden förklarade",
          lede: "Fidant bygger på WebRTC, tekniken webbläsare använder för videosamtal. Den här sidan förklarar den och de andra tekniska orden på de här sidorna, till exempel STUN och TURN.",
        },
        risks: {
          title: "Risker och skydd",
          lede: "Varje risk, vad i Fidant som står emot den, vad Fidant inte kan skydda dig mot, och vad som är planerat.",
        },
        verification: {
          title: "Kontroll",
          lede: "Hur mottagarens webbläsare kontrollerar varje del och hela filen, vad den behåller efter en bruten anslutning, och hur den sparar filen.",
        },
        masking: {
          title: "Maskering",
          lede: "Hur Fidant döljer en fils exakta storlek och en hemlighets längd för alla som ser den krypterade trafiken.",
        },
        transfer: {
          title: "Ramarna",
          lede: "Varje ram de två webbläsarna skickar, i ordning, från den första uppsättningen till kvittot.",
        },
        relaying: {
          title: "Att använda reläet",
          lede: "När webbläsarna lägger till vårt relä, hur avsändaren tillåter det, vad reläet kan och inte kan göra, och när det stängs av.",
        },
        routes: {
          title: "Vägarna",
          lede: "Vägarna en fil kan ta direkt mellan de två webbläsarna, och vad vår STUN-tjänst får veta av dem.",
        },
        connecting: {
          title: "Så kopplas webbläsarna ihop",
          lede: "Hur vår server kopplar ihop de två sidorna, vad den ser av deras meddelanden, hur kontrollnumret fungerar och vad som händer när en anslutning bryts.",
        },
        recipients: {
          title: "Länkar och mottagare",
          lede: "Vad en länk består av, vad som ser vilken del av den, och när en länk kan öppnas igen eller är förbrukad.",
        },
        keys: {
          title: "Nycklar och kryptering",
          lede: "De två nycklarna som görs av länken, vad var och en låser, och hur varje del av filen krypteras och kontrolleras.",
        },
        architecture: {
          title: "Arkitektur",
          lede: "Delarna Fidant består av, var var och en körs och vad var och en sparar.",
        },
        "sharing-secrets": {
          title: "Delade hemligheter",
          lede: "Hur Skicka-sidan delar ett lösenord eller annan text, hur mottagarens sida visar den, och vad våra servrar och AWS kan se.",
        },
      },
      docs: {
        slack: {
          title: "Fidant i Slack",
          lede: "Hur Slack-appens kommandon fungerar, och vad Slack och vi ser när du använder dem.",
        },
        cli: {
          title: "CLI:t",
          lede: "fidant skickar och tar emot filer och hemligheter i en terminal på din egen dator, eller i ett CI-jobb du kör, med samma kryptering som webbappen. Den här sidan tar upp vad det gör annorlunda än webbappen och vad det lämnar efter sig.",
        },
      },
      /** /how/request: how to request a file on the Request a file page (/request). */
      request: {
        title: "Be om en fil eller hemlighet",
        lede: "Gör en länk som ber någon skicka filer eller texter som du namnger till dig, till exempel från ett CI-jobb, och vänta på den med sidan öppen. Den som har länken skickar in till den på länkens egen sida eller med fidant submit.",
        cta: "Be om en fil",
        templateFormat: "Bygger du ett formulär åt någon annan? Mallänkens format finns på",
        sections: [
          {
            id: "make",
            heading: "Gör en förfrågningslänk",
            body: [
              "Öppna Be om en fil. Ange ditt namn om du vill: avsändaren ser det markerat som inte verifierat. Lägg till det du ber om, upp till 10 filer, texter och val ur en lista med alternativ, och ge var och en en etikett som avsändaren ser, och tryck på Fortsätt. I nästa steg väljer du vem som skickar in och, om du vill, ett namn på länken som bara du ser, och trycker på Lägg till länk: sidan gör den förfrågningslänken och väntar på den. Lägg till en länk för varje person eller grupp du frågar, upp till 8 som väntar samtidigt, och tryck sedan på Fortsätt för att se dem. Ta bort avslutar en länks väntan, och länken fungerar inte längre.",
              "Delen efter tecknet # innehåller bara en publik nyckel, så förfrågningslänken innehåller ingen hemlighet.",
            ],
          },
          {
            id: "give",
            heading: "Ge den till avsändaren",
            body: [
              "Skicka förfrågningslänken till den som ska skicka filen till dig.",
              "Den som har länken kan skicka en egen fil till dig, och varje avsändare som ansluter innan sidan har tagit emot ett svar ser dina etiketter och alternativ och ditt namn, om du har angett det, och får veta dina IP-adresser och att din sida är öppen. Sidan tar emot ett svar med upp till 32 MiB filer utan ditt klick, utom när ett fingeravtryck eller kontrollnummer som du kontrollerar håller kvar det, och behåller det i fliken tills du trycker på Ladda ner. Ett större svar kräver fortfarande ditt klick på Ta emot.",
            ],
          },
          {
            id: "open",
            heading: "Håll fliken öppen",
            body: [
              "Förfrågan finns bara i fliken. Om du stänger eller laddar om den upphör förfrågan. En telefon, och en del webbläsare på en dator, kan pausa fliken i bakgrunden. Då väntar förfrågningslänken också, och den fungerar igen när du kommer tillbaka till sidan. En webbläsare med ont om minne kan släppa fliken och ladda om den när du kommer tillbaka, och då upphör förfrågan.",
              "När svaret från den du bad har kommit fram slutar sidan vänta, och förfrågningslänken fungerar inte längre. Så länge sidan har en fil som du inte har laddat ner frågar den innan du stänger fliken.",
            ],
          },
          {
            id: "check",
            heading: "Kontrollera vem som anslöt",
            body: [
              "Ett avsändarjobb kan ge dig ett fingeravtryck för sin nyckel. Klistra in det på sidan: tills det stämmer med avsändaren som sidan är ansluten till håller sidan svaret och Ta emot är avstängt. Klistra in det innan avsändaren svarar.",
              "Eller välj Kontrollnummer när du lägger till en länk till en person. När avsändaren ansluter visar din sida sex siffror och frågar om avsändaren ser samma. Jämför dem i telefon eller på plats. Tills du säger att de stämmer tar sidan inte emot något av det de skickar. Om de skiljer sig kan någon vara emellan: avböj det.",
              "Avsändaren kan också välja att jämföra innan de skickar. Om de ber dig om numret läser du upp det från länkens kort, i telefon eller på plats.",
              "Namnet som avsändaren ger sig själv är inte kontrollerat.",
            ],
          },
          {
            id: "group",
            heading: "Samla in från en grupp",
            body: [
              "Välj En grupp under Vem som skickar in innan du trycker på Lägg till länk för att samla in från många personer med en länk, till exempel till en lunchbeställning eller underskrivna blanketter från en klass. En gruppförfrågan tar emot upp till 32 MiB filer per svar och håller dem bara i fliken: inget hamnar på din disk förrän du trycker på Ladda ner.",
              "Alla som har länken kan skicka in, så ofta de vill. Sidan tar emot varje svar utan ditt klick och listar det med avsändarens namn, som inte är kontrollerat. Det finns inget nyckelfingeravtryck att kontrollera.",
              "Håll fliken öppen medan du samlar in. Förfrågan tar slut, och länken slutar fungera, när du trycker på Sluta samla in, när den har fått så många svar som du valde under Sluta efter (100 om inte du eller en mallänk anger ett annat antal) eller när du stänger fliken. Håll fliken öppen och länken kvar på sidan även efter att du tryckt på Sluta samla in, eller när länken är full, om du vill att sena avsändare ska se att den har stängts. Sidan kan göra det för sina 2 nyaste stängda länkar, när de öppna länkarna lämnar plats. Annars kan deras sida bara säga att den väntar på din.",
            ],
          },
          {
            id: "reuse",
            heading: "Återanvänd ett formulär",
            body: [
              "Tryck på Kopiera mallänk under formuläret för att be om samma saker igen. Spara länken som ett bokmärke eller en anteckning, eller dela den med ditt team. När du öppnar den fylls formuläret i igen, och En grupp är vald, med antalet svar den slutar efter, om du hade valt det när du kopierade länken.",
              "Mallänken innehåller dina etiketter och alternativ och, om du har valt En grupp, det valet och antalet svar, om du har satt det under 100, så alla som läser den kan läsa dem. Den innehåller varken ditt namn eller någon nyckel och kan inte öppna en förfrågan.",
              "Vem som helst kan skriva en mallänk, så kontrollera fälten, vad som är valt under Vem som skickar in och antalet vid Sluta efter, innan du skapar en förfrågningslänk.",
            ],
          },
        ],
      },
      send: {
        title: "Skicka filer och hemligheter",
        lede: "Skicka filer, hemligheter eller båda delarna från din webbläsare. Inget konto, och inget laddas upp.",
        sections: [
          {
            id: "choose",
            heading: "Välj vad du skickar",
            body: [
              "Öppna Skicka-sidan och lägg till filer, hemligheter eller båda delarna. De stannar på din dator och krypteras i din webbläsare.",
            ],
          },
          {
            id: "recipients",
            heading: "Lägg till mottagare",
            body: [
              "Lägg till varje person du skickar till. Varje person får en egen länk som fungerar en gång.",
            ],
          },
          {
            id: "share",
            heading: "Dela länken och låt fliken vara öppen",
            body: [
              "Skicka varje länk själv, till exempel via mejl eller chatt, och bara till den den är till: alla som har länken kan öppna den.",
              "När de öppnar den går det du skickar direkt från din webbläsare till deras. Det finns inget postkontor emellan: det sparas inte på vägen, så låt fliken vara öppen tills det har kommit fram.",
            ],
          },
          {
            id: "receive",
            heading: "Att ta emot",
            body: [
              "Öppna länken du fick. Avsändarens flik måste fortfarande vara öppen. Din webbläsare använder nyckeln i länken för att låsa upp det du fick och kontrollerar att det kom fram oskadat.",
            ],
          },
        ],
      },
      copyLink: "Kopiera länk till den här delen",
      copied: "Länken kopierad",
      copyFailed: "Det gick inte att kopiera länken. Kopiera den från adressfältet i stället.",
      nav: {
        stays: "Filen",
        secret: "Hemligheten",
        encryption: "Kryptering",
        link: "Länken",
        open: "Uppkoppling",
        direct: "Direkt",
        relay: "Relä",
        never: "Spår",
        protection: "Skydd",
      },
    },
  },
};
