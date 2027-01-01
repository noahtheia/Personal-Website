import { randomUUID } from "node:crypto";

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function slugUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}
