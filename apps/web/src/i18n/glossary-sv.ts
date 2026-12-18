// Orden som förklaras på /how/tech: den del av den tekniska texten som bara den sidan laddar.

export const glossary = {
  webrtc: [
    "WebRTC",
    "Tekniken som finns i alla moderna webbläsare för att koppla ihop två webbläsare direkt, mest känd från videosamtal. Fidant använder den för att skicka filen mellan webbläsarna. Orden nedan är dess delar, och de som Fidant lägger till.",
  ],
  signaling: [
    "Signalering",
    "Att skicka meddelandena för uppkopplingen mellan två webbläsare innan de når varandra. WebRTC lämnar det till appen. Fidant skickar dem via vår server, krypterade så att servern inte kan läsa eller ändra dem, om du inte klistrar in länken efter ett av våra Slack-kommandon eller i ett mejl till limit@relay.fidant.se. På sidan Be om en fil skickas avsändarens publika nyckel okrypterad, men den är inte hemlig.",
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
    "En tjänst som tar emot anslutningarna till en server och skickar dem vidare. Vår server står bakom en från AWS. Den dekrypterar anslutningen och ser därför vad sidorna och vår server skickar till varandra. Uppkopplingsmeddelandena förblir krypterade, om inte någon klistrar in länken efter ett av våra Slack-kommandon. På sidan Be om en fil skickas avsändarens publika nyckel okrypterad, men den är inte hemlig.",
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
} satisfies Record<string, readonly [string, string]>;

export type GlossaryText = typeof glossary;
