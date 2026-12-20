"""Rebuild readxls.xls and readxls-small.xls, the legacy Excel workbooks
scripts/macro-common.test.ts reads.

LibreOffice writes the .xls files (BIFF8, as Excel 97-2003 does) from flat
OpenDocument sheets built here, so the test checks readXls against an
independent writer. The large one runs its shared strings across a CONTINUE
record; the small one is under 4 KB, so its workbook sits in the compound
file's mini stream. Run from anywhere with LibreOffice installed:

    python3 scripts/fixtures/make-readxls-fixture.py

The cell values below are what the test expects; change both together.
"""

import os
import shutil
import subprocess
import tempfile
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))


def attr(s):
    return escape(s, {'"': "&quot;"})


def cell(v):
    if v is None:
        return "<table:table-cell/>"
    if isinstance(v, tuple):  # ("f", formula, cached value)
        _, f, val = v
        if isinstance(val, str):
            # Without office:string-value, LibreOffice works the text out and writes it as a STRING record.
            return (
                f'<table:table-cell table:formula="of:={attr(f)}" office:value-type="string">'
                f"<text:p>{escape(val)}</text:p></table:table-cell>"
            )
        return (
            f'<table:table-cell table:formula="of:={attr(f)}" office:value-type="float" '
            f'office:value="{val!r}"><text:p>{val}</text:p></table:table-cell>'
        )
    if isinstance(v, (int, float)):
        return f'<table:table-cell office:value-type="float" office:value="{v!r}"><text:p>{v}</text:p></table:table-cell>'
    return f'<table:table-cell office:value-type="string"><text:p>{escape(v)}</text:p></table:table-cell>'


def table(name, rows):
    body = "".join("<table:table-row>" + "".join(cell(v) for v in r) + "</table:table-row>" for r in rows)
    return f'<table:table table:name="{attr(name)}">{body}</table:table>'


def filler(i):
    """Row i of the filler block: enough unique strings to run the shared string table into a
    CONTINUE record. Each holds a character outside Latin-1, so the one that straddles the
    record boundary is stored as 16-bit text on both sides of it."""
    return f"row {i:03d} Ω " + " ".join(["ünïcödé" if i % 3 == 0 else "plain"] * 3)


DATA = [
    ["Date", "Value", "Label", None, "Note"],
    [1, 0.5, "alpha", None, "Zürich — café"],
    [2, -3.25, "東京 (Tokyo)", None, None],
    [3, 123456789.125, "alpha", None, "€ 100"],
    [4, 1e-7, "x" * 300, None, None],
    [5, 42, ("f", "[.B6]*2", 84.0), None, ("f", 'CONCATENATE("ab";"cd")', "abcd")],
    [6, 1.23, None, None, None],
] + [[100 + i, i * 0.25, filler(i), None, None] for i in range(400)]

SECOND = [
    ["Second sheet"],
    [None, 7, "seven"],
    [],
    [None, None, None, 2026],
]

SMALL = [
    ["Month", "Rate"],
    ["2026-01", 4.25],
    ["2026-02", 4],
]

def document(*tables):
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
        'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
        'xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" '
        'office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">'
        f"<office:body><office:spreadsheet>{''.join(tables)}</office:spreadsheet></office:body>"
        "</office:document>"
    )


def main():
    with tempfile.TemporaryDirectory() as tmp:
        books = {"readxls": document(table("Data", DATA), table("Second", SECOND)), "readxls-small": document(table("Rates", SMALL))}
        for name, doc in books.items():
            src = os.path.join(tmp, f"{name}.fods")
            with open(src, "w", encoding="utf-8") as f:
                f.write(doc)
            subprocess.run(
                [
                    "soffice",
                    f"-env:UserInstallation=file://{tmp}/profile",
                    "--headless",
                    "--convert-to",
                    "xls:MS Excel 97",
                    "--outdir",
                    tmp,
                    src,
                ],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            shutil.copy(os.path.join(tmp, f"{name}.xls"), os.path.join(HERE, f"{name}.xls"))
            print(f"Wrote {os.path.join(HERE, name + '.xls')}")


if __name__ == "__main__":
    main()
