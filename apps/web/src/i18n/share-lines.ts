// The client must never import this file: it would ship every share line to visitors.

import type { Lang } from "./language.ts";

export const SHARE_LINES: Readonly<Record<Lang, Readonly<Record<string, string>>>> = {
  en: {
    "/": "Encrypted in your browser, never stored along the way, and only someone with the link can open it.",
    "/send/file": "Choose a file and who gets it. It goes to them encrypted and is never uploaded.",
    "/send/secret":
      "Send a password or an API key, encrypted, to the people you choose. Nothing is uploaded.",
    "/request":
      "Make a link that asks someone to send you a file, such as a CI job, straight to this tab.",
    "/how":
      "Send a file or a secret straight to the person you choose, encrypted the whole way. Nothing is uploaded.",
    "/how/overview": "What happens to your file, step by step, from your browser to theirs.",
    "/how/send": "Choose a file, add who it's for, share the link. No account, nothing uploaded.",
    "/how/request":
      "Make a link that asks someone to send you a file, and wait for it with the page open.",
    "/how/file":
      "Your browser locks it before it leaves your computer. It isn't uploaded anywhere.",
    "/how/secret":
      "Up to 10,000 characters, such as a password, sent like a file and shown as text, never downloaded.",
    "/how/encryption":
      "With a key from the link, and again by the connection between the two browsers.",
    "/how/link":
      "One link for each person, and each works once. The key is the part after the # sign.",
    "/how/connect":
      "The file isn't stored along the way, so keep your page open until they have it.",
    "/how/direct":
      "When the networks allow it, from your computer to theirs, locked the whole way.",
    "/how/relay":
      "When networks can't connect directly, you can let it pass through our relay, still locked.",
    "/how/transfer":
      "Each piece is locked and numbered, and none is sent until the recipient says yes.",
    "/how/verification":
      "It checks that the file is exactly the one you sent, and throws it away if it isn't.",
    "/how/masking":
      "Anyone watching the traffic sees roughly how much is sent, not your file's exact size.",
    "/how/traces":
      "What our server, relay and CDN see and keep, and the traces left in the two browsers.",
    "/how/protection":
      "Each risk, what in Fidant stands against it, and the risks it can't protect you from.",
    "/how/architecture": "The parts Fidant is made of, where each runs, and what each one stores.",
    "/how/recipients":
      "What a link is made of, what sees which part, and when it can be opened again or is used up.",
    "/how/routes":
      "The direct routes between the two browsers, and what our STUN service learns from them.",
    "/how/relaying":
      "When the browsers add our relay, how the sender allows it, and what the relay can and can't do.",
    "/how/risks":
      "Each risk, what in Fidant stands against it, and the risks it can't protect you from.",
    "/how/connecting":
      "How the two browsers find each other, why our server can't read their setup, and the safety number.",
    "/how/keys":
      "The two keys made from the link, what each one locks, and how every piece is encrypted.",
    "/how/sharing-secrets":
      "How a shared secret is sent and shown, and what our servers and AWS can see.",
    "/how/tech": "What WebRTC, STUN, TURN and the other technical words on these pages mean.",
    "/how/slack": "How Fidant's Slack commands work, and what Slack and we see when you use them.",
    "/how/cli": "How the CLI sends from your terminal, and the traces it leaves.",
    "/apps": "Start a send from Slack, or send from a terminal on your own computer.",
    "/apps/cli":
      "Send a file or a secret from a terminal on your own computer, with the same code as the send page.",
    "/about": "An open-source proof of concept, with no ads, no accounts and no tracking.",
    "/privacy": "What we see and keep when you send with Fidant, and for how long.",
    "/security":
      "How your file is protected, where that protection ends, and how to report a problem.",
    "/terms": "Fidant is free, comes as is, and you are responsible for what you send.",
    "/apps/slack":
      "A password pasted into Slack stays in its history and exports. Fidant posts a link that works once.",
  },
  sv: {
    "/": "Krypteras i din webbläsare, sparas aldrig på vägen och kan bara öppnas av den som har länken.",
    "/send/file":
      "Välj en fil och vem som får den. Den går krypterad till dem och laddas aldrig upp.",
    "/send/secret":
      "Skicka ett lösenord eller en API-nyckel krypterat till dem du väljer. Inget laddas upp.",
    "/request":
      "Gör en länk som ber någon, till exempel ett CI-jobb, skicka en fil direkt till den här fliken.",
    "/how":
      "Skicka en fil eller en hemlighet direkt till den du väljer, krypterad hela vägen. Inget laddas upp.",
    "/how/overview": "Vad som händer med din fil, steg för steg, från din webbläsare till deras.",
    "/how/send":
      "Välj en fil, lägg till vem den är till, dela länken. Inget konto, inget laddas upp.",
    "/how/request":
      "Gör en länk som ber någon skicka en fil till dig, och vänta på den med sidan öppen.",
    "/how/file":
      "Webbläsaren låser den innan den lämnar din dator. Den laddas inte upp någonstans.",
    "/how/secret":
      "Upp till 10 000 tecken, till exempel ett lösenord, skickas som en fil och visas som text, laddas aldrig ner.",
    "/how/encryption":
      "Med en nyckel från länken, och en gång till av anslutningen mellan de två webbläsarna.",
    "/how/link":
      "En länk per person, och varje länk fungerar en gång. Nyckeln är delen efter tecknet #.",
    "/how/connect": "Filen sparas inte på vägen, så låt din sida vara öppen tills de har fått den.",
    "/how/direct": "När nätverken tillåter det, från din dator till deras, låst hela vägen.",
    "/how/relay":
      "När nätverk inte kan ansluta direkt kan du låta den gå via vårt relä, fortfarande låst.",
    "/how/transfer":
      "Varje del är låst och numrerad, och ingen skickas förrän mottagaren har sagt ja.",
    "/how/verification":
      "Den kontrollerar att filen är exakt den du skickade, och kastar den om den inte är det.",
    "/how/masking":
      "Den som ser trafiken ser ungefär hur mycket som skickas, inte filens exakta storlek.",
    "/how/traces":
      "Vad vår server, vårt relä och CDN:et ser och sparar, och spåren kvar i de två webbläsarna.",
    "/how/protection":
      "Varje risk, vad i Fidant som står emot den, och riskerna Fidant inte kan skydda dig mot.",
    "/how/architecture": "Delarna Fidant består av, var var och en körs och vad var och en sparar.",
    "/how/recipients":
      "Vad en länk består av, vad som ser vilken del, och när den kan öppnas igen eller är förbrukad.",
    "/how/routes":
      "De direkta vägarna mellan de två webbläsarna, och vad vår STUN-tjänst får veta av dem.",
    "/how/relaying":
      "När webbläsarna lägger till vårt relä, hur avsändaren tillåter det, och vad reläet kan och inte kan göra.",
    "/how/risks":
      "Varje risk, vad i Fidant som står emot den, och riskerna Fidant inte kan skydda dig mot.",
    "/how/connecting":
      "Hur de två webbläsarna hittar varandra, varför vår server inte kan läsa uppkopplingen, och kontrollnumret.",
    "/how/keys":
      "De två nycklarna som görs av länken, vad var och en låser, och hur varje del krypteras.",
    "/how/sharing-secrets":
      "Hur en delad hemlighet skickas och visas, och vad våra servrar och AWS kan se.",
    "/how/tech": "Vad WebRTC, STUN, TURN och de andra tekniska orden på de här sidorna betyder.",
    "/how/slack":
      "Hur Fidants Slack-kommandon fungerar, och vad Slack och vi ser när du använder dem.",
    "/how/cli": "Hur CLI:t skickar från terminalen, och spåren det lämnar.",
    "/apps": "Börja skicka från Slack, eller skicka från en terminal på din egen dator.",
    "/apps/cli":
      "Skicka en fil eller en hemlighet från en terminal på din egen dator, med samma kod som skicka-sidan.",
    "/about": "Ett konceptbevis med öppen källkod, utan annonser, konton och spårning.",
    "/privacy": "Vad vi ser och sparar när du skickar med Fidant, och hur länge.",
    "/security": "Hur din fil skyddas, var skyddet tar slut och hur du rapporterar ett problem.",
    "/terms": "Fidant är gratis, levereras i befintligt skick och du ansvarar för det du skickar.",
    "/apps/slack":
      "Ett inklistrat lösenord ligger kvar i Slacks historik och exporter. Fidant postar en länk som fungerar en gång.",
  },
};
