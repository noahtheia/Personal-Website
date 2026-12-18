// Shared by the NAV tracker fetch scripts: paths, the fund list, fetching
// with retries, and a JSON layout that keeps long arrays on one line.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NavFund, NavFundsFile } from "../lib/nav-tracker.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FUNDS_PATH = path.join(ROOT, "data", "nav-funds.json");
export const HOLDINGS_PATH = path.join(ROOT, "data", "nav-holdings.json");
export const PRICES_PATH = path.join(ROOT, "data", "nav-prices.json");

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function loadFunds(): NavFund[] {
  return (JSON.parse(readFileSync(FUNDS_PATH, "utf8")) as NavFundsFile).funds;
}

/** Funds named on the command line (by slug), or all of them. */
export function selectFunds(argv: string[]): NavFund[] {
  const all = loadFunds();
  const wanted = argv.filter((a) => !a.startsWith("-"));
  if (!wanted.length) return all;
  const out = all.filter((f) => wanted.includes(f.slug));
  if (out.length !== wanted.length) throw new Error(`unknown fund: ${wanted.filter((w) => !all.some((f) => f.slug === w)).join(", ")}`);
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** GET a URL as text, retrying network errors and 5xx/429 with backoff. A 4xx other than 429 fails at once. */
export async function getText(url: string, headers: Record<string, string>, tries = 3): Promise<string> {
  let last: Error = new Error("request failed");
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(30000) });
      const body = await res.text();
      if (res.ok) return body;
      last = new HttpError(res.status, `${res.status} ${url}: ${body.slice(0, 160).replace(/\s+/g, " ")}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw last;
    } catch (error) {
      if (error instanceof HttpError && error.status < 500 && error.status !== 429) throw error;
      last = error instanceof Error ? error : new Error(String(error));
    }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

/**
 * JSON with objects indented to `depth` levels and everything deeper on one
 * line, so a long price series is one line of the file, not one per number.
 */
export function layoutJson(value: unknown, depth = 3, indent = ""): string {
  if (depth <= 0 || value === null || typeof value !== "object" || isSeries(value)) return JSON.stringify(value);
  const inner = indent + "  ";
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[\n${value.map((v) => inner + layoutJson(v, depth - 1, inner)).join(",\n")}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (!entries.length) return "{}";
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${layoutJson(v, depth - 1, inner)}`).join(",\n")}\n${indent}}`;
}

const primitive = (v: unknown) => v === null || typeof v !== "object";

/** An array of primitives, or of arrays of primitives (a price series): always one line. */
function isSeries(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((v) => primitive(v) || (Array.isArray(v) && v.every(primitive)));
}

export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Round to `digits` decimals, dropping float noise. */
export const round = (v: number, digits = 4) => Number(v.toFixed(digits));
