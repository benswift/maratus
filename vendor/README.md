# Vendored C

Unchanged sources, apart from the files that are generated in the build of each
project (`config.h`, `cmark-gfm_version.h` and `cmark-gfm_export.h`, with
CMake).

- `argon2`: https://github.com/P-H-C/phc-winner-argon2, tag 20190702, without
  its command, tests and threads. CC0 1.0 or Apache 2.0, in `argon2/LICENSE`
- `cmark-gfm`: https://github.com/github/cmark-gfm, tag 0.29.0.gfm.13, without
  `main.c`. BSD-2-Clause and others, in `cmark-gfm/COPYING`
- `libyaml`: https://github.com/yaml/libyaml, 0.2.5, the reading half only. MIT,
  in `libyaml/License`
