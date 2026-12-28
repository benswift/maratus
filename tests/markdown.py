#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Run the examples of cmark-gfm's own test files through our reader and our HTML.

    tests/markdown.py PROGRAM

PROGRAM is tests/programs/markdown.cinch, built. An example that differs on purpose has its
reason in EXPECTED."""

from __future__ import annotations

import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from pathlib import Path

SUITES = Path(__file__).parent.parent / "vendor/cmark-gfm/test"
FENCE = "`" * 32

STRONG = "CommonMark nests strong text in strong text. cmark-gfm's HTML leaves the inner one out"
LINKS = "the plain specification has no bare links, and ours are always on"
EXPECTED = {
    ("spec.txt", number): reason
    for reason, numbers in {STRONG: [398, 426, 434, 435, 436, 473, 474, 475, 477], LINKS: [610, 614, 616, 619, 620]}.items()
    for number in numbers
} | {
    ("spec.txt", 652): "a filter for tags. HTML from others goes through `untrusted` instead",
    ("extensions.txt", 20): "it has no expected output",
    ("extensions.txt", 22): "a filter for tags",
}


def examples(path: Path) -> list[tuple[int, str, str, str]]:
    """The number, the extensions, the source and the HTML of each example."""
    pattern = re.compile(rf"^{FENCE} example(.*)\n([\s\S]*?)^\.\n([\s\S]*?)^{FENCE}$", re.MULTILINE)
    text = path.read_text()
    return [
        (n, m[1].strip(), m[2].replace("→", "\t"), m[3].replace("→", "\t"))
        for n, m in enumerate(pattern.finditer(text), 1)
    ]


def plain(html: str) -> str:
    """The same HTML, whichever way its tags, quotes and notes are written."""
    html = re.sub(r"\s*/>", ">", html)
    html = html.replace("&quot;", '"').replace("&#34;", '"').replace("&#39;", "'").replace("&#x27;", "'")
    html = re.sub(r'<sup class="footnote-ref"><a href="#fn-([^"]*)" id="fnref-([^"]*)" data-footnote-ref>', r'<sup><a href="#fn-\1" id="fnref-\2">', html)
    html = html.replace(' class="note-mark"', "")
    html = re.sub(r'<section class="footnotes"[^>]*>', "<section>", html)
    html = re.sub(r'\s*<a href="#(fnref-[^"]*)"[^>]*>↩(?:<sup[^>]*>\d+</sup>)?</a>', r"[back \1]", html)
    html = re.sub(r"<input ([^>]*)>", lambda m: f"<input {' '.join(sorted(m[1].split()))}>", html)
    html = re.sub(r"\n+", "\n", html)
    html = re.sub(r"\n?(\[back [^]]*\])\n?", r"\1", html)
    return re.sub(r">\n<", "><", html).strip()


def main() -> int:
    program = sys.argv[1]
    failed = 0
    for suite, smart in [("spec.txt", False), ("extensions.txt", False), ("smart_punct.txt", True), ("regression.txt", False)]:
        cases = examples(SUITES / suite)

        def run(case: tuple[int, str, str, str]) -> bool | None:
            number, extensions, source, expected = case
            if (suite, number) in EXPECTED:
                return None
            got = subprocess.run([program, "smart" if smart else "plain"], input=source.encode(), capture_output=True, timeout=20)
            shown = got.stdout.decode()
            if got.returncode == 0 and plain(shown) == plain(expected):
                return True
            print(f"--- {suite} {number} ({extensions})\n{source}\n--- expected\n{expected}\n--- got\n{shown}")
            return False

        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(run, cases))
        print(f"{suite}: {results.count(True)} passed, {results.count(False)} failed, {results.count(None)} differ on purpose")
        failed += results.count(False)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
