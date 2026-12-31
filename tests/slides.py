#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow", "pypdf", "pypdfium2"]
# ///
"""Test `maratus slides`: check slides for content that doesn't fit, print them, and extract the text.

    tests/slides.py COMMAND

COMMAND is maratus, with maratus-slides in the same folder. Without Chrome, the exit status is 77."""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shutil import copytree

from PIL import Image, ImageChops, ImageDraw
from pypdf import PdfReader
from pypdfium2 import PdfDocument

COMMAND = str(Path(sys.argv[1]).resolve())
failures = 0


def check(name: str, ok: object, more: object = "") -> None:
    global failures
    failures += not ok
    print(("ok   " if ok else "FAIL ") + name, "" if ok else more, flush=True)


def write(file: Path, text: str) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8")


class Site:
    """A folder of Markdown, and the files that are left by Chrome in a separate temporary folder."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.left = folder / "temporary"
        self.left.mkdir(parents=True)

    def environment(self, **more: str) -> dict[str, str]:
        return {**os.environ, "TMPDIR": str(self.left), **more}

    def run(self, *words: str, **environment: str) -> tuple[int, str]:
        done = subprocess.run(
            [COMMAND, *words],
            cwd=self.folder,
            env=self.environment(**environment),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=120,
            check=False,
        )
        return done.returncode, done.stdout


SAID = "something that has to be said here"
FULL = f"""---
title: Too full
---

# Fine

A title

---

## A long list

{"\n".join(f"- {SAID} {i}" for i in range(1, 13))}

---

## A wide table

| {" | ".join(f"column{i}withalongname" for i in range(9))} |
|{" --- |" * 9}
|{" 1 |" * 9}

---

![bg right:50%](jars.svg)

## Code beside a picture

```sh
{"\n".join(f"line {i} of the code" for i in range(1, 31))}
```

---

# A title with far too much text below it

{"And so it goes on and on without an end in sight for anybody in the room. " * 14}

---

## Code with a long line

```sh
echo {"very-long-argument " * 14}
```

---

## A picture without room

{"\n".join(f"- {SAID} {i}" for i in range(1, 10))}

![Jars](jars.svg)

---

## Fine too

{"\n".join(f"- {SAID} {i}" for i in range(1, 5))}

<p style="position: absolute; right: 10px; bottom: 6px; font-size: 14px">A credit in the margin</p>

<span style="position: absolute; width: 1px; height: 1px; overflow: hidden">Only for a screen reader, and long enough to be hidden</span>

---

## A credit that's gone

<p style="position: absolute; right: -60px; bottom: 6px; font-size: 14px">A credit outside of the slide</p>

---

## A box of its own

<div style="height: 100px; overflow: hidden">{"Text without an element around it. " * 30}</div>

---

## A box that scrolls

<div style="height: 100px; overflow: auto; padding-bottom: 40px"><p style="margin: 0 0 60px">Short</p></div>

---

Somebody said:

> {"A quote that should have been shorter, because nobody reads all of it. " * 9}

---

Fine: one sentence, and nothing else

---

![Jars](jars.svg)
"""
# The numbers depend on the fonts of the computer.
FOUND = """/full/#/2 (A long list): a list ends N px too low
/full/#/3 (A wide table): a table extends N px too far to the right
/full/#/4 (Code beside a picture): a block of code ends N px too low
/full/#/5 (A title with far too much text below it): a heading starts N px too high
/full/#/6 (Code with a long line): a block of code extends N px too far to the right
/full/#/7 (A picture without room): a list ends N px too low
/full/#/7 (A picture without room): a picture is only N px high, because there isn't enough space
/full/#/9 (A credit that’s gone): a paragraph extends N px too far to the right
/full/#/10 (A box of its own): <div> is cut off by N px at the bottom
/full/#/11 (A box that scrolls): <div> has a scrollbar
/full/#/12: a quote ends N px too low
/full/: 14 slides, and 11 things don't fit
"""
STEPS = " ".join(
    f"Step {i} of the long explanation, which has to be read to its end."
    for i in range(1, 121)
)
GOOD = f"""---
title: How bread works
---

{{/* _id: start */}}

# How bread works

Edda Vik

```notes
Pass the jar around.
```

---

## Three things

- [flour](../index.md)

<p class="fragment">and water</p>

<p class="fragment">and salt</p>

---

![A field in summer](photo.png)

---

## A jar

![A jar that one can see through](jar.png)

---

## The long explanation

[Back to the start](#start), or [to the photo](#/3)

```notes
{STEPS}
```

---

{{/* _class: impact */}}

The end
"""
PAPER = (251, 227, 184)
JARS = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><path fill="#b5651d" d="M20 40h160v140H20zM220 40h160v140H220z"/></svg>"""


def make_site(home: Path) -> Site:
    site = Site(home / "lectures")
    content = site.folder / "content"
    write(
        site.folder / "site.toml",
        'title = "My site"\naddress = "https://bread.example.org"\n',
    )
    write(content / "index.md", "# Lectures\n")
    write(
        site.folder / "public/deck.css",
        f":root {{ --paper: rgb{PAPER}; --accent: rgb(11, 93, 122) }}",
    )
    write(content / "full.deck.mdx", FULL)
    write(content / "jars.svg", JARS)
    write(content / "2026/bread.deck.mdx", GOOD)
    write(
        content / "2026/new.deck.mdx",
        "---\ntitle: New\ndraft: true\n---\n\n# Not finished\n",
    )
    # As large as a photo from a phone, and as difficult to compress without a loss of quality
    size = (3200, 2400)
    noise = Image.merge("RGB", [Image.effect_noise(size, 12) for _ in range(3)])
    ImageChops.overlay(
        Image.linear_gradient("L").resize(size).convert("RGB"), noise
    ).save(content / "2026/photo.png")
    jar = Image.new("RGBA", (600, 600))
    ImageDraw.Draw(jar).ellipse((50, 50, 550, 550), fill=(181, 101, 29, 128))
    jar.save(content / "2026/jar.png")
    return site


def writing(site: Site) -> None:
    """For the text of a deck, neither Chrome nor the finished site is required."""
    copytree(Path(__file__).parent / "decks", site.folder / "decks")

    def text(name: str, *options: str) -> tuple[int, str]:
        file = f"decks/{name}.deck.mdx"
        return site.run("slides", "text", file, *options, CHROME="/nowhere/chrome")

    def expected(name: str) -> str:
        return (site.folder / f"decks/text/{name}.md").read_text(encoding="utf-8")

    whole = expected("oven")
    for name, options, said in (
        ("everything", [], whole),
        (
            "only the words on the slides",
            ["--no-title", "--no-notes", "--no-comments", "--no-placeholders"],
            expected("oven-bare"),
        ),
        (
            "without the title",
            ["--no-title"],
            whole.removeprefix("# Bread: a talk\n\n---\n\n"),
        ),
        (
            "without notes",
            ["--no-notes"],
            re.sub(r"\n> \*\*notes:.*\n(>.*\n)*", "", whole),
        ),
        (
            "without comments",
            ["--no-comments"],
            re.sub(r"> \*\*comment:.*\n(>.*\n)*\n", "", whole),
        ),
    ):
        got = text("text/oven", *options)
        check(f"text: {name}", got == (0, said), got[1])
    for name, said in (
        (
            "unread/files",
            "decks/unread/files.deck.mdx:5: there's no file decks/unread/nowhere.mdx\n"
            "decks/unread/again.mdx:1: this is a circular include of decks/unread/round.mdx\n"
            "decks/unread/broken.mdx:3: <Timer isn't a valid tag. ",
        ),
        (
            "text/ovn",
            "decks/text/ovn.deck.mdx: this can't be read. It has to be a file in UTF-8\n",
        ),
    ):
        got = text(name)
        check(
            f"text: the errors in {name}, with their positions",
            got[0] == 1 and got[1].startswith(said),
            got,
        )


def looking(site: Site) -> None:
    code, said = site.run("slides", "check")
    alike = re.sub(r"\d+ px", "N px", said)
    check(
        "check: all content that doesn't fit, and nothing else",
        code == 1 and FOUND in alike and alike.count("N px") == FOUND.count("N px"),
        said,
    )
    check(
        "check: all decks are counted",
        said.endswith("2 decks with 20 slides, and 11 things don't fit\n"),
        said,
    )
    for words in ("bread", "2026/bread", "/2026/bread/", "/2026/bread/#/3"):
        code, said = site.run("slides", "check", words)
        check(
            f"check: `{words}` is a deck without problems",
            (code, said) == (0, "/2026/bread/: 6 slides, and everything fits\n"),
            said,
        )


def text_of(file: Path) -> tuple[PdfReader, list[str]]:
    reader = PdfReader(file)
    return reader, [
        re.sub(r"\s+", " ", page.extract_text()).strip() for page in reader.pages
    ]


def pictures(reader: PdfReader) -> list[tuple[str, bool, int, int]]:
    """The encoding of each picture, whether it's transparent, and the size."""
    found = {}
    for page in reader.pages:
        waiting = [page["/Resources"]]
        while waiting:
            for name, one in waiting.pop().get("/XObject", {}).items():
                one = one.get_object()
                if one["/Subtype"] == "/Form" and "/Resources" in one:
                    waiting.append(one["/Resources"])
                if one["/Subtype"] == "/Image":
                    found[
                        one.indirect_reference and one.indirect_reference.idnum or name
                    ] = (
                        str(one.get("/Filter")),
                        "/SMask" in one,
                        one["/Width"],
                        one["/Height"],
                    )
    return list(found.values())


def titles(outline: list) -> list[str]:
    parts = [titles(one) if isinstance(one, list) else [one.title] for one in outline]
    return [title for part in parts for title in part]


def structure(node: object) -> list[str]:
    """The structure of a PDF for screen readers: the type of each element, and the alternative texts."""
    node = node.get_object() if hasattr(node, "get_object") else node
    if isinstance(node, list):
        return [kind for one in node for kind in structure(one)]
    if not isinstance(node, dict):
        return []
    shows = f": {node['/Alt']}" if "/Alt" in node else ""
    own = [node["/S"] + shows] if "/S" in node else []
    return own + structure(node.get("/K", []))


def links(reader: PdfReader) -> list[str | int]:
    """The targets of all links: an address, or the number of a page."""
    numbers = {
        page.indirect_reference.idnum: i for i, page in enumerate(reader.pages, 1)
    }
    found = []
    for page in reader.pages:
        for one in page.get("/Annots", []):
            one = one.get_object()
            address = one.get("/A", {}).get("/URI")
            found.append(
                address or numbers[reader.named_destinations[one["/Dest"]].page.idnum]
            )
    return found


def printing(site: Site) -> None:
    code, said = site.run("slides", "print", "2026/bread")
    file = site.folder / "bread.pdf"
    reader, pages = text_of(file)
    size = file.stat().st_size
    check(
        "print: the output, with the name of the file",
        code == 0 and re.fullmatch(r"bread\.pdf: 8 pages, \d+(\.\d)? [kM]B\n", said),
        said,
    )
    # The original file of the photo is larger than 15 MB.
    check("print: photos are small", size < 3_000_000, f"{size} bytes")
    check(
        "print: a page for each step, in the size of a slide",
        [page for page in pages if "Three things" in page]
        == [
            "Three things flour",
            "Three things flour and water",
            "Three things flour and water and salt",
        ]
        and {tuple(map(float, page.mediabox[2:])) for page in reader.pages}
        == {(960.0, 540.0)},
        [pages, [page.mediabox for page in reader.pages]],
    )
    found = pictures(reader)
    check(
        "print: a photo is a JPEG with twice the resolution of the slide",
        [one for one in found if one[0] == "/DCTDecode"]
        == [("/DCTDecode", False, 1920, 1440)],
        found,
    )
    check(
        "print: a transparent picture is still transparent",
        [one[1:] for one in found if one[1]] == [(True, 600, 600)],
        found,
    )
    outline = titles(reader.outline)
    check(
        "print: every slide is in the outline, and one with steps only once",
        outline == ["How bread works", "Three things", "A jar", "The long explanation"]
        and reader.metadata.title == "How bread works · My site",
        [outline, reader.metadata],
    )
    kinds = structure(reader.trailer["/Root"]["/StructTreeRoot"])
    heard = [kind for kind in kinds if kind.startswith(("/H", "/Figure"))]
    check(
        "print: all slides are available to screen readers, with the alternative texts of pictures",
        heard
        == ["/H1", "/H2", "/Figure: A field in summer", "/H2"]
        + ["/Figure: A jar that one can see through", "/H2"],
        kinds,
    )
    check(
        "print: the target of a link is a page, or the public address of the site",
        links(reader) == ["https://bread.example.org/"] * 3 + [1, 5],
        links(reader),
    )


def as_on_the_screen(site: Site) -> None:
    site.run("slides", "print", "2026/bread", "colours.pdf")
    pages = [
        page.render(scale=2).to_pil().convert("RGB")
        for page in PdfDocument(site.folder / "colours.pdf")
    ]
    size = {page.size for page in pages}
    check(
        "print: slides have the background of the site",
        pages[0].getpixel((1900, 20)) == PAPER,
        pages[0].getpixel((1900, 20)),
    )
    ground = {
        pages[-1].getpixel((x, y)) for x in (0, 900, 1919) for y in (0, 500, 1079)
    }
    check(
        "print: a dark slide is dark up to the edges",
        ground == {(11, 93, 122)},
        [size, ground],
    )
    photo = [pages[4].getpixel((960, y)) for y in (2, 1077)]
    check(
        "print: a picture without other content has the full height",
        sum(photo[0]) < 200 and sum(photo[1]) > 560,
        photo,
    )


def printing_notes(site: Site) -> None:
    code, said = site.run("slides", "print", "/2026/bread/", "--notes")
    _, pages = text_of(site.folder / "bread-notes.pdf")
    check(
        "print --notes: the notes are after each slide",
        code == 0
        and pages[0].startswith("How bread works")
        and pages[1] == "Pass the jar around.",
        [said, pages[:3]],
    )
    check(
        "print --notes: long notes are complete",
        "Step 120 of the long explanation, which has to be read to its end."
        in " ".join(pages),
        pages[-3:],
    )


def printing_handout(site: Site) -> None:
    code, said = site.run(
        "slides", "print", "2026/bread", "papers/for the lectern.pdf", "--handout"
    )
    reader, pages = text_of(site.folder / "papers/for the lectern.pdf")
    check(
        "print --handout: the file name can be chosen",
        code == 0
        and re.fullmatch(r"papers/for the lectern\.pdf: 6 slides, \d+ kB\n", said),
        said,
    )
    check(
        "print --handout: three slides on a page, with the notes",
        pages[0].count("Three things") == 1
        and "Pass the jar around." in pages[0]
        and "A jar" not in pages[0],
        pages,
    )
    check(
        "print --handout: a slide is printed with all steps",
        "flour and water and salt" in pages[0],
        pages[0],
    )
    check(
        "print --handout: on A4 in landscape format",
        {
            tuple(round(float(side) / 72 * 25.4) for side in page.mediabox[2:])
            for page in reader.pages
        }
        == {(297, 210)},
        [page.mediabox for page in reader.pages],
    )
    words = " ".join(pages)
    check(
        "print --handout: long notes are complete, and the next slides are after them",
        all(f"Step {i} of the" in words for i in range(1, 121))
        and "The end" in pages[-1],
        pages,
    )


def from_elsewhere(site: Site) -> None:
    """A page with a policy that excludes the pictures generated by `print`, on a site without an address."""
    copytree(site.folder / "dist", site.folder / "strict")
    file = site.folder / "strict/2026/bread/index.html"
    policy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'"
    page = re.sub('<link rel="canonical"[^>]*>', "", file.read_text(encoding="utf-8"))
    meta = f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
    write(file, page.replace("<head>", f"<head>{meta}"))
    code, said = site.run("slides", "print", "bread", "strict.pdf", "--out", "strict")
    reader = PdfReader(site.folder / "strict.pdf")
    found = pictures(reader)
    check(
        "print: also from a page with a strict policy",
        code == 0 and [one[0] for one in found if one[2] == 1920] == ["/DCTDecode"],
        [said, found],
    )
    check(
        "print: without an address, there are no links to local pages",
        links(reader) == [1, 5],
        links(reader),
    )


def moving(site: Site) -> None:
    """Pages with a script that has an influence on the change from one slide to the next."""
    for name, script, wanted in (
        (
            # Reveal also does this on a busy computer, just before the change of the slide.
            "the address is replaced with that of the previous slide",
            """navigation.addEventListener("currententrychange", () => {
              if (location.hash === "#/3") history.replaceState(null, "", "#/2");
            });""",
            (0, "6 slides, and everything fits"),
        ),
        (
            "the third slide is prevented",
            """addEventListener("beforeslidechange", (event) => {
              if (event.indexh === 2) event.preventDefault();
            });""",
            (1, "slide 3 wasn't displayed within ten seconds"),
        ),
    ):
        folder = f"moving-{wanted[0]}"
        copytree(site.folder / "dist", site.folder / folder)
        file = site.folder / folder / "2026/bread/index.html"
        page = file.read_text(encoding="utf-8")
        write(file, page.replace("<head>", f"<head><script>{script}</script>"))
        code, said = site.run("slides", "check", "bread", "--out", folder)
        check(
            f"check: {name}",
            (code, said) == (wanted[0], f"/2026/bread/: {wanted[1]}\n"),
            said,
        )


def mistakes(site: Site, home: Path) -> None:
    empty = Site(home / "empty")
    write(empty.folder / "dist/index.html", "<h1>No slides</h1>")
    decks = "/2026/bread/, /full/"
    for where, words, code, said in (
        (
            site,
            ["check", "breed"],
            1,
            f"There are no slides at breed in dist, but at {decks}\n",
        ),
        (
            site,
            ["check", "2026/new"],
            1,
            f"There are no slides at 2026/new in dist, but at {decks}\n",
        ),
        (
            site,
            ["check", "--out", "site"],
            1,
            "There's no finished site in site. To build it, run `maratus build`\n",
        ),
        (empty, ["check"], 1, "There are no slides in dist\n"),
        (
            site,
            ["print"],
            64,
            f"An address is missing: maratus slides print ADDRESS. There are slides at {decks}\n",
        ),
        (
            site,
            ["print", "full", "a.pdf", "b.pdf"],
            64,
            "There are too many arguments: maratus slides print ADDRESS FILE\n",
        ),
        (
            site,
            ["print", "full", "content/full.deck.mdx"],
            64,
            "content/full.deck.mdx would be the name of the PDF, and has to end in .pdf\n",
        ),
        (
            site,
            ["print", "full", "--paper"],
            64,
            "There's no option --paper here, only --notes, --handout, --out FOLDER\n",
        ),
        (
            site,
            [],
            64,
            "A command is missing: maratus slides check, maratus slides print or maratus slides text\n",
        ),
        (
            site,
            ["text"],
            64,
            "A file is missing: maratus slides text FILE, such as talk.deck.mdx\n",
        ),
        (
            site,
            ["check", "http://127.0.0.1:9/full/"],
            1,
            "http://127.0.0.1:9/full/: net::ERR_",
        ),
    ):
        got = where.run("slides", *words)
        check(
            f"slides {' '.join(words)}: the error message",
            got[0] == code and got[1].startswith(said),
            got,
        )
    far = empty.folder / "a-folder-with-a-long-name" / "and-another-one-in-it"
    far.mkdir(parents=True)
    got = site.run("slides", "check", "bread", TMPDIR=str(far))
    check(
        "a long path for temporary files",
        got[0] == 0 and not any(far.iterdir()),
        got,
    )
    got = site.run("slides", "check", "full", CHROME="/nowhere/chrome")
    check(
        "without Chrome: the error message",
        got == (1, "Chrome wasn't found. Install Chrome or Chromium, or set CHROME to its path\n"),
        got,
    )
    got = site.run("slides", "check", "full", CHROME=shutil.which("false"))
    check(
        "another program in place of Chrome: the error message",
        got == (1, "Chrome can't be started, and its exit status is 1\n"),
        got,
    )
    code, said = site.run("slides", "--help")
    check(
        "--help: all three commands",
        code == 0
        and all(
            f"maratus slides {word}" in said for word in ("check", "print", "text")
        ),
        said,
    )


def while_developing(site: Site) -> None:
    with subprocess.Popen(
        [COMMAND, "dev", "--port", "0"],
        cwd=site.folder,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    ) as server:
        assert server.stdout
        address = next(
            found[0]
            for line in server.stdout
            if (found := re.match(r"http://localhost:\d+", line))
        )
        got = site.run("slides", "check", f"{address}/2026/new/")
        check(
            "check: a draft that is served by `maratus dev`",
            got == (0, f"{address}/2026/new/: 1 slide, and everything fits\n"),
            got,
        )
        got = site.run("slides", "print", f"{address}/2026/new/")
        check(
            "print: the same",
            got[0] == 0 and got[1].startswith("new.pdf: 1 page, "),
            got,
        )
        got = site.run("slides", "check", f"{address}/")
        check(
            "check: a page without slides",
            got == (1, f"{address}/: no slides were displayed within ten seconds\n"),
            got,
        )
        server.terminate()


def children(of: int) -> list[int]:
    listed = subprocess.run(
        ["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True, check=True
    ).stdout
    pairs = [tuple(map(int, line.split())) for line in listed.splitlines()]
    found, waiting = [], [of]
    while waiting:
        parent = waiting.pop()
        below = [one for one, above in pairs if above == parent]
        found += below
        waiting += below
    return found


def is_there(process: int) -> bool:
    try:
        os.kill(process, 0)
    except ProcessLookupError:
        return False
    return True


def interrupted(site: Site) -> None:
    """If the command is cancelled, neither a browser nor any files of it are left."""
    slow = Site(site.folder.parent / "slow")
    (slow.folder / "dist").symlink_to(site.folder / "dist")
    for name, stop in (
        ("Ctrl-C", lambda group: os.killpg(group, signal.SIGINT)),
        ("a kill", lambda group: os.kill(children(group)[0], signal.SIGKILL)),
    ):
        running = subprocess.Popen(
            [COMMAND, "slides", "check"],
            cwd=slow.folder,
            env=slow.environment(),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        end = time.monotonic() + 20
        while len(below := children(running.pid)) < 6 and time.monotonic() < end:
            time.sleep(0.02)
        # On a system where the sandbox of Chrome is available, this is the first process, and
        # otherwise the second.
        time.sleep(0.3)
        below = children(running.pid)
        had = [one.name for one in slow.left.iterdir()]
        stop(running.pid)
        running.wait(10)
        end = time.monotonic() + 20
        while (
            any(map(is_there, below)) or any(slow.left.iterdir())
        ) and time.monotonic() < end:
            time.sleep(0.02)
        left = [
            [one for one in below if is_there(one)],
            [one.name for one in slow.left.iterdir()],
        ]
        check(
            f"{name}: no files are left",
            len(below) >= 6 and had and left == [[], []],
            [below, had, left],
        )


def main() -> None:
    # Chrome only uses a folder for temporary files if its path is short.
    with tempfile.TemporaryDirectory(prefix="slides-", dir="/tmp") as folder:
        home = Path(folder)
        writing(Site(home / "text"))
        site = make_site(home)
        code, said = site.run("build")
        check("build: it works", code == 0, said)
        if "There's no Chrome" in site.run("slides", "check", "full")[1]:
            print("There's no Chrome here. Set CHROME to one")
            sys.exit(77)
        with ThreadPoolExecutor(6) as pool:
            parts = [
                looking,
                printing,
                as_on_the_screen,
                printing_notes,
                printing_handout,
                from_elsewhere,
                while_developing,
                interrupted,
                moving,
            ]
            for done in [
                *(pool.submit(part, site) for part in parts),
                pool.submit(mistakes, site, home),
            ]:
                done.result()
        check(
            "no files of Chrome are left",
            not any(site.left.iterdir()),
            list(site.left.iterdir()),
        )


main()
print(f"{failures} FAILED" if failures else "all passed")
sys.exit(1 if failures else 0)
