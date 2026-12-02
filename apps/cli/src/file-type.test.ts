import assert from "node:assert/strict";
import { test } from "node:test";
import { hasForbiddenCharacters, MAX_TYPE_LENGTH } from "@fidant/transfer/frames";
import { TEXT_TYPE } from "@fidant/transfer/text-secret";
import { FILE_TYPES, fileType } from "./file-type.ts";

test("guesses the type from the last extension, in any case", () => {
  assert.equal(fileType("a.PDF"), "application/pdf");
  assert.equal(fileType("x.txt"), "text/plain");
  assert.equal(fileType("photo.Jpeg"), "image/jpeg");
  assert.equal(fileType("a.tar.gz"), "application/gzip");
  assert.equal(
    fileType("my report.final.docx"),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
});

test("gives no type for an unknown extension or none", () => {
  for (const name of [
    "dump.sql",
    "noext",
    ".bashrc",
    "trailing.",
    "a.constructor",
    "a.__proto__",
  ]) {
    assert.equal(fileType(name), "", name);
  }
});

test("every type in the table can travel in META and isn't the shared secret's", () => {
  for (const type of FILE_TYPES) {
    assert.ok(type.length > 0 && type.length <= MAX_TYPE_LENGTH, type);
    assert.equal(hasForbiddenCharacters(type), false, type);
    assert.notEqual(type, TEXT_TYPE);
  }
});
