import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFetchArgs } from "./fetch.ts";

test("fetch arguments: --cached, --only <list> or --only=<list>; anything else is refused rather than read as a full fetch", () => {
  assert.deepEqual(parseFetchArgs([]), { cached: false, only: undefined });
  assert.deepEqual(parseFetchArgs(["--cached"]), { cached: true, only: undefined });
  assert.deepEqual(parseFetchArgs(["--only", "osap,bis"]), { cached: false, only: ["osap", "bis"] });
  assert.deepEqual(parseFetchArgs(["--only=bis"]), { cached: false, only: ["bis"] });
  assert.throws(() => parseFetchArgs(["--only=bis,nope"]), /comma-separated list/);
  assert.throws(() => parseFetchArgs(["--only"]), /comma-separated list/);
  assert.throws(() => parseFetchArgs(["--only", "bis", "--only", "osap"]), /twice/);
  assert.throws(() => parseFetchArgs(["--onyl", "bis"]), /unknown argument --onyl/);
  assert.throws(() => parseFetchArgs(["bis"]), /unknown argument bis/);
  assert.throws(() => parseFetchArgs(["--cached", "--only", "bis"]), /exclude each other/);
});
