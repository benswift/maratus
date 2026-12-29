# Maratus

A web framework in Cinch. [README.md](README.md) says what it does and where
things are, the [guides](guides/install.md) how it's used, and
[ROADMAP.md](ROADMAP.md) what comes next.

- `mise run setup` once, and `. ./env.sh` in each shell. It puts `maratus`, the
  compiler and Clang on the path
- before a commit, run `mise run lint`, `mise run test` and `mise run test:guides`,
  and `test:docs`, `test:admin` or `test:plugin` if the change reaches them.
  `mise run test NAME` runs one part. Never run the tests twice at once in a
  checkout, or change a file while they run
- the tests use invented people and databases of their own. PostgreSQL only
  listens on a Unix socket under `.local`
- `mise run newest` moves to the newest Cinch. Do that before new work, in a
  commit of its own

## Writing Cinch

- Cinch is too new to write from memory. Look for working syntax and library
  functions in `$CINCH_HOME/packages/stdlib` and `$CINCH_HOME/seed/tests/cinch`,
  and follow `$CINCH_HOME/design/coding-style.md`
- Cinch has two compilers. The seed, which is written in Rust, builds everything
  here. The other one is only for `tools/format --write`, which lays the code out
- mark a workaround for a compiler bug with a comment that starts with
  `workaround:`
- a module's first lines say what it's for. An exported function has a comment
  unless its name and type say it all
- effects are thin. Parsing, checking, rendering and deciding are pure functions
- a mistake that a user can make has an error with the file and the line
- in `html!`, a space on the same line before a tag gets lost. Write `{" "}`

## Other people's code

- `mise run setup` fills `upstream/`. Never edit a package there. A change to one
  is a patch in `upstream/patches`
- `vendor/` has unchanged copies. We write no C of our own
- nothing goes to Cinch's own repository or forum before Ben has seen the text

## Guides

A block of code in a guide is a command or a file that `mise run test:guides`
tries, or it has to be in a file of this repository. `skip` after the language
leaves one out.

## Commits

Small steps with `scope: description` subjects, and only when the checks pass.
