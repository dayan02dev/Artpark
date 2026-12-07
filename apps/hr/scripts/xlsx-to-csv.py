#!/usr/bin/env python3
"""Dependency-free .xlsx → CSV (stdout). Reads the first worksheet of an OOXML spreadsheet using
only the Python stdlib (zipfile + ElementTree) — no openpyxl/pandas needed. Used to turn a
Google-Form responses .xlsx into the CSV the applicant importer consumes.

    python3 scripts/xlsx-to-csv.py path/to/responses.xlsx > responses.csv
"""
import sys
import csv
import re
import zipfile
from xml.etree import ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def col_to_idx(ref: str) -> int:
    m = re.match(r"([A-Z]+)", ref)
    s = m.group(1)
    n = 0
    for ch in s:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def main() -> None:
    if len(sys.argv) < 2:
        print("usage: xlsx-to-csv.py <file.xlsx>", file=sys.stderr)
        sys.exit(1)
    z = zipfile.ZipFile(sys.argv[1])

    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        t = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in t.findall(f"{NS}si"):
            shared.append("".join(node.text or "" for node in si.iter(f"{NS}t")))

    sheets = sorted(n for n in z.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml", n))
    t = ET.fromstring(z.read(sheets[0]))

    w = csv.writer(sys.stdout)
    for row in t.iter(f"{NS}row"):
        cells = {}
        maxc = 0
        for c in row.findall(f"{NS}c"):
            ci = col_to_idx(c.get("r"))
            maxc = max(maxc, ci)
            ty = c.get("t")
            v = c.find(f"{NS}v")
            isn = c.find(f"{NS}is")
            if ty == "s" and v is not None:
                val = shared[int(v.text)]
            elif isn is not None:
                val = "".join(n.text or "" for n in isn.iter(f"{NS}t"))
            elif v is not None:
                val = v.text or ""
            else:
                val = ""
            cells[ci] = val
        w.writerow([cells.get(i, "") for i in range(maxc + 1)])


if __name__ == "__main__":
    main()
