// Edge-safe session check for middleware. Same cookie format as admin-session.ts.

export const SESSION_COOKIE = "admin_session";

function b64urlToBytes(s: string): Uint8Array {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifySessionCookieEdge(raw: string | undefined): Promise<boolean> {
  if (!raw) return false;
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 16) return false;
  const idx = raw.indexOf(".");
  if (idx <= 0) return false;
  const payload = raw.slice(0, idx);
  const sigGiven = raw.slice(idx + 1);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  if (!timingSafeEqual(sigGiven, bytesToB64url(sig))) return false;
  try {
    const json = new TextDecoder().decode(b64urlToBytes(payload));
    const session = JSON.parse(json) as { authed?: unknown; exp?: unknown };
    return session.authed === true && typeof session.exp === "number" && session.exp >= Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}
