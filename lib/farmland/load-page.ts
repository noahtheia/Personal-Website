import { emptyDb } from "./empty-db.ts";
import { logFarmlandError, userFacingError } from "./errors.ts";
import { loadDb } from "./store.ts";
import type { FarmlandDb } from "./types.ts";

export async function loadDbForPage(): Promise<{ db: FarmlandDb; error: string | null }> {
  try {
    return { db: await loadDb(), error: null };
  } catch (err) {
    logFarmlandError("page", err);
    return { db: emptyDb(), error: userFacingError(err) };
  }
}
