# Installing

Maratus runs on Linux on x86-64 and ARM, and on macOS on Apple silicon. Its tests
run on Ubuntu 26.04 and macOS 26.

It needs [mise](https://mise.jdx.dev/), which gets the other tools, and a C
library with its linker:

```sh skip
sudo apt install build-essential   # Ubuntu 26.04
xcode-select --install             # macOS
```

There's no release yet, so Maratus runs from a checkout:

```sh skip
git clone https://github.com/benswift/maratus.git
cd maratus
mise trust
mise run setup
. ./env.sh
```

`mise run setup` builds the Cinch compiler, Maratus as a library, and the command
`maratus`. The first time takes about seven minutes with 12 cores. The last line
puts the command and the compiler on the path of this terminal, so each new
terminal needs it too.

## A new project

A project can be in any folder. There are five kinds to start from:

```sh
maratus new garden              # a site from a folder of Markdown
maratus new kitchen --code      # a site that its own program makes
maratus new lunch --live        # a live application
maratus new votes --data        # the same with a database
maratus new canteen --accounts  # and with people who sign in
```

The commands are the same for all of them:

| Command | What it does |
| --- | --- |
| `maratus dev` | shows the project, and shows it again after a change |
| `maratus build` | makes the finished site in `dist`, or the program in `build/dev` |
| `maratus serve` | shows the finished site, or runs the application |
| `maratus check` | looks for mistakes, and writes nothing |
| `maratus test` | runs the programs in `tests` |

`maratus dev` can keep running while you use the others. `maratus COMMAND --help`
lists the options. `--release` makes `build`, `serve` and `test` compile a faster
program, which takes a minute or two.

There are four more for particular jobs: `maratus slides` for [slides](decks.md),
`maratus schema` and `maratus postgres` for [databases](databases.md), and
`maratus docs`, which makes the manual of a Cinch package.

## package.toml

A project with a program has a `package.toml`:

```toml
schema = 2
name = "kitchen"
version = "0.1.0"
modules = [{ name = "main", path = "src/main.cinch" }]

[dependencies]
"benswift/maratus" = "0.1.0"

[maratus]
# The program that makes the site
site = "src/main.cinch"
```

The last line names the program. `site` is for one that makes a site, and `main`
for an application.

This finds the Maratus that the command belongs to. `MARATUS_HOME` can name
the folder of another one. These also work with a version alone:

- `"cinch/postgres"` and `"benswift/sqlite"`, which Maratus brings along
- the other packages that come with the compiler, such as `"cinch/cli"`

`maratus` doesn't download packages, so any other one needs a folder, as in
`"somebody/shapes" = { path = "../shapes" }`.
