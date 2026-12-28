# What a deck runs in a browser

`deck.js` starts [Reveal](https://revealjs.com), which shows the slides, and
adds the rest: a whiteboard (`board.js`, and `ink.js` for what's drawn on it), a
clock, a timer, and a note for somebody's first visit. `deck.css` says where
things are, and leaves colours, fonts and the classes of slides to the style
that comes after it. `look.css` is the usual one.

It does what Ben's package astromotion does for a deck, in the framework's own
code.

They're modules that browsers can load as they are. `cinchweb/decks/player` puts
all of these files into a site, and a program that imports it has them inside
(`native/decks.c`). A site that bundles its scripts with Vite can import them
from here, as `pilots/benswift.me/client/deck.ts` does.

## From others

Both are copies of the files that their authors publish on npm, and both have
the MIT licence. Don't change them. For a newer version, copy the files again,
then run `mise run test decks`.

- `reveal/`: Reveal 6.0.2 by Hakim El Hattab. `reveal.js` is `dist/reveal.mjs`,
  `reveal.css` is `dist/reveal.css`, and `notes.js` is `dist/plugin/notes.mjs`,
  which has [marked](https://github.com/markedjs/marked) in it
- `freehand/`: perfect-freehand 1.2.3 by Steve Ruiz. `freehand.js` is
  `dist/esm/index.mjs`, without the line that names its source map
