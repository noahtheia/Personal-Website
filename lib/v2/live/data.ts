// data/signals-v2.json for the pages. The live runner writes it and a test holds
// the committed copy to the builder's output (scripts/v2/live.test.ts).

import json from "@/data/signals-v2.json";
import type { SignalsV2 } from "./view";

export const SIGNALS_V2 = json as unknown as SignalsV2;
