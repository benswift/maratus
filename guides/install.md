# Installing

The supported platforms are Linux (x86-64 and ARM) and macOS (Apple silicon).
Continuous integration runs on Ubuntu 26.04 and macOS 26.

You need Git, curl, [mise](https://mise.jdx.dev/), and a C library and linker:

```sh skip
sudo apt install build-essential   # Ubuntu 26.04
xcode-select --install             # macOS
```

There is no release yet, so Maratus is run from a checkout. The remaining tools
are installed with mise:

```sh skip
git clone https://github.com/benswift/maratus.git
cd maratus
mise trust
mise run setup
. ./env.sh
```

During `mise run setup`, the Cinch compiler and the `maratus` command are built,
and Maratus is compiled as a library. The first run takes several minutes.
Source `env.sh` to add `maratus` and the compiler to the `PATH` of the current
shell. In each new terminal, do this in the Maratus folder before you change to
your project.

## Creating a project

Use `maratus new` to create a project in any folder, from one of five templates:

```sh
maratus new garden              # a static site from a folder of Markdown
maratus new kitchen --code      # a static site with a Cinch program
maratus new lunch --live        # a live application
maratus new votes --data        # a live application with a database
maratus new canteen --accounts  # a live application with a database and user accounts
```

The commands are the same for all of them:

| Command | Use it to |
| --- | --- |
| `maratus dev` | start a development server. After each change, the project is rebuilt and open pages are reloaded |
| `maratus build` | build a site into `dist`, or an application into `build/dev` |
| `maratus serve` | serve the built site, or start the application |
| `maratus check` | find errors in the program, the content and the links, without writing the site |
| `maratus test` | compile and run the programs in `tests` |

You can leave `maratus dev` running while you use the others. The default port
of both `maratus dev` and `maratus serve` is 4000, so choose another one with
`--port` if both are running. For a list of all options, run
`maratus COMMAND --help`.

Add `--release` to `maratus build` or `maratus test` for an optimised program,
which takes a minute or two to compile. An optimised application is in
`build/release`, and can be started with `maratus serve --release`.

There are further commands for [slides](decks.md) (`maratus slides`),
[databases](databases.md) (`maratus schema` and `maratus postgres`), and manuals
of Cinch packages (`maratus docs`).

## package.toml

The manifest of a project with a Cinch program is `package.toml`:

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

`site` is the path of the program for a static site. For an application, the key
is `main` instead.

The dependency on Maratus is resolved to the checkout of the `maratus` command,
or to the one in `MARATUS_HOME` if that's set. A version is also enough for
these dependencies:

- `"cinch/postgres"` and `"benswift/sqlite"`, which are bundled with Maratus
- the other packages in the repository of the compiler, such as `"cinch/cli"`

Packages aren't downloaded, so a path is required for any other dependency, as
in `"somebody/shapes" = { path = "../shapes" }`.
