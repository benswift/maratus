# Maratus

Maratus is a web framework in Cinch. See [README.md](README.md) for the
features, [docs/development.md](docs/development.md) for the tests and the
layout of the repository, the [guides](guides/install.md) for its use, and
[ROADMAP.md](ROADMAP.md) for the planned work.

- run `mise run setup` once, and `. ./env.sh` in each shell, to add `maratus`,
  the compiler and Clang to the `PATH`
- before a commit, run `mise run lint`, `mise run test` and
  `mise run test:guides`, and also `test:docs`, `test:slides`, `test:admin` or
  `test:plugin` if they're affected by the change. For a single part, use
  `mise run test NAME`. Never run the tests twice at once in a checkout, or
  change a file while they're running
- use invented people and temporary databases in tests. PostgreSQL is only
  available through a Unix socket under `.local`
- before new work, move to the newest Cinch with `mise run newest`, in a
  separate commit. Then run `mise run test:release` too, because some bugs of
  the compiler only affect releases
- after a change in `src/`, run `mise run library`, which takes two minutes.
  Until then, Maratus is compiled in every build of a program

## Writing Cinch

- Cinch is too new to write from memory. Look for working syntax and library
  functions in `$CINCH_HOME/packages/stdlib` and `$CINCH_HOME/seed/tests/cinch`,
  and follow `$CINCH_HOME/design/coding-style.md`
- there are two Cinch compilers. Everything here is built with the seed, which
  is written in Rust. The other one is only used for formatting, with
  `tools/format --write`
- mark a workaround for a compiler bug with a comment that starts with
  `workaround:`
- describe the purpose of a module in the first lines, and every exported
  function in a comment, unless the name and the type are enough
- an example in a comment starts with `>`, and has to have the result that's
  written below it. `mise run test examples` prints the actual results. See
  [Documenting a package](packages/docs/guides/documentation.md)
- write pure functions for parsing, validation, rendering and decisions, and
  keep functions with effects small
- report errors in a user's files with the file name and the line number

## Texts

In guides, comments and messages, use the usual technical terms, and only make
people the subject of an active verb: "application data is stored in SQLite",
instead of "the application stores its data in SQLite".

## Other people's code

- the packages in `upstream/` are fetched in `mise run setup`. Never edit them.
  Put a change in a patch in `upstream/patches`
- the patches in `upstream/patches/seed` are for programs that are linked with a
  library, and `10-alignment.patch` is for programs in a browser. The reason for
  each is at the top of the file. If a patch can't be applied to a newer Cinch,
  there is a message during the setup, and programs are built without a library
  and without any of the patches. Correct the patch, or remove it if it's no
  longer necessary
- after the error "treats an argument differently from another linked object's",
  remove the folder `.local/library` to build without the library. The program
  would have crashed, because of a bug in how generic functions are copied by
  the compiler
- the C code in `vendor/` is unchanged. Don't write any other C
- show Ben every text for Cinch's repository or forum before it's posted

## Guides

The commands and files in the code blocks of a guide are run in
`mise run test:guides`. Any other block has to be a quote from a file in this
repository. To exclude a block, write `skip` after the language.

## Commits

Small steps with `scope: description` subjects, and only when the checks pass.
