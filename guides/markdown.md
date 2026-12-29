# What Markdown can do

Maratus reads [CommonMark](https://commonmark.org/) with what GitHub adds to it:
tables, footnotes, task lists, struck text and bare links. The parser is GitHub's
own. This page is about the rest.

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

## Quotes, dashes and headings

Straight quotes become curly ones, `--` and `---` become dashes, and `...`
becomes an ellipsis. Code stays as it is.

Every heading has an id, made as on GitHub: `## Code with a title` is
`#code-with-a-title`. A second one with the same words gets `-1` at its end. To
choose one, end the heading with it, as in `## What's new in 2026 {#new}`.

## Callouts

A line that starts with `:::` and a name begins a callout, and `:::` ends it.
There's `note`, `info`, `tip`, `warning` and `danger`. Words in brackets after
the name replace the title. `:::details[…]` is closed until somebody opens it.
A name that the site doesn't know is a mistake, with the line that it's in.

## Code

The language after the fence colours the code, and `title="…"` puts a title above
it. The names are the usual ones, such as `python`, `sql` or `sh`, and
[maratus/highlight](../src/maratus/highlight.cinch) lists all 49. The colours
are made while the site is built, so pages need no script for them.

## HTML

HTML in a file goes into the page as it is, because the site's authors write it.
Text from other people goes through `untrusted` first. It shows their HTML as
text, and only keeps links that go to the web, to an email program or to
somewhere on the same site. The lists and forms of
[resources](resources.md) show a biography like this:

```cinch
  found <- markdown/read markdown/usual text
  case found of
    Fine document -> markdown-html/document (untrusted document)
```

## Components

A file that ends in `.mdx` can have tags with a capital letter, such as
`<YouTube id="dQw4w9WgXcQ" />`, and comments in `{/* … */}`. No JavaScript runs:
a value in braces is a text, a number, `true` or `false`, or a list or an object
of these. The program of the site says how it shows each one:

```cinch
shown: Use -> SafeHtml -> Checked SafeHtml
shown use content = case use.name of
  "YouTube" -> map video ((only (Video <$> required "id" text <*> or-else "A video" "title" text)).run use.given)
  _ -> usual use content

video: Video -> SafeHtml
video one = Html/render-html-safe (html!{<iframe src={"https://www.youtube-nocookie.com/embed/" <> one.id} title={one.title}></iframe>})
```

`use.given` has the attributes, for the same decoders that read the lines at the
top of a file. `content` is what's between the two tags, as HTML. A name that
the program doesn't know should be a problem, and `usual use content` makes it
one after it has tried the callouts. A site without a program only knows those.

## Changes of your own

`maratus/markdown` gives a tree.
[maratus/markdown/tree](../src/maratus/markdown/tree.cinch) has its types, and
functions that go through all of it. `each-block` replaces every block with a
list of blocks, and `each-inline` does so for the text in them. This is how the
links beside headings get there:

```cinch
with-anchors: Document -> Document
with-anchors document = in-document (each-block (\node -> case node.block of
  Heading level (Some id) content ->
…
    in [Node { line = node.line, block = Heading level (Some id) (append content [MadeText (Html/render-html-safe link)]) }]
  _ -> [node])) document
```

[maratus/markdown/links](../src/maratus/markdown/links.cinch) finds and
changes the address of every link and picture, also of those in HTML, and
`sections` from [maratus/markdown/headings](../src/maratus/markdown/headings.cinch)
lists the headings for a table of contents.
