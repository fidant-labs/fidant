import assert from "node:assert/strict";
import { test } from "node:test";
import { SLACK_INSTALL_URL, SLACK_OAUTH_PATH } from "./slack.ts";

test("Add to Slack asks for the commands scope and sends the browser back to the server", () => {
  assert.equal(
    SLACK_INSTALL_URL,
    "https://slack.com/oauth/v2/authorize?client_id=9600771733474.12749250429927&scope=commands&redirect_uri=https%3A%2F%2Fsto.signal.fidant.se%2Fslack%2Foauth",
  );
  assert.equal(SLACK_OAUTH_PATH, "/slack/oauth");
});
