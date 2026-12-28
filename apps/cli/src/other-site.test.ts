import assert from "node:assert/strict";
import { test } from "node:test";
import { otherSite } from "./other-site.ts";

const OURS = "https://fidant.se";

test("another site is named with what it would do, when its address is plain", () => {
  for (const theirs of [
    "https://files.example",
    "https://a-1.example:8443",
    "https://127.0.0.1:9",
    "https://[::1]:8443",
  ]) {
    assert.equal(
      otherSite("template", theirs, OURS, "request"),
      `The template link is for ${theirs}, not ${OURS}. That is another site, which would then serve the request: pass --origin ${theirs} only if you trust it.`,
    );
  }
});

test("an address with any other character isn't shown", () => {
  for (const mark of "!\"$&'()*+,;=_`{}\u007e") {
    const { origin } = new URL(`https://a${mark}b.example`);
    assert.ok(origin.includes(mark), mark);
    const said = otherSite("request", origin, OURS, "request");
    assert.match(
      said,
      / is for another site than https:\/\/fidant\.se\. .* so it isn't shown\.$/,
      mark,
    );
    assert.ok(!said.includes("b.example"), mark);
  }
});

test("an http:// link isn't answered with an --origin that the CLI refuses", () => {
  assert.equal(
    otherSite("template", "http://files.example", OURS, "request"),
    "The template link starts with http://, and the CLI uses only https:// sites.",
  );
});
