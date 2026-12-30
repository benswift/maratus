# Browser code for slides

`deck.js` starts [Reveal](https://revealjs.com), which displays the slides, and
adds a whiteboard (`board.js`, with the state of the drawings in `ink.js`), a
clock, timers, and a hint for first-time visitors. `deck.css` contains the
layout, and `look.css` the default theme with its colours, fonts and slide
classes. Their rules are in the cascade layers `maratus.deck` and
`maratus.look`, except for those that override Reveal's own styles.

The features match those of
[astromotion](https://github.com/ANUcybernetics/astromotion), with the
framework's own code.

The scripts are ES modules that browsers load without a build step.
`maratus/decks/player` adds all of these files to a site. `tools/made.sh` embeds
them in the module that it imports, apart from this README and the `.d.ts`
files. A site that bundles its scripts with Vite can import them from here.

## Third-party files

These are unmodified copies of files from npm, each with its licence beside it.
To update one, copy the new files and run `mise run test decks`.

- `reveal/`: Reveal 6.0.2 by Hakim El Hattab. `reveal.js` is `dist/reveal.mjs`,
  `reveal.css` is `dist/reveal.css`, and `notes.js` is `dist/plugin/notes.mjs`,
  which includes [marked](https://github.com/markedjs/marked), under the licence
  in `LICENSE-marked`
- `freehand/`: perfect-freehand 1.2.3 by Steve Ruiz. `freehand.js` is
  `dist/esm/index.mjs`, without the line that names its source map
- `fonts/`: Overpass and Overpass Mono by the Overpass Project Authors, version
  4.000, from `@fontsource-variable/overpass` and
  `@fontsource-variable/overpass-mono` 6.0.1. The licence comes from [their
  repository](https://github.com/RedHatOfficial/Overpass), and `look.css` lists
  the characters that each file contains
