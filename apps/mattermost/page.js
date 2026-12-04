const answer = document.getElementById("answer");
const fragment = location.hash.slice(1);
const swedish = fragment.split(".")[1] === "sv";
document.documentElement.lang = swedish ? "sv" : "en";
const csrf = document.cookie
  .split("; ")
  .find((cookie) => cookie.startsWith("MMCSRF="))
  ?.slice("MMCSRF=".length);

fetch(location.pathname, {
  method: "POST",
  headers: { "Content-Type": "text/plain", "X-CSRF-Token": csrf ?? "" },
  body: fragment,
  credentials: "same-origin",
  redirect: "error",
})
  .then(async (response) => {
    answer.textContent = await response.text();
    if (response.ok) {
      history.replaceState(null, "", location.pathname);
    }
  })
  .catch(() => {
    answer.textContent = swedish
      ? "Kunde inte nå Mattermost. Ladda om sidan för att försöka igen."
      : "Couldn't reach Mattermost. Reload this page to try again.";
  });
