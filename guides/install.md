# Installing

CinchWeb runs on Linux on x86-64. Nobody has tried it on macOS yet.

It needs [mise](https://mise.jdx.dev/), which gets the other tools, and Clang 21
with a C library, which turns the programs into machine code:

```sh skip
sudo apt install build-essential clang-21 llvm-21   # Ubuntu 26.04
```

CinchWeb isn't published yet, so it runs from its workspace. In that folder:

```sh skip
mise trust
mise run setup
. ./env.sh
```

`mise run setup` builds the Cinch compiler and then the command `cinchweb`. The
first time takes about five minutes with 12 cores. The last line puts both of
them on the path of this terminal, so each new terminal needs it too.

## A new project

A project can be in any folder. There are four kinds to start from:

```sh
cinchweb new garden          # a site from a folder of Markdown
cinchweb new kitchen --code  # a site that its own program makes
cinchweb new lunch --live    # a live application
cinchweb new votes --data    # the same with a database
```

The commands are the same for all of them:

| Command | What it does |
| --- | --- |
| `cinchweb dev` | shows the project, and shows it again after a change |
| `cinchweb build` | makes the finished site in `dist`, or the program in `build/dev` |
| `cinchweb serve` | shows the finished site, or runs the application |
| `cinchweb check` | looks for mistakes, and writes nothing |
| `cinchweb test` | runs the programs in `tests` |
| `cinchweb docs` | makes the manual of a Cinch package |

`cinchweb COMMAND --help` lists the options. `--release` makes `build`, `serve`
and `test` compile a faster program, which takes a minute or two.

## package.toml

A project with a program has a `package.toml`:

```toml
schema = 2
name = "kitchen"
version = "0.1.0"
modules = [{ name = "main", path = "src/main.cinch" }]

[dependencies]
"benswift/cinchweb" = "0.1.0"

[cinchweb]
main = "src/main.cinch"
```

This finds the CinchWeb that the command belongs to. `CINCHWEB_HOME` can name
the folder of another one. These also work with a version alone:

- `"cinch/web"`, `"cinch/postgres"` and `"benswift/sqlite"`, which CinchWeb
  brings along
- the other packages that come with the compiler, such as `"cinch/cli"`

`cinchweb` doesn't download packages, so any other one needs a folder, as in
`"somebody/shapes" = { path = "../shapes" }`.
