# Slides

A Markdown file whose name ends in `.deck.mdx` is a slide deck.
[Reveal](https://revealjs.com/) displays it in the browser, with speaker notes,
timers and a whiteboard. Maratus includes everything that a deck needs, so
there's no dependency on Node or npm, and a talk from your own computer needs no
network connection.

```sh
maratus new lectures
cd lectures
```

```mdx title="content/sourdough.deck.mdx"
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

This deck is at `http://localhost:4000/sourdough/`. It appears in the lists and
under the tags of the site like any other page, and supports [the same
frontmatter](static-site.md#pages). `title` defaults to the first heading. Feeds
contain the description of a deck and omit its slides.

A line with `---` starts a new slide. The URL contains the number of the current
slide, or its ID if it has one, so `/sourdough/#/3` links to the third slide.
Links and images work as in any other Markdown file.

## Slide layout

The content of a slide determines its layout:

| Content | Layout |
| --- | --- |
| `# …`, and optionally a line of text | a title slide, with its content at the bottom |
| `## …` with other content | starts at the top |
| only a heading, a sentence or a quote | large, in the middle of the slide |
| only an image | the image fills the slide |
| an image below other content | the image fills the remaining space |

Headings, images, tables and code start at the left margin, and text is
indented. The column beside the text contains the bullets and numbers of a list,
and the title of a [callout](markdown.md#callouts).

## Slide features

The next deck demonstrates one feature on each slide. It uses this image:

```svg title="content/jar.svg"
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90">
  <path fill="#e9c46a" d="M0 0h160v90H0z" />
  <path fill="none" stroke="#264653" stroke-width="4" d="M62 20h36M66 20v12q-10 6-10 16v24q0 6 6 6h36q6 0 6-6V48q0-10-10-16V20" />
</svg>
```

````mdx title="content/everything.deck.mdx"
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

## Only at /everything/?long

[Back to the start](#start)
````

### Directives

A comment with a blank line before and after it sets an option of the slide that
contains it:

| Directive | Effect |
| --- | --- |
| `{/* _class: impact */}` | adds a class to the slide. The default theme supports `impact`, `centered`, `small`, `dark` and `light` |
| `{/* _id: start */}` | sets an ID for links, such as `[back](#start)` |
| `{/* _if: long */}` | omits the slide unless the address ends in `?long` |
| `{/* _animate */}` | moves elements to their position on the next slide, if that slide also has the directive |

Any other comment that starts with `_` is a build error, which catches misspelt
directives.

### Columns

`<div class="columns">` contains a `<div>` for each column. If each column
consists of a heading and one element below it, these elements start in the same
row, even if one of the headings takes two lines. The blank lines are required,
because Markdown inside an HTML element is only parsed after a blank line.

### Background images

`![bg](jar.svg)` fills the slide with an image. These options can follow `bg`:

| Option | Effect |
| --- | --- |
| `left:40%`, `right:40%` | limits the image to this part of the slide, on one side |
| `contain` | displays the whole image, even if it leaves some of the slide empty |
| `brightness:0.4`, `saturate:0.5`, `blur:2px` | applies a filter to the image |

With `brightness`, text on the image is light. Without it, the text has its own
background, so it's readable on any image.

### Notes, timers and QR codes

A code block with the language `notes` contains speaker notes, which can use
Markdown. An address such as `/everything/?showNotes=true` displays the notes
beside the slides, for people who read them later. A block with the language
`comment` is a note for the authors, and isn't part of the page.

`<Timer minutes={5} />` displays a countdown with a button to start it.
`<Timer minutes={5} overlay />` puts it in a corner of a slide that has other
content.

`![qr](https://example.org/)` displays a QR code with its address below it.

## Sharing slides between decks

`{/* @include _parts/thanks.mdx */}` inserts the slides from another file. Files
and folders whose names start with `_` don't generate pages of their own:

```mdx title="content/_parts/thanks.mdx"
## Thank you

edda@example.org
```

```mdx title="content/short.deck.mdx"
# A short one

---

{/* @include _parts/thanks.mdx */}
```

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| <kbd>→</kbd>, <kbd>←</kbd> or a clicker | goes to the next or the previous slide |
| <kbd>F</kbd> | enters full screen, and keeps the display awake |
| <kbd>S</kbd> | opens a window with your notes, the next slide and a clock |
| <kbd>O</kbd> | displays an overview of all slides |
| <kbd>G</kbd> | opens a field for a slide number |
| <kbd>B</kbd> | turns the screen black, and back |
| <kbd>W</kbd> | opens a whiteboard. It keeps its drawing until you clear it with <kbd>C</kbd> |
| <kbd>Shift</kbd> <kbd>W</kbd> | lets you draw on the slide. Pressing it again ends this, and discards the drawing |
| <kbd>T</kbd> | displays the time in a corner |
| <kbd>?</kbd> | lists all shortcuts |

The whiteboard displays its own shortcuts at the bottom. One of them,
<kbd>D</kbd>, saves the drawing as an image. On a slide, the browser first asks
for permission to capture its own tab, because a script has no other way to copy
a slide.

## Checking for overflow

`maratus slides check` opens every slide of the finished site and reports
content that doesn't fit, such as this long line of code:

````mdx title="content/prices.deck.mdx"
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
/prices/#/1 (What flour costs): a block of code goes … px too far to the right
/prices/: 1 slide, and one thing doesn't fit
```

`maratus slides check short` only checks one deck, and
`maratus slides check http://localhost:4000/short/` checks the version that
`maratus dev` serves.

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
| `--handout` | three slides on each A4 page, with their notes beside them |

`maratus slides print everything talk.pdf` sets the name of the file. The PDF
has working links and an outline of the headings, and large photos are scaled
down.

`maratus slides check` and `maratus slides print` need Chrome or Chromium. Set
`CHROME` to its path if they don't find it. On systems that don't allow Chrome's
sandbox, such as Ubuntu, they run it without one, so only open slides that you
trust.

## Exporting to Markdown

`maratus slides text` converts a deck to plain Markdown, for people who prefer
to read it or as input for another program:

```sh
maratus slides text content/short.deck.mdx
```

```text
# A short one

---

## Thank you

<edda@example.org>
```

This needs neither Chrome nor the finished site. Speaker notes become quotes
that start with "notes:", and a placeholder such as `(image: A jar)` replaces an
image.

| Option | What it omits |
| --- | --- |
| `--no-notes` | the speaker notes |
| `--no-comments` | the comments for authors |
| `--no-placeholders` | the placeholders for images, videos and components |
| `--no-title` | the title of the deck before its first slide |

## Custom styles

`public/deck.css` loads after the default theme and can override any part of it:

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

The default theme is in [cascade
layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer), so your rules
take precedence regardless of specificity. The exceptions are Reveal's own
elements, such as the progress bar and the list of shortcuts. The theme has the
same colours as the default theme for pages. Its custom properties are at the
top of [look.css](../client/decks/look.css), and those of the whiteboard are in
[board.js](../client/decks/board.js).

Slides follow the colour scheme of the system that displays them.
`color-scheme: dark` in `:root` makes them always dark. The default font,
Overpass, is part of the site, so lines break at the same places on every
computer.

A slide is 1280 pixels wide and 720 pixels high, and scales with the window. In
a `style` attribute, `position: absolute` is relative to the edges of the slide.
A rule with `position: absolute` in `deck.css` also needs `grid-area: auto`.

## In a site with a program

The program that `maratus new --code` adds supports decks. `articles` reads
them, and this function in `src/layout.cinch` returns the HTML document around
their slides:

```cinch
slides: Around -> Sheet -> Html
slides around one =
  let shown = player "/player/"
  in decks/page (decks/Page
    { title = whole-title around one, language = around.about.language, description = ""
    , head = [shown.styles, shown.look, own-styles "/deck.css" around.files, head around one, shown.script]
    }) one.content
```

`player` from [maratus/decks/player](../src/maratus/decks/player.cinch) returns
the styles and scripts of a deck. Without `shown.look`, a deck has no colours or
fonts, so you can write a theme from scratch. If the site has a content security
policy, the speaker notes need `speaker-script` from
[maratus/decks](../src/maratus/decks.cinch) in `script-src`, and the fonts need
`'self'` in `font-src`.
