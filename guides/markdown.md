# Markdown features

The supported syntax is [CommonMark](https://commonmark.org/) with GitHub's
extensions: tables, footnotes, task lists, strikethrough and autolinks. Files
are parsed with GitHub's own parser,
[cmark-gfm](https://github.com/github/cmark-gfm). This guide is about the
additions to that syntax.

````markdown title="site/content/index.md"
---
title: Everything
---

"Quotes" become curly, and -- as well as --- dashes. A link can lead to
[a heading](#code-with-a-title).

:::tip[Worms]
They don't like onions.
:::

:::details[What do they like?]
Coffee grounds.
:::

## Code with a title

```python title="worms.py"
def feed(worms):
    return worms * 2
```

| Food | How much |
| :--- | ---: |
| Leaves | 2 kg |

- [x] build the box[^1]
- [ ] fill it

[^1]: Any old wood will do.

Press <kbd>Ctrl</kbd> to stop.
````

```sh
cd site
maratus build
```

## Typography and heading IDs

Straight quotes are replaced with curly quotes, `--` and `---` with dashes, and
`...` with an ellipsis. Code is unchanged.

An ID is generated for every heading in the same way as on GitHub: a link to
`## Code with a title` is `#code-with-a-title`. For a second heading with the
same text, the suffix `-1` is added. To set the ID yourself, write it at the end
of the heading, as in `## What's new in 2026 {#new}`.

## Callouts

A callout starts with a line of `:::` and a name, and ends with a line of `:::`.
The names are `note`, `info`, `tip`, `warning` and `danger`. To replace the
default title, write your own in brackets after the name. `:::details[…]` is a
collapsed section that readers can expand. An unknown name is a build error.

## Code blocks

Code is highlighted according to the language after the opening fence, and
`title="…"` is displayed as a title above the block. The supported languages,
such as `python`, `sql` and `sh`, are listed in
[maratus/highlight](../src/maratus/highlight.cinch). Code is highlighted during
the build, so no script is required on the page.

## HTML

HTML in a Markdown file is copied to the page unchanged, because the authors of
a site are trusted. In Markdown's own syntax, the address of a link is left out
if it's a script, such as `javascript:…`.

Pass Markdown from other people through `untrusted` before you render it. HTML
is then escaped, and links and images are reduced to their text unless the
address is relative or starts with `http:`, `https:` or `mailto:`. The Markdown
fields of [resources](resources.md) are rendered like this:

```cinch
  found <- markdown/read markdown/usual text
  case found of
    Ok document -> markdown-html/document (untrusted document)
```

## Components

A file with the extension `.mdx` can contain components, which are tags that
start with a capital letter such as `<YouTube id="dQw4w9WgXcQ" />`, and comments
in `{/* … */}`. `import` lines are ignored and JavaScript isn't evaluated, so an
attribute value in braces has to be a literal: a string, a number, `true` or
`false`, or a list or an object of these. Components are rendered by a function
in the program of the site:

```cinch
shown: Use -> Html -> Checked Html
shown use content = case use.name of
  "YouTube" -> map video ((only (Video <$> required "id" text <*> or-else "A video" "title" text)).run use.given)
  _ -> usual use content

video: Video -> Html
video one = html!{<iframe src={"https://www.youtube-nocookie.com/embed/" <> one.id} title={one.title}></iframe>}
```

`use.given` contains the attributes, which can be read with the decoders for
frontmatter. `content` is the rendered HTML between the opening and closing
tags. `usual use content` returns the HTML of a callout or a collapsed section,
and a problem for any other name. In a site without a program, only these are
supported.

## Transforming documents

The result of parsing Markdown with `maratus/markdown` is a tree. The types of
this tree, and functions for traversing it, are in
[maratus/markdown/tree](../src/maratus/markdown/tree.cinch). With `each-block`,
every block is replaced with a list of blocks, and with `each-inline`, the same
is done for inline content. The links beside headings are added with this
function:

```cinch
with-anchors: Document -> Document
with-anchors document = in-document (each-block (\node -> case node.block of
  Heading level (Some id) content ->
…
    in [Node { line = node.line, block = Heading level (Some id) (append content [MadeText link]) }]
  _ -> [node])) document
```

To find or change the address of every link and image, including those in HTML,
use [maratus/markdown/links](../src/maratus/markdown/links.cinch). For a table
of contents, `sections` from
[maratus/markdown/headings](../src/maratus/markdown/headings.cinch) returns the
headings.
