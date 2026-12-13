"""One shared navigation menu for every page of the website.

The menu lives in ONE place (NAV below). Pages keep a plain-HTML copy so the
site works without JavaScript, and this script keeps those copies in sync.

    python tools/nav.py          # check: list every nav link on every page
    python tools/nav.py --fix    # rewrite every page's menus from NAV

The check fails (exit code 1) if any page's menu differs from NAV or links to
a page that doesn't exist.
"""
import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"

# The single source of truth: (link target, label)
NAV = [
    ("./", "Home"),
    ("problem.html", "The Problem"),
    ("map.html", "Explore Map"),
    ("methods.html", "Methods &amp; Data"),
    ("future.html", "Where We&rsquo;re Going"),
    ("about.html", "About Us"),
]

LINKS_HTML = "".join(f'<a href="{h}">{t}</a>' for h, t in NAV)
# the line of links inside <nav class="nav"> and <nav class="sheet"> (after the close button)
BLOCK = re.compile(r'(<nav class="(?:nav|sheet)"[^>]*>\s*(?:<button class="close"[^>]*>.*?</button>\s*)?)(.*?)(\s*</nav>)', re.S)
LINK = re.compile(r'<a href="([^"]+)">(.*?)</a>')


def pages():
    return sorted(DOCS.glob("*.html"))


def check():
    ok = True
    for p in pages():
        html = p.read_text(encoding="utf-8")
        blocks = BLOCK.findall(html)
        if len(blocks) != 2:
            print(f"{p.name}: expected 2 menus (desktop + phone), found {len(blocks)}")
            ok = False
        for i, (_, links, _) in enumerate(blocks):
            which = "top menu  " if i == 0 else "phone menu"
            found = LINK.findall(links)
            print(f"{p.name:14} {which}: " + " | ".join(f"{t.replace('&amp;', '&')} -> {h}" for h, t in found))
            if found != NAV:
                print(f"  !! does not match the shared menu")
                ok = False
            for h, _ in found:
                target = DOCS / ("index.html" if h == "./" else h)
                if not target.exists():
                    print(f"  !! {h} does not exist")
                    ok = False
    print("ALL NAV LINKS OK" if ok else "NAV PROBLEMS FOUND (run with --fix)")
    return ok


def fix():
    for p in pages():
        html = p.read_text(encoding="utf-8")
        new = BLOCK.sub(lambda m: m.group(1) + LINKS_HTML + m.group(3), html)
        if new != html:
            p.write_text(new, encoding="utf-8", newline="\n")
            print(f"updated {p.name}")


if __name__ == "__main__":
    if "--fix" in sys.argv:
        fix()
    sys.exit(0 if check() else 1)
