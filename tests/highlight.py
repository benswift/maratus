#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Check the syntax highlighter.

    tests/highlight.py PROGRAM [CONTENT]

PROGRAM is tests/programs/highlight.cinch, built. CONTENT is a folder of Markdown files whose
fenced code blocks are highlighted too. It's skipped if it isn't there."""

from __future__ import annotations

import random
import re
import resource
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from pathlib import Path

# The checkout that has `upstream` filled is this one, or one that it's inside.
PLACES = [folder / "upstream/benswift.me-baseline/src/content" for folder in Path(__file__).resolve().parents]
CONTENT = next((place for place in PLACES if place.is_dir()), PLACES[1])
UNKNOWN = 2
JOBS = 4

KINDS = "comment string number keyword constant type function property tag meta inserted deleted".split()
SPAN = re.compile(rf'<span class="hl-({"|".join(KINDS)})">([^<>"\']*)</span>')

ALIASES = (
    "js jsx mjs ts tsx jsonc ex exs heex md mdx bash zsh shell console tex JS Rust"
).split()

# The spans that each piece of code has to have, as "kind text", in order.
CASES: dict[str, list[tuple[str, list[str]]]] = {
    "cinch": [
        ("-- note\nf: Int -> Int", ["comment -- note", "function f", "type Int", "type Int"]),
        ("{- a {- b -} c -} x", ["comment {- a {- b -} c -}"]),
        ('case x of Some y -> "a\\"b"', ["keyword case", "keyword of", "type Some", 'string "a\\"b"']),
        ("let c = 'a' in x-1 == 42", ["keyword let", "string 'a'", "keyword in", "number 42"]),
        ("#[diverges]\nx' = True", ["meta #[diverges]", "constant True"]),
    ],
    "xtlang": [
        (
            "(bind-func foo:[i64,i64]* ; hi\n  (lambda (x:i64) (printf \"%d\" x)))",
            ["keyword bind-func", "function foo", "type [i64,i64]*", "comment ; hi", "keyword lambda",
             "type i64", "function printf", 'string "%d"'],
        ),
        ("(define (f a) #| n #| m |# |# #t)", ["keyword define", "function f", "comment #| n #| m |# |#", "constant #t"]),
        ("(let ((x 1.5) (y -2)) (ipc:eval 'z #\\())", ["keyword let", "number 1.5", "number -2", "function ipc:eval", "string #\\("]),
        ("(println '(a b))", ["function println"]),
    ],
    "python": [
        ('@dec\ndef f(a): # no\n  return f"x{a}" + None', [
            "meta @dec", "keyword def", "function f", "comment # no", "keyword return", 'string f"x{a}"', "constant None"]),
        ('"""a\n"b" """\nclass Foo: pass', ['string """a\n"b" """', "keyword class", "type Foo", "keyword pass"]),
        ("x = MAX + 0x1F + 1e-3 + str(y)", ["number 0x1F", "number 1e-3", "type str"]),
    ],
    "javascript": [
        ("const re = /a'b\\//g; // c", ["keyword const", "string /a'b\\//g", "comment // c"]),
        ("a / b / `t\n${x}` ", ["string `t\n${x}`"]),
        ("function go() { return new Foo(true, 'it') }", [
            "keyword function", "function go", "keyword return", "keyword new", "type Foo", "constant true", "string 'it'"]),
        ("<p>Don't {/* c */}</p>", ["comment /* c */"]),
    ],
    "rust": [
        ("fn f<'a>(x: &'a str) -> u8 { b'\\'' }", ["keyword fn", "function f", "type str", "type u8", "string '\\''"]),
        ('r#"a "b" c"# struct S; vec!(1..2)', ['string r#"a "b" c"#', "keyword struct", "type S", "number 1", "number 2"]),
        ("/* a /* b */ */ #[cfg(test)] '\"'", ["comment /* a /* b */ */", "meta #[cfg(test)]", "string '\"'"]),
    ],
    "html": [
        ("<!DOCTYPE html>\n<!-- c --><a href='u' hidden data-x=1>it's 1 < 2</a><br/>", [
            "meta <!DOCTYPE html>", "comment <!-- c -->", "tag a", "property href", "string 'u'", "property hidden",
            "property data-x", "string 1", "tag a", "tag br"]),
        ("<script>let s = '</p>'</SCRIPT><style>p { top: 0 }</style>", [
            "tag script", "keyword let", "string '</p>'", "tag SCRIPT", "tag style", "property top", "number 0", "tag style"]),
    ],
    "css": [
        ("a:hover, #id { color: #fff; margin-top: -2.5em }", ["property color", "number #fff", "property margin-top", "number -2.5em"]),
        ("@media (x) { a:hover { width: 50% !important } } /* c */", [
            "keyword @media", "property width", "number 50%", "keyword important", "comment /* c */"]),
    ],
    "sh": [
        ("#!/bin/sh\nif [ $# -gt 1 ]; then echo done 'a\nb' # c\nfi", [
            "meta #!/bin/sh", "keyword if", "number 1", "keyword then", "string 'a\nb'", "comment # c", "keyword fi"]),
        ("cat <<EOF\ndon't\nEOF\nfor x in a; do :; done", [
            "string don't\n", "keyword for", "keyword in", "keyword do", "keyword done"]),
        ("echo $((1 << n)) file-1.txt\n# it's", ["number 1", "comment # it's"]),
    ],
    "console": [("$ ls -a 'x' \\\n  # c\nit's\n$ true", ["string 'x'", "comment # c", "constant true"])],
    "yaml": [
        ("a: 1 # c\n- b: 'x: y'\n  c: it's # d\nd: true\ne: 2024-01-01", [
            "property a", "number 1", "comment # c", "property b", "string 'x: y'", "property c", "comment # d",
            "property d", "constant true", "property e"]),
        ("k: |\n  a: \"\n\n  b\nl: &x [1, \"two\"]", ["property k", "string a: \"\n\n  b", "property l", "meta &x", 'string "two"']),
        ("url: http://x/#a", ["property url"]),
    ],
    "json": [
        ('{"a": [1, -2.5e+3, true, null, "b\\""]} // c', [
            'property "a"', "number 1", "number 2.5e+3", "constant true", "constant null", 'string "b\\""', "comment // c"]),
    ],
    "sql": [
        ("SELECT count(*) FROM \"it's\" WHERE a = 'o''k' -- c", [
            "keyword SELECT", "function count", "keyword FROM", "keyword WHERE", "string 'o'", "string 'k'", "comment -- c"]),
    ],
    "diff": [
        ("diff --git a b\n--- a\n+++ b\n@@ -1 +1 @@\n--- gone\n+new\n same", [
            "meta diff --git a b", "meta --- a", "meta +++ b", "meta @@ -1 +1 @@", "deleted --- gone", "inserted +new"]),
    ],
    "toml": [("[a.b]\nk-1 = \"v\" # c\nx.y = true", ['property k-1', 'string "v"', "comment # c", "property x", "property y", "constant true"])],
    "ini": [("# c\n[s]\nname = Ben's\nn=2", ["comment # c", "property name", "property n", "number 2"])],
    "markdown": [
        ("---\nt: 1\n---\n# Head\n`a` [b](c) <!-- d -->\n```js\nlet\n```\n", [
            "meta ---", "property t", "number 1", "meta ---", "keyword # Head", "string `a`", "string c", "comment <!-- d -->",
            "meta ```js", "meta ```"]),
    ],
    "c": [("#include <a.h> // x\nint main(void) { return '\\0'; }", [
        "meta #include <a.h> ", "comment // x", "type int", "function main", "type void", "keyword return", "string '\\0'"])],
}

# Text that is awkward in some language. Each is run through every language.
HOSTILE = [
    "", '"', "'", "`", "\\", '"abc', "'abc", "/*", "{-", "#|", "<!--", "<a b='", "<", "<script>", "---\n", "```\n", "<<EOF\n",
    "r#\"", "#[", "@", ":[", "#\\", "?", "$ ", "a:", "- ", "{a:", "=begin", "--[[", "''", '"""', "@@ x",
    "é λ 日本 🎉 'é' \"ü\" x: ü # ö\n<é ü=ö>", "a\r\nb # c\r\n\"d\r\ne\"\r\n$ f\r\n", "nul\0byte", "'\\é", "\\é", "&amp; &#39; <>",
]

FRAGMENTS = [
    "a", "B", "1", "0x", ".", " ", " ", "\n", "\r\n", "\t", '"', "'", "`", "\\", "/", "*", "#", ";", "-", "+", "=", "<", ">", "!", "?",
    "(", ")", "[", "]", "{", "}", ":", "|", "@", "$", "%", "&", ",", "~", "é", "🎉", "def ", "fn ", "let ", "script", "style",
    "```", "---", "<<", "EOF", "<!--", "-->", "/*", "*/", '"""', "r#", "i64",
]

# Each is repeated to fill the size, on one line unless it has a newline.
STRESS = {
    "cinch": ['x "a\\"b" {- -} ', "{-", "'"],
    "c": ['"\\', "/*", "#define a \\\n"],
    "rust": ["'", 'r#"', "#[", "#[\n"],
    "javascript": ["(/[", "/", "a.b(1,'x');", "`"],
    "python": ['"""a""" ', '"\\"'],
    "ruby": ["<<A\n", "=~/"],
    "xtlang": ["(", "a:", "a:[", "(let ((x:i64 1)) "],
    "css": ["{a:", ";a:b", "{a:#{"],
    "json": ['{"a":1,', '"'],
    "html": ["<a b='c'>", "<", "<a ", "<script></script>", "<!--", "{"],
    "markdown": ["`", "`` ` ", "](", "<!--a-->", "```\n"],
    "yaml": ["- ", "a: ", "&a ", "[", "k: |\n"],
    "ini": ["a", "a=1\n"],
    "sh": ["<<A ", "<<-a\n", "'"],
    "console": ["$ a \\\n", "$ \n"],
    "diff": ["+a\n", "-"],
    "sql": ["'", "select "],
    "toml": ["a.", "k = 1\n"],
}


def run(program: str, *args: str, code: str = "", timeout: float = 60) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run([program, *args], input=code.encode(), capture_output=True, timeout=timeout)


def spans(shown: str) -> list[str]:
    return [f"{m[1]} {unescape(m[2])}" for m in SPAN.finditer(shown)]


def fault(program: str, language: str, code: str) -> str | None:
    """Why the output for this code isn't the code with spans around parts of it."""
    got = run(program, language, code=code)
    if got.returncode != 0:
        return f"status {got.returncode}: {got.stderr.decode(errors='replace')[:300]}"
    shown = got.stdout.decode()
    text = SPAN.sub(lambda m: m[2], shown)
    if re.search(r"[<>\"']", text):
        return "markup that isn't a span, or text that isn't escaped"
    if unescape(text) != code:
        return "the text changed"
    return None


def main() -> int:
    program = sys.argv[1]
    content = Path(sys.argv[2]) if len(sys.argv) > 2 else CONTENT
    failed: list[str] = []
    pool = ThreadPoolExecutor(JOBS)

    cases = [(language, code, expected) for language, rows in CASES.items() for code, expected in rows]

    def check_case(case: tuple[str, str, list[str]]) -> None:
        language, code, expected = case
        if problem := fault(program, language, code):
            failed.append(f"{language} {code!r}: {problem}")
        elif (got := spans(run(program, language, code=code).stdout.decode())) != expected:
            failed.append(f"{language} {code!r}\n  expected {expected}\n  got      {got}")

    list(pool.map(check_case, cases))
    print(f"cases: {len(cases)} in {len(CASES)} languages")

    languages = run(program).stdout.decode().split("\n")
    names = languages + ALIASES
    for name in ["nonsense", "", "text"]:
        if run(program, name, code="x").returncode != UNKNOWN:
            failed.append(f"{name!r} should be unknown")

    seeded = random.Random(1)
    mixed = ["".join(seeded.choices(FRAGMENTS, k=seeded.randint(1, 120))) for _ in range(30)]
    texts = [(name, code) for name in names for code in HOSTILE + mixed]
    texts += [(language, code) for language in languages for _, code, _ in cases]

    def check_text(pair: tuple[str, str]) -> None:
        if problem := fault(program, *pair):
            failed.append(f"{pair[0]} {pair[1]!r}: {problem}")

    list(pool.map(check_text, texts))
    print(f"round trips: {len(texts)} over {len(languages)} languages and {len(ALIASES)} aliases")

    def spent() -> float:
        # The clock would also count what else this machine does.
        used = resource.getrusage(resource.RUSAGE_CHILDREN)
        return used.ru_utime + used.ru_stime

    def timed(language: str, unit: str, size: int) -> float:
        code = unit * (size // len(unit.encode()))
        start = spent()
        try:
            if problem := fault(program, language, code):
                failed.append(f"{language} {unit!r} * {size}: {problem}")
        except subprocess.TimeoutExpired:
            failed.append(f"{language} {unit!r} * {size}: more than 60 s")
        return spent() - start

    slowest = (0.0, "", "")
    for language, units in STRESS.items():
        for unit in units:
            small, large = timed(language, unit, 250_000), timed(language, unit, 1_000_000)
            slowest = max(slowest, (large, language, unit))
            # Four times the size. A quadratic time would be sixteen times as long.
            if large > 8 * max(small, 0.05):
                failed.append(f"{language} {unit!r}: {small:.2f} s for 250 kB, {large:.2f} s for 1 MB")
    print(f"1 MB of awkward text: slowest {slowest[0]:.2f} s ({slowest[1]}, {slowest[2]!r})")
    for language, unit in [("rust", "let x = f(1, \"a\"); // c "), ("json", '{"a":1,"b":"c"},'), ("html", "<p class=a>é &amp; </p>")]:
        print(f"1 MB on one line of {language}: {timed(language, unit, 1_000_000):.2f} s")
    source = Path(__file__).resolve().parents[1] / "src/cinchweb/highlight.cinch"
    print(f"1 MB of ordinary Cinch (this module, repeated): {timed('cinch', source.read_text(), 1_000_000):.2f} s")

    if content.is_dir():
        fence = re.compile(r"^([ \t]*)(`{3,}|~{3,})[ \t]*([\w+-]*)[^\n]*\n(.*?)^[ \t]*\2[`~]*[ \t]*$", re.MULTILINE | re.DOTALL)
        blocks = [
            (m[3], re.sub(rf"^{m[1]}", "", m[4], flags=re.MULTILINE))
            for path in sorted(content.rglob("*.md*"))
            for m in fence.finditer(path.read_bytes().decode())
        ]
        unknown: Counter[str] = Counter()
        kinds: Counter[str] = Counter()

        def check_block(block: tuple[str, str]) -> None:
            language, code = block
            if not language:
                return
            got = run(program, language, code=code)
            if got.returncode == UNKNOWN:
                unknown[language] += 1
                return
            if problem := fault(program, language, code):
                failed.append(f"corpus {language} {code[:200]!r}: {problem}")
            kinds.update(m[1] for m in SPAN.finditer(got.stdout.decode()))

        list(pool.map(check_block, blocks))
        tagged = sum(1 for language, _ in blocks if language)
        print(f"corpus: {len(blocks)} blocks, {tagged} with a language, {tagged - unknown.total()} highlighted")
        print(f"  spans: {', '.join(f'{kind} {count}' for kind, count in kinds.most_common())}")
        print(f"  unknown languages: {', '.join(f'{name} {count}' for name, count in unknown.most_common()) or 'none'}")
    else:
        print(f"corpus: skipped, {content} isn't there")

    for problem in failed[:40]:
        print(f"FAIL {problem}")
    print(f"{len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
