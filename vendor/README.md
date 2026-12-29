# Vendored code

`cinch/LICENSE` is for two files that began as copies from Cinch and say so at
their top: `client/cinch-live.js` and `src/maratus/live/template.cinch`.

The others are unchanged C, apart from the files that each project's own build
writes (`config.h`, `cmark-gfm_version.h` and `cmark-gfm_export.h`, made by
CMake).

- `cmark-gfm`: https://github.com/github/cmark-gfm, tag 0.29.0.gfm.13, without
  `main.c`. BSD-2-Clause and others, in `cmark-gfm/COPYING`
- `libyaml`: https://github.com/yaml/libyaml, 0.2.5, the reading half only. MIT,
  in `libyaml/License`
