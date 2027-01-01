#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Convert Markdown back to Markdown with `maratus/markdown/source`, which has to result in the same HTML.

    tests/writing.py PROGRAM

PROGRAM is the compiled tests/programs/markdown.cinch. Most examples are from the test files of
cmark-gfm."""

from __future__ import annotations

import random
import re
import sys
from collections.abc import Callable

from markdown import SUITES, converted, examples, plain

# Text that is unchanged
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

# Markdown, and the result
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
    # The end of a line within text
    ("a&#10;# b&#13;# c *d&#13;&#10;e* [f](<g&#10;h&#13;i> 'j&#13;k')", 'a&#10;# b&#13;# c _d&#13;&#10;e_ [f](<g&#10;h&#13;i> "j&#13;k")\n'),
    # HTML with several lines
    ('a <b title="\n    # c\n">d</b>\n\ne <!--\n\tf -->\n===', 'a <b title="\n    # c\n    ">d</b>\n\n# e <!-- f -->\n'),
    # What could be parsed as the definition of a link
    ("\\[`a`]: /b\n\n- \\[c\nd]: /e\n\n\\[f] g: h", "\\[`a`]: /b\n\n- \\[c\n  d]: /e\n\n[f] g: h\n"),
    # An empty item below text
    ("- a\n  - &#10;", "- a\n\n  -\n"),
    # A table with long rows isn't aligned
    (f"| a | b |\n|--:|---|\n| {'c' * 98} | d |\n", f"|   a | b   |\n| --: | --- |\n| {'c' * 98} | d   |\n"),
    (":::tip[a *b*]\nc\n:::\n\nd <!-- e -->", "a _b_\n\nc\n\nd <!-- e -->\n"),
    ("", ""),
]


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
     "1.", "2)", ":", "|", "=", "---", "| - |", "[a](b)", "![c](d)", "http://e.f", "www.g.h", "i@j.k", "“", "é", "\t", "::", "{", '"', "[ ]",
     "&#10;", "&#13;"],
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
