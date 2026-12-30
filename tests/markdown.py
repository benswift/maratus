#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Convert the examples in the test files of cmark-gfm and our own ones to HTML. Then write them as
Markdown again, which has to result in the same HTML.

    tests/markdown.py PROGRAM

PROGRAM is the compiled tests/programs/markdown.cinch. The reasons for examples that are different
on purpose are in EXPECTED."""

from __future__ import annotations

import random
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

SUITES = Path(__file__).parent.parent / "vendor/cmark-gfm/test"
FENCE = "`" * 32

STRONG = "CommonMark nests strong text in strong text. cmark-gfm's HTML leaves the inner one out"
LINKS = "bare links aren't part of the original specification"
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
    """The HTML in a normal form for tags, quotes and footnotes."""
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


# Our own syntax: options, a source, and the HTML or the error message. With `usual`, the directives
# of all sites are available, and with `components`, the name, the line and the attributes of each
# component are printed.
OWN = [
    ("usual", ":::tip\nSome *text*\n:::\nafter", '<aside class="callout tip" role="note"><p class="callout-title">Tip</p>\n      <p>Some <em>text</em></p>\n</aside><p>after</p>\n'),
    ("usual", "before\n:::info[A `label`]\n- a\n\n```\n:: x\n```\n:::", '<p>before</p>\n<aside class="callout info" role="note"><p class="callout-title">A <code>label</code></p>\n      <ul>\n<li>a</li>\n</ul>\n<pre><code>:: x\n</code></pre>\n</aside>'),
    ("usual", "::::details[More]\n:::note\ninner\n:::\n::::", '<details><summary>More</summary>\n      <aside class="callout note" role="note"><p class="callout-title">Note</p>\n      <p>inner</p>\n</aside></details>'),
    ("usual", "- :::tip\n  a\n  :::\n- b", '<ul>\n<li>\n<aside class="callout tip" role="note"><p class="callout-title">Tip</p>\n      <p>a</p>\n</aside></li>\n<li>b</li>\n</ul>\n'),
    ("usual", "At 11:59pm it's 3::2, :::tip no", "<p>At 11:59pm it's 3::2, :::tip no</p>\n"),
    ("usual", ":::tip\nx", "page.md:1: this :::tip isn't closed. Add a line with ::: after it"),
    ("usual", "a\n\n:::tpi\nx\n:::", "page.md:3: there's no directive :::tpi. There are details, note, info, tip, warning, danger"),
    ("components", ':::figure[Cap]{#one .wide width=40 src="a b.png" zoom}\n:::', "<x-component data-name=\"figure\" data-line=\"1\" data-given=\"{id: &#39;one&#39;, class: &#39;wide&#39;, width: 40, src: &#39;a b.png&#39;, zoom: true}\"></x-component>"),
    ("components", '<Picture\n  file="a.webp"\n  alt="A &amp; B"\n/>\n\nText <Badge n={-1} on={true} /> *<Em>x</Em>*', "<x-component data-name=\"Picture\" data-line=\"1\" data-given=\"{file: &#39;a.webp&#39;, alt: &#39;A &amp; B&#39;}\"></x-component><p>Text <x-component data-name=\"Badge\" data-line=\"6\" data-given=\"{n: -1, on: true}\"></x-component> <em><x-component data-name=\"Em\" data-line=\"6\" data-given=\"{}\">x</x-component></em></p>\n"),
    ("components", '<Shots of={[ { file: "a", n: 1 }, "b" ]}>\n\n## In it\n\n<Shots/>\n\n</Shots>', "<x-component data-name=\"Shots\" data-line=\"1\" data-given=\"{of: [{file: &#39;a&#39;, n: 1}, &#39;b&#39;]}\"><h2>In it</h2>\n<x-component data-name=\"Shots\" data-line=\"5\" data-given=\"{}\"></x-component></x-component>"),
    ("components", "<Tip>\nShort *text*\n</Tip>", '<x-component data-name="Tip" data-line="1" data-given="{}"><p>Short <em>text</em></p>\n</x-component>'),
    ("components", "<Tip>\nOne\n\nTwo\n</Tip>\n\nThree", '<x-component data-name="Tip" data-line="1" data-given="{}"><p>One</p>\n<p>Two</p>\n</x-component><p>Three</p>\n'),
    ("components", "| a |\n|---|\n| <B/> |", '<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><x-component data-name="B" data-line="3" data-given="{}"></x-component></td>\n</tr>\n</tbody>\n</table>\n'),
    ("components", '`<A b="c">` \\<B>\n\n```jsx\n<A\n  b={() => 1}>{/* c */}\n```\n\n    import a from "b";', "<p><code>&lt;A b=\"c\"&gt;</code> &lt;B&gt;</p>\n<pre><code class=\"language-jsx\">&lt;A\n  b={() =&gt; 1}&gt;{/* c */}\n</code></pre>\n<pre><code>import a from \"b\";\n</code></pre>\n"),
    ("components", 'import A from "a";\nimport { b,\n  c } from \'b\'\n\nimport duties are "high"\n\n{/* a\ncomment */}\n\na{" "}\nb', '<p>import duties are "high"</p>\n<p>a \nb</p>\n'),
    ("components", "a\n\n<A>\n\nb", "page.md:3: <A> isn't closed. Add </A>, or a / before the >"),
    ("components", "<A>\n\nb\n\n</B>\n\n</A>\n\n</A>", "page.md:5: there's no <B> for this </B>\npage.md:9: there's no <A> for this </A>"),
    ("components", "<A\n b={x: [}\n/> <C", "page.md:1: the value of b has to be plain data. did not find expected node content\npage.md:3: <C isn't a valid tag. Write it as <C name=\"value\" />, or with \\< if it isn't a tag"),
    ("components", "- a {/* b */}c\n{/* d */}\n- {/* e */}\n\n{/* f */}", "<ul>\n<li>a c\n</li>\n<li></li>\n</ul>\n"),
    ("comments", "{/* a: b */}\n\n{/* c\nd */} {/*e*/}\n\nf {/* g */} *{/* h */}i*\n\n- {/* j */}\n\n<A>\n{/* k */}\n</A>", "<p>1: a: b</p>\n<p>3: c\nd</p>\n<p>4: e</p>\n<p>f (g) <em>(h)i</em></p>\n<ul>\n<li>8: j</li>\n</ul>\n<p>11: k</p>\n"),
    ("used", "<A>\n\n- *<B/>*\n\n| a |\n|---|\n| [<C/>](d) |\n\n</A>\n\n> # :::e[<F/>]\n>\n> :::g[<H/>]\n> <I/>[^1]\n> :::\n\n[^1]: <J/>", "A:1 B:3 C:7 F:11 g:13 H:13 I:14 J:17"),
    ("smart", "`a`'s *b*'s **c**'s [d](/d)'s and 'e `f`' it's", '<p><code>a</code>’s <em>b</em>’s <strong>c</strong>’s <a href="/d">d</a>’s and ‘e <code>f</code>’ it’s</p>\n'),
    ("smart", "(LCA '20) '19/20, the '80s, it's '100 years' and '7'", '<p>(LCA ’20) ’19/20, the ’80s, it’s ‘100 years’ and ‘7’</p>\n'),
    ("commonmark", "a[^1] ~b~ www.x.org\n\n[^1]: c d\n\n| a |\n|---|\n\n:::tip\ne\n:::", "<p>a[^1] ~b~ www.x.org</p>\n<p>[^1]: c d</p>\n<p>| a |\n|---|</p>\n<p>:::tip\ne\n:::</p>\n"),
    ("code", '```cinch title="src/a <b>.cinch"\n1\n```\n\n```title="c.txt"\n<d>\n```', '<figure class="code"><figcaption>src/<wbr>a &lt;b&gt;.cinch</figcaption><pre tabindex="0"><code class="language-cinch"><span class="hl-number">1</span>\n</code></pre></figure>\n<figure class="code"><figcaption>c.txt</figcaption><pre tabindex="0"><code>&lt;d&gt;\n</code></pre></figure>\n'),
    ("untrusted", '<script>alert(1)</script>\n\n<b onclick="x">b</b><!-- c -->\n\n<!-- d -->', '<p>&lt;script&gt;alert(1)&lt;/script&gt;\n</p>\n<p>&lt;b onclick="x"&gt;b&lt;/b&gt;</p>\n'),
    ("untrusted", "[a](javascript:alert(1)) [b](JAVA&#x73;cript:x) [c](java&#9;script:x) ![d](data:text/html,x) <vbscript:x>", '<p>a b c d vbscript:x</p>\n'),
    ("untrusted", "[a](https://x.org/?b:c) [d](../e.md) [f](#g:h) <i@x.org>", '<p><a href="https://x.org/?b:c">a</a> <a href="../e.md">d</a> <a href="#g:h">f</a> <a href="mailto:i@x.org">i@x.org</a></p>\n'),
]


# Text that is unchanged when it's written as Markdown again.
SAME = """\
# A _title_ with `code`

2 * 3 * 4 and snake_case, but **kwargs. AT&T, a < b, x[1] (2, [y]!

_Really_ **strong**, un*believ*able, ~~wrong~~ and ``a`b``.
A line\\
break, [a link](/to "with a \\"title\\"") and <https://example.org/?a=1&b=2>.

![A _cat_](cat.webp)

- one
- two
  - three
    goes on
  - four
- [x] done
- [ ] open

* another list

  ```js
  let a = 1;

  ```

* > with a quote
  >
  > in it

9. nine[^why]

10. ten

    more

1) one

| Name   | How many | Mid |
| :----- | -------: | :-: |
| a \\| b |        1 | `c` |
| 日本   |      200 | 🍞  |

---

````md
```
````

<div class="wide">
as it is
</div>

[^why]: Because.
"""

# Markdown, and how it's written again.
WRITTEN = [
    ("a\nb\n===\n\nc `d`\n---\n### e #\n", "# a b\n\n## c `d`\n\n### e\n"),
    ("* a\n\n+ b\n\n1. c\n\n\n1) d\n", "- a\n\n* b\n\n1. c\n\n1) d\n"),
    ("    code\n\n~~~ a`b\n```\n~~~\n", "```\ncode\n```\n\n~~~a`b\n```\n~~~\n"),
    ("***\n\n* a\n  ***\n\n***\n", "___\n\n- a\n  ___\n\n---\n"),
    ("[a][b] ![c][b] <d@e.org>\n\n[b]: /f 'g'\n", '[a](/f "g") ![c](/f "g") <d@e.org>\n'),
    ("a  \nb\n*c* __d__ *e*f ***g***", "a\\\nb\n_c_ **d** *e*f _**g**_\n"),
    ("\\# a\n\\- b\n1\\. c\n\n2\\) d\n2) e", "\\# a\n\\- b\n1\\. c\n\n2\\) d\n2) e\n"),
    ("\\*a\\* \\_b\\_ \\~c\\~ \\`d\\` \\*e", "\\*a\\* \\_b\\_ \\~c\\~ \\`d\\` *e\n"),
    ("\\[a](b) !\\[c](d) \\<e> &amp;lt; https\\://f.org www\\.g.org \\\\*", "[a\\](b) ![c\\](d) \\<e> \\&lt; https\\://f.org www\\.g.org \\\\*\n"),
    ("a\n\\===\n\nb | c\n\\--- | ---", "a\n\\===\n\nb | c\n\\--- | ---\n"),
    ("[a](<b c> 'd') [e](f\\(g) [h]()", "[a](<b c> \"d\") [e](<f(g>) [h]()\n"),
    ("| a |\n|---|\n| b\\|c |\n", "| a    |\n| ---- |\n| b\\|c |\n"),
    ("[^b] [^a]\n\n[^a]: c\n\n    d\n[^b]: e", "[^b] [^a]\n\n[^b]: e\n\n[^a]:\n    c\n\n    d\n"),
    (":::tip[a *b*]\nc\n:::\n\nd <!-- e -->", "a _b_\n\nc\n\nd <!-- e -->\n"),
    ("", ""),
]


def converted(program: str, options: str, sources: list[str]) -> list[str]:
    """The HTML of each source, with a single process for all of them."""
    got = subprocess.run([program, "many", *options.split()], input="\0".join(sources).encode(), capture_output=True, timeout=60)
    if got.returncode:
        raise SystemExit(f"{program} {options} ended with {got.returncode}: {got.stderr.decode()}")
    return got.stdout.decode().split("\0")


def different(what: str, source: str, expected: str, got: str) -> bool:
    if plain(got) == plain(expected):
        return False
    print(f"--- {what}\n{source}\n--- expected\n{expected}\n--- got\n{got}")
    return True


def visible(html: str) -> str:
    """The HTML without spaces, line breaks and empty paragraphs that aren't visible."""
    html = plain(re.sub(r"\s+", " ", html))
    ends = "p|h[1-6]|li|td|th"
    html = re.sub(rf" ?(</?(?:{ends}|ul|ol|blockquote|table|thead|tbody|tr|pre|hr|section|br)\b[^>]*>) ?", r"\1", html)
    html = re.sub(rf"(<(?:{ends})\b[^>]*>)(?:\s|<br>)*", r"\1", html)
    return re.sub(rf"(?:\s|<br>)*(</(?:{ends})>)", r"\1", html).replace("<p></p>", "").strip()


def without_looseness(html: str) -> str:
    """The same without the distinction between tight and loose lists."""
    return re.sub(r"</?p>", "", re.sub(r"</p>\s*<p>", "¶", visible(html)))


# The parts of random texts. Letters and spaces are more frequent than all others.
PARTS = [
    ["a", "b", "foo", "1", "12", "x y"],
    [" ", " ", " ", "\n", "\n", "\n\n", "\n> ", "\n- ", "\n  ", "\n    ", "\n1. ", "\n# ", "  \n", ""],
    [" ", "\n", ""],
    ["*", "**", "_", "__", "~", "~~", "`", "``", "```", "[", "]", "(", ")", "[^n]", "!", "<", ">", "&", "&amp;", "\\", "\\*", "#", "-", "+",
     "1.", "2)", ":", "|", "=", "---", "| - |", "[a](b)", "![c](d)", "http://e.f", "www.g.h", "i@j.k", "“", "é", "\t", "::", "{", '"', "[ ]"],
]


def random_texts(count: int) -> list[str]:
    chance = random.Random(1)
    texts = ["".join(chance.choice(chance.choice(PARTS)) for _ in range(chance.randint(3, 14))) for _ in range(count)]
    return [text + "\n\n[^n]: note\n" for text in texts]


def written_again(program: str, what: str, options: str, sources: list[str], seen: Callable[[str], str]) -> int:
    """The number of sources with a different HTML after they're parsed, written and parsed again."""
    written = converted(program, f"{options} source", sources)
    pairs = zip(converted(program, options, sources), converted(program, options, written), strict=True)
    wrong = [(source, text, *map(seen, pair)) for source, text, pair in zip(sources, written, pairs, strict=True) if len({*map(seen, pair)}) > 1]
    for source, text, before, after in wrong[:3]:
        print(f"--- {what}, written again\n{source}\n--- written\n{text}\n--- before\n{before}\n--- after\n{after}")
    print(f"{what}, written again: {len(sources) - len(wrong)} passed, {len(wrong)} failed")
    return len(wrong)


def main() -> int:
    program = sys.argv[1]
    failed = 0
    for suite, options in [("spec.txt", "commonmark"), ("spec.txt", "plain"), ("extensions.txt", "plain"), ("smart_punct.txt", "smart"), ("regression.txt", "plain")]:
        # The specification also contains GitHub's extensions, each in a section with the name of
        # the extension.
        cases = [case for case in examples(SUITES / suite) if options != "commonmark" or not case[1]]
        expected = {number for (one, number), reason in EXPECTED.items() if one == suite and not (options == "commonmark" and reason == LINKS)}
        same = [case for case in cases if case[0] not in expected]
        results = converted(program, options, [source for _, _, source, _ in same])
        wrong = sum(different(f"{suite} {number} ({extensions})", source, expected, got) for (number, extensions, source, expected), got in zip(same, results, strict=True))
        print(f"{suite} ({options}): {len(same) - wrong} passed, {wrong} failed, {len(cases) - len(same)} are different on purpose")
        failed += wrong
    wrong = 0
    for options in sorted({options for options, _, _ in OWN}):
        cases = [(source, expected) for one, source, expected in OWN if one == options]
        results = converted(program, options, [source for source, _ in cases])
        wrong += sum(different(options, source, expected, got) for (source, expected), got in zip(cases, results, strict=True))
    print(f"our own syntax: {len(OWN) - wrong} passed, {wrong} failed")
    failed += wrong
    for options in ["plain", "commonmark"]:
        for suite in ["spec.txt", "extensions.txt", "regression.txt", "smart_punct.txt"]:
            failed += written_again(program, f"{suite} ({options})", options, [source for _, _, source, _ in examples(SUITES / suite)], visible)
    failed += written_again(program, "random texts", "plain", random_texts(20000), without_looseness)
    cases = [(SAME, SAME), *WRITTEN]
    wrong = 0
    for (source, expected), got in zip(cases, converted(program, "plain source", [source for source, _ in cases]), strict=True):
        if got != expected:
            wrong += 1
            print(f"--- as Markdown\n{source}\n--- expected\n{expected}\n--- got\n{got}")
    print(f"as Markdown: {len(cases) - wrong} passed, {wrong} failed")
    return 1 if failed + wrong else 0


if __name__ == "__main__":
    sys.exit(main())
