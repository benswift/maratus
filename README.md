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
12. [What to import](guides/imports.md)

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

`mise run test` runs the framework's tests and `mise run lint` checks the code.
[docs/development.md](docs/development.md) has the other tests, how long they
take, and what's in each folder.

## Licence

[Apache License 2.0 with LLVM exceptions](LICENSE), like Cinch itself. The
licences of other people's code are beside it, in [vendor](vendor/README.md),
[client/decks](client/decks/README.md) and `packages/docs/vendor`.
