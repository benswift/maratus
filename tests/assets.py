#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Test file names that depend on the content of the file, and names from the manifest of Vite.

    tests/assets.py PROGRAM

PROGRAM is the compiled tests/programs/assets.cinch."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

PROGRAM = str(Path(sys.argv[1]).resolve())
failed = 0


def check(name: str, passed: object, detail: object = "") -> None:
    global failed
    failed += not passed
    print("ok  " if passed else "FAIL", name, "" if passed else detail)


def run(home: Path, *words: str) -> list[str]:
    return subprocess.run([PROGRAM, *words], cwd=home, capture_output=True, text=True, timeout=20, check=True).stdout.rstrip("\n").split("\n")


def write(file: Path, content: str | bytes) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(content.encode() if isinstance(content, str) else content)


def digits(content: str | bytes) -> str:
    return hashlib.sha256(content.encode() if isinstance(content, str) else content).hexdigest()[:8]


def folders(home: Path) -> None:
    font = bytes(range(256))
    base = "@font-face { src: url(fonts/a%20b.woff2?#iefix) format('x'), url( \"fonts/a b.woff2\" ) }"
    main = "@import 'base.css';\n/* url(gone.svg) */\na { content: 'url(gone.svg)'; background: url(data:image/svg+xml,x), url(/x.svg), url(#y), url('img/é.svg#part') }"
    write(home / "assets/css/fonts/a b.woff2", font)
    write(home / "assets/css/base.css", base)
    write(home / "assets/css/main.css", main)
    write(home / "assets/css/img/é.svg", "<svg/>")
    write(home / "assets/app.min.js", "let x = 1;")
    write(home / "assets/LICENSE", "words")
    new_base = base.replace("fonts/a%20b.woff2", f"/a/css/fonts/a%20b.{digits(font)}.woff2").replace('"fonts/a b.woff2"', f'"/a/css/fonts/a%20b.{digits(font)}.woff2"')
    new_main = main.replace("'base.css'", f"'/a/css/base.{digits(new_base)}.css'").replace("img/é.svg", f"/a/css/img/%C3%A9.{digits('<svg/>')}.svg")
    lines = run(home, "assets", "hashed", "css/main.css", "css/fonts/a b.woff2", "app.min.js", "LICENSE", "nope.css")
    text = "\n".join(lines)
    check("a font", f"/a/css/fonts/a%20b.{digits(font)}.woff2 < assets/css/fonts/a b.woff2" in lines, text)
    check("a style with a font", f"/a/css/base.{digits(new_base)}.css = {new_base}" in lines, text)
    check("a style with another one", f"/a/css/main.{digits(new_main)}.css = {new_main}" in text, text)
    check("the addresses for links", lines[-5:] == [
        f"css/main.css -> /a/css/main.{digits(new_main)}.css", f"css/fonts/a b.woff2 -> /a/css/fonts/a%20b.{digits(font)}.woff2",
        f"app.min.js -> /a/app.{digits('let x = 1;')}.min.js", f"LICENSE -> /a/LICENSE.{digits('words')}", "there's no nope.css among the assets"], text)
    lines = run(home, "assets", "plain", "css/main.css")
    check("the original names during development", "/a/css/main.css < assets/css/main.css" in lines and lines[-1] == "css/main.css -> /a/css/main.css", lines)
    write(home / "assets/css/main.css", "a {}\nb { background: url(gone.svg) }")
    check("a missing file", run(home, "assets", "hashed") == ["assets/css/main.css:2: there's no file assets/css/gone.svg"], run(home, "assets", "hashed"))
    write(home / "assets/css/main.css", "@import 'base.css';")
    write(home / "assets/css/base.css", "@import 'main.css';")
    check("a circle", all("there's a cycle in the imports of these styles" in line for line in run(home, "assets", "hashed")))
    write(home / "scripts/a.js", 'import { b } from "./b.js";')
    check("a script that depends on another one", "Build the script with Vite" in run(home, "scripts", "hashed")[0])
    check("a folder that doesn't exist", run(home, "nothing", "hashed") == [""])


def manifest(home: Path) -> None:
    for name in ("main-1.js", "a-2.js", "b-3.js", "main-4.css", "b-5.css", "x-6.js"):
        write(home / "built" / name, name)
    chunks = {
        "src/main.ts": {"file": "main-1.js", "src": "src/main.ts", "isEntry": True, "imports": ["_a.js"], "dynamicImports": ["x.ts"], "css": ["main-4.css"]},
        "_a.js": {"file": "a-2.js", "imports": ["_b.js", "src/main.ts"]}, "_b.js": {"file": "b-3.js", "css": ["b-5.css"]}, "x.ts": {"file": "x-6.js", "isDynamicEntry": True},
        "site.css": {"file": "site-7.css", "isEntry": True}, "old/site.css": {"file": "site-8.css", "isEntry": True},
        "../fonts/a b.woff2": {"file": "a b-9.woff2"}, "../fonts/c/d.css": {"file": "d-10.css"}, "../more/c/d.css": {"file": "d-11.css"},
    }
    write(home / "built/manifest.json", json.dumps(chunks, indent=2))
    text = "\n".join(run(home, "built", "script", "src/main.ts"))
    check("the dependencies of a script", re.findall(r"<[^/].*?>", text) == [
        '<link rel="stylesheet" href="/client/b-5.css">', '<link rel="stylesheet" href="/client/main-4.css">',
        '<link rel="modulepreload" href="/client/a-2.js">', '<link rel="modulepreload" href="/client/b-3.js">',
        '<script type="module" src="/client/main-1.js">'], text)
    check("all its files", text.count(" < built/") == 6 and "manifest" not in text, text)
    check("a script that doesn't exist", run(home, "built", "script", "y.ts")[-1] == "there's no y.ts in the Vite manifest")
    styles = {name: run(home, "built", "style", name)[-1] for name in ("site.css", "fonts/a b.woff2", "c/d.css", "b.woff2")}
    check("a stylesheet, by the end of the name if it's unique", styles == {
        "site.css": '<link rel="stylesheet" href="/client/site-7.css">', "fonts/a b.woff2": '<link rel="stylesheet" href="/client/a%20b-9.woff2">',
        "c/d.css": "there are several files that end with c/d.css in the Vite manifest", "b.woff2": "there's no b.woff2 in the Vite manifest"}, styles)
    (home / "built/.vite").mkdir()
    (home / "built/manifest.json").rename(home / "built/.vite/manifest.json")
    check("the default path of a manifest", run(home, "built", "script", "src/main.ts")[-1] == text.split("\n")[-1])
    check("no manifest", "there's no manifest.json here" in run(home, "scripts", "script", "x")[0])


with tempfile.TemporaryDirectory() as folder:
    folders(Path(folder))
    manifest(Path(folder))
print(f"{failed} FAILED" if failed else "all passed")
sys.exit(1 if failed else 0)
