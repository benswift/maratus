#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Test the command in an empty folder, as after a new installation.

    tests/site.py COMMAND [plain|code]

`plain` is for folders with Markdown, including one with slides. `code` is for a site with a
program, which takes longer because of the compiler."""

from __future__ import annotations

import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import xml.etree.ElementTree as xml
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

COMMAND = str(Path(sys.argv[1]).resolve())
TEMPLATES = Path(__file__).parent.parent / "templates"
ATOM = "{http://www.w3.org/2005/Atom}"
failures = 0


def check(name: str, ok: object, more: object = "") -> None:
    global failures
    failures += not ok
    print(("ok   " if ok else "FAIL ") + name, "" if ok else more, flush=True)


def run(folder: Path, *words: str, **settings: str) -> tuple[int, str]:
    done = subprocess.run([COMMAND, *words], cwd=folder, env=os.environ | settings, capture_output=True, text=True, timeout=900)
    return done.returncode, done.stdout + done.stderr


def write(file: Path, text: str) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8")


def names(folder: Path) -> set[str]:
    return {str(one.relative_to(folder)) for one in folder.rglob("*") if one.is_file()}


class Server:
    """A command with a server, and the messages that are sent to a page."""

    def __init__(self, folder: Path, *words: str) -> None:
        self.process = subprocess.Popen(
            [COMMAND, *words, "--port", "0"], cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
        )
        self.said: list[str] = []
        self.news: list[tuple[str, object, float]] = []
        assert self.process.stdout
        self.port = 0
        for line in self.process.stdout:
            self.said.append(line)
            if found := re.match(r"http://localhost:(\d+)/", line):
                self.port = int(found[1])
                break
        threading.Thread(target=lambda: self.said.extend(self.process.stdout), daemon=True).start()

    def get(self, address: str, method: str = "GET", **headers: str) -> tuple[int, dict[str, str], str]:
        wire = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        wire.putrequest(method, address, skip_accept_encoding=True, skip_host="Host" in headers)
        for name, value in headers.items():
            wire.putheader(name, value)
        wire.endheaders()
        answer = wire.getresponse()
        body = answer.read().decode("utf-8", "replace")
        wire.close()
        return answer.status, {k.lower(): v for k, v in answer.getheaders()}, body

    def listen(self) -> None:
        wire = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        wire.request("GET", "/_maratus/changes")
        answer = wire.getresponse()

        def follow() -> None:
            kind = ""
            try:
                while line := answer.fp.readline().decode():
                    if line.startswith("event: "):
                        kind = line[7:].strip()
                    elif line.startswith("data: "):
                        self.news.append((kind, json.loads(line[6:]), time.monotonic()))
            except (OSError, ValueError, AttributeError):
                pass

        threading.Thread(target=follow, daemon=True).start()

    def next(self, kind: str, since: float, within: float = 8) -> tuple[object, float] | None:
        """The next message of this kind after a change, and the time in seconds."""
        while time.monotonic() < since + within:
            for name, value, at in self.news:
                if name == kind and at > since:
                    return value, at - since
            time.sleep(0.02)
        return None

    def stop(self) -> int:
        self.process.terminate()
        return self.process.wait(10)


def plain(home: Path) -> None:
    code, said = run(home, "new", "garden")
    check("new", code == 0 and "maratus dev" in said, said)
    check("an existing project isn't replaced by new", run(home, "new", "garden")[0] == 1)
    # At any time, the dates in these two time zones are different
    for zone, ahead in (("EAST-14", 14), ("WEST12", -12)):
        dates = [f"{datetime.now(UTC) + timedelta(hours=ahead):%Y-%m-%d}"]
        run(home, "new", f"garden{zone}", TZ=zone)
        dates.append(f"{datetime.now(UTC) + timedelta(hours=ahead):%Y-%m-%d}")
        said = (home / f"garden{zone}/content/posts/hello.md").read_text()
        check(f"the first post has the local date, {zone}", any(f"date: {date}" in said for date in dates), (dates, said[:60]))
    site = home / "garden"
    posts = site / "content/posts"
    check("a build", run(site, "build")[0] == 0)
    made = names(site / "dist")
    check("its pages", {"index.html", "posts/hello/index.html", "posts/index.html", "tags/first/index.html", "404.html"} <= made, made)
    check("no feed without an address", not any(name.endswith(".xml") for name in made), made)

    known = 'title = "A & B"\naddress = "https://example.org/"\nauthor = "Some One"\nlanguage = "en-AU"\nzone = "+11:00"\n'
    write(site / "site.toml", known)
    write(posts / "draft.md", "---\ntitle: Hidden words\ndate: 2026-12-01\ndraft: true\ntags: [hidden]\n---\n\n![](hidden.svg)\n")
    write(posts / "hidden.svg", "<svg/>")
    write(posts / "für dich.md", "---\ntitle: Für & dich\ndate: 2026-12-03T09:30:00\n---\n\n[There](hello.md#code)\n")
    write(posts / "my picture.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>')
    write(posts / "links.md", """---
title: Links <here>
date: 2026-12-02
description: All kinds of links
tags: [first, C++ & more]
---

[one](hello.md) [two](./für%20dich.md) [three](<für dich.md>) [four](#a-part) [same](#same) [five](https://example.net/?a=1&b=2)
![six](my%20picture.svg "Six") <a href="hello.md#code">seven</a> <img src="my picture.svg" alt="eight">

## A part

```python
def f(): return "<b>"
```

## A part

| a | b |
|---|--:|
| 1 | 2 |

## 🏰

## Content

## Words that *change* {#same}
""")
    write(posts / "parts.mdx", """---
title: Parts
---

import Thing from "../thing.astro";

:::warning[Mind the *gap*]
See [the code](hello.md#code)

| a |
|---|
| 1 |
:::

:::details
## Inside
:::
""")
    write(posts / "own.md", """---
date: 2025-12-04
updated: 2025-12-05
tags: [first]
---

# Its *own* heading

[Words](#its-own-heading)[^1]

[^1]: A note
""")
    write(site / "public/site.css", "a { color: teal; }\n")
    write(site / "public/robots.txt", "User-agent: *\n")
    write(site / "public/.well-known/thing", "yes\n")
    write(site / "public/.env", "SECRET=1\n")
    code, said = run(site, "build")
    dist = site / "dist"
    made = names(dist)
    check("a second build", code == 0, said)
    page = (dist / "posts/links/index.html").read_text()
    check("links between files", page.count('href="/posts/hello/"') == 1 and page.count('href="/posts/f%C3%BCr%20dich/"') == 2 and 'href="/posts/hello/#code"' in page, page)
    check("pictures beside a page", page.count('src="/posts/my%20picture.svg"') == 2 and "posts/my picture.svg" in made, page)
    check("ids of headings", all(page.count(f'id="{one}"') == 1 for one in ("a-part", "a-part-1", "content", "Content")) and "<h2>🏰</h2>" in page, page)
    check("an ID from the source", '<h2 id="same">Words that <em>change</em>' in page and "{#" not in page, page)
    check("colours in code", '<span class="hl-keyword">def</span>' in page and "&lt;b&gt;" in page, page)
    check("titles are text", "<h1>Links &lt;here&gt;</h1>" in page and "<title>Links &lt;here&gt; · A &amp; B</title>" in page, page)
    check("the metadata of a page", all(one in page for one in ('lang="en-AU"', '<link rel="canonical" href="https://example.org/posts/links/">', '<meta name="description" content="All kinds of links">')), page)
    check("tags", "tags/c-more/index.html" in made or "tags/c--more/index.html" in made, made)
    check("public files", (dist / "robots.txt").exists() and (dist / ".well-known/thing").exists())
    page = (dist / "posts/own/index.html").read_text()
    order = ['<h1 id="its-own-heading">Its <em>own</em> heading', '<div class="about"><p><time datetime="2025-12-04">', 'changed <time datetime="2025-12-05">', 'rel="tag">first</a>', '<div class="text">', ">Words</a>", "A note", "</article>"]
    at = [page.find(one) for one in order]
    check("one heading, then the information about the page, then the text", -1 not in at and at == sorted(at) and page.count("<h1") == 1, page)
    check("the style sheet of the site", 0 < page.find('href="/theme.css"') < page.find('href="/site.css"'), page)
    everything = "\n".join(one.read_text() for one in dist.rglob("*") if one.is_file() and one.suffix != ".css")
    check("nothing of a draft or a hidden file", "idden" not in everything and "SECRET" not in everything and not any("hidden" in name or ".env" in name for name in made), made)

    atom = xml.parse(dist / "feed.xml").getroot()
    entries = atom.findall(ATOM + "entry")
    titles = [one.findtext(ATOM + "title") for one in entries]
    check("the feed, newest first", titles[:2] == ["Hello", "Für & dich"] or titles[:3] == ["Hello", "Für & dich", "Links <here>"], titles)
    check("dates in the feed", any((one.findtext(ATOM + "published") or "").endswith("+11:00") for one in entries), [one.findtext(ATOM + "published") for one in entries])
    inside = "".join(one.findtext(ATOM + "content") or "" for one in entries)
    check("complete addresses in the feed", 'href="https://example.org/posts/hello/"' in inside and not re.search(r'(?:href|src)="(?!https?://)', inside), inside)
    rss = xml.parse(dist / "rss.xml").getroot()
    check("the other feed", len(rss.findall("channel/item")) == len(entries) and rss.findtext("channel/title") == "A & B")
    places = [one.text for one in xml.parse(dist / "sitemap.xml").getroot().iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
    check("the sitemap", "https://example.org/posts/f%C3%BCr%20dich/" in places and not any("404" in one for one in places), places)

    before = {name: (dist / name).stat().st_mtime_ns for name in made}
    code, said = run(site, "build")
    check("no files are written in a build without changes", " 0 changed" in said and all((dist / name).stat().st_mtime_ns == at for name, at in before.items() if name != ".maratus"), said)
    code, said = run(site, "build", "--drafts", "--out", "with-drafts")
    check("drafts on request", (site / "with-drafts/posts/draft/index.html").exists() and (site / "with-drafts/posts/hidden.svg").exists(), said)
    (posts / "für dich.md").rename(posts / "for you.md")
    text = (posts / "links.md").read_text()
    code, said = run(site, "build")
    check("a link to a renamed file", code == 1 and "content/posts/links.md:8: " in said and "für dich.md" in said, said)
    check("nothing is changed by a failed build", names(dist) == made)
    write(posts / "links.md", text.replace("für%20dich.md", "for%20you.md").replace("<für dich.md>", "for%20you.md"))
    code, said = run(site, "build")
    check("old pages are deleted", code == 0 and not (dist / "posts/für dich").exists() and (dist / "posts/for you/index.html").exists(), said)

    page = (site / "dist/posts/parts/index.html").read_text()
    check("a callout", '<aside class="callout warning" role="note"><p class="callout-title">Mind the <em>gap</em></p>' in page and '<a href="/posts/hello/#code">the code</a>' in page and '<div class="wide"' in page, page)
    check("details, with a heading to link to", "<details><summary>Details</summary>" in page and 'id="inside"' in page and "import" not in page, page)
    mistakes = {
        "an unknown field": ("---\ntitel: a\n---\n", r"bad\.md:2: there's no field \"titel\""),
        "a wrong date": ("---\ntitle: a\ndate: soon\n---\n", r"bad\.md:3: \"date\" should be a date"),
        "a text with a colon": ("---\ntitle: Bad: the long way\n---\n", r"bad\.md:2: there's an unexpected : here\. .* in quotes"),
        "no colon": ("---\ntitle: a\ndate 2026-12-01\ntags: [a]\n---\n", r"bad\.md:3: this line has to consist of a name, a colon and a value"),
        "a list without an end": ("---\ntags: [a, b\ntitle: a\n---\n", r"bad\.md:2: the \] at the end of this list is missing"),
        "a quote without an end": ("---\ntitle: \"a\ndate: 2026-12-01\n---\n", r"bad\.md:2: this quote isn't closed"),
        "a space before the frontmatter": (" ---\ntitle: a\n---\n", r"bad\.md:1: `---` has to be the very first line"),
        "an empty line before it": ("\n---\ntitle: a\n---\n", r"bad\.md:1: `---` has to be the very first line"),
        "frontmatter without an end": ("---\ntitle: a\n", r"bad\.md:1: "),
        "a link to a draft": ("[a](draft.md)\n", r"bad\.md:1: this is a link to a draft"),
        "a missing picture": ("a\n\n![a](no.png)\n", r"bad\.md:3: there's no file content/posts/no\.png"),
        "a missing part": ("a\n\n[a](hello.md#nope)\n", r"bad\.md:3: broken link to a part of a page"),
        "an address that doesn't exist": ("[a](/nowhere/)\n", r"bad\.md:1: broken link: /nowhere/"),
        "a file outside": ("![a](../../../secret.txt)\n", r"bad\.md:1: "),
    }
    write(home / "secret.txt", "secret")
    for name, (words, pattern) in mistakes.items():
        write(posts / "bad.md", words)
        code, said = run(site, "build")
        check("mistake: " + name, code == 1 and re.search("content/posts/" + pattern, said), said)
    write(posts / "bad.md", "[all](./) [start](..) [tag](../posts/#nope)\n")
    code, said = run(site, "build")
    check("mistake: a missing part of a folder's list", code == 1 and "bad.md:1: broken link to a part of a page: /posts/#nope" in said, said)
    write(posts / "bad.md", "[all](./) [start](..)\n")
    code, said = run(site, "build")
    page = (dist / "posts/bad/index.html").read_text()
    check("links to folders", code == 0 and '<a href="/posts/">all</a> <a href="/">start</a>' in page, said + page)
    write(posts / "bad.md", "[up](#top), [some words](hello.md#:~:text=words) and [a slide](#/3)\n")
    code, said = run(site, "build")
    check("a link to more than an id", code == 0, said)
    (posts / "bad.md").write_bytes(b"caf\xe9\n")
    check("mistake: not UTF-8", re.search(r"content/posts/bad\.md: ", run(site, "build")[1]))
    (posts / "bad.md").unlink()
    write(site / "elsewhere/mine.txt", "keep this")
    code, said = run(site, "build", "--out", "elsewhere")
    check("a folder with other files isn't changed", code == 1 and names(site / "elsewhere") == {"mine.txt"}, said)
    check("check", run(site, "check")[0] == 0)
    own_layout(site)
    settings = {
        "a misspelt name": ('author = "A"\n\ntitel = "B"\n', 'site.toml:3: there\'s no field "titel" here. The fields are title, description, address, author, language, zone\n'),
        "no words": ("title = [1, 2]\n", 'site.toml:1: "title" should be text, and it\'s a list\n'),
        "an incomplete address": ('title = "A"\naddress = "example.org"\n', 'site.toml:2: "address" should be an address such as https://example.org, and it\'s "example.org"\n'),
        "no quotes": ("title = A & B\n", "site.toml:1: "),
        "a duplicate name": ('title = "A"\ntitle = "B"\n', "site.toml:1: title is defined twice\n"),
    }
    for name, (words, expected) in settings.items():
        write(site / "site.toml", words)
        code, said = run(site, "check")
        check("settings: " + name, code == 1 and (said == expected or expected.endswith(": ") and said.startswith(expected)), said)
    write(site / "site.toml", known)

    server = Server(site, "dev")
    server.listen()
    status, headers, body = server.get("/posts/hello/")
    check("dev: a page", status == 200 and "/_maratus/dev.js" in body and headers["content-type"].startswith("text/html"), headers)
    check("dev: the script for changes", server.get("/_maratus/dev.js")[2] == (Path(__file__).parent.parent / "client/dev.js").read_text())
    check("dev: drafts", server.get("/posts/draft/")[0] == 200 and "Hidden words" in server.get("/")[2])
    check("dev: names with accents and spaces", server.get("/posts/for%20you/")[0] == 200)
    names_of = {host: server.get("/", Host=host)[0] for host in ("localhost:1", "127.0.0.1", "[::1]:80", "a.localhost", "evil.example", "localhost.evil.example", "[::1].evil.example", "")}
    check("dev: only names of this computer are accepted", list(names_of.values()) == [200, 200, 200, 200, 403, 403, 403, 403], names_of)
    check("dev: a missing page", server.get("/nothing/")[0] == 404 and "Not found" in server.get("/nothing/")[2])
    time.sleep(0.3)
    slowest = 0.0

    def change(name: str, act, expected: set[str]) -> None:
        nonlocal slowest
        at = time.monotonic()
        act()
        found = server.next("changed", at)
        slowest = max(slowest, found[1] if found else 99)
        check("dev: " + name, found and expected <= set(found[0]), found)

    hello = (posts / "hello.md").read_text()
    change("an edit", lambda: write(posts / "hello.md", hello + "\nMore words.\n"), {"/posts/hello/", "/feed.xml"})
    check("dev: the new text", "More words." in server.get("/posts/hello/")[2])
    change("a new title, on all pages where it's displayed", lambda: write(posts / "hello.md", hello.replace("title: Hello", "title: Greetings")), {"/", "/posts/hello/", "/posts/", "/tags/first/", "/feed.xml", "/rss.xml"})
    change("a new page", lambda: write(posts / "new.md", "---\ntitle: New\ndate: 2026-12-27\n---\n\nNew.\n"), {"/posts/new/", "/posts/", "/", "/sitemap.xml"})
    change("a renamed page", lambda: (posts / "new.md").rename(posts / "newer.md"), {"/posts/new/", "/posts/newer/", "/posts/"})
    check("dev: its old address", server.get("/posts/new/")[0] == 404 and server.get("/posts/newer/")[0] == 200)
    change("a deleted page", lambda: (posts / "newer.md").unlink(), {"/posts/newer/", "/posts/", "/"})
    check("dev: it's gone", server.get("/posts/newer/")[0] == 404 and "newer" not in server.get("/posts/")[2])
    change("a public file", lambda: write(site / "public/robots.txt", "User-agent: x\n"), {"/robots.txt"})
    change("the site's title", lambda: write(site / "site.toml", 'title = "Other"\n'), {"/", "/posts/hello/"})
    before = server.get("/posts/hello/")[2]
    at = time.monotonic()
    write(posts / "hello.md", (posts / "hello.md").read_text())
    found = server.next("changed", at, 1)
    check("dev: a file that's saved without a change", not found and server.get("/posts/hello/")[2] == before, found)
    at = time.monotonic()
    write(posts / "hello.md", "---\ntitle: a\ndate: never\n---\n")
    found = server.next("problems", at)
    check("dev: a mistake", found and "content/posts/hello.md:3: " in str(found[0]), found)
    check("dev: the last valid page is still served", "Code" in server.get("/posts/hello/")[2])
    at = time.monotonic()
    write(posts / "hello.md", hello)
    found = server.next("problems", at)
    check("dev: the error is corrected", found and not found[0], found)
    for words in ("---\ntitle: [a\n---\n", hello):
        at = time.monotonic()
        write(posts / "hello.md", words)
        found = server.next("problems", at)
    check("dev: a message after a correction without changes to a page", found and not found[0] and server.said[-1] == "all errors are fixed\n", server.said[-2:])
    check(f"dev: changes are displayed within a second and a half ({slowest:.2f} s)", slowest < 1.5)
    server.stop()

    write(posts / "hello.md", "---\ntitle: a\ndate: never\n---\n")
    server = Server(site, "dev")
    server.listen()
    time.sleep(0.5)
    page = server.get("/")
    check("dev: an error from the start", page[0] == 404 and "hasn't been built yet" in page[2] and "/_maratus/dev.js" in page[2] and "content/posts/hello.md:3: " in json.loads(server.get("/_maratus/now")[2])["problems"], page)
    at = time.monotonic()
    write(posts / "hello.md", hello)
    found = server.next("changed", at)
    page = server.get("/")
    check("dev: the site is served after the correction", found and "/" in found[0] and page[0] == 200 and 'data-changes="1"' in page[2] and json.loads(server.get("/_maratus/now")[2]) == {"changes": "1", "problems": ""}, found)
    server.stop()

    shutil.copytree(site, home / "beside", ignore=shutil.ignore_patterns("dist"))
    server = Server(home / "beside", "dev")
    server.listen()
    time.sleep(0.5)
    at = time.monotonic()
    status, said = run(home / "beside", "new", "--code")
    found = server.next("problems", at)
    check("dev: a program was added to the site", status == 0 and found and "there is a program for this site now" in str(found[0]) and server.get("/")[0] == 200, (said, found))
    server.stop()

    check("the last build", run(site, "build")[0] == 0)
    server = Server(site, "serve")
    check("serve: the finished files", server.get("/posts/hello/")[2] == (dist / "posts/hello/index.html").read_text())
    robots = (dist / "robots.txt").read_text()
    asked = {words: (status, headers.get("content-range"), body) for words in ("bytes=0-3", "bytes=5-", "bytes=-3", "bytes=2-999", "bytes=14-", "bytes=-0", "bytes=3-2", "bytes=0-1,3-4", "lines=1-2", "bytes=a-b", "bytes=-99")
             for status, headers, body in [server.get("/robots.txt", Range=words)]}
    whole = (200, None, robots)
    check("serve: parts of a file", asked == {
        "bytes=0-3": (206, "bytes 0-3/14", "User"), "bytes=5-": (206, "bytes 5-13/14", robots[5:]), "bytes=-3": (206, "bytes 11-13/14", robots[-3:]),
        "bytes=2-999": (206, "bytes 2-13/14", robots[2:]), "bytes=-99": (206, "bytes 0-13/14", robots),
        "bytes=14-": (416, "bytes */14", asked["bytes=14-"][2]), "bytes=-0": (416, "bytes */14", asked["bytes=-0"][2]),
        "bytes=3-2": whole, "bytes=0-1,3-4": whole, "lines=1-2": whole, "bytes=a-b": whole}, asked)
    check("serve: a file that was changed since", server.get("/robots.txt", **{"Range": "bytes=0-3", "If-Range": '"x"'})[0] == 200)
    version = server.get("/robots.txt")[1]["etag"]
    status, headers, body = server.get("/robots.txt", **{"If-None-Match": version})
    check("serve: a file in the cache of the browser", (status, body, headers.get("etag"), headers.get("cache-control")) == (304, "", version, "no-cache"), headers)
    write(dist / "robots.txt", robots + "more")
    status, headers, body = server.get("/robots.txt", **{"If-None-Match": version})
    check("serve: a newer one", status == 200 and body == robots + "more" and headers["etag"] != version, headers)
    write(dist / "robots.txt", robots)
    check("serve: a folder without the slash", server.get("/posts/hello")[1].get("location") == "/posts/hello/", server.get("/posts/hello"))
    check("serve: kinds of files", server.get("/theme.css")[1]["content-type"].startswith("text/css") and server.get("/posts/my%20picture.svg")[1]["content-type"].startswith("image/svg+xml"))
    check("serve: HEAD", server.get("/", "HEAD")[0] == 200 and server.get("/", "HEAD")[2] == "")
    check("serve: other methods", server.get("/", "POST")[0] == 405, server.get("/", "POST"))
    outside = ["/../site.toml", "/%2e%2e/site.toml", "/..%2fsite.toml", "/posts/../../site.toml", "//etc/passwd", "/%2fetc/passwd", "/.maratus", "/posts/hello/%00", "/\\..\\site.toml", "/%ff"]
    answers = {one: server.get(one)[0] for one in outside}
    check("serve: no files outside of the folder", all(status in (400, 404) for status in answers.values()), answers)
    write(dist / ".well-known/thing", "yes\n")
    check("serve: .well-known", server.get("/.well-known/thing")[2] == "yes\n")
    status, headers, _ = server.get("/posts/for%20you")
    check("serve: a redirect to a name with a space", status == 301 and headers["location"] == "/posts/for%20you/", headers)
    server.stop()
    server = Server(site, "serve", "--out", "with-drafts")
    check("serve: another folder", server.get("/posts/draft/")[0] == 200)
    check("a command that ends", server.stop() is not None)
    check("no project", "maratus new" in run(home, "build")[1])

    code, said = run(site)
    check("the commands", code == 0 and re.findall(r"^  maratus (\w+)", said, re.M) == ["new", "dev", "build", "serve", "check", "test"], said)
    helps = {name: run(site, name, "--help") for name in ("new", "dev", "build", "serve", "check", "test", "slides", "schema", "postgres", "docs")}
    check("help", all(code == 0 and said.startswith(f"maratus {name}") for name, (code, said) in helps.items()), helps)
    wrong = {
        ("build", "--nonsense"): "There's no option --nonsense here, only --out FOLDER, --drafts",
        ("dev", "--out", "x"): "There's no option --out here, only --port NUMBER, --everywhere, --no-drafts",
        ("build", "--drafts=3"): "--drafts is used without a value",
        ("build", "--out"): "A value is missing: --out FOLDER",
        ("dev", "--port", "--everywhere"): "A value is missing: --port NUMBER",
        ("dev", "--port", "x"): "--port has to be a number up to 65535",
        ("serve", "--port=65536"): "--port has to be a number up to 65535",
        ("new",): "A name is missing: ",
        ("test", "--fast"): "There's no option --fast here, only --release",
        ("nothing",): "There's no command called nothing",
    }
    found = {words: run(site, *words) for words in wrong}
    check("invalid arguments", all(found[words][0] == 64 and found[words][1].startswith(said) for words, said in wrong.items()), found)


LAYOUT = """<!doctype html>
<html lang="{{.language}}">
<title>{{if eq .here "/"}}{{.site}}{{else}}{{.title}} at {{.site}}{{end}}</title>
{{.head}}
{{range .menu}}<a href="{{.address}}"{{if eq .address $.here}} aria-current="page"{{end}}>{{.name}}</a>{{end}}
<main>{{.content}}</main>
<p>{{.author}}</p>
"""


def own_layout(site: Path) -> None:
    """A site with a layout in layout.html, without a program."""
    write(site / "layout.html", LAYOUT)
    code, said = run(site, "build")
    page = (site / "dist/posts/index.html").read_text()
    check("a layout: its pages", code == 0 and page.startswith('<!doctype html>\n<html lang="en-AU">\n<title>Posts at A &amp; B</title>'), said + page)
    check("a layout: the menu", '\n<a href="/posts/" aria-current="page">Posts</a>\n<main><h1>Posts</h1>' in page, page)
    check("a layout: the head", '<link rel="canonical" href="https://example.org/posts/">' in page and 'href="/feed.xml"' in page, page)
    check("a layout: the front page", "<title>A &amp; B</title>" in (site / "dist/index.html").read_text())
    mistakes = {
        "a misspelt name": ("{{.titel}}{{.content}}", "layout.html:1: there's no {{.titel}} here. There are site, title, "),
        "no content": ("<p>\n{{.title}}", "layout.html: there's no {{.content}}, the place for the text of a page\n"),
        "no end of a brace": ("\n{{.title}\n{{.content}}", "layout.html:2: there's no }} for this {{\n"),
        "no end of a part": ("{{if .title}}{{.content}}", "layout.html: there's no {{end}} for an {{if …}}, {{range …}} or {{with …}}\n"),
        "a function that doesn't exist": ("\n\n{{shout .title}}{{.content}}", 'layout.html:3: function "shout" not defined\n'),
        "a name in the wrong place": ("{{range .menu}}{{.title}}{{end}}{{.content}}", "layout.html: inside {{range .menu}}, there are only .name and .address"),
        "HTML without an end": ('{{.content}}<a href="', "layout.html: the HTML ends inside of a tag"),
        "a broken link": ('{{.content}}<a href="/gone/">Gone</a>', ": broken link: /gone/, and on "),
    }
    for name, (words, expected) in mistakes.items():
        write(site / "layout.html", words)
        code, said = run(site, "check")
        check("a layout: " + name, code == 1 and expected in said and said.count("\n") == 1, said)
    (site / "layout.html").unlink()


def slides(home: Path) -> None:
    run(home, "new", "lectures")
    site = home / "lectures"
    talks = site / "content/talks"
    picture = '<svg xmlns="http://www.w3.org/2000/svg"/>'
    write(site / "site.toml", 'title = "Lectures"\naddress = "https://example.org"\nlanguage = "en-AU"\n')
    write(site / "public/favicon.svg", picture)
    code, said = run(site, "build")
    dist = site / "dist"
    check("slides: no files for slides if there are none", code == 0 and not any(name.startswith("player/") for name in names(dist)), names(dist))
    write(talks / "bread.deck.mdx", """---
date: 2026-03-14
description: How it rises
tags: [first]
---

{/* _class: impact */}

![bg](it's%20bread.svg)

# Bread & *butter*

---

{/* @include _parts/end.mdx */}
""")
    write(talks / "it's bread.svg", picture)
    write(talks / "_parts/end.mdx", "## The end\n\n[Hello](../../posts/hello.md)\n\n![A loaf](loaf.svg)\n\n---\n\n## Once more\n")
    write(talks / "_parts/loaf.svg", picture)
    write(site / "content/posts/about.md", "[slides](../talks/bread.deck.mdx#/2)\n")
    code, said = run(site, "build")
    made = names(dist)
    page = (dist / "talks/bread/index.html").read_text() if code == 0 else said
    check("slides: a page", all(one in page for one in ('<html lang="en-AU">', "<title>Bread &amp; butter · Lectures</title>", '<meta name="description" content="How it rises">', '<link rel="canonical" href="https://example.org/talks/bread/">', 'href="/favicon.svg"', '<section class="impact">')) and page.count("<section") == 3, page)
    check("slides: pictures and links", "url(&#39;/talks/it%27s%20bread.svg&#39;)" in page and 'src="/talks/_parts/loaf.svg"' in page and 'href="/posts/hello/"' in page and {"talks/it's bread.svg", "talks/_parts/loaf.svg"} <= made, page)
    loaded = set(re.findall(r'(?:href|src)="/(player/[^"]+)"', page))
    look = next(name for name in loaded if name.endswith("/look.css"))
    fonts = {str(Path(look).parent / name) for name in re.findall(r'url\("\./([^"]+)"\)', (dist / look).read_text())}
    check("slides: the scripts and styles", len(loaded) == 13 and len(fonts) == 6 and loaded | fonts <= made, (loaded, fonts, made))
    check("slides: no page for an included file, and no sources", not any(name.endswith(".mdx") or "end" in name for name in made) and "talks/_parts/index.html" not in made, made)
    check("slides: in lists", all("/talks/bread/" in (dist / name).read_text() for name in ("index.html", "talks/index.html", "tags/first/index.html", "sitemap.xml")))
    check("slides: a link to one", 'href="/talks/bread/#/2"' in (dist / "posts/about/index.html").read_text())
    entry = next((one for one in xml.parse(dist / "feed.xml").getroot().findall(ATOM + "entry") if one.findtext(ATOM + "title") == "Bread & butter"), None)
    check("slides: only the description is in the feed", entry is not None and entry.findtext(ATOM + "summary") == "How it rises" and entry.find(ATOM + "content") is None)
    check("slides: only the default theme", "/deck.css" not in re.findall(r'href="([^"]+)"', page))
    write(site / "public/deck.css", ":root { --accent: teal; }\n")
    # In a separate folder, with a title and a tag that are only used there
    for name, words in (("plan.md", "Text.\n"), ("slides.deck.mdx", "# Slides\n")):
        write(site / "content/quiet" / name, f"---\ntitle: Unseen\ndate: 2026-12-01\ntags: [unseen]\nunlisted: true\n---\n\n{words}")
    write(site / "content/posts/about.md", "[slides](../talks/bread.deck.mdx#/2) and [a plan](../quiet/plan.md)\n")
    code, said = run(site, "build")
    quiet = {"quiet/plan/index.html", "quiet/index.html"}
    check("unlisted: the pages exist, and are excluded from search engines", code == 0 and all('<meta name="robots" content="noindex">' in (dist / name).read_text() for name in quiet), said)
    others = {name: (dist / name).read_text() for name in names(dist) - quiet - {"posts/about/index.html"} if name.endswith((".html", ".xml"))}
    check("unlisted: they aren't in the menu, lists, tags, feeds or the sitemap", len(others) > 8 and not any("nseen" in name + text or "/quiet/" in text for name, text in others.items()), sorted(others))
    check("unlisted: the other pages aren't excluded", [name for name, text in others.items() if "noindex" in text] == ["404.html"])
    styles = re.findall(r'rel="stylesheet" href="([^"]+)"', (dist / "talks/bread/index.html").read_text())
    check("slides: the style sheet of the site is last", len(styles) == 3 and styles[1].endswith("/look.css") and styles[2] == "/deck.css", styles)
    mistakes = {
        "the same address twice": ("bread.md", "Text.\n", r"content/talks/bread\.md: the address /talks/bread/ is the same as that of content/talks/bread\.deck\.mdx"),
        "a mistake on a slide": ("bad.deck.mdx", "# A\n\n---\n\n{/* _klass: b */}\n", r"content/talks/bad\.deck\.mdx:5: there's no directive _klass"),
        "a missing part": ("bad.deck.mdx", "# A\n\n{/* @include _parts/nope.mdx */}\n", r"content/talks/bad\.deck\.mdx:3: there's no file content/talks/_parts/nope\.mdx"),
        "a missing background": ("bad.deck.mdx", "![bg](nope.avif)\n", r"content/talks/bad\.deck\.mdx:1: there's no file content/talks/nope\.avif"),
        "an unknown field": ("bad.deck.mdx", "---\ntheme: a\n---\n", r"content/talks/bad\.deck\.mdx:2: there's no field \"theme\""),
    }
    for name, (file, words, pattern) in mistakes.items():
        write(talks / file, words)
        code, said = run(site, "check")
        check("slides: mistake: " + name, code == 1 and re.search(pattern, said), said)
        (talks / file).unlink()

    (site / "content/index.md").unlink()
    code, said = run(site, "build")
    start = (dist / "index.html").read_text() if code == 0 else said
    check("slides: without an index.md, all pages are listed on the front page", all(one in start for one in ("<h1>Lectures</h1>", 'href="/talks/bread/"', 'href="/posts/about/"')) and start.count("<title>Lectures</title>") == 1, start)

    server = Server(site, "dev")
    server.listen()
    time.sleep(0.3)
    at = time.monotonic()
    write(talks / "_parts/end.mdx", "## The real end\n")
    found = server.next("changed", at)
    check("slides: dev: a change in a part", found and "/talks/bread/" in found[0] and "The real end" in server.get("/talks/bread/")[2], found)
    server.stop()


CRASH = """import maratus/memory (word-at)
import maratus/terminal (say)

main: [IO] Int
main = do
  say "before"
  nowhere <- word-at 0 0
  if nowhere == 0 then 0 else 1
"""


MORE = """import category/applicative (pure)

import maratus/decode (Decoder, number, required, text)
import maratus/html
import syntax maratus/html as html
import maratus/markdown/components (usual)
import maratus/markdown/tree (Use)
import maratus/problem (Checked)
import maratus/theme (shown-number)
import maratus/words (split)

data More
  | Walk F64
  | Talk String
  | Neither

more: (name: String) -> Decoder More
more name = case split "/" name of
  "walks" : _ -> map Walk (required "length" number)
  "talks" : _ -> map Talk (required "place" text)
  _ -> pure Neither

shows: Use -> Html -> Checked Html
shows use content = if use.name == "Loud" then Ok html!{<strong>{content}</strong>} else usual use content

said: More -> Html
said one = case one of
  Walk length -> html!{<b>{shown-number 1 length} km</b>}
  Talk place -> html!{<b>{place}</b>}
  Neither -> html!{}
"""


def edit(file: Path, *changes: tuple[str, str]) -> None:
    text = file.read_text()
    for old, new in changes:
        assert text.count(old) == 1, (file, old, text.count(old))
        text = text.replace(old, new)
    write(file, text)


CLUB = """main: [IO] Int
main = program (site make)

make: Setting -> [IO] Checked (List Output)
make setting = do
  made <-? pages content setting
  Ok (append [Copy "/same.txt" "public/same.txt", Copy "/other.txt" "site.toml"] made)

content: Setting -> [IO] Checked (Articles More)
content setting = do
  found <-? articles-with more shows setting "content"
  let
    extra = Article { ..article "/extra/" "Extra" html!{<p>No file makes this.</p>}, more = Neither }
    later = Article { ..extra, address = "/later/", title = "Later", is-draft = True }
  Ok ({ ..found, all = extra : later : found.all })
"""


def club(home: Path) -> None:
    """A site with the HTML in the program, additional fields in the frontmatter, and an additional page."""
    run(home, "new", "club", "--html")
    site = home / "club"
    write(site / "src/more.cinch", MORE)
    main = (site / "src/main.cinch").read_text()
    write(site / "src/main.cinch", main[: main.index("main: [IO] Int\n")] + CLUB)
    edit(
        site / "src/main.cinch",
        ("import maratus/articles (Articles, articles)\n", "import maratus/articles (Article, Articles, article, articles-with)\nimport maratus/html\nimport syntax maratus/html as html\n"),
        ("import maratus/site (Setting,", "import maratus/site (Copy, Output, Setting,"),
        ("import pages (pages)", "import more (More, Neither, more, shows)\nimport pages (pages)"),
    )
    pages = site / "src/pages.cinch"
    write(pages, pages.read_text().replace("Article a", "Article More").replace("Articles a", "Articles More"))
    edit(
        pages,
        ("placeholders)\n", "placeholders)\nimport more (More, said)\n"),
        ("  {details one}\n", "  {details one}{said one.more}\n"),
        ("{one.title}</a>{draft one.is-draft}", "{one.title}</a>{draft one.is-draft} {said one.more}"),
    )
    write(site / "site.toml", 'title = "Club"\naddress = "https://example.org"\n')
    write(site / "public/same.txt", "same")
    walks = {
        "ridge": "date: 2026-12-01\nlength: 12\ntags: [hills]",
        "2026/creek": "date: 2026-12-03\nlength: 9.25",
        "coast": "date: 2026-12-02\nlength: 6.5\ntitle: Coast & cliffs",
        "draft": "date: 2026-12-04\nlength: 1\ndraft: true",
        "secret": "date: 2026-12-05\nlength: 2\nunlisted: true",
    }
    for name, lines in walks.items():
        write(site / f"content/walks/{name}.md", f"---\n{lines}\n---\n\nWords. ![A hill](/same.txt)\n")
    write(site / "content/walks/index.md", "---\nlength: 0\nunlisted: true\n---\n\n# All walks\n\nThey start at nine.\n")
    write(site / "content/talks/moss.mdx", '---\nplace: Hall\ndescription: Green\n---\n\n<Loud>\nHello [ridge](../walks/ridge.md)\n</Loud>\n')
    status, said = run(site, "build")
    check("types: a build", status == 0, said)
    page = lambda name: (site / "dist" / name / "index.html").read_text()  # noqa: E731
    found = page("walks")
    places = [found.find(one) for one in ("start at nine", ">Creek</a>", "<b>9.3 km</b>", ">Coast &amp; cliffs</a>", "<b>6.5 km</b>", ">Ridge</a>", "<b>12 km</b>")]
    check("types: the additional fields are in the list below the text of the folder", -1 not in places and places == sorted(places), found)
    found = page("walks/coast")
    check("types: and on the pages", 0 < found.find("<b>6.5 km</b>") < found.find("Words."), found)
    check("types: another kind", "<b>Hall</b>" in page("talks") and "<p>Green</p>" in page("talks"), page("talks"))
    check("types: a component of the site", '<strong><p>Hello <a href="/walks/ridge/">ridge</a></p>' in page("talks/moss"), page("talks/moss"))
    check("types: tags and feeds", "/walks/ridge/" in page("tags/hills") and "https://example.org/walks/ridge/" in (site / "dist/feed.xml").read_text())
    places = (site / "dist/sitemap.xml").read_text()
    check("types: another page, in the menu and the sitemap", re.search(r"<h1>Extra</h1>.*<p>No file", page("extra"), re.S) and '<li><a href="/extra/" aria-current="page">Extra</a></li>' in page("extra") and "https://example.org/extra/" in places and "secret" not in places, page("extra"))
    status, said = run(site, "build", "--drafts", "--out", "with-drafts")
    check("types: a draft without a file", not (site / "dist/later").exists() and (site / "with-drafts/later/index.html").exists(), said)
    check("types: a draft is marked in the list", '<a href="/walks/draft/">Draft</a> <span class="draft">draft</span> <b>1 km<' in (site / "with-drafts/walks/index.html").read_text(), said)
    mistakes = {
        "a wrong value": ("content/walks/steep.md", "---\nlength: far\n---\n", 'content/walks/steep.md:2: "length" should be a number'),
        "two pages for an address": ("content/extra.md", "Hello\n", "there are two pages with the address /extra/"),
        "two files for an address": ("public/other.txt", "Hello\n", "the address /other.txt is used twice: for site.toml and for public/other.txt"),
    }
    for name, (file, words, expected) in mistakes.items():
        write(site / file, words)
        status, said = run(site, "check")
        check("types: " + name, status == 1 and expected in said and said.count("\n") == 1, said)
        (site / file).unlink()


def everything(site: Path) -> None:
    """All features of a site without a program."""
    write(site / "site.toml", 'title = "A & B"\ndescription = "All of it"\naddress = "https://example.org/"\nauthor = "Some One"\nlanguage = "en-AU"\nzone = "+11:00"\n')
    files = {
        "notes/index.md": "---\nmenu: false\n---\n\n# Notes\n\n[A note](deep/er/one.md)\n",
        "notes/deep/er/one.md": "---\ndate: 2026-12-02\nupdated: 2026-12-05\ntags: [Für dich, two]\ndescription: One & only\n---\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## Part\n\n![A dot](dot.svg)\n",
        "notes/deep/er/dot.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
        "für dich.md": ":::tip\nHello\n:::\n",
        "quiet.md": "---\nunlisted: true\ntags: [none]\n---\n\nQuiet.\n",
        "later.md": "---\ndraft: true\n---\n\nLater.\n",
        "talk.deck.mdx": "---\ndate: 2026-12-03\n---\n\n# A talk\n\n---\n\nWords.\n",
    }
    for name, text in files.items():
        write(site / "content" / name, text)
    write(site / "public/favicon.svg", files["notes/deep/er/dot.svg"])
    write(site / "public/site.css", ":root { --accent: teal; }\n")
    write(site / "public/deck.css", ":root { --accent: teal; }\n")


# Markup with all elements of the syntax, and an error at the end. It's expanded into a single line
# by the compiler, so the position of the error is only correct if everything before it is parsed in
# the same way by `maratus/markup`.
WRONG = """
everything: Html
everything = html!{
  <!doctype html>
  <!-- some "words" - and more --><p class="a" title='b "c" \\ &amp; ü' hidden data-x={1 + 2} lang="en" {[html-attr "a" "b"]}>ü 🏰 &amp; "d" \\ @ $ # &#123; &nope</p>
  <br><input name="a" disabled><hr/><img src="b.png"/> <b>c</b>{" "}<i>d</i>
  @if {1 < 2} { <b>1</b>} @else {<b>2</b>} @if {1 < 2} {3}
  @for (one, _) in {[("}", 1), ("\\"", 2)]} { <i id={one}>{one}</i>
    @for two in {map (\\part -> html!{<b>{part}</b>}) ["a"]} {{two}, } }
  {map (\\one -> html!{<b class={one}>{one}</b> -- text
    }) ["}", "\\"", "a"]}
  {if '}' == '\\'' {- } -} then "j" -- }
    else "k"} <b>{nothing-there}</b>
}
"""


def lunch(project: Path) -> None:
    server = Server(project, "serve")
    page = server.get("/")[2]
    check("a live application: the page", '<div id="live"' in page and ">Salad</button>" in page and "_maratus/dev.js" not in page, page)
    style = project / "public/app.css"
    check("a live application: the files", server.get("/app.css")[2] == style.read_text() and server.get("/nothing.css")[0] == 404 and server.get("/../package.toml")[0] in (400, 404))
    server.stop()
    server = Server(project, "dev")
    server.listen()
    time.sleep(0.5)
    check("a live application: no messages at the start", not [one for one in server.news if one[0] == "changed"], server.news)
    at = time.monotonic()
    write(style, style.read_text() + "li { color: teal; }\n")
    found = server.next("changed", at)
    check("a live application: a change to the style sheet", found and found[0] == ["/app.css"] and found[1] < 1 and "teal" in server.get("/app.css")[2], found)

    def shows(words: str) -> bool:
        # There is no response while one program is being replaced by the next.
        try:
            return words in server.get("/")[2]
        except OSError:
            return False

    # The same program is built by two commands at the same time. Either of them can finish first.
    poll = project / "src/poll.cinch"
    main = project / "src/main.cinch"
    before = poll.read_text()
    assert "What's for lunch?" in before
    write(poll, before.replace("What's for lunch?", "What's for dinner?"))
    status, said = run(project, "check")
    until = time.monotonic() + 60
    while not shows("dinner") and time.monotonic() < until:
        time.sleep(0.2)
    check("a live application: check while dev is running", status == 0 and shows("dinner") and not (project / "build/data.db").exists(), (said, server.said))
    # Another program is running now, so read the output of that one.
    server.listen()
    at = time.monotonic()
    write(main, main.read_text().replace("main = do\n", "main = do\n  report [\"nobody can vote\"]\n").replace("(asked, start)", "(asked, report, start)"))
    found = server.next("problems", at, 60)
    status, said = run(project, "check")
    check("a live application: an error that is found by the program", found and found[0] == "nobody can vote" and shows("dinner") and status == 1 and "nobody can vote" in said, (found, status, said))
    server.stop()


def code(home: Path) -> None:
    run(home, "new", "same")
    everything(home / "same")
    status, said = run(home / "same", "build", "--drafts", "--out", "before")
    check("a site before a program is added", status == 0, said)
    write(home / "same/layout.html", LAYOUT)
    status, said = run(home / "same", "build", "--drafts", "--out", "own-before")
    check("the same with a layout of its own", status == 0, said)
    status, said = run(home / "same", "new", "--code")
    check("adding a program", status == 0 and "the same as before" in said, said)
    status, said = run(home / "same", "new", "--code")
    check("an existing program isn't replaced", status == 1 and said == "package.toml already exists\n", said)
    shutil.copytree(home / "same", home / "same-html")
    status, said = run(home / "same-html", "new", "--html")
    check("adding the HTML to a program", status == 0 and "replace `import maratus/site/pages` with `import pages`" in said and "The layout is still in layout.html" in said, said)
    edit(home / "same-html/src/main.cinch", ("import maratus/site/pages", "import pages"))
    status, said = run(home / "same-html", "new", "--html")
    check("a copy of the HTML isn't replaced", status == 1 and said == "src/layout.cinch already exists\n", said)
    run(home, "new", "shelf", "--html")
    site = home / "shelf"
    status, said = run(site, "check", CINCH_HOME="", PATH="/usr/bin:/bin")
    check("no compiler", status == 1 and "there's no Cinch compiler. Set CINCH_HOME" in said, said)
    source = (site / "src/pages.cinch").read_text()
    around = (site / "src/layout.cinch").read_text()
    edit(
        site / "src/main.cinch",
        ("import maratus/site (Setting,", "import maratus/sitemap (sitemap-index)\nimport maratus/site (Copy, File, Output, Setting,"),
        ("main = program (site (pages content))\n", """main = program (site make)

make: Setting -> [IO] Checked (List Output)
make setting = do
  made <-? pages content setting
  Ok (append [Copy "/notes.txt" "elsewhere/notes.txt", File "/sitemap-index.xml" (sitemap-index "https://example.org" ["/a&b.xml"])] made)
"""),
    )
    manifest = site / "package.toml"
    write(manifest, manifest.read_text() + 'watches = ["elsewhere"]\n')
    write(site / "elsewhere/notes.txt", "one")
    mistakes = {
        name: (source.replace(old, new), words, source.split(old)[0].count("\n") + 1)
        for name, old, new, words in (
            ("a mistake in a template", "{day time}{changed}", "{dya time}{changed}", "dya"),
            ("a field that isn't there", "{one.description}</p>", "{one.descriptoin}</p>", "descriptoin"),
            ("a missing module", "import maratus/theme (", "import maratus/themes (", "no module called maratus/themes"),
        )
    }
    assert all(text != source for text, _, _ in mistakes.values())
    mistakes["a mistake in the syntax"] = (source + "\nx = (1 +\n", "", source.count("\n") + 3)
    # Compiling is slow, so all independent builds are run in parallel, but not more than JOBS
    # programs, including the one that is built here.
    jobs = int(os.environ.get("JOBS") or min(32, os.cpu_count() or 1))
    with ThreadPoolExecutor(max(1, jobs - 1)) as pool:
        shutil.copytree(site, home / "tested")
        tested = pool.submit(run, home / "tested", "test")
        shutil.copytree(site, home / "crashed")
        write(home / "crashed/tests/crash.cinch", CRASH)
        crashed = pool.submit(run, home / "crashed", "test", "crash")
        changed = pool.submit(club, home)
        same = {name: pool.submit(run, home / name, "build", "--drafts", "--out", "own") for name in ("same", "same-html")}
        run(home, "new", "lunch", "--live")
        # Packages that are part of the compiler can be added, including Cinch's own web package.
        manifest = home / "lunch/package.toml"
        ours = '"benswift/maratus" = "0.1.0"\n'
        write(manifest, manifest.read_text().replace(ours, ours + '"cinch/web" = "0.1.0"\n'))
        shutil.copytree(home / "lunch", home / "lunch-tested")
        live = pool.submit(run, home / "lunch", "build")
        live_tested = pool.submit(run, home / "lunch-tested", "test")
        wrong = {}
        for name, (text, _, _) in mistakes.items():
            copy = home / name.replace(" ", "-")
            shutil.copytree(site, copy)
            write(copy / "src/pages.cinch", text)
            wrong[name] = pool.submit(run, copy, "build")
        copy = home / "wrong-markup"
        shutil.copytree(site, copy, ignore=shutil.ignore_patterns("build"))
        text = (site / "src/pages.cinch").read_text() + WRONG
        write(copy / "src/pages.cinch", text)
        place = text.rindex("nothing-there")
        place = f"src/pages.cinch:{text.count(chr(10), 0, place) + 1}:{place - text.rindex(chr(10), 0, place)}: unknown name nothing-there"
        wrong_markup = pool.submit(run, copy, "check")
        status, said = run(site, "build")
        check("a build", status == 0 and {"index.html", "posts/hello/index.html"} <= names(site / "dist"), said)
        places = [one.text for one in xml.parse(site / "dist/sitemap-index.xml").getroot().iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
        check("a file of its own, with a list of sitemaps", places == ["https://example.org/a&b.xml"], places)
        start = time.monotonic()
        status, said = run(site, "build")
        check("a build with no changes", " 0 changed" in said and time.monotonic() - start < 2, said)
        secret = site / "content/posts/secret.md"
        write(secret, "---\ntitle: Secret\ndate: 2026-12-27\ndraft: true\n---\n\nNot yet.\n")
        status, said = run(site, "build")
        check("a draft stays out", status == 0 and not any("secret" in name for name in names(site / "dist")) and "Secret" not in (site / "dist/index.html").read_text(), said)
        status, said = run(site, "build", "--drafts")
        check("a draft with --drafts", status == 0 and "posts/secret/index.html" in names(site / "dist"), said)
        write(secret, "---\ntitle: Secret\ndate: 2026-12-27\ndrafft: true\n---\n")
        status, said = run(site, "build")
        check("a misspelt field", status == 1 and 'content/posts/secret.md:4: there\'s no field "drafft" here' in said, said)
        secret.unlink()
        write(site / "content/posts/lost.md", "---\ntitle: Lost\ndate: 2026-12-27\n---\n\n[Nowhere](nowhere/)\n")
        status, said = run(site, "build")
        check("a link that leads nowhere", status == 1 and "content/posts/lost.md:6: there's no file content/posts/nowhere for this link: nowhere/" in said, said)
        for name in ("lost", "lost-too"):
            write(site / f"content/posts/{name}.md", "---\ntitle: Lost\ndate: 2026-12-27\n---\n\n[Gone](/gone/)\n")
        status, said = run(site, "build")
        check("the same broken link on two pages", status == 1 and all(f"content/posts/{name}.md:6: broken link: /gone/" in said for name in ("lost", "lost-too")), said)
        for name in ("lost", "lost-too"):
            (site / f"content/posts/{name}.md").unlink()
        status, said = tested.result()
        check("its tests", status == 0 and "2 passed" in said, said)
        files = lambda folder: {name: (folder / name).read_bytes() for name in names(folder)}  # noqa: E731
        for name, one in same.items():
            with_own = one.result()
            (home / name / "layout.html").unlink()
            for how, (status, said), before, after in (("its own layout", with_own, "own-before", "own"), ("the default layout", run(home / name, "build", "--drafts"), "before", "dist")):
                before, after = files(home / "same" / before), files(home / name / after)
                different = [name for name in before.keys() | after.keys() if before.get(name) != after.get(name)]
                check(f"the program makes the same site as the command, with {how} ({name})", status == 0 and len(after) > 20 and not different, (said, different))
        changed.result()
        status, said = crashed.result()
        check("a test that crashes", status == 139 and "before\n" in said and said.endswith("The program crashed\n"), said)
        status, said = live_tested.result()
        check("a live application: its tests", status == 0 and "2 passed" in said, said)
        status, said = live.result()
        check("a live application: a build", status == 0, said)
        for name, (_, words, line) in mistakes.items():
            status, said = wrong[name].result()
            found = re.search(r"^src/pages\.cinch:(\d+)", said, re.M)
            check(name, status == 1 and found and int(found[1]) == line and words in said, said)
        status, said = wrong_markup.result()
        check("the position of an error in markup", status == 1 and place in said, (place, said))

    # The program of this project has never been compiled successfully.
    at = time.monotonic()
    server = Server(home / "a-missing-module", "dev")
    server.listen()
    page = server.get("/")
    found = server.next("problems", at, 60)
    check("dev: before there's a program", page[0] == 404 and "Not yet" in page[2] and found and "src/pages.cinch:" in str(found[0]), (page, found))
    server.stop()
    write(site / "src/pages.cinch", mistakes["a mistake in the syntax"][0])
    server = Server(site, "serve")
    check("serve: the finished site, regardless of errors in the program", server.get("/posts/hello/")[0] == 200 and "compiling" not in "".join(server.said), server.said)
    server.stop()
    write(site / "src/pages.cinch", source)

    beside = ThreadPoolExecutor(1)
    application = beside.submit(lunch, home / "lunch")
    server = Server(site, "dev")
    server.listen()
    time.sleep(0.3)
    # The command itself is built again in the meantime. After that, the file of the running command
    # doesn't exist any more, but the framework still has to be found. The copy is made by a
    # separate process. Otherwise, the file could still be open for writing in a child process that
    # is started here at the same time, and then it can't be executed on Linux.
    again = Path(COMMAND + ".again")
    subprocess.run(["cp", "-p", COMMAND, again], check=True)
    again.replace(COMMAND)
    file = site / "src/layout.cinch"
    at = time.monotonic()
    write(site / "elsewhere/notes.txt", "two")
    found = server.next("changed", at)
    check("dev: a change outside the usual folders", found and found[0] == ["/notes.txt"] and server.get("/notes.txt")[2] == "two", found)
    last = server.get("/")[2]
    at = time.monotonic()
    write(file, around.replace("<main ", "<main nope={gone} "))
    found = server.next("problems", at, 60)
    check("dev: an error in the program is displayed on the page", found and "src/layout.cinch:" in str(found[0]), found)
    check("dev: the last valid program is still running", server.get("/")[2] == last)
    said = len(server.said)
    write(file, around.replace("<main ", '<main class="old" '))
    time.sleep(3)
    at = time.monotonic()
    write(site / "content/posts/hello.md", "---\ntitle: Meanwhile\ndate: 2026-12-27\n---\n\nHello\n")
    found = server.next("changed", at)
    check("dev: a text can change while the program is compiled", found and set(found[0]) == {"/", "/posts/", "/posts/hello/", "/tags/", "/tags/first/"} and "Meanwhile" in server.get("/")[2], found)
    time.sleep(1)
    at = time.monotonic()
    write(file, around.replace("<main ", '<main class="new" '))
    found = server.next("changed", at, 90)
    check(f"dev: the new program is running ({found[1] if found else 99:.0f} s), and pages receive the changes", found and set(found[0]) == {"/", "/404.html", "/posts/", "/posts/hello/"} and 'class="new"' in server.get("/")[2], found)
    more = [line.split(" in ")[0].strip() for line in server.said[said:] if line.startswith("compil")]
    check("dev: a second change doesn't wait for the first", more[:3] == ["compiling", "compiling", "compiled"], more)
    server.stop()
    application.result()
    time.sleep(0.5)
    left = subprocess.run(["pgrep", "-f", str(home)], capture_output=True, text=True).stdout
    check("nothing keeps running", not left, left)


with tempfile.TemporaryDirectory(prefix="maratus-site-") as place:
    kind = sys.argv[2] if len(sys.argv) > 2 else "plain"
    for test in (code,) if kind == "code" else (plain, slides):
        test(Path(place))
print(f"{failures} FAILED" if failures else "all passed")
sys.exit(1 if failures else 0)
