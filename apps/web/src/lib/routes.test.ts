import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_PAGE } from "@fidant/protocol";
import { ROUTES, routeOf } from "./routes.ts";

test("every page in the table is named by its own route", () => {
  for (const [path, route] of Object.entries(ROUTES)) {
    assert.equal(routeOf(path), route, path);
  }
});

test("the handoff page shows the send page", () => {
  assert.equal(routeOf(HANDOFF_PAGE), "send");
});

test("/how steps and doc pages are how", () => {
  assert.equal(routeOf("/how/encryption"), "how");
  assert.equal(routeOf("/how/overview"), "how");
});

test("links to /r/ and /s/ are receive and submit", () => {
  assert.equal(routeOf("/r/x"), "receive");
  assert.equal(routeOf("/s/x"), "submit");
});

test("a trailing slash names the same page", () => {
  assert.equal(routeOf("/privacy/"), "privacy");
  assert.equal(routeOf(`${HANDOFF_PAGE}/`), "send");
  assert.equal(routeOf("/"), "landing");
});

test("any other path is not found", () => {
  for (const path of ["/nope", "/how/nope", "/sendx", "/send//"]) {
    assert.equal(routeOf(path), "notFound", path);
  }
});
