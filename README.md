# Maratus

Maratus is a web framework in [Cinch](https://cinch.systems/), named after the
[peacock spiders](https://en.wikipedia.org/wiki/Maratus).

- A folder of Markdown files builds into a static site with no code.
- Slide decks are Markdown files too.
- A site can include a Cinch program for custom types, layouts and pages.
- Live pages stay connected to the server over a WebSocket and update when data
  changes, without custom JavaScript.
- Applications store data in SQLite or PostgreSQL, with generated Cinch types
  for tables and SQL statements.
- Declaring a table's labels, relationships and permissions generates its lists
  and forms.
- People sign in with passkeys, passwords or one-time links.

Maratus is experimental and has no release yet. Cinch changes daily, so each
version is pinned to a single compiler revision, and API names will still
change. Rebuilding a site's or an application's program after a change takes
several seconds. The [roadmap](ROADMAP.md) has the planned work.

## Setup

You need Git, curl, [mise](https://mise.jdx.dev/), and a C library and linker
(`lld` is only needed for WebAssembly):

```sh
sudo apt install build-essential lld   # Ubuntu 26.04
```

mise installs the remaining tools:

```sh
git clone https://github.com/benswift/maratus.git
cd maratus
mise trust
mise run setup
. ./env.sh
```

The first `mise run setup` takes several minutes. It builds the Cinch compiler
in `~/.cache/cinch-toolchains`, compiles Maratus as a library so your programs
compile faster, and builds `maratus` and its companion commands. Sourcing
`env.sh` adds the compiler and commands to `PATH` for the current shell, so
source it in this folder in each new terminal.

## A first site

```sh
cd ~/somewhere
maratus new garden
cd garden
maratus dev
```

The site runs at `http://localhost:4000` and reloads automatically when you save
a file.

## Guides

1. [Installing](guides/install.md)
2. [A site from a folder of Markdown](guides/static-site.md)
3. [Cinch for web developers](guides/cinch.md)
4. [A site with a program](guides/site-with-a-program.md)
5. [Markdown features](guides/markdown.md)
6. [A live application](guides/live-application.md)
7. [Databases](guides/databases.md)
8. [Resources](guides/resources.md)
9. [Accounts](guides/accounts.md)
10. [Testing](guides/testing.md)
11. [JavaScript and WebAssembly](guides/javascript.md)
12. [Slides](guides/decks.md)
13. [Imports](guides/imports.md)

## Examples

Both commands serve at `http://localhost:4000` (pass `--port` to use another
port):

```sh
# The manual of the framework itself. Any folder with a Cinch package will do
maratus docs dev .

# The people, publications and events of an invented school, in a new SQLite database
cd examples/admin && maratus dev
```

[packages/docs](packages/docs/README.md) is a Maratus site program that
generates package documentation. [examples/admin](examples/admin/README.md) is
an application with user accounts and role-based permissions that also runs on
PostgreSQL.

## Development

`mise run test` runs the framework test suite and `mise run lint` checks
formatting, shell scripts and Cinch modules; see the
[other test suites, timings and repository layout](docs/development.md).

## Licence

[Apache License 2.0 with LLVM exceptions](LICENSE), the same as Cinch.
Third-party licences are kept alongside the vendored files in
[vendor](vendor/README.md), [client/decks](client/decks/README.md) and
`packages/docs/vendor`.
