import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifySupabaseFailure } from "./errors.ts";
import { keyKind, supabaseKeyHeaders } from "./store.ts";

describe("farmland supabase store", () => {
  it("sends secret keys on apikey only", () => {
    assert.deepEqual(supabaseKeyHeaders("sb_secret_abc"), { apikey: "sb_secret_abc" });
    assert.equal(supabaseKeyHeaders("eyJhbGciOiJIUzI1NiJ9.e30.sig").Authorization?.startsWith("Bearer eyJ"), true);
    assert.equal(keyKind("sb_secret_abc"), "secret");
    assert.equal(keyKind("sb_publishable_abc"), "publishable");
  });

  it("explains an unexposed farmland schema", () => {
    const err = classifySupabaseFailure(
      406,
      JSON.stringify({ code: "PGRST106", message: "The schema must be one of the following: public" }),
    );
    assert.match(err.userMessage, /schema farmland not exposed/);
  });
});
