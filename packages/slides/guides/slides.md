# Slides

With this package, a Markdown file with a name that ends in `.deck.mdx` is a
slide deck. It's displayed in the browser with [Reveal](https://revealjs.com/),
and there are speaker notes, timers and a whiteboard. The scripts, styles and
fonts are part of the package, so Node and npm aren't required, and neither is a
network connection for a talk from your own computer.

## Adding slides to a site

A [site with a program](../../../guides/site-with-a-program.md) is required. You
can create one like this, or run `maratus new --code` in the folder of an
existing site:

```sh
maratus new lectures --code
cd lectures
```

Add the package to the dependencies, and the folder with the slides to the
folders that are watched by `maratus dev`:

```diff title="package.toml"
 [dependencies]
 "benswift/maratus" = "0.1.0"
+"benswift/maratus-slides" = "0.1.0"
…
 site = "src/main.cinch"
+watches = ["talks"]
```

`decks` returns the slide decks in a folder as articles. The last argument is
the start of their URLs:

```diff title="src/main.cinch"
-import maratus/articles (Articles, articles)
+import maratus/articles (Articles, articles, together)
…
 import maratus/site/pages (pages)
+
+import slides (decks)
…
-content setting = articles setting "content"
+content setting = do
+  texts <- articles setting "content"
+  talks <- decks setting "talks" "/talks/"
+  together [texts, talks]
```

```mdx title="talks/sourdough.deck.mdx"
---
title: Why sourdough rises
description: What lives in a jar of flour and water
date: 2026-03-14
---

# Why sourdough rises

Edda Vik, Baker's Day

---

Flour, water and salt. Nobody adds the yeast.

---

## It comes with the flour

- wild yeast sits on every grain of wheat
- water wakes it up, and it eats the sugar in the flour
- so do bacteria that make acid, which keeps everything else away
```

```sh
maratus dev
```

This deck is at `http://localhost:4000/talks/sourdough/`. Like any other page,
it's in the menu, the lists and the feeds of the site. The
[frontmatter](../../../guides/static-site.md#pages) is also the same, but the
default for `title` is the first heading. Feeds contain the description of a
deck, without the slides.

The slides are separated by lines with `---`. The URL contains the number of the
current slide, or the ID if the slide has one, so `/talks/sourdough/#/3` is a
link to the third slide. Images and other decks are linked by the path of the
file, as in any other Markdown file. For a link between a deck and a page of the
site, write the URL, such as `/posts/hello/`.

## Slide layout

The layout of a slide depends on the content:

| Content | Layout |
| --- | --- |
| `# …`, and optionally a line of text | a title slide, with the content at the bottom |
| `## …` with other content | the content starts at the top |
| only a heading, a sentence or a quote | the text is large, in the middle of the slide |
| only an image | the image fills the slide |
| an image below other content | the image fills the remaining space |

Headings, images, tables and code start at the left margin, and text is
indented. The bullets and numbers of a list are in the column beside the text,
and so is the title of a [callout](../../../guides/markdown.md#callouts).

## Slide features

The next example is a deck with one feature on each slide. This is the image for
it:

```svg title="talks/jar.svg"
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90">
  <path fill="#e9c46a" d="M0 0h160v90H0z" />
  <path fill="none" stroke="#264653" stroke-width="4" d="M62 20h36M66 20v12q-10 6-10 16v24q0 6 6 6h36q6 0 6-6V48q0-10-10-16V20" />
</svg>
```

````mdx title="talks/everything.deck.mdx"
{/* _id: start */}

# What a slide can have

---

## Notes for the speaker

Only you can see them.

```notes
They're in the window that **S** opens.
```

---

## One thing after another

This is there at once.

<p class="fragment">This comes with the next key.</p>

---

## Two ways to keep it

<div class="columns">
<div>

### In the fridge

Feed it once a week.

</div>
<div>

### On the bench, where it's warm

Feed it every day.

</div>
</div>

---

![A jar](jar.svg)

---

![bg right:40%](jar.svg)

## A picture beside the text

It has 40% of the slide.

---

![bg brightness:0.4](jar.svg)

## A picture behind the text

---

{/* _class: impact */}

One sentence to take home

---

## Five minutes with your neighbour

<Timer minutes={5} />

---

## The recipe

![qr](https://example.org/sourdough/)

---

{/* _if: long */}

## Only at /talks/everything/?long

[Back to the start](#start)
````

### Directives

The options of a slide are set in comments, with a blank line before and after
each of them:

| Directive | Effect |
| --- | --- |
| `{/* _class: impact */}` | the slide has this class. There are styles for `impact`, `centered`, `small`, `dark` and `light` in the default theme |
| `{/* _id: start */}` | the slide has this ID, for links such as `[back](#start)` |
| `{/* _if: long */}` | the slide is omitted unless the address ends in `?long` |
| `{/* _animate */}` | elements are moved to their position on the next slide, if that slide also has the directive |

Any other comment that starts with `_` is a build error, so that misspelt
directives are found.

### Columns

Write a `<div>` for each column inside `<div class="columns">`. If each column
consists of a heading and one element below it, these elements start at the same
height, even if one of the headings has two lines. The blank lines are required,
because Markdown inside an HTML element is only parsed after a blank line.

### Background images

With `![bg](jar.svg)`, the image fills the slide. Options are written after
`bg`:

| Option | Effect |
| --- | --- |
| `left:40%`, `right:40%` | the image is limited to this part of the slide, on one side |
| `contain` | the whole image is displayed, even if some of the slide remains empty |
| `brightness:0.4`, `saturate:0.5`, `blur:2px` | this filter is applied to the image |

With `brightness`, text on the image is light. Without it, there is a background
behind the text, so that it's readable on any image.

### Notes, timers and QR codes

Speaker notes are written in a code block with the language `notes`, and can
contain Markdown. For people who read the slides later, there is a version with
the notes beside them at an address such as `/talks/everything/?showNotes=true`.
A block with the language `comment` is a note for the authors, and isn't part of
the page.

`<Timer minutes={5} />` is a countdown with a button for starting it. On a slide
with other content, use `<Timer minutes={5} overlay />` for a countdown in a
corner.

`![qr](https://example.org/)` is a QR code with the address below it.

## Sharing slides between decks

Use `{/* @include _parts/thanks.mdx */}` to insert the slides from another file.
There are no pages for files and folders with names that start with `_`:

```mdx title="talks/_parts/thanks.mdx"
## Thank you

edda@example.org
```

```mdx title="talks/short.deck.mdx"
# A short one

---

{/* @include _parts/thanks.mdx */}
```

## Keyboard shortcuts

| Key | Use it to |
| --- | --- |
| <kbd>→</kbd>, <kbd>←</kbd> or a clicker | go to the next or the previous slide |
| <kbd>F</kbd> | enter full screen. The display then stays awake |
| <kbd>S</kbd> | open a window with your notes, the next slide and a clock |
| <kbd>O</kbd> | open an overview of all slides |
| <kbd>G</kbd> | open a field for a slide number |
| <kbd>B</kbd> | turn the screen black, and back |
| <kbd>W</kbd> | open a whiteboard. The drawing stays there until you clear it with <kbd>C</kbd> |
| <kbd>Shift</kbd> <kbd>W</kbd> | draw on the slide. Press it again to stop and discard the drawing |
| <kbd>T</kbd> | display the time in a corner |
| <kbd>?</kbd> | list all shortcuts |

The shortcuts for the whiteboard are listed at the bottom of it. With
<kbd>D</kbd>, for example, you can save the drawing as an image. If you save a
drawing on a slide, you're first asked for permission to capture the tab,
because there is no other way to copy a slide in a script.

## Checking for overflow

The command `maratus slides` is part of the package. It's available in every
project with this dependency, and is compiled when you run it for the first
time.

With `maratus slides check`, every slide of the finished site is opened in
Chrome, and content that doesn't fit is reported, such as this long line of
code:

````mdx title="talks/prices.deck.mdx"
## What flour costs

```sh
curl --silent https://example.org/prices/flour-by-the-tonne.csv | sort --numeric-sort | tail --lines 3
```
````

```sh fails
maratus build
maratus slides check
```

```text
/talks/prices/#/1 (What flour costs): a block of code extends … px too far to the right
/talks/prices/: 1 slide, and one thing doesn't fit
```

To check a single deck, add the name, as in `maratus slides check short`. For
the current version in `maratus dev`, add the URL, as in
`maratus slides check http://localhost:4000/talks/short/`.

## Exporting to PDF

```sh
maratus slides print everything
maratus slides print everything --handout
```

```text
everything.pdf: 11 pages, … kB
everything-handout.pdf: 10 slides, … kB
```

| Option | Pages |
| --- | --- |
| none | one page for each step of a slide |
| `--notes` | the same, and a page with the notes after each slide that has some |
| `--handout` | three slides on each A4 page, with the notes beside them |

To choose the file name, add it at the end, as in
`maratus slides print everything talk.pdf`. The PDF contains links and an
outline of the headings, and large photos are scaled down.

Chrome or Chromium is required for `maratus slides check` and
`maratus slides print`. If it isn't found, set `CHROME` to the path of the
program. On systems where the sandbox of Chrome isn't permitted, such as Ubuntu,
Chrome is run without it, so only open slides that you trust.

## Exporting to Markdown

Use `maratus slides text` to convert a deck to plain Markdown, for people who
prefer to read it or as input for another program:

```sh
maratus slides text talks/short.deck.mdx
```

```text
# A short one

---

## Thank you

<edda@example.org>
```

Neither Chrome nor the finished site is required for this. Speaker notes are
converted to quotes that start with "notes:", and images to placeholders such as
`(image: A jar)`.

| Option | Omitted |
| --- | --- |
| `--no-notes` | the speaker notes |
| `--no-comments` | the comments for authors |
| `--no-placeholders` | the placeholders for images, videos and components |
| `--no-title` | the title of the deck before the first slide |

## Custom styles

Put styles that override the default theme in `public/deck.css`, which is loaded
after the theme:

```css title="public/deck.css"
:root {
  --accent: light-dark(#8a3b12, #f0b37e);
  --text: Georgia, serif;
}

/* For slides with a class of your own */
.menu {
  --slide: light-dark(#fdf3e7, #2b1d14);
}
```

The rules of the default theme are in [cascade
layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer), so yours take
precedence regardless of specificity. The exceptions are the rules for elements
of Reveal itself, such as the progress bar and the list of shortcuts. The
colours are the same as in the default theme for pages. The custom properties
for slides are at the top of [look.css](../client/player/look.css), and those for
the whiteboard are in [board.js](../client/player/board.js).

The colour scheme of the slides is that of the system where they're displayed.
For slides that are always dark, set `color-scheme: dark` in `:root`. The files
of the default font, Overpass, are part of the site, so lines break at the same
places on every computer.

A slide is 1280 pixels wide and 720 pixels high, and is scaled to the window. In
a `style` attribute, `position: absolute` is relative to the edges of the slide.
In `deck.css`, `grid-area: auto` is also required in a rule with
`position: absolute`.

## Custom HTML

For components of your own, or additional fields in the frontmatter, use
`decks-with`, which has the same two arguments in front as
[`articles-with`](../../../guides/site-with-a-program.md#custom-frontmatter).

To write the HTML document around the slides yourself, create the pages from
these functions, as in the source of `decks-with` in
[slides](../src/slides.cinch):

| Function | Result |
| --- | --- |
| `folder` from [slides/read](../src/slides/read.cinch) | the decks in a folder, with frontmatter of your own |
| `sections` from [slides/deck](../src/slides/deck.cinch) | the HTML of the slides |
| `page` from the same module | an HTML document with these slides, and with your own elements in the head |
| `player` from [slides/player](../src/slides/player.cinch) | the elements for the styles and scripts, and their files |

The colours and fonts are in the field `look` of the player, so leave this out
to write a theme from scratch. If there is a content security policy for the
site, `speaker-script` from `slides/deck` is required in `script-src` for the
speaker notes, and `'self'` in `font-src` for the fonts.
