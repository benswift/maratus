# Manuals of Cinch packages

`cinchweb docs` makes the manual of a Cinch package as a static site. It has the
README and guides, a page for each public module with the types that the
compiler checked and one with its source, and a search by name, by type and in
the text. The pages work from a disk and in any folder of a site. Without
JavaScript they only lack the search, and the search field then leads to a list
of all names.

```sh
. ./env.sh                                    # in the folder of this workspace
cinchweb docs path/to/package                 # writes path/to/package/build/docs
cinchweb docs dev path/to/package             # shows it while you work on it
cinchweb docs check path/to/package           # what it has, and what's wrong
cinchweb docs all path/to/packages --out public
```

`cinchweb docs --help` has the options. `docs all` makes a manual for each
package that it finds, in `public/NAME/VERSION`, with a page that lists them.
Their types link to each other's pages. `results.json` says how it went for each
one, and the command ends with 1 if a package has no manual.

## What it reads

- `package.toml` for the name, the version and the modules. A module with
  `exposed = false` has no page. Its source has one if something links to it,
  such as a public module that exports a name from there
- `README.md`, `CHANGELOG.md`, and the Markdown files in `guides` and `docs`.
  Links between them, to modules and to pictures lead to the right page. A link
  to any other file leads to the package's repository, if the package is a clean
  checkout of a revision that has been pushed, or `--source` says where it is
- comments that start with `-- |`. A name in backticks becomes a link if the
  module knows it, and `symbol:shapes/round.Circle` names something elsewhere.
  In a module without such comments, any comment above a declaration counts

Comments are Markdown too. Lines that are set off by two spaces after an empty
line are code, as in Cinch's own library. Each part of it that can be read as
Cinch has colours. In the README and in guides, code only does after
` ```cinch `. A table needs `name | sides` without a `|` at the start of its
lines, because `-- |` begins a new comment.

A block of code that starts with ` ```cinch test ` is an example that runs with
`--examples`. After `--- expect` comes what it should write, and after
`--- error` a part of the compiler's message. The page of a name says if its
example fails.

`report.html` in each manual lists modules with errors, links that lead nowhere,
examples that fail and names without a comment.

## How it works

The first step compiles the package, because the types come from the compiler's
interface files. That runs the package's compile-time rules, and its examples if
you ask for them. The comments and lines come from the reader that Cinch's own
website uses, and that one needs Node. The result is a folder of JSON with the
sources and guides.

The second step makes pages from such a folder, without running anything from
it. It trusts none of it: HTML in a comment or a guide shows as text, links
can't run scripts, and a name that would lead out of the manual is an error.
Pictures can be PNG, JPEG, GIF, WebP or AVIF. SVG files are left out, because
they can have scripts in them. Pages also have a content security policy that
only allows the manual's own script.

The second step takes the output of the compiler's `cinch doc extract` too. Such
a manual says that its signatures haven't been checked.

Colours for Cinch come from the parser that editors use, so a type looks
different from a constructor, and HTML in `html!{…}` has its own.
[tree-sitter](https://tree-sitter.github.io/tree-sitter/) makes it from Cinch's
grammar when `mise run setup` runs.

Matching names and types is code from
[Cinch's website](https://github.com/iand675/cinch/blob/main/website/src/lib/hoogle-search.ts),
under the Apache License 2.0. `mise run setup` puts it together with
`client/search.js`.

## Tests

`mise run test:docs` makes the manual of the package in `tests/package`, uses it
in Chrome and Firefox from a disk and from a folder on a server, and then puts
scripts into all of its data. It takes a minute.
