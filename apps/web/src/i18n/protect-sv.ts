// Tabellen som /how/risks visar: den del av den tekniska texten som bara den sidan laddar.

export const protect = {
  heading: "Så skyddar Fidant dig",
  body: ["De tidigare stegen förklarar varje del."],
  columns: ["Risken", "Det här gör Fidant"],
  rows: [
    [
      "Vår server eller vårt värdföretag läser filen",
      "Filen krypteras i din webbläsare, med en nyckel ur den del av länken som står efter #. Den delen skickar webbläsare aldrig till en server när de öppnar länken. Bara den som har länken kan dekryptera filen. På sidan Be om en fil kommer nyckeln i stället från ett nyckelutbyte mellan sidan och dess avsändare, och förfrågningslänken innehåller bara en publik nyckel. Allt detta bygger på att koden vi levererar är den publicerade koden (se Det här skyddar den inte mot; för CLI:t, se /sv/hur/cli).",
    ],
    [
      "Vår server ställer sig mellan de två webbläsarna",
      "Meddelandena för uppkopplingen är krypterade och knutna till sin länk, sitt försök och sin riktning. De innehåller fingeravtrycken för WebRTC-krypteringen, som servern därför inte kan byta mot sina egna, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till oss. Om du ber om en fil på sidan Be om en fil kan vår server i stället ta avsändarens plats och skicka en egen fil till dig, men den kan inte läsa det som den riktiga avsändaren skickar (se Det här skyddar den inte mot).",
    ],
    [
      "Nätverken på vägen eller vårt relä läser trafiken",
      "Två lager kryptering: WebRTC:s DTLS, och AES-256-GCM under en filnyckel som är ny för varje försök. Bara de två ändarna har den nyckeln, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till oss.",
    ],
    [
      "Trafiken avslöjar filnamnet, den exakta storleken eller en hemlighets längd",
      "Namn, typ och storlek skickas bara krypterade, i en ram med fast storlek. En fil fylls ut så att storleken bara syns ungefär, och varje delad hemlighet som skickas ensam fylls ut till samma enda del.",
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
      "Inga konton, ingen lagring av filerna som skickas och ingen databas över personer eller överföringar, förutom mejl du skickar till oss. Amazon SES sparar mejl till limit@relay.fidant.se som det är, med din adress, ditt namn, din text, dina bilagor och dina rubrikfält, i AWS:s region i Stockholm. En underhållare läser det för hand. Amazon kan också läsa det, och det kan även de automatiska jobb som sätter upp våra AWS-tjänster, genom det de sätter upp. Det finns kvar tills 30 dagar efter att det kommit, och Amazon S3 tar bort det efter det. Varje mejl skickar oss också en avisering med dess storlek, en kontrollsumma av det och tiden det kom, som vi sparar tills vi raderar den. AWS sparar antal och storlekar för sådana mejl, och när de kom, i sina egna mätvärden, som finns kvar i upp till 15 månader, och på vår faktura. De pekar inte ut någon, men en lugn dag kan de visa ungefär hur stort ett mejl var och när det kom. Mejl till privacy@fidant.se finns hos Proton, och vi har ännu ingen regel för när vi raderar mejlen. Servern har det den vet om sidor bara i minnet, förutom raderna den loggar, och glömmer en sida inom en minut efter att sidan kopplat ner. Serverns loggar har fasta fält och innehåller aldrig namn, nycklar, filinnehåll eller IP-adresser. Loggraderna sparas i 14 dagar, och sedan raderar AWS dem, oftast inom 72 timmar. I upp till 15 månader sparar vi antalet anslutningar som servern nekade för att den var full. Det pekar inte ut någon. CDN:et, dess brandvägg och lastbalanseraren har sina loggar över förfrågningar avstängda, AWS:s säkerhetsanalys medräknad. Vad AWS ändå sparar om dem står under Det här lämnas kvar. Reläet för som standard ingen logg över trafiken. Om en reläadress som en webbläsare har reserverat inte släpps, till exempel för att webbläsaren kraschade eller tappade nätverket, eller för att reläet nekade begäran om att släppa den, har reläet kvar båda sidornas IP-adresser i minnet i upp till 10 minuter efter det. Medan reläet förnyar sitt certifikat loggar det adresserna som når det på port 80, aldrig webbläsarnas i en överföring, och sparar dem i ungefär fem veckor.",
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
};

export type ProtectText = typeof protect;
