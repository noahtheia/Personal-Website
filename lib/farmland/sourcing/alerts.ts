import { getResendClient } from "../../resend.ts";
import type { Opportunity } from "./types.ts";

export function alertRecipient(): string | null {
  const email = process.env.FARMLAND_ALERT_EMAIL?.trim();
  return email || null;
}

export async function sendFlaggedDigest(rows: Opportunity[]): Promise<{ sent: boolean; reason: string }> {
  const to = alertRecipient();
  if (!to) return { sent: false, reason: "FARMLAND_ALERT_EMAIL is unset" };
  const from = process.env.NEWSLETTER_FROM?.trim();
  const resend = getResendClient();
  if (!resend || !from) return { sent: false, reason: "Resend is not configured" };
  if (rows.length === 0) return { sent: false, reason: "No newly flagged deals" };
  const lines = rows.slice(0, 25).map((row) => {
    const score = row.score?.worthALook ?? 0;
    return `${row.county ?? "Unknown county"} · ${row.totalAcres ?? "?"} ac · ${row.name} · score ${score} · ${row.originalListingUrl}`;
  });
  await resend.emails.send({
    from,
    to,
    subject: `Farmland sourcing: ${rows.length} newly flagged deal${rows.length === 1 ? "" : "s"}`,
    text: ["New farmland opportunities worth a look:", "", ...lines].join("\n"),
  });
  return { sent: true, reason: "sent" };
}
