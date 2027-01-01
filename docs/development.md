# Development

```sh
mise run test                 # the tests of the framework, two minutes with 24 cores
mise run test browser         # one of them
mise run test examples        # those in the comments of the framework
mise run test:release         # the same tests with release builds, four minutes
mise run test:guides          # the commands and files in the guides, three minutes
mise run test:slides          # the package for slides, one minute
mise run test:docs            # the manuals, two minutes
mise run test:admin           # the example, on SQLite and PostgreSQL, three minutes
mise run test:plugin          # Cinch as WebAssembly
mise run lint
```

The database tests are run on temporary PostgreSQL servers, with their files
under `.local`. The browser tests require Chrome, and are skipped if it isn't
installed. Some of them are also run in Firefox, if it's installed. To choose
the browsers, set `CHROME` and `FIREFOX` to the paths of the programs. Use
`mise run measure` for the benchmarks, and `mise tasks` for a list of all tasks.

- `src/`, `client/` and `command/`: the framework, the files for the browser,
  and the command `maratus`
- `templates/`: the starter projects for `maratus new`
- `packages/schema/`: the generator of the Cinch module with the types for the
  tables and SQL statements of a project
- `packages/docs/`: the generator of documentation sites for packages
- `packages/slides/`: the package for slide decks
- `packages/vite-plugin-cinch/`: a Vite plugin for importing Cinch modules as
  WebAssembly
- `packages/accounts/`: the tables and SQL statements of `maratus/accounts`.
  After a change there, run `maratus schema` in that folder. The migration for
  SQLite is a link to the one in `templates/accounts/`
- `upstream/`: external packages, and patches for two of them and for the
  compiler. The packages are fetched and patched in `mise run setup`
- `vendor/`: the C libraries for parsing Markdown (`cmark-gfm`) and YAML
  (`libyaml`), and for hashing passwords (`argon2`)
