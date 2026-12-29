# What a deck runs in a browser

`deck.js` starts [Reveal](https://revealjs.com), which shows the slides, and
adds the rest: a whiteboard (`board.js`, and `ink.js` for what's drawn on it), a
clock, a timer, and a note for somebody's first visit. `deck.css` says where
things are, and leaves colours, fonts and the classes of slides to the style
that comes after it. `look.css` is the usual one. Their rules are in the cascade
layers `maratus.deck` and `maratus.look`, except for those that change Reveal.

It does what [astromotion](https://github.com/ANUcybernetics/astromotion) does
for a deck, in the framework's own code.

They're modules that browsers can load as they are. `maratus/decks/player` puts
all of these files into a site, and a program that imports it has them inside.
`tools/made.sh` takes every file here, apart from this one and the `.d.ts`. A
site that bundles its scripts with Vite can import them from here.

## From others

These are copies of files from npm, each with its licence beside it. Don't change
them. For a newer version, copy the files again, then run `mise run test decks`.

- `reveal/`: Reveal 6.0.2 by Hakim El Hattab. `reveal.js` is `dist/reveal.mjs`,
  `reveal.css` is `dist/reveal.css`, and `notes.js` is `dist/plugin/notes.mjs`,
  which has [marked](https://github.com/markedjs/marked) in it, under the licence
  in `LICENSE-marked`
- `freehand/`: perfect-freehand 1.2.3 by Steve Ruiz. `freehand.js` is
  `dist/esm/index.mjs`, without the line that names its source map
- `fonts/`: Overpass and Overpass Mono by the Overpass Project Authors, version
  4.000, from `@fontsource-variable/overpass` and
  `@fontsource-variable/overpass-mono` 6.0.1. The licence comes from
  [their repository](https://github.com/RedHatOfficial/Overpass), and
  `look.css` says which characters each file has
