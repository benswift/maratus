# Documentation sites for Cinch packages

`maratus docs` generates the manual of a Cinch package as a static site. A
manual contains the package's README and guides, and two pages for each public
module: a reference with the type-checked signatures, and the highlighted
source. People can search for names, types and words in the text. The pages also
work from a local disk and in any folder of a web server. Without JavaScript,
only the search is missing, and the search field leads to an index of all names.

```sh
. ./env.sh                                   # in a checkout of Maratus
maratus docs path/to/package                 # writes path/to/package/build/docs
maratus docs dev path/to/package             # serves it, and updates open pages
maratus docs check path/to/package           # lists contents and problems
maratus docs all path/to/packages --out public
```

`maratus docs --help` lists the options. `docs all` generates a manual for each
package that it finds, in `public/NAME/VERSION`, and an index of the packages.
Types link to the manuals of the other packages. `results.json` contains the
result for each package, and the command exits with status 1 if a package has no
manual.

## Input files

- `package.toml` contains the name, the version and the modules. A module with
  `exposed = false` has no reference page. Its source has a page if something
  links to it, such as a public module that exports a name from it.
- `README.md`, `CHANGELOG.md` and the Markdown files in `guides` and `docs`
  become pages. Links between them, to modules and to images lead to the
  corresponding pages. A link to any other file leads to the package's
  repository, if the package is a clean checkout of a pushed revision or
  `--source` specifies the URL.
- Doc comments in the source start with `-- |`. A name in backticks becomes a
  link if it's in scope in the module, and `symbol:shapes/round.Circle` links to
  a name in another module. In a module without doc comments, any comment above
  a declaration counts as one.

Doc comments are Markdown too. As in Cinch's standard library, lines after an
empty line that are indented by two spaces are code, and each part that can be
parsed as Cinch is highlighted. In the README and in guides, only blocks that
start with ` ```cinch ` are highlighted. The lines of a table can't start with
`|`, because `-- |` starts a new doc comment, so write `name | sides`.

A block that starts with ` ```cinch test ` is an example, which `--examples`
runs. The expected output follows a line with `--- expect`, and a part of the
expected compiler error a line with `--- error`. If an example fails, the page
says so beside the name that it belongs to.

`report.html` in each manual lists modules with errors, broken links, failed
examples, and names without a doc comment.

## How it works

The first step compiles the package, because the types come from the compiler's
interface files. This runs the package's compile-time rules, and with
`--examples` its examples. Comments and line numbers come from the parser of
Cinch's own website, which needs Node. The result is a folder with the sources,
the guides and JSON files.

The second step generates pages from such a folder, without running anything
from it. It treats the whole folder as untrusted: HTML in comments and guides is
escaped, links can't run scripts, and a name that would lead to a path outside
the manual is an error. Images can be PNG, JPEG, GIF, WebP or AVIF. SVG files
are omitted, because they can contain scripts. The pages also have a content
security policy that only allows the manual's own script.

The second step also accepts the output of the compiler's `cinch doc extract`.
Such a manual states that its signatures haven't been type-checked.

The syntax highlighting uses the same parser as editors, so types and
constructors have different colours, and so does the HTML in `html!{…}`.
`mise run setup` generates the parser from Cinch's grammar with
[tree-sitter](https://tree-sitter.github.io/tree-sitter/).

The search for names and types uses code from [Cinch's
website](https://github.com/iand675/cinch/blob/main/website/src/lib/hoogle-search.ts),
under the Apache License 2.0. `mise run setup` combines it with
`client/search.js`.

## Tests

`mise run test:docs` generates the manual of the package in `tests/package`, and
uses it in Chrome and Firefox, both from a local disk and from a folder on a
server. It then injects scripts into all of the manual's data, and checks that
none of them runs.
