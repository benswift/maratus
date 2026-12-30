# Markdown features

Maratus supports [CommonMark](https://commonmark.org/) and GitHub's extensions:
tables, footnotes, task lists, strikethrough and autolinks. It uses GitHub's own
parser, [cmark-gfm](https://github.com/github/cmark-gfm). This guide covers what
Maratus adds.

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

Straight quotes become curly quotes, `--` and `---` become dashes, and `...`
becomes an ellipsis. Code stays unchanged.

Every heading gets an ID, which is generated in the same way as on GitHub:
`## Code with a title` becomes `#code-with-a-title`. A second heading with the
same text gets the suffix `-1`. To set the ID yourself, add it to the end of the
heading, as in `## What's new in 2026 {#new}`.

## Callouts

A line with `:::` and a name starts a callout, and a line with `:::` ends it.
The names are `note`, `info`, `tip`, `warning` and `danger`. Text in brackets
after the name replaces the default title. `:::details[…]` creates a collapsed
section that readers can expand. An unknown name is a build error.

## Code blocks

The language after the opening fence selects the syntax highlighting, and
`title="…"` adds a title above the block.
[maratus/highlight](../src/maratus/highlight.cinch) lists the languages, such as
`python`, `sql` and `sh`. Highlighting happens during the build, so pages need
no script for it.

## HTML

HTML in a Markdown file is copied to the page unchanged, because the authors of
a site are trusted. For Markdown from other people, call `untrusted` before
rendering it. It escapes their HTML, and reduces links and images to their text
unless the address is relative or starts with `http:`, `https:` or `mailto:`.
The pages of [resources](resources.md) render their Markdown fields like this:

```cinch
  found <- markdown/read markdown/usual text
  case found of
    Ok document -> markdown-html/document (untrusted document)
```

## Components

A file with the extension `.mdx` can contain components, which are tags that
start with a capital letter such as `<YouTube id="dQw4w9WgXcQ" />`, and comments
in `{/* … */}`. Maratus ignores `import` lines and evaluates no JavaScript, so
an attribute value in braces has to be a literal: a string, a number, `true` or
`false`, or a list or an object of these. The program of the site renders each
component:

```cinch
shown: Use -> Html -> Checked Html
shown use content = case use.name of
  "YouTube" -> map video ((only (Video <$> required "id" text <*> or-else "A video" "title" text)).run use.given)
  _ -> usual use content

video: Video -> Html
video one = html!{<iframe src={"https://www.youtube-nocookie.com/embed/" <> one.id} title={one.title}></iframe>}
```

`use.given` contains the attributes, which the decoders for frontmatter can
read. `content` is the rendered HTML between the opening and closing tags.
`usual use content` renders the callouts and the collapsed sections, and reports
a problem for any other name. A site without a program supports only these.

## Transforming documents

`maratus/markdown` parses Markdown into a tree.
[maratus/markdown/tree](../src/maratus/markdown/tree.cinch) defines the types of
that tree, and functions that traverse it. `each-block` replaces every block
with a list of blocks, and `each-inline` does the same for inline content. This
function adds the links beside headings:

```cinch
with-anchors: Document -> Document
with-anchors document = in-document (each-block (\node -> case node.block of
  Heading level (Some id) content ->
…
    in [Node { line = node.line, block = Heading level (Some id) (append content [MadeText link]) }]
  _ -> [node])) document
```

[maratus/markdown/links](../src/maratus/markdown/links.cinch) finds and changes
the address of every link and image, including those in HTML. `sections` from
[maratus/markdown/headings](../src/maratus/markdown/headings.cinch) lists the
headings for a table of contents.
