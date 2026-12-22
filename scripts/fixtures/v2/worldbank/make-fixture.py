"""Rebuild the synthetic Pink Sheet workbook that scripts/v2/sources/worldbank.test.ts reads.

Every value here is made up. The workbook copies the layout of the World Bank's
CMO-Historical-Data-Monthly.xlsx "Monthly Indices" sheet: title lines, an
"Updated on" line, four header rows that nest the groups (with "**" footnote
marks and a doubled space, as published), "YYYYMmm" periods in the first
column, then empty rows. openpyxl writes it, so the parser is checked against
an independent writer. Run from anywhere with openpyxl installed:

    python3 scripts/fixtures/v2/worldbank/make-fixture.py

The test expects value(col, k) = 10 * col + k + 0.25 for month k (0 = 1960M01)
in sheet column col (1 = Total Index), except the two missing cells below;
change both together.
"""

import datetime
import os

from openpyxl import Workbook

HERE = os.path.dirname(os.path.abspath(__file__))
MONTHS = 14  # 1960M01 .. 1961M02, across a year end

# (row offset 5..8, column) -> header text, as laid out in the published sheet.
HEADERS = {
    (5, 1): "Total Index",
    (5, 2): "Energy",
    (5, 3): "Non-energy **",
    (5, 16): "Precious Metals",
    (6, 4): "Agriculture **",
    (6, 13): "Fertilizers **",
    (6, 14): "Metals  & Minerals",
    (7, 5): "Beverages",
    (7, 6): "Food **",
    (7, 10): "Raw Materials",
    (7, 15): "Base Metals (ex. iron ore)",
    (8, 3): " ",
    (8, 4): " ",
    (8, 6): " ",
    (8, 7): "Oils & Meals",
    (8, 8): "Grains",
    (8, 9): "Other Food **",
    (8, 10): " ",
    (8, 11): "Timber",
    (8, 12): "Other Raw Mat.",
    (8, 13): " ",
    (8, 16): " ",
}

# Missing cells: (month index, column) -> what the cell holds instead of a number.
MISSING = {(2, 2): "\u2026", (4, 13): None}


def value(col, k):
    return 10 * col + k + 0.25


def main():
    wb = Workbook()
    wb.properties.creator = "synthetic fixture"
    wb.properties.created = datetime.datetime(2026, 1, 1)
    wb.properties.modified = datetime.datetime(2026, 1, 1)

    # A decoy first sheet whose labels would collide if the parser read the wrong sheet.
    prices = wb.active
    prices.title = "Monthly Prices"
    prices.cell(row=5, column=2, value="Energy")
    prices.cell(row=7, column=1, value="1960M01")
    prices.cell(row=7, column=2, value=-1)

    ws = wb.create_sheet("Monthly Indices")
    ws.cell(row=1, column=1, value="World Bank Commodity Price Data (The Pink Sheet)")
    ws.cell(row=2, column=1, value="monthly indices based on nominal US dollars, 2010=100, 1960 to present")
    ws.cell(row=3, column=1, value="(monthly series are available only in nominal US dollar terms)")
    ws.cell(row=4, column=1, value="Updated on March 04, 1961")
    for (r, c), text in HEADERS.items():
        ws.cell(row=r + 1, column=c + 1, value=text)
    for k in range(MONTHS):
        year, month = 1960 + k // 12, k % 12 + 1
        row = 10 + k
        ws.cell(row=row, column=1, value=f"{year}M{month:02d}")
        for col in range(1, 17):
            if (k, col) in MISSING:
                if MISSING[(k, col)] is not None:
                    ws.cell(row=row, column=col + 1, value=MISSING[(k, col)])
                continue
            ws.cell(row=row, column=col + 1, value=value(col, k))
    # Formatted but empty rows after the data, as in the published file.
    for row in range(10 + MONTHS, 10 + MONTHS + 5):
        ws.cell(row=row, column=2).number_format = "0.00"

    desc = wb.create_sheet("Description")
    desc.cell(row=1, column=1, value="Synthetic fixture: every value is made up.")

    wb.save(os.path.join(HERE, "monthly-indices.xlsx"))


if __name__ == "__main__":
    main()
