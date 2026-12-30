# Development

```sh
mise run test                 # the framework's tests, two minutes with 24 cores
mise run test browser         # one of them
mise run test:guides          # does what the guides say, three minutes
mise run test:docs            # the manuals, one minute
mise run test:admin           # the example, on SQLite and PostgreSQL, three minutes
mise run test:plugin          # Cinch as WebAssembly
mise run lint
```

Database tests start and stop temporary PostgreSQL instances under `.local`.
Browser tests require Chrome and are skipped if it isn't installed; some also
run in Firefox when available. Set `CHROME` and `FIREFOX` to specify browser
binaries. `mise run measure` runs the benchmarks, and `mise tasks` lists all
available tasks.

- `src/`, `client/` and `command/` contain the framework, browser assets and
  `maratus` CLI; `templates/` holds the starter projects copied by `maratus new`
- `packages/schema/` generates the typed Cinch module for a project's tables and
  SQL statements, `packages/docs/` builds package documentation sites, and
  `packages/vite-plugin-cinch/` is a Vite plugin for importing Cinch modules as
  WebAssembly
- `packages/accounts/` contains the tables and SQL statements of
  `maratus/accounts`. After a change there, run `maratus schema` in that folder.
  The migration for SQLite is a link to the one in `templates/accounts/`
- `upstream/` holds external packages and patches for two of them plus the
  compiler; `mise run setup` populates the directory and applies the patches
- `vendor/` contains the C libraries for parsing Markdown (`cmark-gfm`) and YAML
  (`libyaml`), and for hashing passwords (`argon2`)
