#!/usr/bin/env python3
"""Write roll.css for each demo: the CSS for panel view, where the panels are shown
as a roll, one column, each scaled to the same width.

Reads ../demo/<name>/index.xhtml. Each panel is a <g role="group"> with an id in the
SVG; its outline is the child with class "panel", and its piece of the image is the
child <svg class="piece">, which must have the outline's bounding box.

In the roll, each panel gets a CSS transform that scales it to the image's width
(1280) and moves it below the one before. The SVG keeps its viewBox (the whole
page); with preserveAspectRatio="xMidYMin meet", setting the SVG's aspect-ratio to
the roll's makes it show the whole roll. The whole-page image is hidden, and each
panel's piece is shown.

Panel view applies from the start on small screens (under 48em), and the
#other-view checkbox switches to the other view at any width. CSS can't combine a
media query with a selector, so the rules are written twice.

Usage:
  python3 build_roll.py
"""

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEMO = HERE.parent / "demo"
PAGES = ["full", "simple"]
SVG_NS = "{http://www.w3.org/2000/svg}"
GAP = 40           # space between panels in the roll, in image pixels
BREAKPOINT = "48em"


def bbox(el):
    tag = el.tag.removeprefix(SVG_NS)
    if tag in ("rect", "svg"):
        return tuple(float(el.get(k)) for k in ("x", "y", "width", "height"))
    nums = list(map(float, re.findall(r"-?\d+(?:\.\d+)?", el.get("points") or el.get("d"))))
    xs, ys = nums[0::2], nums[1::2]
    return min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)


def num(v):
    return f"{v:.3f}".rstrip("0").rstrip(".")


def roll_rules(name):
    root = ET.parse(DEMO / name / "index.xhtml").getroot()
    art = root.find(f".//{SVG_NS}svg[@id='spread']")
    _, _, width, _ = map(float, art.get("viewBox").split())
    rules, top = [], 0.0
    for region in art.iter(SVG_NS + "g"):
        if region.get("role") != "group":
            continue
        pid = region.get("id")
        outline = next(c for c in region if c.get("class") == "panel")
        piece = next(c for c in region if c.get("class") == "piece")
        x, y, w, h = bbox(outline)
        if bbox(piece) != (x, y, w, h):
            sys.exit(f"{name}: #{pid}'s piece of the image doesn't match its outline {x, y, w, h}")
        scale = width / w
        rules.append(f"#{pid} {{ transform: translate(0, {num(top)}px) scale({num(scale)}) "
                     f"translate({num(-x)}px, {num(-y)}px); }}")
        top += h * scale + GAP
    height = top - GAP
    common = [
        f".art {{ width: min(100%, 36rem); aspect-ratio: {num(width)} / {num(height)}; }}",
        ".art > image { display: none; }",
        ".art .piece { display: inline; }",
    ]
    return common + rules


def write(name):
    rules = roll_rules(name)
    css = (
        "/* Panel view: the panels as a roll, one column, each scaled to the same width.\n"
        "   Written by build/build_roll.py from the panels in index.xhtml; don't edit.\n"
        "   On small screens it's the starting view, and the #other-view checkbox switches\n"
        "   to the other view. The two blocks are the same rules. */\n\n"
        f"@media (min-width: {BREAKPOINT}) {{\n  body:has(#other-view:checked) {{\n"
        + "\n".join("    " + r for r in rules) + "\n  }\n}\n\n"
        f"@media not (min-width: {BREAKPOINT}) {{\n  body:not(:has(#other-view:checked)) {{\n"
        + "\n".join("    " + r for r in rules) + "\n  }\n}\n"
    )
    (DEMO / name / "roll.css").write_text(css, encoding="utf-8")
    print(f"Wrote {DEMO / name / 'roll.css'}")


if __name__ == "__main__":
    for name in PAGES:
        write(name)
