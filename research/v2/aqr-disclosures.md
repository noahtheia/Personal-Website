# AQR workbook disclosures (amendment A24)

A summary of the Disclosures tab of each AQR workbook that v2 fetches under amendment A24 (research/v2/PROTOCOL.md section 11), with short quotes of the clauses that bear on v2's use. It was recorded before the amendment was committed and before v2 read any data of these workbooks. No return value of the three factor workbooks has been read. Of the Century workbook, v1 already reads the "Commodities Market" column. In v1's research on 2026-12-21, the full-overlap means and volatilities of its three Market columns were seen. Its first six months (in the 1920s) were printed for its first 27 columns, which include the 11 style columns A28 reads, and every column was printed for its latest month (A24). The full extracted text is not committed.

- **How it was read.** The terms are not in the tab's cells; its only cell text is its title. In the three factor workbooks they are an EMF picture; in the Century workbook, a set of drawing text boxes. Two text-only tools read it, outside the repository, on copies downloaded on 2026-12-23 (SHA-256 below):
  - for the EMF pictures, `emf-text.py`, which reads the picture's text records (EMR_EXTTEXTOUTW); the lead approved it before it ran, and it ran at about 03:19 UTC on 2026-12-23, after A21's step-down result was committed;
  - for the drawing text boxes, a tool that reads the `<a:t>` text runs of the drawing parts (`xl/drawings/*.xml`).

  Neither tool opens a worksheet part or the shared strings. Every digit was printed as `#`. An extraction that yielded no text beyond the sheet's title would have counted as failed; each of the four yielded text. The downloaded copies are deleted before the amendment is committed (A24).
- **Bearing on v2's use.** The factor workbooks' text is a general disclaimer with no clause on reusing or publishing the data. The Century workbook adds regional notices; one, for material distributed through AQR Capital Management (Asia), bars copying or republishing without that company's prior written consent. Whether that notice applies to a Data Library download is not stated. AQR's site terms separately require written consent to reproduce or publish information from the site (A24). v2 relies on the owner's reported consent and its scope as the owner gave it (A24). Whether that consent is in writing and signed, and whether it covers these terms, rests with the owner and was put to the owner on 2026-12-23 (A24, open questions 1 and 2). v2 publishes derived statistics only.

| Workbook | SHA-256 of the copy read | Disclosures tab |
|---|---|---|
| Betting Against Beta: Equity Factors, Monthly | `25a13e0df8a0a085f3361e929c44460308d7b9d4d4b3a159d41127cc41bbd636` | EMF picture: text A |
| Quality Minus Junk: Factors, Monthly | `133747a568eaf3afcefb3bcb544f61d15cb01cfd1344640bfb5e673e4737cc43` | EMF picture: text A (the same text) |
| The Devil in HML's Details: Factors, Monthly | `63ff9244f00efd28cdef0c7d3f61276bce311a39f85a89d82db40dbf8e43f015` | EMF picture: text A (the same text) |
| Century of Factor Premia, Monthly | `0bf8ba978e64964282ead98a6a25691218d4517d07c98c89e2716706f6f0a127` | drawing text boxes: text B |

## Text A: the three factor workbooks

**Stored as:** an EMF picture on the Disclosures sheet, the same text in all three workbooks.

**Summary.** The text says the information is provided for information purposes only and is not an offer, advice or a recommendation. AQR gives no warranty of its accuracy or completeness and is not responsible for errors or omissions. Past performance and historic trends are not reliable indicators of future results, and currency movements may affect an investment. It has no clause on reusing, copying or publishing the data.

**Short quotes.**
- "The Information has been provided to you solely for information purposes and does not constitute an offer or solicitation of an offer, or any advice or recommendation"
- "AQR does not make any representation or warranty, express or implied, as to the Information’s accuracy, adequacy or completeness"
- "Past performance of the Information is not an indication of future results."

## Text B: Century of Factor Premia

**Stored as:** a set of drawing text boxes on the Disclosures sheet.

**Summary.** It opens with the same general disclaimer as text A, adds that the material "is not research", and adds a hypothetical-performance notice: backtested results have inherent limitations, are prepared with hindsight and may vary with the date they are run. It then gives regional notices for Australia, Canada, Hong Kong (AQR Capital Management (Asia)), the United Kingdom and Germany and the European Economic Area. The Asia notice is the only clause on copying or republishing.

**Short quotes.**
- "The Information has been provided to you solely for information purposes and does not constitute an offer or solicitation of an offer, or any advice or recommendation"
- "HYPOTHETICAL PERFORMANCE RESULTS HAVE MANY INHERENT LIMITATIONS"
- "Please note for materials distributed through AQR Capital Management (Asia)"
- "This presentation may not be copied, reproduced, republished, posted, transmitted, disclosed, distributed or disseminated, in whole or in part, in any way without the prior written consent of AQR Capital Management (Asia) Limited (together with its affiliates, “AQR”) or as required by applicable law."
