# Maratus

Maratus is a web framework in [Cinch](https://cinch.systems/), named after the
[peacock spiders](https://en.wikipedia.org/wiki/Maratus).

- A folder of Markdown is a site as it is, without any code.
- A deck of slides is a Markdown file too.
- A site can have a program, for types, layouts and pages of its own.
- An application can have pages that stay connected to the server and change
  when the data does. It needs no JavaScript of its own for that.
- An application keeps its data in SQLite or PostgreSQL, and the compiler knows
  the tables and what each statement gives.
- A declaration of a table's labels, links and rights gives it lists and forms.

It's an experiment, and there's no release yet. Cinch changes every day, so each
version of Maratus works with one revision of its compiler. Names here will
change too. After a change to a program, its page takes 6 to 7 seconds to show
it, or 17 with PostgreSQL. Nobody has run Maratus for the public yet. The
[roadmap](ROADMAP.md) says what comes next.

## Setup

You need Git, [mise](https://mise.jdx.dev/), and a C library with its linker.
`lld` is only for WebAssembly:

```sh
sudo apt install build-essential lld   # Ubuntu 26.04
```

mise gets the other tools:

```sh
git clone https://github.com/benswift/maratus.git
cd maratus
mise trust
mise run setup
. ./env.sh
```

The first time, `mise run setup` builds the Cinch compiler in
`~/.cache/cinch-toolchains`, which takes three minutes with 12 cores. Then it
compiles Maratus as a library, so that your programs compile sooner, which takes
two minutes. After that it builds the command `maratus` and the others here. The
last line puts them on the path of this terminal, so each new one needs it too.

## A first site

```sh
cd ~/somewhere
maratus new garden
cd garden
maratus dev
```

The site is at `http://localhost:4000`, and changes there when you save a file.

## Guides

1. [Installing](guides/install.md)
2. [A site from a folder of Markdown](guides/static-site.md)
3. [Cinch for web developers](guides/cinch.md)
4. [A site with a program](guides/site-with-a-program.md)
5. [What Markdown can do](guides/markdown.md)
6. [A live application](guides/live-application.md)
7. [Databases](guides/databases.md)
8. [Resources](guides/resources.md)
9. [Testing](guides/testing.md)
10. [JavaScript and WebAssembly](guides/javascript.md)
11. [Slides](guides/decks.md)

## What to import

A project only compiles what it imports, so a site without a database has none
of the code for one.

| For        | Start with                                                                        | And then                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sites      | [maratus/site](src/maratus/site.cinch) and [articles](src/maratus/articles.cinch) | [decode](src/maratus/decode.cinch) and [decode/file](src/maratus/decode/file.cinch) for what files say, [content](src/maratus/content.cinch) and [content/links](src/maratus/content/links.cinch) for files with other rules, [assets](src/maratus/assets.cinch), [vite](src/maratus/vite.cinch), [feed](src/maratus/feed.cinch), [sitemap](src/maratus/sitemap.cinch), [theme](src/maratus/theme.cinch) |
| Markdown   | [maratus/markdown](src/maratus/markdown.cinch)                                    | [tree](src/maratus/markdown/tree.cinch), [html](src/maratus/markdown/html.cinch), [headings](src/maratus/markdown/headings.cinch), [code](src/maratus/markdown/code.cinch), [links](src/maratus/markdown/links.cinch), [components](src/maratus/markdown/components.cinch), [untrusted](src/maratus/markdown/untrusted.cinch)                                                                            |
| slides     | [maratus/decks](src/maratus/decks.cinch)                                          | [player](src/maratus/decks/player.cinch) for the browser, [slides](src/maratus/decks/slides.cinch), [qr](src/maratus/qr.cinch)                                                                                                                                                                                                                                                                           |
| live pages | [maratus/live](src/maratus/live.cinch)                                            | [serve](src/maratus/serve.cinch) and [program](src/maratus/program.cinch) for the server around them, [serve/folder](src/maratus/serve/folder.cinch), [uploads](src/maratus/uploads.cinch)                                                                                                                                                                                                               |
| databases  | [maratus/data](src/maratus/data.cinch)                                            | [sqlite](src/maratus/data/sqlite.cinch), [postgres](src/maratus/data/postgres.cinch), or [open](src/maratus/data/open.cinch) for a program with both, [table](src/maratus/data/table.cinch)                                                                                                                                                                                                              |
| resources  | [maratus/resource](src/maratus/resource.cinch)                                    | [pages](src/maratus/resource/pages.cinch), [store](src/maratus/resource/store.cinch)                                                                                                                                                                                                                                                                                                                     |
| tests      | [maratus/testing](src/maratus/testing.cinch)                                      | [story](src/maratus/testing/story.cinch), [explore](src/maratus/testing/explore.cinch), [testing/sqlite](src/maratus/testing/sqlite.cinch) or [testing/postgres](src/maratus/testing/postgres.cinch)                                                                                                                                                                                                     |
| any code   | [maratus/each](src/maratus/each.cinch) for lists                                  | [words](src/maratus/words.cinch) for numbers in texts, [files](src/maratus/files.cinch), [terminal](src/maratus/terminal.cinch)                                                                                                                                                                                                                                                                          |

## Examples

Both of these show an application at `http://localhost:4000`, and `--port` takes
another port:

```sh
# The manual of the framework itself. Any folder with a Cinch package will do
maratus docs dev .

# The people, publications and events of an invented school, in a new SQLite database
cd examples/admin && maratus dev
```

[packages/docs](packages/docs/README.md) is the program that makes manuals, a
site with a program of its own. [examples/admin](examples/admin/README.md) is an
application with accounts and rights, and runs on PostgreSQL too.

## Working on Maratus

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

## Licence

[Apache License 2.0 with LLVM exceptions](LICENSE), like Cinch itself. The
licences of other people's code are beside it, in [vendor](vendor/README.md),
[client/decks](client/decks/README.md) and `packages/docs/vendor`.
