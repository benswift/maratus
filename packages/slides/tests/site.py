#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Test a site with slides: the pages, the lists, the links and the error messages.

    tests/site.py COMMAND

COMMAND is maratus."""

from __future__ import annotations

import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as xml
from pathlib import Path

from project import COMMAND, check, finish, new_site, run, write

ATOM = "{http://www.w3.org/2005/Atom}"
PICTURE = '<svg xmlns="http://www.w3.org/2000/svg"/>'
BREAD = """---
date: 2026-03-14
description: How it rises
tags: [first]
---

{/* _class: impact */}

![bg](it's%20bread.svg)

# Bread & *butter*

---

{/* @include _parts/end.mdx */}
"""
END = """## The end

[Hello](/posts/hello/)

![A loaf](loaf.svg)

[The jar](../jar.deck.mdx#/2)

---

## Once more
"""


def names(folder: Path) -> set[str]:
    return {str(one.relative_to(folder)) for one in folder.rglob("*") if one.is_file()}


def made(site: Path) -> None:
    dist = site / "dist"
    code, said = run(site, "build")
    check("a build", code == 0, said)
    files = names(dist)
    page = (dist / "talks/bread/index.html").read_text() if code == 0 else ""
    parts = (
        '<html lang="en-AU">',
        "<title>Bread &amp; butter · Lectures</title>",
        '<meta name="description" content="How it rises">',
        '<link rel="canonical" href="https://example.org/talks/bread/">',
        '<link rel="icon" href="/favicon.svg">',
        '<section class="impact">',
    )
    check("a page", all(one in page for one in parts) and "<nav" not in page, page)
    parts = ("url(&#39;/talks/it%27s%20bread.svg&#39;)", 'src="/talks/_parts/loaf.svg"', 'href="/posts/hello/"')
    check("pictures and links", all(one in page for one in parts) and {"talks/it's bread.svg", "talks/_parts/loaf.svg"} <= files, page)
    loaded = set(re.findall(r'(?:href|src)="/(player/[^"]+)"', page))
    look = next(name for name in loaded if name.endswith("/look.css"))
    fonts = {str(Path(look).parent / name) for name in re.findall(r'url\("\./([^"]+)"\)', (dist / look).read_text())}
    check("the scripts and styles", len(loaded) == 13 and len(fonts) == 6 and loaded | fonts <= files, (loaded, fonts, files))
    check(
        "no page for an included file, and no sources",
        not any(name.endswith(".mdx") or "end" in name for name in files) and "talks/_parts/index.html" not in files,
        files,
    )
    lists = ("index.html", "talks/index.html", "tags/first/index.html", "sitemap.xml")
    check("in lists", all("/talks/bread/" in (dist / name).read_text() for name in lists))
    check("in the menu", '<li><a href="/talks/">Talks</a></li>' in (dist / "index.html").read_text())
    check("a link to one, and between two", 'href="/talks/bread/#/2"' in (dist / "posts/about/index.html").read_text() and 'href="/talks/jar/#/2"' in page)
    entries = xml.parse(dist / "feed.xml").getroot().findall(ATOM + "entry")
    entry = next((one for one in entries if one.findtext(ATOM + "title") == "Bread & butter"), None)
    check(
        "only the description is in the feed",
        entry is not None and entry.findtext(ATOM + "summary") == "How it rises" and entry.find(ATOM + "content") is None,
    )
    check("only the default theme", "/deck.css" not in re.findall(r'href="([^"]+)"', page))
    check("a draft isn't included", not any("later" in name for name in files), files)


def quiet(site: Path) -> None:
    """A deck that isn't listed, and a style sheet of the site."""
    dist = site / "dist"
    write(site / "public/deck.css", ":root { --accent: teal; }\n")
    write(site / "talks/quiet.deck.mdx", "---\ntitle: Unseen\ndate: 2026-12-01\ntags: [unseen]\nunlisted: true\n---\n\n# Slides\n")
    code, said = run(site, "build")
    page = (dist / "talks/quiet/index.html").read_text() if code == 0 else said
    check("unlisted: it's excluded from search engines", '<meta name="robots" content="noindex">' in page, page)
    others = {name: (dist / name).read_text() for name in names(dist) - {"talks/quiet/index.html"} if name.endswith((".html", ".xml"))}
    check("unlisted: it isn't in a list", len(others) > 8 and not any("nseen" in name + text for name, text in others.items()), sorted(others))
    styles = re.findall(r'rel="stylesheet" href="([^"]+)"', page)
    check("the style sheet of the site is last", len(styles) == 3 and styles[1].endswith("/look.css") and styles[2] == "/deck.css", styles)
    main = site / "src/main.cinch"
    text = main.read_text()
    write(site / "lessons/yeast.deck.mdx", "# Yeast\n")
    write(main, text.replace("  together [texts, talks]\n", '  lessons <- decks setting "lessons" "/lessons/"\n  together [texts, talks, lessons]\n'))
    code, said = run(site, "build")
    check("two folders with slides", code == 0 and {"talks/bread/index.html", "lessons/yeast/index.html"} <= names(dist), said)
    write(main, text)
    code, said = run(site, "build", "--drafts", "--out", "with-drafts")
    check("a draft", code == 0 and "talks/later/index.html" in names(site / "with-drafts"), said)


def mistakes(site: Path) -> None:
    for name, file, words, pattern in (
        ("the same address twice", "content/talks/bread.md", "Text.\n", r"the address /talks/bread/ is the same as that of .*\. Rename one of the files"),
        ("a mistake on a slide", "talks/bad.deck.mdx", "# A\n\n---\n\n{/* _klass: b */}\n", r"^talks/bad\.deck\.mdx:5: there's no directive _klass"),
        ("a missing part", "talks/bad.deck.mdx", "# A\n\n{/* @include _parts/nope.mdx */}\n", r"^talks/bad\.deck\.mdx:3: there's no file talks/_parts/nope\.mdx"),
        ("a missing background", "talks/bad.deck.mdx", "![bg](nope.avif)\n", r"^talks/bad\.deck\.mdx:1: there's no file talks/nope\.avif"),
        ("an unknown field", "talks/bad.deck.mdx", "---\ntheme: a\n---\n", r"^talks/bad\.deck\.mdx:2: there's no field \"theme\""),
        ("a broken link to a slide", "content/bad.md", "\n[Gone](/talks/gone/#/2)\n", r"^content/bad\.md:2: broken link: /talks/gone/"),
        ("a link to a draft", "talks/bad.deck.mdx", "[Later](later.deck.mdx)\n", r"^talks/bad\.deck\.mdx:1: this is a link to a draft"),
    ):
        write(site / file, words)
        # Drafts are included in `maratus check`.
        code, said = run(site, "build", "--out", "unused")
        check(f"mistake: {name}", code == 1 and re.search(pattern, said, re.MULTILINE), said)
        (site / file).unlink()
    main = site / "src/main.cinch"
    text = main.read_text()
    write(main, text.replace('decks setting "talks"', 'decks setting "tolks"'))
    code, said = run(site, "check")
    check("mistake: a folder without slides", code == 1 and "tolks: there are no slides here. Start with tolks/first.deck.mdx" in said, said)
    write(main, text)


def developing(site: Path) -> None:
    """With `maratus dev`, a page is also generated again after a change in an included file."""
    with subprocess.Popen([COMMAND, "dev", "--port", "0"], cwd=site, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as server:
        assert server.stdout
        address = next(found[0] for line in server.stdout if (found := re.match(r"http://localhost:\d+", line)))

        def displayed(words: str, within: float) -> bool:
            """Wait until the deck contains these words. Before the first build, there's no page."""
            end = time.monotonic() + within
            while time.monotonic() < end:
                try:
                    with urllib.request.urlopen(f"{address}/talks/bread/", timeout=10) as page:
                        if words in page.read().decode():
                            return True
                except urllib.error.HTTPError:
                    pass
                time.sleep(0.05)
            return False

        check("dev: a deck", displayed("The end", 120))
        write(site / "talks/_parts/end.mdx", "## The real end\n")
        check("dev: a change in a part", displayed("The real end", 10))
        server.terminate()


with tempfile.TemporaryDirectory(prefix="slides-site-") as folder:
    site = new_site(Path(folder), "lectures", "/talks/")
    write(site / "site.toml", 'title = "Lectures"\naddress = "https://example.org"\nlanguage = "en-AU"\n')
    write(site / "public/favicon.svg", PICTURE)
    write(site / "talks/bread.deck.mdx", BREAD)
    write(site / "talks/jar.deck.mdx", "# The jar\n\n---\n\n## Glass\n")
    write(site / "talks/later.deck.mdx", "---\ndraft: true\n---\n\n# Later\n")
    write(site / "talks/it's bread.svg", PICTURE)
    write(site / "talks/_parts/end.mdx", END)
    write(site / "talks/_parts/loaf.svg", PICTURE)
    write(site / "content/posts/about.md", "[slides](/talks/bread/#/2)\n")
    made(site)
    quiet(site)
    mistakes(site)
    developing(site)
finish()
