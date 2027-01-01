# Documentation sites for Cinch packages

Use `maratus docs` to generate the manual of a Cinch package as a static site.
It contains the README and the guides of the package, and two pages for each
public module: a reference with the type-checked signatures, and the highlighted
source. People can search for names, types and words in the text. The pages can
also be opened from a local disk, or served from any folder of a web server.
Without JavaScript, there is an index of all names in place of the search. Every
page is also available as Markdown, for language models and other programs.

```sh
. ./env.sh                                   # in a checkout of Maratus
maratus docs path/to/package                 # write the manual to path/to/package/build/docs
maratus docs dev path/to/package             # serve it, and update open pages after a change
maratus docs check path/to/package           # run the examples, and print all problems
maratus docs all path/to/packages --out public
```

For a list of the options, run `maratus docs --help`. With `docs all`, a manual
is generated for each package in the folder, in `public/NAME/VERSION`, and an
index of the packages. Types from another package are links to the manual of
that package. The result for each package is in `results.json`, and the exit
status is 1 if there is a package without a manual.

## Versions

To publish a new version of a package, run `docs all` again with the same
`--out`. The manuals of other versions and packages in this folder aren't
changed, and don't have to be generated again, which would require the revision
of Cinch from that time. If the folder isn't on the same computer, for example
in a CI job, copy it there first.

Every page contains a menu with all versions, and the revision of Cinch that
each one was checked with. It leads to the same page of the other version, or to
the first page if that version doesn't have this page. On the pages of older
versions, there is also a link to the newest one, which is the one with the
highest number that isn't a preview such as `1.0.0-beta.1`. `public/NAME/` leads
to it too, and `public/NAME/llms.txt` is a list of the versions for language
models.

To remove a version, delete its folder, and run `docs all` again.

## Input files

- `package.toml` contains the name, the version and the modules. There is no
  reference page for a module with `exposed = false`. There is a page for its
  source if there are links to it, for example from a public module that exports
  a name from it.
- `README.md`, `CHANGELOG.md` and the Markdown files in `guides` and `docs` are
  pages of the manual. Links between them, to modules and to images are
  converted to links to the corresponding pages. A link to any other file is
  converted to a link to the repository of the package, if the package is a
  clean checkout of a pushed revision, or if the URL is specified with
  `--source`.
- Doc comments in the source start with `-- |`. A name in backticks is converted
  to a link if it's in scope in the module. For a link to a name in another
  module, write `[a circle](symbol:shapes/round.Circle)`. In a module without
  doc comments, any comment above a declaration is treated as one.

Doc comments are Markdown too. As in the standard library of Cinch, lines after
an empty line that are indented by two spaces are code, and each part that can
be parsed as Cinch is highlighted. In the README and in guides, only blocks that
start with ` ```cinch ` are highlighted. The lines of a table can't start with
`|`, because `-- |` is the start of a new doc comment, so write `name | sides`.

Modules with errors, broken links, failed examples, and names without a doc
comment are listed in the file `report.html` of each manual.

## Examples

Write an example like a session in the REPL of Cinch. Each line of the code
starts with `>`, and the result is below it:

```cinch
-- | The name with an article.
--
--   > name Apple
--   "an apple"
--   > map name [Apple, Cherry "sweet"]
--   ["an apple", "a sweet cherry"]
name: Fruit -> String
```

Whenever a manual is generated, all examples are compiled and run, and the
results are compared. If one of them is different, there's a note on the page,
and the line is in the report. `maratus docs check` prints every example that
fails with its actual result, so you can leave out the result of a new example,
and copy it from there:

```
src/fruit.cinch:12: there's no result below this example

  > map name [Apple, Cherry "sweet"]
  ["an apple", "a sweet cherry"]
```

With `--no-examples`, nothing is run.

The module of the comment is already imported. All examples in a comment belong
together, so an import or a definition can be used in those below it. Indent the
other lines of a longer expression or definition:

```cinch
--   > import data/list (sort)
--   > names: List String
--   > names = map name
--   >   [Cherry "sweet", Apple]
--   > sort names
--   ["a sweet cherry", "an apple"]
```

A result is written as in Cinch code, and can be on several lines. This is also
possible for the types of a package, without `deriving (Show)`: a value is
written with its constructor and its fields. If a type has an instance of `Show`
that isn't derived, or if its constructors are private, the result is the string
from `show`.

In the README and in guides, examples have to be in a block that starts with
` ```cinch `, and have to import the modules that they use. Those of a complete
guide belong together.

For a complete program, use a block that starts with ` ```cinch test `, as
described in the [reference of
Cinch](https://github.com/iand675/cinch/blob/main/reference/28-documentation.md).
Write the expected output below a line with `--- expect`, and a part of the
expected compiler error below a line with `--- error`.

## Markdown files

The Markdown version of `modules/shapes.html` is `modules/shapes.md`, and so on
for every page except the report. It contains the same names, types, comments
and links, and the links in it lead to other Markdown files. There's a link to
it on each page, and also in the `head`, as `rel="alternate"`.

`llms.txt` is a list of all pages with a summary of each one, in the format from
[llmstxt.org](https://llmstxt.org). `names.md` is a list of all names with their
types, for finding a function without reading the page of every module.

## How it works

In the first step, the package is compiled, because the types are read from the
interface files of the compiler. The compile-time rules and the examples of the
package are run in this step. Comments and line numbers are read with the parser
of the Cinch website, for which Node is required. The result is a folder with
the sources, the guides and JSON files.

All examples are compiled as one program, with a module for each comment or
guide. The instances for displaying the types of the package are generated, too.
If the program can't be compiled, the modules are checked separately to find all
examples with errors, and the program is compiled without these. An example that
crashes or takes longer than five seconds has no effect on the others.

In the second step, the pages are generated from this folder, without running
anything from it. The whole folder is treated as untrusted: HTML in comments and
guides is escaped, links can't contain scripts, and a name for which the path
would be outside the manual is an error. Images can be PNG, JPEG, GIF, WebP or
AVIF. SVG files are omitted, because they can contain scripts. The pages also
have a content security policy, so only the script of the manual can be run.

The second step is also possible with the output of `cinch doc extract` from the
compiler. There is a note in such a manual that the signatures haven't been
type-checked.

The syntax highlighting is based on the parser that is also used in editors, so
types and constructors have different colours, and so does the HTML in
`html!{…}`. In `mise run setup`, this parser is generated from the grammar of
Cinch with [tree-sitter](https://tree-sitter.github.io/tree-sitter/).

The search for names and types is based on code from the [Cinch
website](https://github.com/iand675/cinch/blob/main/website/src/lib/hoogle-search.ts),
under the Apache License 2.0. It's combined with `client/search.js` in
`mise run setup`.

## Tests

In `mise run test:docs`, the manual of the package in `tests/package` is
generated and tested in Chrome and Firefox, both from a local disk and from a
folder on a server. Pages are also generated from its Markdown files, to check
that these contain the same text. Scripts are then injected into all data of the
manual, to check that none of them is run. The package in `tests/examples`
contains examples of all kinds, including some with errors.
