"""Read headline and core PCE price indexes from a BEA Section 2 workbook.

Table 2.8.4 (sheet T20804-M) or Table 2.3.4U (sheet U20304-M): monthly SA, 2017=100.
DPCERG = headline PCE price index. DPCCRG = PCE excluding food and energy.
"""

import json
import re
import sys
import zipfile
from xml.etree import ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def shared_strings(zf: zipfile.ZipFile) -> list[str]:
    xml = zf.read("xl/sharedStrings.xml").decode("utf-8", "replace")
    out = []
    for si in re.findall(r"<si>(.*?)</si>", xml, re.S):
        out.append("".join(re.findall(r"<t[^>]*>([^<]*)</t>", si)))
    return out


def sheet_paths(zf: zipfile.ZipFile, names: list[str]) -> list[str]:
    wb = ET.fromstring(zf.read("xl/workbook.xml"))
    rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    targets = {rel.attrib.get("Id"): rel.attrib.get("Target", "") for rel in rels}
    paths: list[str] = []
    want = set(names)
    for sheet in wb.findall(f"{NS}sheets/{NS}sheet"):
        name = sheet.attrib.get("name", "")
        if name in want:
            target = targets[sheet.attrib[f"{REL}id"]]
            paths.append("xl/" + target if not target.startswith("xl/") else target)
    return paths


def col_of(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n


def read_grid(zf: zipfile.ZipFile, sheet_path: str, labels: list[str]) -> dict[tuple[int, int], str]:
    root = ET.fromstring(zf.read(sheet_path))
    grid: dict[tuple[int, int], str] = {}
    for cell in root.findall(f".//{NS}c"):
        ref = cell.attrib.get("r", "")
        m = re.match(r"([A-Z]+)(\d+)", ref)
        if not m:
            continue
        col = col_of(ref)
        row = int(m.group(2))
        v = cell.find(f"{NS}v")
        if v is None or v.text is None:
            continue
        grid[(row, col)] = labels[int(v.text)] if cell.attrib.get("t") == "s" else v.text
    return grid


def series_for_codes(grid: dict[tuple[int, int], str], headline_code: str, core_code: str) -> tuple[list, list]:
    rows = sorted({r for (r, _) in grid})
    headline_row = core_row = header_row = None
    for row in rows:
        code = grid.get((row, 3), "")
        if code == headline_code:
            headline_row = row
        elif code == core_code:
            core_row = row
        label = grid.get((row, 4), "")
        if re.match(r"\d{4}M\d{2}", label) and header_row is None:
            header_row = row

    if headline_row is None or core_row is None or header_row is None:
        raise SystemExit(f"PCE lines {headline_code}/{core_code} not found in sheet")

    def series(row: int) -> list[dict[str, float | str]]:
        points = []
        col = 4
        while (header_row, col) in grid:
            label = grid[(header_row, col)]
            match = re.match(r"(\d{4})M(\d{2})", label)
            raw = grid.get((row, col))
            if match and raw not in (None, "", "....."):
                try:
                    value = float(raw)
                except ValueError:
                    value = None
                if value is not None and value == value:
                    points.append({"date": f"{match.group(1)}-{match.group(2)}", "value": round(value, 4)})
            col += 1
            if col > 2500:
                break
        return points

    return series(headline_row), series(core_row)


def main() -> None:
    zf = zipfile.ZipFile(sys.argv[1])
    labels = shared_strings(zf)
    paths = sheet_paths(zf, ["T20804-M", "U20304-M"])
    last_err = "no PCE sheet"
    for path in paths:
        try:
            grid = read_grid(zf, path, labels)
            headline, core = series_for_codes(grid, "DPCERG", "DPCCRG")
            json.dump({"headline": headline, "core": core}, sys.stdout)
            return
        except SystemExit as err:
            last_err = str(err)
    raise SystemExit(last_err)


if __name__ == "__main__":
    main()