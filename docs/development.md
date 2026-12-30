# Working on Maratus

```sh
mise run test                 # the framework's tests, two minutes with 24 cores
mise run test browser         # one of them
mise run test:guides          # does what the guides say, three minutes
mise run test:docs            # the manuals, one minute
mise run test:admin           # the example, on SQLite and PostgreSQL, three minutes
mise run test:plugin          # Cinch as WebAssembly
mise run lint
```

The tests start PostgreSQL servers of their own under `.local`, and stop them.
Those that look at pages need a Chrome, and are skipped if there's none. Some
use a Firefox too, if there's one. `CHROME` and `FIREFOX` can name them.
`mise run measure` times the framework, and `mise tasks` lists the rest.

- `src/`, `client/` and `command/` are the framework, its scripts for browsers
  and the command. `templates/` has what `maratus new` copies
- `packages/schema/` writes the module with the tables and statements of a
  project's database, `packages/docs/` makes manuals, and
  `packages/vite-plugin-cinch/` imports Cinch as WebAssembly in a Vite project
- `upstream/` is for the packages that Maratus uses, and has our patches for two
  of them and for the compiler. `mise run setup` gets and patches them
- `vendor/` has the C libraries that read Markdown and YAML
