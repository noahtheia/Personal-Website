"""Rebuild the synthetic source fixtures that scripts/regime-sources.test.ts reads.

Every value here is made up: the files copy the layout of each source (Ken
French CSV/.Dat zips, Goyal's and AQR's .xlsx workbooks, Shiller's .xls, the
Bank of England CSV, FRED/ALFRED and Yahoo JSON) and hold no real data.
LibreOffice writes the workbooks from flat OpenDocument sheets built here, so
the parsers are checked against an independent writer. Run from anywhere with
LibreOffice installed:

    python3 scripts/fixtures/regime/sources/make-source-fixtures.py

The values below are what the test expects; change both together.
"""

import json
import math
import os
import shutil
import subprocess
import tempfile
import zipfile
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
CRLF = "\r\n"


def write(name, text, newline="\n"):
    with open(os.path.join(HERE, name), "w", encoding="latin-1", newline="") as f:
        f.write(text.replace("\n", newline))


def zip_members(name, members):
    path = os.path.join(HERE, name)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for member, text in members:
            info = zipfile.ZipInfo(member, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, text.replace("\n", CRLF).encode("latin-1"))


def pct(i, scale=5.0, phase=0.0):
    """A made-up percent return, two decimals."""
    return round(scale * math.sin(1.3 * i + phase), 2)


# ---------------------------------------------------------------------------
# Ken French
# ---------------------------------------------------------------------------

MONTHS = [f"{y}{m:02d}" for y in (2025, 2026) for m in range(1, 13)][:15]  # 202501..202603


def french_factors():
    rows = []
    for i, ym in enumerate(MONTHS):
        smb = -99.99 if ym == "202505" else pct(i, 2, 1)
        rows.append(f"{ym},{pct(i):7.2f},{smb:7.2f},{pct(i, 3, 2):7.2f},{0.30 + 0.01 * i:7.2f}")
    return "\n".join(
        [
            "This file was created using the 202603 CRSP database.",
            "The 1-month TBill rate data until 202405 are from Ibbotson Associates. Starting from 202406, the 1-month TBill rate is from ICE BofA US 1-Month Treasury Bill Index.",
            "The annual TBill return is compounded from the monthly T-bill rates from January to December. ",
            "",
            ",Mkt-RF,SMB,HML,RF",
            *rows,
            "",
            " Annual Factors: January-December ",
            ",Mkt-RF,SMB,HML,RF",
            "  2025,  12.34,  -5.67,   8.90,   4.10",
            "",
            "Copyright 2026 Eugene F. Fama and Kenneth R. French",
            "",
        ]
    )


DAYS = ["20250130", "20250131", "20250203", "20250204", "20250205"]


def french_daily():
    rows = [f"{d},{pct(i, 1.5):8.2f},{pct(i, 0.5, 1):8.2f},{pct(i, 0.4, 2):8.2f},{0.01:8.2f}" for i, d in enumerate(DAYS)]
    return "\n".join(
        [
            "This file was created by using the 202603 CRSP database.",
            "The Tbill return is the simple daily rate that, over the number of trading days",
            "compounds to 1-month TBill rate. The 1-month TBill rate data until 202405 are from Ibbotson Associates.",
            "",
            ",Mkt-RF,SMB,HML,RF",
            *rows,
            "",
            "Copyright 2026 Eugene F. Fama and Kenneth R. French",
            "",
        ]
    )


IND = ["NoDur", "Durbl", "Manuf", "Enrgy", "Chems", "BusEq", "Telcm", "Utils", "Shops", "Hlth", "Money", "Other"]


def ind_rows(months, offset, missing=None):
    out = []
    for i, ym in enumerate(months):
        vals = []
        for j in range(12):
            v = -999 if missing == (ym, IND[j]) else pct(i + j, 4, offset)
            vals.append(f"{v:7.2f}" if v != -999 else "   -999")
        out.append(f"{ym}," + ",".join(vals))
    return out


def french_ind12():
    months = MONTHS[:6]
    head = "," + ",".join(IND)
    return "\n".join(
        [
            "This file was created using the 202603 CRSP database.",
            "It contains value- and equal-weighted returns for 12 industry portfolios.",
            "",
            "Missing data are indicated by -99.99 or -999.",
            "",
            "",
            "  Average Value Weighted Returns -- Monthly",
            head,
            *ind_rows(months, 0.0, missing=("202503", "Telcm")),
            "",
            "",
            "  Average Equal Weighted Returns -- Monthly",
            head,
            *ind_rows(months, 0.7),
            "",
            "",
            "  Average Value Weighted Returns -- Annual",
            head,
            "  2025," + ",".join(f"{10 + j:7.2f}" for j in range(12)),
            "",
            "",
            "  Number of Firms in Portfolios",
            head,
            *[f"{ym}," + ",".join(f"{100 + j:7d}" for j in range(12)) for ym in months],
            "",
            "Copyright 2026 Eugene F. Fama and Kenneth R. French",
            "",
        ]
    )


def dat_table(title, months, offset):
    lines = [
        f"     {title}",
        "                -- BE/ME --   --- E/P ---   --- CE/P --   ------  Yld  -----",
        "          Mkt   High    Low   High    Low   High    Low   High    Low   Zero",
    ]
    for i, ym in enumerate(months):
        lines.append(f"{ym:>6}" + "".join(f"{pct(i + k, 6, offset):7.2f}" for k in range(10)))
    return lines


def french_intl(offset):
    months = [f"1975{m:02d}" for m in range(1, 7)]
    return "\n".join(
        [
            "",
            *dat_table("Value-Weight Dollar Returns      All 4 Data Items Not Reqd", months, offset),
            "",
            *dat_table("Value-Weight Local  Returns      All 4 Data Items Not Reqd", months, offset + 1),
            "",
            *dat_table("Value-Weight Dollar Returns      All 4 Data Items Required", months, offset + 2),
            "",
            "     Value-Weight Dollar Returns      All 4 Data Items Not Reqd",
            "              -- BE/ME --   --- E/P ---   --- CE/P --   ------  Yld  -----",
            "        Mkt   High    Low   High    Low   High    Low   High    Low   Zero",
            "  1975  " + "  ".join(f"{20 + k:5.2f}" for k in range(10)),
            "",
            "Copyright 2026 Kenneth R. French",
            "",
        ]
    )


def french_dev_ex_us():
    rows = [f"{ym}    ,{pct(i, 4, 3):.2f}    ,{pct(i, 2):.2f}    ,{pct(i, 2, 1):.2f}    ,{0.50 + 0.01 * i:.2f}" for i, ym in enumerate(["199007", "199008", "199009", "199010"])]
    return "\n".join(
        [
            "This file was created using the 202603 Bloomberg database.",
            "",
            "Missing data are indicated by -99.99.",
            "",
            "",
            "",
            ",Mkt-RF,SMB,HML,RF",
            *rows,
            "",
            "",
            "",
            " Annual Factors: January-December",
            ",Mkt-RF,SMB,HML,RF",
            "1991    ,3.85   ,-4.08   ,-1.19    ,5.60",
            "",
        ]
    )


# ---------------------------------------------------------------------------
# Workbooks (LibreOffice)
# ---------------------------------------------------------------------------


def cell(v):
    if v is None:
        return "<table:table-cell/>"
    if isinstance(v, (int, float)):
        return f'<table:table-cell office:value-type="float" office:value="{v!r}"><text:p>{v}</text:p></table:table-cell>'
    return f'<table:table-cell office:value-type="string"><text:p>{escape(v)}</text:p></table:table-cell>'


def table(name, rows):
    body = "".join("<table:table-row>" + "".join(cell(v) for v in r) + "</table:table-row>" for r in rows)
    return f'<table:table table:name="{escape(name)}">{body}</table:table>'


def document(*tables):
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
        'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
        'office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">'
        f"<office:body><office:spreadsheet>{''.join(tables)}</office:spreadsheet></office:body>"
        "</office:document>"
    )


GOYAL_HEAD = ["yyyymm", "price", "d12", "e12", "ret", "retx", "AAA", "BAA", "lty", "ltr", "corpr", "tbl", "Rfree"]


def goyal():
    readme = [["#", "Name", "Description"], [10, "ltr", "long govt return"], [11, "corpr", "corporate bond return"]]
    monthly = [GOYAL_HEAD]
    for ym in (187101, 187102):
        monthly.append([ym, 4.44, 0.26, 0.4, None, None, None, None, None, None, None, None, 0.004])
    for i in range(6):
        ym = 192601 + i
        monthly.append([ym, 12.0 + i, 0.5, 1.0, 0.01, 0.009, 0.045, 0.06, 0.04, round(0.004 + 0.001 * i, 6), round(0.005 - 0.002 * i, 6), 0.03, 0.003])
    quarterly = [["yyyyq"] + GOYAL_HEAD[1:], [19261, 12.0, 0.5, 1.0, 0.02, 0.019, 0.045, 0.06, 0.04, 0.9, 0.9, 0.03, 0.009]]
    return document(table("ReadMe", readme), table("Monthly", monthly), table("Quarterly", quarterly))


AQR_HEAD = ["Date", "US Stock Selection Value", "Equity indices Market", "Fixed income Market", "Commodities Market", "All Macro Market", None]


def aqr():
    rows = [
        ["AQR Capital Management, LLC — How Do Factor Premia Vary Over Time? A Century of Evidence (synthetic fixture)"],
        [],
        ['This file contains monthly self-financing excess returns of long/short "A Century of Evidence" factors.'],
        [],
        AQR_HEAD,
    ]
    dates = ["07/30/1926", "08/31/1926", "09/30/1926", "10/29/1926", "11/30/1926"]
    for i, d in enumerate(dates):
        com = "" if i == 2 else round(0.01 * (i + 1) * (-1) ** i, 6)
        rows.append([d, round(0.002 * i, 6), round(0.01 - 0.003 * i, 6), round(0.001 * i, 6), com, round(0.004, 6), None])
    rows += [[None, None], [None, None]]
    return document(table("Century of Factor Premia", rows), table("Definition", [["Factor Definitions"]]))


def shiller():
    head = [
        [],
        ['Stock Market Data Used in "Irrational Exuberance" (synthetic fixture)', None, None, None, None, None, None, None, None, None, None, None, "Cyclically"],
        [None, "S&P", None, None, "Consumer", None, "Long"],
        [None, "Comp.", "Dividend", "Earnings", "Price", "Date  ", "Interest", "Real"],
        ["Date", "P", "D", "E", "CPI", "Fraction", "Rate GS10", "Price"],
    ]
    rows = []
    for m in range(1, 13):
        date = 1871 + m / 100  # 1871.01 .. 1871.12; 1871.1 is October
        e = "NA" if m >= 11 else round(0.40 + 0.01 * m, 4)
        rows.append([round(date, 2), round(4.40 + 0.05 * m, 4), 0.26, e, round(12.0 + 0.1 * m, 4), round(1871 + (m - 0.5) / 12, 6), 5.32, 100 + m])
    foot = [[None, "Dec price is Dec 3rd close", None, None, "Nov/Dec CPI estimated"]]
    return document(table("Disclaimer", [["Synthetic fixture: no real data."]]), table("Data", head + rows + foot))


def convert(tmp, name, doc, fmt, ext):
    src = os.path.join(tmp, f"{name}.fods")
    with open(src, "w", encoding="utf-8") as f:
        f.write(doc)
    subprocess.run(
        ["soffice", f"-env:UserInstallation=file://{tmp}/profile", "--headless", "--convert-to", fmt, "--outdir", tmp, src],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    shutil.copy(os.path.join(tmp, f"{name}.{ext}"), os.path.join(HERE, f"{name}.{ext}"))


# ---------------------------------------------------------------------------
# JSON and CSV sources
# ---------------------------------------------------------------------------


def fred(observations):
    return json.dumps(
        {
            "realtime_start": "2026-03-20",
            "realtime_end": "2026-03-20",
            "observation_start": "1600-01-01",
            "observation_end": "9999-12-31",
            "units": "lin",
            "output_type": 1,
            "file_type": "json",
            "order_by": "observation_date",
            "sort_order": "asc",
            "count": len(observations),
            "offset": 0,
            "limit": 100000,
            "observations": [{"realtime_start": "2026-03-20", "realtime_end": "2026-03-20", "date": d, "value": v} for d, v in observations],
        },
        indent=1,
    )


# A made-up revised series: real-time periods per observation (rtStart, rtEnd, value).
ALFRED_ROWS = [
    ("1990-01-01", "1990-02-02", "1990-03-08", "100.0"),
    ("1990-01-01", "1990-03-09", "1991-02-01", "100.4"),
    ("1990-01-01", "1991-02-02", "9999-12-31", "61.2"),  # rebased in a benchmark vintage
    ("1990-02-01", "1990-03-09", "1991-02-01", "101.0"),
    ("1990-02-01", "1991-02-02", "9999-12-31", "61.5"),
    ("1990-03-01", "1990-04-06", "1990-05-03", "."),  # held back in one vintage
    ("1990-03-01", "1990-05-04", "1991-02-01", "101.7"),
    ("1990-03-01", "1991-02-02", "9999-12-31", "61.9"),
    ("1990-04-01", "1991-02-02", "9999-12-31", "62.0"),
    ("1990-05-01", "1991-03-01", "9999-12-31", "62.3"),
]


def alfred_page(rows, count, offset, limit, realtime_start):
    return json.dumps(
        {
            "realtime_start": realtime_start,
            "realtime_end": "9999-12-31",
            "observation_start": "1776-07-04",
            "observation_end": "9999-12-31",
            "units": "lin",
            "output_type": 1,
            "file_type": "json",
            "order_by": "observation_date",
            "sort_order": "asc",
            "count": count,
            "offset": offset,
            "limit": limit,
            "observations": [{"realtime_start": s, "realtime_end": e, "date": d, "value": v} for d, s, e, v in rows],
        },
        indent=1,
    )


def yahoo(symbol, tz, bars, adj, events=None):
    """bars: [(unix ts, close)], adj: adjusted closes or None (an index), events: Yahoo's events block."""
    result = {
        "meta": {"currency": "USD", "symbol": symbol, "exchangeTimezoneName": tz, "timezone": "EST", "gmtoffset": -18000, "dataGranularity": "1mo"},
        "timestamp": [t for t, _ in bars],
        "indicators": {"quote": [{"close": [c for _, c in bars], "open": [c for _, c in bars]}]},
    }
    if events:
        result["events"] = events
    if adj is not None:
        result["indicators"]["adjclose"] = [{"adjclose": adj}]
    return json.dumps({"chart": {"result": [result], "error": None}}, indent=1)


def main():
    # Ken French: text members (readable) and the zips the Data Library serves.
    zip_members("F-F_Research_Data_Factors_CSV.zip", [("F-F_Research_Data_Factors.csv", french_factors())])
    zip_members("F-F_Research_Data_Factors_daily_CSV.zip", [("F-F_Research_Data_Factors_daily.csv", french_daily())])
    zip_members("12_Industry_Portfolios_CSV.zip", [("12_Industry_Portfolios.csv", french_ind12())])
    zip_members("F-F_International_Indices.zip", [("Ind_UK.Dat", french_intl(3.0)), ("Ind_all.Dat", french_intl(0.0)), ("Ind_Asia_Pacific.Dat", french_intl(5.0))])
    zip_members("Developed_ex_US_3_Factors_CSV.zip", [("Developed_ex_US_3_Factors.csv", french_dev_ex_us())])

    # FRED: a monthly series with a missing month inside its span, and a daily one with holidays.
    write("fred-monthly.json", fred([("2025-08-01", "3.10"), ("2025-09-01", "3.20"), ("2025-10-01", "."), ("2025-11-01", "3.05"), ("2025-12-01", "3.00")]))
    write(
        "fred-daily.json",
        fred(
            [
                ("2025-12-29", "4.10"),
                ("2025-12-30", "4.12"),
                ("2025-12-31", "."),
                ("2026-01-02", "4.20"),
                ("2026-01-30", "4.25"),
                ("2026-02-02", "4.30"),
                ("2026-02-27", "."),
                ("2026-03-02", "4.40"),
            ]
        ),
    )

    # ALFRED: a full download in three pages of 4, and an incremental page from 1991-02-22.
    for k in range(3):
        write(f"alfred-page{k}.json", alfred_page(ALFRED_ROWS[4 * k : 4 * k + 4], len(ALFRED_ROWS), 4 * k, 4, "1776-07-04"))
    incremental = [
        ("1990-01-01", "1991-02-22", "9999-12-31", "61.2"),
        ("1990-02-01", "1991-02-22", "1991-03-31", "61.5"),
        ("1990-02-01", "1991-04-01", "9999-12-31", "61.6"),
        ("1990-03-01", "1991-02-22", "9999-12-31", "61.9"),
        ("1990-04-01", "1991-02-22", "9999-12-31", "62.0"),
        ("1990-05-01", "1991-03-01", "9999-12-31", "62.3"),
        ("1990-06-01", "1991-04-01", "9999-12-31", "62.8"),
    ]
    write("alfred-incremental.json", alfred_page(incremental, len(incremental), 0, 100000, "1991-02-22"))

    # Bank of England database CSV.
    write("boe-XUMLGPD.csv", "DATE,XUMLGPD\n31 Jan 1979,200.5\n28 Feb 1979,210.25\n31 Mar 1979,205\n30 Apr 1979,212.75\n")

    # Yahoo chart API: monthly ETF bars (US/Eastern midnight on the 1st, in EST and EDT) with an
    # extra latest-quote bar inside the current month; daily index bars with a null and a bar on the fetch day.
    monthly = [
        (1733029200, 100.0),  # 2024-12-01T05:00Z
        (1735707600, 102.0),  # 2025-01-01T05:00Z
        (1738386000, None),  # 2025-02-01T05:00Z (no close)
        (1740805200, 104.0),  # 2025-03-01T05:00Z
        (1743480000, 103.0),  # 2025-04-01T04:00Z (EDT)
        (1746072000, 106.0),  # 2025-05-01T04:00Z: the fetch month
        (1747252800, 107.5),  # 2025-05-14T20:00Z: Yahoo's latest-quote bar
    ]
    events = {
        "dividends": {"1742563800": {"amount": 1.25, "date": 1742563800}},  # ex-date 2025-03-21
        "splits": {"1743773400": {"date": 1743773400, "numerator": 2, "denominator": 1, "splitRatio": "2:1"}},  # 2025-04-04
    }
    write("yahoo-monthly.json", yahoo("TEST", "America/New_York", monthly, [90.0, 92.0, None, 95.0, 94.5, 106.0, 107.5], events))
    daily = [
        (1746451800, 5000.0),  # 2025-05-05T13:30Z
        (1746538200, 5010.0),  # 2025-05-06
        (1746624600, None),  # 2025-05-07 (null)
        (1746711000, 5030.0),  # 2025-05-08
        (1746797400, 5040.0),  # 2025-05-09
        (1747056600, 5050.0),  # 2025-05-12T13:30Z: the fetch day
    ]
    write("yahoo-daily.json", yahoo("^TEST", "America/New_York", daily, None))

    # Workbooks.
    with tempfile.TemporaryDirectory() as tmp:
        convert(tmp, "goyal", goyal(), "xlsx:Calc MS Excel 2007 XML", "xlsx")
        convert(tmp, "aqr", aqr(), "xlsx:Calc MS Excel 2007 XML", "xlsx")
        convert(tmp, "shiller", shiller(), "xls:MS Excel 97", "xls")
    for name in sorted(os.listdir(HERE)):
        if not name.endswith(".py"):
            print(f"{name:45} {os.path.getsize(os.path.join(HERE, name)):7d} bytes")


if __name__ == "__main__":
    main()
