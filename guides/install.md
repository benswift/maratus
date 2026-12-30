# Installing

Maratus runs on Linux (x86-64 and ARM) and on macOS (Apple silicon). Continuous
integration tests it on Ubuntu 26.04 and macOS 26.

You need Git, curl, [mise](https://mise.jdx.dev/), and a C library and linker:

```sh skip
sudo apt install build-essential   # Ubuntu 26.04
xcode-select --install             # macOS
```

There is no release yet, so you run Maratus from a checkout. mise installs the
remaining tools:

```sh skip
git clone https://github.com/benswift/maratus.git
cd maratus
mise trust
mise run setup
. ./env.sh
```

`mise run setup` builds the Cinch compiler, compiles Maratus as a library, and
builds the `maratus` command. The first run takes several minutes. Sourcing
`env.sh` adds `maratus` and the compiler to `PATH` for the current shell. In
each new terminal, source it in this folder before you change to your project.

## Creating a project

`maratus new` creates a project in any folder, from one of five templates:

```sh
maratus new garden              # a static site from a folder of Markdown
maratus new kitchen --code      # a static site with its own Cinch program
maratus new lunch --live        # a live application
maratus new votes --data        # a live application with a database
maratus new canteen --accounts  # a live application with a database and user accounts
```

All of them use the same commands:

| Command | Description |
| --- | --- |
| `maratus dev` | runs a development server, which rebuilds the project and reloads the page after a change |
| `maratus build` | builds a site into `dist`, or an application into `build/dev` |
| `maratus serve` | serves the built site, or runs the application |
| `maratus check` | reports errors in the program, the content and the links, without writing the site |
| `maratus test` | compiles and runs the programs in `tests` |

You can leave `maratus dev` running while you use the others. `maratus serve`
uses the same port, 4000, unless you choose another one with `--port`.
`maratus COMMAND --help` lists all options.

With `--release`, `maratus build` and `maratus test` compile an optimised
program, which takes a minute or two. For an application,
`maratus serve --release` runs it, and `build/release` contains it.

`maratus slides` checks, prints and exports [slides](decks.md), `maratus schema`
and `maratus postgres` work with [databases](databases.md), and `maratus docs`
generates the manual of a Cinch package.

## package.toml

A project with a Cinch program has a manifest, `package.toml`:

```toml
schema = 2
name = "kitchen"
version = "0.1.0"
modules = [{ name = "main", path = "src/main.cinch" }]

[dependencies]
"benswift/maratus" = "0.1.0"

[maratus]
# The program that generates the site
site = "src/main.cinch"
```

`site` names the program that generates a static site. An application has `main`
there instead.

The dependency on Maratus resolves to the checkout that the `maratus` command
belongs to, or to the one in `MARATUS_HOME` if that's set. These dependencies
also need only a version:

- `"cinch/postgres"` and `"benswift/sqlite"`, which are bundled with Maratus
- the other packages that ship with the compiler, such as `"cinch/cli"`

`maratus` doesn't download packages, so any other dependency needs a path, as in
`"somebody/shapes" = { path = "../shapes" }`.
