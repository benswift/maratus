# Slides

A file whose name ends in `.deck.mdx` is a deck of slides.
[Reveal](https://revealjs.com/) shows it in the browser, with a whiteboard,
timers and a window with notes for the speaker. All of this is a part of
CinchWeb, so it needs no Node or npm. A talk from your own computer needs no
network either.

```sh
cinchweb new lectures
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
cinchweb dev
```

This deck is at `http://localhost:4000/sourdough/`. It's in the lists and tags of
the site like any other page, and has
[the same lines at the top](static-site.md#pages). Without a `title`, it's the
first heading. Feeds have its description and leave the slides out.

A line of `---` ends a slide and starts the next one. The address says which
slide is there, so `/sourdough/#/3` is a link to the third. Pictures and links
work as in any other file.

## Where things go

What's on a slide decides how it looks:

| On the slide | How it looks |
| --- | --- |
| `# …`, and maybe a line of text | a title, at the bottom |
| `## …` with other things | from the top |
| only a heading, a sentence or a quote | large, in the middle |
| only a picture | the picture has the whole slide |
| a picture below other things | it has the room that's left |

Headings, pictures, tables and code start at the left margin, and text starts
further in. The column before it is for the bullets and numbers of a list, and
for the title of a [callout](markdown.md#callouts).

## What else a slide can have

This deck has a slide for each of these things. It needs a picture:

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

### Comments about a slide

A comment that stands alone says something about its slide:

| Comment | What it does |
| --- | --- |
| `{/* _class: impact */}` | gives the slide a class. The usual look has `impact`, `centered`, `small`, `dark` and `light` |
| `{/* _id: start */}` | is a name for links, such as `[back](#start)` |
| `{/* _if: long */}` | leaves the slide out, unless the address ends in `?long` |
| `{/* _animate */}` | moves what's on this slide to where it is on the next one, if that has the comment too |

Any other comment that starts with `_` is a mistake, so a misspelt one doesn't
go unnoticed.

### Side by side

`<div class="columns">` has a `<div>` for each column. If all of them have a
heading and one thing below it, these things start in the same row, even if one
heading takes two lines. The empty lines are for Markdown, which is only read
after one.

### Pictures behind and beside the text

`![bg](jar.svg)` fills the slide with a picture. These words can follow `bg`:

| Word | What it does |
| --- | --- |
| `left:40%`, `right:40%` | the picture only takes this much of the slide, on one side |
| `contain` | all of the picture can be seen, even if some of the slide stays empty |
| `brightness:0.4`, `saturate:0.5`, `blur:2px` | change the picture |

With `brightness`, the text on a picture is light. Without it, the text has a
ground of its own, so that it can be read on any picture.

### Notes, timers and QR codes

A block of code with the language `notes` is for the speaker, and can have
Markdown in it. An address like `/everything/?showNotes=true` has the notes
beside the slides, for somebody who reads them later. A block with the language
`comment` is for you, and isn't in the page at all.

`<Timer minutes={5} />` counts down once somebody starts it.
`<Timer minutes={5} overlay />` is in a corner of the slide, for one with
something else on it.

`![qr](https://example.org/)` is a QR code with its address below.

## Slides for several decks

`{/* @include _parts/thanks.mdx */}` puts the slides from another file here.
Files and folders that start with `_` don't make a page of their own:

```mdx title="content/_parts/thanks.mdx"
## Thank you

edda@example.org
```

```mdx title="content/short.deck.mdx"
# A short one

---

{/* @include _parts/thanks.mdx */}
```

## While you talk

| Key | What it does |
| --- | --- |
| <kbd>→</kbd>, <kbd>←</kbd> or a clicker | the next slide and the one before |
| <kbd>F</kbd> | the whole screen, which then doesn't go dark |
| <kbd>S</kbd> | opens a window with your notes, the next slide and a clock |
| <kbd>O</kbd> | the slides side by side, to find one |
| <kbd>G</kbd> | a field for the number of a slide |
| <kbd>B</kbd> | a black screen, and back |
| <kbd>W</kbd> | a whiteboard. It keeps its drawing until you clear it with <kbd>C</kbd> |
| <kbd>Shift</kbd> <kbd>W</kbd> | draws on the slide. The drawing goes when you close it |
| <kbd>T</kbd> | the time, in a corner |
| <kbd>?</kbd> | a list of all keys |

The board shows its own keys at the bottom. One of them, <kbd>D</kbd>, saves the
drawing as a picture. On a slide, the browser first asks whether the page may
see its own tab, because a script can't copy a slide in any other way.

## Too much on a slide

`cinchweb slides check` opens every slide of the finished site, and says what
doesn't fit. A long line of code is easily too much:

````mdx title="content/prices.deck.mdx"
## What flour costs

```sh
curl --silent https://example.org/prices/flour-by-the-tonne.csv | sort --numeric-sort | tail --lines 3
```
````

```sh fails
cinchweb build
cinchweb slides check
```

```text
/prices/#/1 (What flour costs): a block of code goes … px too far to the right
/prices/: 1 slide, and one thing doesn't fit
```

`cinchweb slides check short` only looks at one deck, and
`cinchweb slides check http://localhost:4000/short/` at what `cinchweb dev` shows.

## On paper

```sh
cinchweb slides print everything
cinchweb slides print everything --handout
```

```text
everything.pdf: 11 pages, … kB
everything-handout.pdf: 10 slides, … kB
```

| Option | What's on the pages |
| --- | --- |
| none | a slide, once for each of its steps |
| `--notes` | the same, with a page for the notes after each slide that has some |
| `--handout` | three slides on a sheet of A4, with their notes beside them |

`cinchweb slides print everything talk.pdf` gives the file another name. Links
work in it, headings are its outline, and large photos become smaller ones.

These commands need Chrome or Chromium. If it isn't where they look, `CHROME` can
say where it is. Some systems don't allow its sandbox, such as Ubuntu. There it
runs without one, so only open slides that you trust.

## As text

A deck can be plain Markdown as well, for somebody who'd rather read it, or for
another program:

```sh
cinchweb slides text content/short.deck.mdx
```

```text
# A short one

---

## Thank you

<edda@example.org>
```

This needs neither Chrome nor the finished site. Your notes are quotes that start
with "notes:", and `(image: A jar)` stands for a picture.

| Option | What it leaves out |
| --- | --- |
| `--no-notes` | your notes |
| `--no-comments` | the comments that are only for you |
| `--no-placeholders` | the words that stand for pictures, films and components |
| `--no-title` | the title of the deck, which comes before its first slide |

## A look of your own

`public/deck.css` comes after the usual look, and can change some of it or all:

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

The usual look is in [cascade layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer),
so your rules go before it, however short their selectors are. Its colours are
those of the site's usual pages. Its properties are at the top of
[look.css](../client/decks/look.css), and those of the whiteboard in
[board.js](../client/decks/board.js).

Slides are light or dark like the computer that shows them. `color-scheme: dark`
in `:root` makes them always dark. The usual font is Overpass. It's a part of the
site, so that every computer breaks the lines in the same places.

A slide is 1280 pixels wide and 720 high, and grows and shrinks with the window.
In a `style` attribute, `position: absolute` counts from its edges. A rule for
this in `deck.css` needs `grid-area: auto` too.

## In a site with a program

A program that starts from `plain-with` has decks already. In any other,
[cinchweb/decks](../src/cinchweb/decks.cinch) reads them and makes their pages,
and [cinchweb/decks/player](../src/cinchweb/decks/player.cinch) has the files
for the browser. This is how the usual site does it:

```cinch
      slides <- decks/folder (only front) "content"
```

```cinch
  , player = if any (\post -> is-deck post.file) posts then Some (player "/player/") else None }
```

```cinch
    about-it = decks/Page
      { title = title-of post <> " · " <> known.title, language = known.language, description = post.front.description
      , head = concat-lists [hidden, canonical, [icon site.public, loaded.styles, loaded.look], changes, [loaded.script]] }
  in map (\slides -> Page here (decks/page about-it slides)) (decks/sections site.changes.shows post)
```

Here `loaded` is what `player` gave. The files in `loaded.outputs` belong into
the site as well. `site.changes.shows` is the function that shows
[components](markdown.md#components). If the site has a content security policy,
`speaker-script` is what the notes need in its `script-src`, and the fonts need
`'self'` in `font-src`.

[cinchweb/decks/as-text](../src/cinchweb/decks/as-text.cinch) makes the text of a
deck, for a file beside its page.

A deck without `loaded.look` has no colours or fonts, for a look that starts
from nothing.
