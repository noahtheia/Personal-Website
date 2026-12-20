import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fedPeriod, fedXmlSeries } from "./macro-common.ts";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<message:MessageGroup>
  <frb:DataSet id="H15">
    <kf:Series FREQ="129" SERIES_NAME="SKIPPED.M" UNIT_MULT="1">
      <frb:Obs OBS_STATUS="A" OBS_VALUE="9.99" TIME_PERIOD="2024-01-31" />
    </kf:Series>
    <kf:Series CURRENCY="USD" FREQ="129" SERIES_NAME="M2.M" UNIT="Currency" UNIT_MULT="1e+09">
      <frb:Annotations>
        <common:Annotation><common:AnnotationText>Money stock — M2</common:AnnotationText></common:Annotation>
      </frb:Annotations>
      <frb:Obs OBS_STATUS="A" OBS_VALUE="21000.5" TIME_PERIOD="2024-01-31" />
      <frb:Obs OBS_STATUS="ND" OBS_VALUE="-9999" TIME_PERIOD="2024-02-29" />
      <frb:Obs TIME_PERIOD="2024-03-31" OBS_VALUE="21100.0" OBS_STATUS="A" />
    </kf:Series>
    <kf:Series FREQ="162" SERIES_NAME="LM103164105.Q" UNIT_MULT="1000000">
      <frb:Obs OBS_STATUS="A" OBS_VALUE="84181482" TIME_PERIOD="2026-09-30" />
    </kf:Series>
  </frb:DataSet>
</message:MessageGroup>`;

/** The document as bytes, cut into pieces of `size` so tags and attributes straddle chunk edges. */
async function* pieces(text: string, size: number): AsyncGenerator<Buffer> {
  const bytes = Buffer.from(text, "utf8");
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

describe("Fed release XML", () => {
  it("keeps only the series asked for, dropping no-data observations", async () => {
    // Every small chunk size, so each tag and attribute is split at every possible point, and one chunk for all.
    for (const size of [...Array.from({ length: 64 }, (_, i) => i + 1), 100000]) {
      const found = await fedXmlSeries(pieces(XML, size), ["M2.M", "LM103164105.Q"]);
      assert.deepEqual([...found.keys()].sort(), ["LM103164105.Q", "M2.M"], `chunk size ${size}`);
      assert.deepEqual(found.get("M2.M"), {
        freq: "129",
        unitMult: 1e9,
        obs: [
          ["2024-01-31", 21000.5],
          ["2024-03-31", 21100],
        ],
      });
      assert.deepEqual(found.get("LM103164105.Q")?.obs, [["2026-09-30", 84181482]]);
    }
  });

  it("reports nothing for a series the file does not have", async () => {
    const found = await fedXmlSeries(pieces(XML, 50), ["NOT_THERE"]);
    assert.equal(found.size, 0);
  });

  it("turns period-end dates into stored periods by frequency", () => {
    assert.equal(fedPeriod("2026-11-30", "129"), "2026-11");
    assert.equal(fedPeriod("2026-09-30", "162"), "2026-Q3");
    assert.equal(fedPeriod("2026-03-31", "162"), "2026-Q1");
    assert.equal(fedPeriod("2026-12-16", "19"), "2026-12-16");
  });
});
