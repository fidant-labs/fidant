import assert from "node:assert/strict";
import { test } from "node:test";
import { isLocked } from "./screen.ts";

test("only the session's own flag says that the screen is locked", () => {
  // Cut from `ioreg -n Root -d1` on macOS 26.7 with the screen locked.
  assert.equal(isLocked('{"kCGSSessionUserIDKey"=501,"CGSSessionScreenIsLocked"=Yes}'), true);
  assert.equal(isLocked('{"kCGSSessionUserIDKey"=501}'), false);
  assert.equal(isLocked('"IOConsoleLocked" = Yes'), false);
});
