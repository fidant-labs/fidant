// Swedish text of /how's technical detail and of /apps/cli, which only those pages load. The rest is in
// site-sv.ts.
// Same keys as en.ts.

import type { Technical } from "./en.ts";
import type { Section, Sections } from "./site-en.ts";

export const sv: { technical: Technical } = {
  // En läsarversion av docs/how-fidant-works.md, som är källan. Ändra båda tillsammans.
  technical: {
    // Kommandot fidants sida, /apps/cli. Rubriken och ingressen finns i site-sv.ts.
    cli: {
      sections: [
        {
          heading: "Vad det gör",
          body: [
            "fidant <fil> skickar en fil, och fidant --secret en hemlig text, från din egen dator. Det kör samma kod som sidorna Skicka en fil och Dela en hemlighet: samma länkar, nycklar och kryptering, över en direkt anslutning till varje mottagares webbläsare, eller, om du tillåter det och ingen direkt väg ansluter, genom vårt relä. Mottagaren öppnar länken på den vanliga sidan. När kommandot skickar bygger skyddet av filen på koden i din egen kopia av det och dess beroenden, inte på koden vår webbplats levererar.",
            "I en terminal öppnar det en meny där du väljer om reläet får användas eller ska efterfrågas per länk, lägger till mottagare, kopierar, visar eller delar varje mottagares länk och följer varje överföring. Det kopierar en mottagares länk till urklipp när du trycker på c och visar den när du trycker på v, tills du trycker på v igen, trycker på Esc eller går vidare. På en Mac öppnar s Macens delningsmeny med länken, samma meny som knappen Dela på skicka-sidan öppnar, och du väljer vart den ska, till exempel Meddelanden, Mail eller AirDrop. Kommandot ger länken till programmet som öppnar menyn genom en pipe, aldrig i dess argument, som andra användare på din dator kan läsa i listan över program som körs. Med --print-links öppnar det ingen meny utan skriver ut en länk som ett skript kan skicka vidare, eller, med --to, en rad per namn med namnet, en tabb och mottagarens länk, bara till en pipe eller en fil, aldrig i terminalen, och i CI bara till en fil. Med --to, när det körs i förgrunden i en terminal, kan du trycka på + medan det skickar, skriva ett namn och trycka på Enter för att skriva ut en rad till för en ny mottagare. Varje länk går till den som öppnar den först. Kommandot skickar namnen till ingen server: de hamnar bara i det som det skriver ut, aldrig i en förfrågan eller ett meddelande för att koppla upp. Utan terminal, eller med -y, kräver det --print-links och stoppar annars. En hemlighet kommer från en pipe eller från en dold prompt, aldrig från ett argument, och en hemlighet från en pipe kräver alltid --print-links.",
            "Utan menyn talar dess slutstatus om hur det gick: 0 när mottagarens kontrollsumma stämde, 20 när mottagaren tackade nej, 21 när överföringen misslyckades, 124 när ingen tog emot innan --wait tog slut (10 minuter om du inte anger något annat), 2 för ett felaktigt eller motstridigt alternativ eller argument, 1 för alla andra fel, och 128 plus signalens nummer när en signal stoppar det, till exempel 130 efter Ctrl-C. Med flera namn blir varje mottagare klar för sig, --wait räknas för var och en, och kommandot avslutas när alla är klara: 0 bara när varje kontrollsumma stämde, annars 21 om någon överföring misslyckades, annars 20 om någon tackade nej, annars 124. Avslutar du menyn blir det 0 bara när varje mottagares kontrollsumma stämde.",
            "Några saker som skicka-sidan gör saknas fortfarande i kommandot. fidant --help listar dem.",
          ],
        },
        {
          heading: "Innan det börjar",
          body: [
            "Varje körning frågar först ursprunget, fidant.se eller den webbplats du anger med --origin, vilka versioner av kommandot dess sidor fungerar med: en GET /command.json över HTTPS, utan frågesträng, innehåll eller cookies, och utan något av din fil, dess namn, en nyckel eller ett värde. Den följer ingen omdirigering och ger upp efter 10 sekunder eller 64 KiB.",
            "Är ditt kommando äldre än den lägsta versionen i svaret avslutas det innan det öppnar någon anslutning eller inmatning, och säger hur du uppgraderar. Finns ett nyare kommando skriver det ut en rad om det: i början utan menyn, och när menyn har stängts med den. Bara en förfrågan som inte får något svar alls stoppar en sändning, eftersom länkarna behöver ursprunget. Med --browser fortsätter kommandot och överlåter det till sidan. Alla andra svar, till exempel en omdirigering, ett fel eller text det inte kan läsa, låter kommandot fortsätta som om inga versioner var publicerade. Kontrollen är alltså ingen nödbroms: ett nätverk som stoppar svaret låter ett gammalt kommando fortsätta.",
            "För att skicka frågar det sedan ursprunget var dess sidor ansluter för att koppla upp: en GET /signals.json, med samma gränser, om du inte angav en server med --signaling eller körde fidant --browser. Svarar ursprunget 404 publicerar det ingen lista: för fidant.se använder kommandot adressen det byggdes med, och för alla andra ursprung wss://<värd>/signal. Alla andra svar, en omdirigering eller en lista det inte kan läsa stoppar det, och det föreslår att du anger servern med --signaling.",
            "Det är de enda förfrågningar det skickar till ursprunget. Det skickar ingen HEAD / och inget annat. På en Mac ritar delningsmenyn som s öppnar sin förhandsvisning av en titel och en ikon som kommandot ger den, och gjorde ingen egen förfrågan när vi provade den på macOS 26.7.3. Appen du väljer där kan hämta länkens sida för sin egen förhandsvisning (se Spår på andra ställen). En hemlighet du skickar via en pipe läses och kontrolleras före den första förfrågan. Den dolda inmatningen öppnas först efter den, så du skriver aldrig en hemlighet bara för att få veta att du måste uppgradera.",
          ],
        },
        {
          heading: "En annan signalserver",
          body: [
            "Med --signaling wss://<värd>/signal använder kommandot den signalservern i stället för att fråga efter /signals.json. Adressen måste ha exakt den formen. Servern kan vara vår eller någon annans. Den skickar då vidare meddelandena för att koppla upp i stället för vår, och ser det vår skulle se: din och varje mottagares IP-adress, vilken mottagare som ansluter till dig och när, och hur många mottagare du har.",
            "En länk ansluter bara om mottagarens sida använder samma server, eftersom sidan ansluter på egen hand, och en server som inte känner till länken kan inte koppla ihop er. Länkarna byggs fortfarande på ursprunget, så de öppnar ursprungets mottagarsida. --signaling går inte att använda med --browser, eftersom skicka-sidan använder sin egen server.",
          ],
        },
        {
          heading: "Ditt namn",
          body: [
            "--from <namn> anger ditt eget namn, med eller utan menyn. I menyn fyller det i raden From, som du kan ändra tills sändningen börjar. Namnet går till varje mottagare i den krypterade META, och de ser det som på sidan: skrivet av dig och inte verifierat.",
            "Kommandot kontrollerar namnet som sidan gör, före varje förfrågan: högst 100 tecken, inga av de tecken sidan inte tillåter, och tillräckligt kort för att få plats i META bredvid filens namn. --from går inte att använda med --browser: skriv ditt namn på skicka-sidan i stället.",
          ],
        },
        {
          heading: "Filen",
          body: [
            "Före varje förfrågan kontrollerar kommandot filens namn och storlek som skicka-sidan kontrollerar en fil du väljer, och avslutas med sidans meddelande när sidan skulle vägra den: tecken som sidan inte tillåter i ett namn, ett för långt namn eller en storlek över 4 PiB.",
            "En webbläsare talar om för sidan vilken typ en fil har. Kommandot har ingen webbläsare att fråga, så det gissar typen från namnets sista filändelse, ur en fast tabell som följer Chromiums. En filändelse det inte känner till ger en tom typ, som i en webbläsare. Typen följer med i den krypterade META, precis som namnet.",
            "Det läser filen där den ligger, i bitar, och skriver inget till disk. Det räknar ut filens kontrollsumma med Nodes egen SHA-256-kod, över samma byte som det skickar.",
          ],
        },
        {
          heading: "Reläet",
          body: [
            "Som standard skickar kommandot som sidan gör när ”Använd vårt relä vid behov” inte är ikryssad: det använder vårt relä bara för att ta reda på din offentliga adress (STUN), aldrig för att skicka vidare överföringen. --relay, eller valet i menyn, tillåter det.",
            "När reläet är tillåtet och vårt relä är uppe, och de två sidorna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat, avslutar kommandot försöket, och mottagarens sida ansluter på nytt. Är vårt relä inte uppe fortsätter försöket att försöka direkt och misslyckas om inget har anslutit efter 20 sekunder. Sidan skulle lägga till reläet i den anslutning som stannat, men det kan inte kommandot. Därför reserverar det nya försöket, och varje senare försök på samma länk tills filen är levererad, en reläadress redan från början, även där en direkt väg skulle fungera. Bara kommandot reserverar en, inte mottagarens sida. En mottagare som bara når reläet över TCP eller TLS kan alltså inte ansluta via kommandot, fast den skulle kunna det från sidan.",
            "När reläet inte är tillåtet och vårt relä är uppe frågar menyn dig, som sidan gör, om du vill tillåta vårt relä för en länk som inte kan ansluta direkt: den ringer terminalens klocka en gång och visar ett meddelande, och r på mottagarens rad tillåter det för just den länken. Mottagarens sida väntar tills du svarar. Sidan piper också igen efter en minut och efter fem och kan visa en notis, det gör inte menyn. Utan menyn får ingen frågan: försöket fortsätter att försöka direkt och misslyckas om inget har anslutit efter 20 sekunder. Bryts en väg efter att överföringen har börjat ansluter mottagarens sida på nytt, och det nya försöket fortsätter filen där den slutade.",
          ],
        },
        {
          heading: "Att lämna över en fil till webbläsaren",
          body: [
            "Med fidant --browser <fil> lämnar kommandot i stället över den filen till sidan Skicka en fil i din standardwebbläsare. Innan det delar ut filen frågar det vår webbplats en gång vilka versioner av kommandot sidan fungerar med, och avslutas om det är för gammalt. Den förfrågan innehåller inget av filen, dess namn eller värdet. Utöver den pratar kommandot inte med någon av våra servrar. Det delar ut filen på 127.0.0.1, en adress som bara din egen dator når, och öppnar sidan med ett portnummer och ett slumpmässigt värde på 32 byte efter tecknet #, som webbläsare aldrig skickar till oss. Sidan tar genast bort dem ur adressen och byter värdet mot ett nytt, som kommandot gör bara för den här sidan och som aldrig hamnar i en adress, så värdet i adressen fungerar bara en gång. Sedan läser sidan filen från den porten med det nya värdet, del för del när den behöver dem, och skickar den som om du hade valt den själv. Den läser högst 4 MiB av filen för varje läsning och sparar den aldrig i webbläsarens profil, så webbläsaren har ingen kopia av den att spara. Kommandot svarar bara Fidants sida och bara med det nya värdet. Det fortsätter att köras medan sidan håller filen, eftersom kontrollsumman och varje mottagares överföring läser filen från det, och avslutas när sidan släpper den: när du stänger fliken, laddar om den, börjar skicka något nytt eller väljer en annan fil. Låt därför kommandot köras tills du är klar med filen. Stoppar du det tidigare säger sidan att kommandot har avslutats, och en överföring som pågår misslyckas.",
            "Om du väljer en fil, lägger till en mottagare eller börjar skicka något nytt innan sidan har tagit emot filen behåller sidan ditt val och, när den har fått det nya värdet, säger till kommandot, och kommandot avslutas och säger att skicka-sidan gick vidare utan filen. Hade sidan redan börjat ta emot filen varnar kommandot också för att någon annan på den här datorn kan ha tagit en del av den om du inte valde något annat på sidan. Eftersom du gjorde det kan du bortse från varningen. Används värdet i adressen en andra gång avslutas kommandot och säger det, eftersom någon annan kan ha använt det. Det avslutas också efter 5 anrop med fel värde eller utan värde, eller efter 10 minuter om ingen sida har tagit emot filen. Andra anrop som inte hör dit, till exempel från en annan webbplats, räknas aldrig in bland de 5.",
            "Safari låter inte en sida på fidant.se nå 127.0.0.1, så den kan inte ta emot filen, och sidan säger det. Webbläsaren och filen måste finnas på samma dator, så det fungerar inte över SSH. Våra tester kör det mot en lokal kopia av Fidant i Chromium och Firefox, och i WebKit kontrollerar de Safaris meddelande. Chrome, och Firefox i vårt test av en Firefox 159-version, frågar först om fidant.se får komma åt andra appar och tjänster på den här enheten. Välj Tillåt, annars kommer filen inte fram och kommandot väntar tills det stoppas. Att välja Blockera i Chrome, privata fönster, den vanliga versionen av Firefox, andra webbläsare och Windows är ännu inte testat.",
            "Det lämnar spår i din webbläsare. Sidan läser de delar av filen den behöver, högst 4 MiB åt gången för kontrollsumman och 48 KiB för varje överföring, behåller ingen referens till en del när den har använt den och håller svaren utanför webbläsarens cache, så webbläsaren sparar ingen kopia av filen i sin profil. En fil på 4 MiB eller mindre kan finnas hel i flikens minne. Webbläsarens historik sparar troligen adressen som kommandot öppnade, med ett värde som slutar fungera när sidan har bytt ut det mot det nya, vilket i Chrome och Firefox sker när åtkomsten har tillåtits (i Safari, och om du väljer Blockera, fungerar det tills kommandot stoppas). Det nya värdet finns i flikens minne medan sidan håller filen eller, om du valde något annat först, tills sidan har sagt till kommandot. I vårt test frågade Chrome inte igen när åtkomsten väl hade tillåtits, och vår Firefox-version frågade varje gång om inte rutan för att komma ihåg valet för webbplatsen var ikryssad. Det såg vi innan sidan läste filen i delar; om Firefox frågar igen under en lång överlämning, utan att rutan är ikryssad, är ännu inte testat.",
            "Medan programmet som öppnar webbläsaren körs kan andra användare på samma dator läsa adressen med värdet i listan över program som körs, och skulle kunna använda det innan sidan har bytt ut det och hämta filen. Då får din sida ingen fil, och om kommandot fortfarande körs avslutas det och säger att adressen användes två gånger. De skulle också kunna ta emot filen, läsa en del av den och sedan stoppa kommandot innan din sida har bytt ut värdet, genom att säga att sidan gick vidare eller med 5 fel värden, och då ser kommandot aldrig att adressen används två gånger. Om filen hade börjat skickas, vilket den gör så snart en sida tar emot den, när kommandot avslutas för att sidan gick vidare eller efter 5 anrop med fel värde eller utan värde, säger det därför också att någon annan på den här datorn kan ha tagit en del av den: när sidan gick vidare om du inte valde något annat på sidan. Det kan inte säga hur mycket de tog. Så snart någon tar emot filen säger kommandot att det har lämnat över filen till sidan som bad om den, och att någon annan kan ha tagit den om din webbläsare inte visar den. I Safari, och om du väljer Blockera, byter sidan aldrig ut värdet, så det fungerar tills kommandot stoppas, och sidan kan inte avslöja att någon annan har använt det först. En annan användare på samma dator skulle också kunna köra ett eget program på 127.0.0.1 och få dig att öppna en adress till Skicka en fil som pekar på det. Sidan skulle då visa deras fil som den du valde, och skicka den om du fortsatte. I Safari når sidan inte heller deras program, så ingen fil kommer fram. Det godtar vi tills vidare, så kontrollera filens namn och storlek innan du skickar.",
          ],
        },
        {
          heading: "Spår på din dator",
          body: [
            "När du skickar en fil: kommandot med filens sökväg, mottagarnas namn, ditt eget namn om du angav det med --from och den signalserver du angav med --signaling, om du angav någon, i skalets historik, tills du rensar den, och i listan över program som körs medan det körs, som andra användare på din dator kan läsa. Varje länk och nyckel i kommandots minne tills det avslutas, upp till en sekund efter att du avslutat eller stoppat det, efter att det har kraschat eller, med --print-links, efter att den sista mottagaren är klar, medan det stänger sin anslutning till vår server. När en mottagares anslutning öppnas: ett slumpmässigt värde från signalservern för den länken, bara i kommandots minne och aldrig utskrivet, så att kommandot kan ta tillbaka sin plats om dess anslutning till den servern bryts. Ett nytt ersätter det varje gång kommandot tar tillbaka sin plats. Det finns kvar tills kommandots nästa anslutning till servern använder det, länken ansluter igen eller kommandot avslutas. En länk du kopierade, med nyckeln, i urklipp tills du kopierar något annat, eller längre med en urklippshanterare. En länk som menyn visade, i en inspelning av terminalen, till exempel med script eller asciinema, tills du raderar den. På en Mac: en länk du delade med s, i minnet hos programmet som öppnar delningsmenyn tills du stänger menyn utan att välja, appen du valde har skickat den eller du avbryter där, eller du avslutar kommandots meny, högst 10 minuter (om kommandot dödas innan det hinner stänga det, inom en sekund efter), och där du skickade den, så länge den appen eller enheten behåller den. Med --print-links de utskrivna länkarna, med de namn du angav med --to eller skrev efter +, i den pipe eller fil de gick till, så länge det som läser eller sparar dem behåller dem. När menyn stängs sparar terminalen bara varje mottagares namn och hur det gick, aldrig en länk; utan menyn gäller samma sak för raderna som det skriver till stderr, som börjar med varje namn du angav med --to eller skrev efter +, vart stderr än går, till exempel till loggen för ett CI-jobb. Ett namn du skriver efter + visas i terminalen, som sparar det, men det finns varken i skalets historik eller i listan över program som körs.",
            "När du skickar med fidant --secret: samma sak, förutom att hemligheten inte ingår i kommandoraden, så den finns varken i skalets historik eller i listan över program som körs, utom en sen del av en inklistrad text (se nedan). Om du skickade den via en pipe, till exempel pass show db | fidant --secret --print-links, sparar historiken det kommandot, men inte hemligheten, och programmet som skrev den, eller filen du läste med <, behåller sina egna spår. Hemligheten finns i kommandots minne tills det avslutas. Den dolda inmatningen visar inget den läser. Om du klistrar in en lång hemlighet i en terminal som inte markerar inklistringar, visas en del som kommer efter att inmatningen har avslutats, till exempel över en långsam anslutning eller efter att du stoppat kommandot, på skärmen och kan nå skalet, och med det skalets historik. Skicka därför en hemlighet på flera rader via en pipe.",
            "När du kör fidant --browser: kommandot med filens sökväg i skalets historik, tills du rensar den. Medan programmet som öppnar webbläsaren körs, adressen med värdet i listan över program som körs. I kommandots minne tills det avslutas: filens sökväg, namn, storlek och ändringstid, de två värdena och ett öppet handtag till filen, och medan sidan håller filen bitar av de delar den läser, där varje dels sista bit hålls kvar tills filen visat sig oförändrad. Det avslutas när sidan släpper filen.",
            "Kommandot skriver inget till disk och loggar inget utöver det det skriver ut. Om du installerade det från dess release-paket behåller npm:s cache på din dator paketen tills du rensar den, och npm:s logg behåller installationens kommandorad och arbetskatalog tills npm har skrivit 10 nyare loggar och körs igen. Mappen där du packade upp paketet och körde npm ci behåller kommandot och paketen som npm lade där tills du raderar den.",
            "Om du installerade det med Homebrew behåller Homebrews nedladdningscache kommandots paket och paketen som npm hämtade, och dess loggar behåller installationens utdata, båda tills brew cleanup körs, vilket brew install och brew upgrade också gör då och då. Homebrew behåller sin kopia av vår tap, med formelns historik, tills du tar bort den med brew untap, och dess förtroendelista behåller kommandots namn tills du avinstallerar det eller kör brew untrust. Kommandot och dess paket ligger kvar tills du avinstallerar det, och en äldre version tills brew cleanup körs.",
          ],
        },
        {
          heading: "Spår på andra ställen",
          body: [
            "CDN:et som levererar fidant.se:s sidor, eller den webbplats du angav med --origin, ser förfrågan efter /command.json vid varje körning och, om du inte körde fidant --browser eller angav en server med --signaling, den efter /signals.json, var och en med din dators IP-adress och node som user agent, som det ser när en sida laddas. Ingen av dem innehåller något av din fil, dess namn, en nyckel eller ett värde. På en Mac kan appen du väljer i delningsmenyn som s öppnar hämta länkens sida för att visa sin egen förhandsvisning av den, som en chattapp gör när du klistrar in en länk, så CDN:et ser IP-adressen förfrågan kommer från, din dators när appen körs på den, och länk-ID:t, som när mottagaren öppnar länken. Den förfrågan innehåller inte delen efter #-tecknet, som innehåller nyckeln. När vi provade Anteckningar på macOS 26.7.3 körde dess förhandsvisning inte sidans skript.",
            "Vår signalserver, och AWS:s lastbalanserare framför den, ser det de ser av en sida som skickar, förutom att kommandot inte uppger någon webbläsare och inte skickar någon Origin-header. Med --signaling ser den server du angav det i stället, din IP-adress medräknad. Kommandot stänger sin anslutning till vår server innan det avslutas, även när du stoppar det. Då håller vår server ingen plats åt det. Om kommandot dödas direkt, kraschar utan menyn, stoppas eller kraschar precis när menyn börjar skicka, eller tappar nätverket, håller vår server dess plats i en pågående överföring i upp till 30 sekunder, som för en sida, och om kommandot ansluter igen inom den tiden tar det tillbaka sin plats.",
            "Vårt relä ser din IP-adress när kommandot frågar det efter din offentliga adress. När reläet är tillåtet och ett stopp har fått kommandot att reservera en reläadress på den länken kan reläet också få veta mottagarens IP-adress, även när en direkt väg bär filen. När det skickar vidare överföringen ser det också när överföringen sker och ungefär hur stor filen är. Varje mottagare ser din IP-adress, och filens namn, typ och storlek och ditt namn, som när du skickar från sidan.",
            "Om du installerade kommandot från dess release-paket såg npm-registret, som inte är vårt, din dators adress när du installerade det.",
            "Om du installerade kommandot med Homebrew såg GitHub din dators adress när Homebrew hämtade vår tap och kommandots paket, och räknar varje hämtning av paketet, och antalet kan vem som helst läsa. GitHubs paketregister såg den också när Homebrew hämtade färdigbyggda paket: på en Mac med Apple-chip för Node och alla dess beroenden, på en Mac med Intel bara för de få som är byggda för alla Mac-datorer. På en Mac med Intel hämtar Homebrew källkoden för resten, och för det som behövs för att bygga dem, från varje projekts egen webbplats, som nodejs.org, och de webbplatserna såg den. Även npm-registret, som inte är vårt, såg den när npm hämtade kommandots paket. Om du inte har stängt av Homebrews statistik räknar Homebrew installationen under vår taps namn, med din Macs processor och huvudversion av macOS, behåller uppgiften i ett år, och den kan ingå i Homebrews offentliga summor. Det signerade intyget om att vårt arbetsflöde byggde kommandots paket är offentligt och namnger ingen som installerar det.",
          ],
        },
      ] satisfies Sections,
    },
    sections: {
      parts: {
        heading: "Delarna",
        body: [
          "Webbappen körs i avsändarens och mottagarens webbläsare och sköter krypteringen. Amazon CloudFront, nätverket för innehållsleverans (CDN) hos Amazon Web Services (AWS), levererar webbappens filer från en plats nära varje besökare. Vår server i Stockholm skickar vidare meddelanden för att koppla upp avsändare och mottagare, över en WebSocket, och levererar inga sidor. Den körs hos AWS, bakom en lastbalanserare från AWS som dekrypterar anslutningen till vår server och skickar den vidare. Vårt relä, på en egen maskin i Stockholm, talar om för båda sidor vilken offentlig adress de har (STUN). Om avsändaren tillåter det och reläet är tillgängligt skickar reläet också vidare krypterad trafik (TURN). Det sker när de två sidorna inte har nått varandra direkt 3 sekunder efter att mottagaren har svarat.",
          "Det finns inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se, som finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Webbappens filer ligger i en lagringsplats hos AWS som inte innehåller något annat. Servern har det den vet om sidor och överföringar bara i minnet, förutom raderna den loggar. Hemligheten som reläets hemlighet kommer från förvaras i AWS:s tjänst för hemligheter, som lämnar den till servern varje gång den startar, och servern har den bara i minnet. Vi kan också läsa den i den tjänsten, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Den ger tillgång till vårt relä, inte till någon fil. Reläet har sin nuvarande och sin förra hemlighet i en liten databasfil.",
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
          "WebRTC krypterar anslutningen mellan de två ändarna med DTLS. Fidant litar inte bara på det: varje ram efter INIT krypteras också med AES-256-GCM under filnyckeln, som bara de två ändarna har.",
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
          "Filen eller den delade hemligheten sparas inte på vägen, så en länk fungerar bara medan avsändarens sida är öppen. När den stängs glömmer vår server dess länkar inom en minut.",
        ],
      },
      request: {
        heading: "Att be om en fil",
        body: [
          "Sidan Be om en fil vänder på länken. Mottagarens sida gör en förfrågningslänk av formen https://fidant.se/a/<länk-ID>#<publik nyckel> och väntar på den, och den som har länken, till exempel ett CI-jobb, skickar en fil eller en hemlighet till den. Inget vi har släppt svarar på en förfrågan ännu: kommandot fidant kommer att göra det.",
          "Sidan gör ett eget nyckelpar, vars privata nyckel webbläsaren inte låter den läsa ut. Delen efter # är bara den publika nyckeln, så förfrågningslänken innehåller ingen hemlighet. Avsändaren gör ett eget nyckelpar och skickar sin publika nyckel till sidan via vår server, okrypterad, före alla andra uppkopplingsmeddelanden. Sedan räknar båda sidor fram samma hemlighet ur sin egen privata nyckel och den andras publika, med ECDH och HKDF-SHA-256, och därifrån går överföringen som med vilken länk som helst. Vår server skickar vidare avsändarens publika nyckel, men kan inte räkna fram hemligheten ur de två publika nycklarna.",
          "Vår server håller kvar sidans förfrågan tills en avsändare ansluter till länken, utan tidsgräns, så länge sidans anslutning är öppen. Under tiden sparar den länk-ID:t, ett slumpat försöks-ID och hur många sidor som väntar från den IP-adressen, och den loggar en rad om att en sida väntar, med de 6 första tecknen i länk-ID:t. Förfrågan finns bara i fliken: stänger eller laddar du om den tar förfrågan slut, och likaså om webbläsaren söver fliken i bakgrunden.",
          "Sidan svarar den första avsändare som ansluter utan att fråga dig, så den avsändaren får veta dina IP-adresser från uppkopplingen, och att sidan är öppen, vem den än är. Den som kan läsa förfrågningslänken kan ansluta först och skicka en egen fil till dig. Ladda ner och Visa kräver fortfarande ditt klick.",
          "Därefter kopplar sidan bara ihop sig med den avsändarens nyckel. En annan nyckel får inget svar, och sidan säger att en annan avsändare svarade. Om jobbet som skickar filen till dig kördes igen, med en ny nyckel, släpper Vänta på en ny avsändare in det.",
          "Ett jobb som skickar kan skriva ut ett fingeravtryck av sin nyckel, 22 tecken långt. Klistra in det på sidan, så säger sidan om avsändaren den är ansluten till är just det jobbet. Så länge det inte stämmer, eller bara en del av det finns där, är Ladda ner och Visa avstängda. Utan fingeravtrycket skulle en fientlig server, eller någon som läst förfrågningslänken, kunna ta jobbets plats utan att det syns. Inte ens då skulle de kunna läsa jobbets fil, eftersom jobbets hemlighet beror på båda publika nycklarna.",
          "Namnet som avsändaren ger sig själv kontrolleras inte. När filen eller hemligheten har kommit fram slutar sidan vänta, och förfrågningslänken fungerar inte längre.",
        ],
      },
      secret: {
        heading: "Att dela en hemlighet",
        body: [
          "Sidan Dela en hemlighet skickar en hemlighet som avsändaren skriver eller klistrar in. Den delade hemligheten skickas på samma sätt som en fil: samma nycklar, ramar, kontroller och engångslänkar. Den delade hemligheten sparas inte på vägen, så avsändarens sida måste vara öppen tills varje mottagare har fått den.",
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
          "Vår Slack-app har tre kommandon: /fidant och /fidant-secret öppnar sidan Dela en hemlighet, och /fidant-file sidan Skicka en fil. Appen ber Slack bara om sina kommandon: den kan inte läsa meddelanden och har inga knappar. Dess botanvändare, som Slack kräver för kommandon, ger den bara ett namn i Slack, och ingen kan skicka meddelanden till den. Slack skickar varje kommando till vår server på sto.signal.fidant.se i Stockholm, som först kontrollerar Slacks signatur och inte loggar något om anropet. Den läser bara vilket kommando det var, kanalens och arbetsytans namn, ditt användar-id i Slack och Slacks adress för att svara där. Svaret, som bara du ser, länkar till sidan med de namnen, ditt användar-id, den adressen och tiden efter tecknet #, signerade av vår server. Webbläsare skickar aldrig den delen till oss, men adressfältet och historiken sparar den.",
          "Slack skickar också användarens, kanalens och arbetsytans namn och id, och det som skrevs efter kommandot. En hemlighet, ett filnamn eller en länk som skrivs där av misstag når vår lastbalanserare och server i Slacks anrop. Servern använder, loggar eller skickar aldrig tillbaka den, men Slack sparar den, så svaret säger att man aldrig ska skriva något sådant där.",
          "När sidan öppnas från svaret kontrollerar den signaturen med vår servers publika nyckel, att länken är yngre än 30 minuter och att Slacks adress ligger på hooks.slack.com. Sedan skapar du en länk till kanalen för varje person som ska få den, och varje länks kort erbjuder ”Posta i #kanal”, med kanalens och arbetsytans namn, om inte kanalen heter directmessage, namnet som Slack ger ett direktmeddelande, eller privategroup, namnet som Slack enligt uppgift ger vissa privata kanaler, eftersom de namnen inte säger vart inlägget skulle gå. Då kopierar du länken i stället. Knappen skickar länken, efter en rad som nämner dig och en rad om att den fungerar en gång och bara medan din sida är öppen, från din webbläsare direkt till Slack, som postar den i konversationen för alla där. Inlägget går aldrig via våra servrar, men Slack sparar det, med nyckeln. Aldrig filen, dess namn eller hemligheten: de lämnar din webbläsare bara krypterade. Slack tar emot fem inlägg per kommando inom 30 minuter, så efter det, eller när ett inlägg misslyckas, erbjuder kortet bara kopiering.",
          "Vem som helst kan lägga till appen i en arbetsyta från fidant.se/sv/appar/slack. Appen finns inte i Slacks Marketplace, så Slack visar ”App not approved by Slack”. När du har tillåtit den skickar Slack din webbläsare till vår server med en engångskod, och webbläsarens historik kan spara den adressen. Vår server skickar tillbaka koden till Slack en gång, med appens egen hemlighet, för att göra klart installationen. Det är det enda anrop våra servrar gör till Slack. Slack svarar med en token för arbetsytan, arbetsytans namn och ID (och dess enterprises, i Enterprise Grid), Slack-användar-ID:t för den som lade till appen, bot-användarens ID och appens ID. Vår server läser inget av det utom om installationen lyckades, och kastar allt utan att använda, spara eller logga det, så vi sparar ingen Slack-token. Vår server loggar bara om appen lades till, och skickar sedan din webbläsare till en sida som säger det. Slack sparar vem som lade till appen i vilken arbetsyta, och när.",
        ],
      },
      command: {
        heading: "Skicka från en terminal",
        body: [
          "Kommandot fidant skickar en fil eller en hemlighet från en terminal med samma kod. De här sidorna beskriver webbappen. Kommandot har en egen sida, som säger vad det gör annorlunda och vad det lämnar efter sig.",
        ],
        link: ["Kommandot fidant", "/apps/cli"],
      },
      site: {
        heading: "Själva webbplatsen",
        body: [
          "Webbplatsen levereras bara över HTTPS, och webbläsare får besked om att aldrig använda vanlig HTTP för den. Att skicka och ta emot går inte utan en säker anslutning.",
          "En Content Security Policy låter sidorna hämta kod, stilar och typsnitt bara från vår egen webbplats och ansluta bara till vår egen webbplats och vår servers egen adress, och hindrar andra webbplatser från att visa dem i en ram. Skicka-sidan, på svenska eller engelska, får också ansluta till hooks.slack.com, för ”Posta i #kanal”. Sidan Skicka en fil, på svenska eller engelska, när den öppnas genom att sidan läses in (adressen som kommandot fidant öppnar, eller den svenska adress som en svensk webbläsare skickas vidare till), får också ansluta till 127.0.0.1 på din egen dator, och en sida du går vidare till därifrån utan att läsa in om behåller det. Den använder 127.0.0.1 bara för att läsa en fil som kommandot lämnar över och för att säga till kommandot när du har valt något annat, men regeln skulle låta vår kod på den sidan nå vilken tjänst som helst på din egen dator som svarar på sådana anrop. Det finns inga cookies, inga skript från tredje part och ingen spårning.",
          "WebSocketen för uppkopplingen nekar anslutningar som öppnas från andra webbplatser. Gränser skyddar servern mot överbelastning: antal anslutningar totalt och per adress, meddelanden per anslutning, kopplingar per länk, länkar per avsändare och storleken på varje meddelande.",
        ],
      },
      limits: {
        heading: "Det här skyddar den inte mot",
        body: [
          "Länken är nyckeln. Den som får tag på en länk kan öppna filen eller den delade hemligheten bakom den tills länken har använts. Skicka varje länk bara till personen den är avsedd för, på ett sätt du litar på.",
          "Din webbläsare kör den kod vi levererar, från vår lagring hos AWS via dess CDN. Vi kan ändra den koden, och det kan även AWS, de automatiska jobb som släpper vår kod och sätter upp våra AWS-tjänster, och GitHub, som kör de jobben. Annan kod skulle kunna läsa filer, och hoppa över kontrollnumret. Koden är offentlig, men webbläsare kan ännu inte kontrollera att det de fick stämmer med den.",
          "Avsändarens namn skrivs av avsändaren och kontrolleras inte.",
          "En förfrågningslänk från sidan Be om en fil innehåller ingen nyckel, men den som läser den kan skicka en egen fil till dig, och den första avsändare som ansluter får veta dina IP-adresser och att sidan är öppen. En fientlig server kan göra detsamma genom att byta ut avsändarens nyckel. Bara det valfria fingeravtrycket för nyckeln visar om avsändaren är den du väntar dig.",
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
        "Att skicka meddelandena för uppkopplingen mellan två webbläsare innan de når varandra. WebRTC lämnar det till appen. Fidant skickar dem via vår server, krypterade så att servern inte kan läsa eller ändra dem, utom avsändarens publika nyckel på sidan Be om en fil, som inte är hemlig.",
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
        "En tjänst som tar emot anslutningarna till en server och skickar dem vidare. Vår server står bakom en från AWS. Den dekrypterar anslutningen och ser därför vad sidorna och vår server skickar till varandra. Uppkopplingsmeddelandena förblir krypterade, utom avsändarens publika nyckel på sidan Be om en fil, som inte är hemlig.",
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
        "Delen av en adress efter tecknet #. Webbläsare skickar den inte till servrar när de öppnar adressen, så det är där länken har sin hemlighet. En förfrågningslänk har bara en publik nyckel där, och den är ingen hemlighet.",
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
          "Filen krypteras i din webbläsare, med en nyckel ur den del av länken som står efter #. Den delen skickar webbläsare aldrig till en server när de öppnar länken. Bara den som har länken kan dekryptera filen. På sidan Be om en fil kommer nyckeln i stället från ett nyckelutbyte mellan sidan och dess avsändare, och förfrågningslänken innehåller bara en publik nyckel. Allt detta bygger på att koden vi levererar är den publicerade koden (se Det här skyddar den inte mot; för kommandot fidant, se /sv/appar/cli).",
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
          "Inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till limit@relay.fidant.se. Amazon SES sparar det som det är, med din adress, ditt namn, din text, dina bilagor och dina rubrikfält, i AWS:s region i Stockholm. En underhållare läser det för hand. Amazon kan också läsa det, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Det finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Servern har det den vet om sidor bara i minnet, förutom raderna den loggar, och glömmer en sida inom en minut efter att sidan kopplat ner. Serverns loggar har fasta fält och innehåller aldrig namn, nycklar, filinnehåll eller IP-adresser. Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad. Vad AWS ändå sparar om dem står under Det här lämnas kvar. Reläet för som standard ingen logg över trafiken. Medan reläet förnyar sitt certifikat loggar det adresserna som når det på port 80, aldrig webbläsarnas i en överföring, och sparar dem i ungefär fem veckor.",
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
        "Det här gäller webbappen. Kommandot fidant lämnar andra spår, på din dator och på andra ställen, som dess egen sida räknar upp.",
      ],
      questions: {
        what: {
          legend: "Vad skickar du?",
          options: { file: "En fil", secret: "En hemlighet" },
        },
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
      commandLink: ["Spåren från kommandot fidant", "/apps/cli"] as readonly [string, string],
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
              "Varje sida hämtar sina skript från den första gången den behöver dem, så den ser också när du första gången öppnar Skicka-sidan, Så fungerar det eller sidan om kommandot fidant inne i appen, när någon av er byter språk och vilket språk mottagarens sida visar. Skriptförfrågningarna visar inte om du skickar en fil eller en hemlighet: båda lägena använder ett skript.",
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
              "Om vårt relä är tillgängligt och webbläsarna fortfarande inte är anslutna 3 sekunder efter att mottagaren svarat: båda IP-adresserna tillsammans, även om en direkt väg vinner till slut. Båda webbläsarna reserverar då en reläadress. Bara din gör det om mottagarens webbläsare redan var ansluten när din sidas begäran om att lägga till reläet kom fram. Reläet kan få veta båda IP-adresserna i båda fallen.",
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
  },
};
