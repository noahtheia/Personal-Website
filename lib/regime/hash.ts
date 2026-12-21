// SHA-256 helper for the regime engine. Kept apart from linalg.ts because it
// needs node:crypto, which must not reach client bundles. Server and scripts only.

import { createHash } from "node:crypto";

/** Lower-case hex SHA-256 of a string (UTF-8) or bytes. */
export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
