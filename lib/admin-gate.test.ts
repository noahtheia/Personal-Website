import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { githubLoginAllowed, isAdminLoginPath, isProtectedPath } from "./admin-gate.ts";
import { serializeSession, verifySessionCookie } from "./admin-session.ts";

describe("admin gate", () => {
  it("protects admin pages and APIs and leaves login open", () => {
    assert.equal(isProtectedPath("/admin"), true);
    assert.equal(isProtectedPath("/admin/farmland"), true);
    assert.equal(isProtectedPath("/admin/farmland/accuracy"), true);
    assert.equal(isProtectedPath("/api/admin/farmland/import"), true);
    assert.equal(isProtectedPath("/api/cron/farmland"), true);
    assert.equal(isProtectedPath("/api/cron/farmland-sourcing"), true);
    assert.equal(isProtectedPath("/api/cron/farmland-backtest"), true);
    assert.equal(isProtectedPath("/admin/farmland/sourcing"), true);
    assert.equal(isProtectedPath("/admin/login"), false);
    assert.equal(isAdminLoginPath("/api/admin/auth/github"), true);
    assert.equal(isProtectedPath("/"), false);
    assert.equal(isProtectedPath("/analytics/macro"), false);
  });

  it("allows only the configured GitHub login", () => {
    assert.equal(githubLoginAllowed("noahtheia"), true);
    assert.equal(githubLoginAllowed("NoahTheIA"), true);
    assert.equal(githubLoginAllowed("someoneelse"), false);
  });

  it("rejects missing or tampered session cookies", () => {
    process.env.ADMIN_SESSION_SECRET = "test-secret-test-secret-test-secret";
    assert.equal(verifySessionCookie(undefined), null);
    const good = serializeSession({ authed: true, exp: Math.floor(Date.now() / 1000) + 60 });
    assert.ok(verifySessionCookie(good));
    assert.equal(verifySessionCookie(good + "x"), null);
  });
});
