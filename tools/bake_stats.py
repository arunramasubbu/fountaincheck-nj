"""Write the real numbers from docs/data/stats.json straight into the HTML.

Every <span data-stat="key"> and <... data-count="key"> gets its final value
as plain text, so the pages are correct even with JavaScript slow or off.
Any element marked data-needs="key ..." whose number is missing gets `hidden`.
Run after pipeline/07_build_site_data.py (07 calls this automatically).
"""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"


def fmt(v, dec=0):
    return f"{v:,.{dec}f}" if isinstance(v, (int, float)) else str(v)


def et_portable(iso):
    t = datetime.strptime(iso, "%Y-%m-%dT%H:%MZ") - timedelta(hours=5)
    h = t.hour % 12 or 12
    return f"{t:%b} {t.day}, {t.year}, {h}:{t:%M} {'AM' if t.hour < 12 else 'PM'} ET"


def main():
    st = json.loads((DOCS / "data" / "stats.json").read_text(encoding="utf-8"))
    st["links_checked_et"] = et_portable(st["links_checked_utc"])
    tag = re.compile(r'(<(\w+)([^>]*?)\sdata-(stat|count)="([\w]+)"([^>]*)>)(.*?)(</\2>)', re.S)
    for page in sorted(DOCS.glob("*.html")):
        html = page.read_text(encoding="utf-8")

        def fill(m):
            key = m.group(5)
            dec = re.search(r'data-decimals="(\d+)"', m.group(1))
            v = st.get(key)
            if v is None:
                return m.group(1) + m.group(8)
            return m.group(1) + fmt(v, int(dec.group(1)) if dec else 0) + m.group(8)

        new = tag.sub(fill, html)

        def need(m):
            el = m.group(0)
            missing = any(st.get(k) is None for k in m.group(1).split())
            if missing and " hidden" not in el:
                return el[:-1] + " hidden>"
            return el if missing else el.replace(" hidden>", ">")

        new = re.sub(r'<[^>]*\sdata-needs="([^"]*)"[^>]*>', need, new)
        if new != html:
            page.write_text(new, encoding="utf-8", newline="\n")
            print("baked", page.name)


if __name__ == "__main__":
    main()
