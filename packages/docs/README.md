# Documentation sites for Cinch packages

Use `maratus docs` to generate the manual of a Cinch package as a static site.
It contains the README and the guides of the package, and two pages for each
public module: a reference with the type-checked signatures, and the highlighted
source. People can search for names, types and words in the text, and change the
values in the examples to see other results. The pages can
also be opened from a local disk, or served from any folder of a web server.
Without JavaScript, there is an index of all names in place of the search. Every
page is also available as Markdown, for language models and other programs.

```sh
. ./env.sh                                   # in a checkout of Maratus
maratus docs path/to/package                 # write the manual to path/to/package/build/docs
maratus docs dev path/to/package             # serve it, and update open pages after a change
maratus docs check path/to/package           # run the examples, and print all problems
maratus docs all path/to/packages --out public
maratus docs dependencies path/to/project    # write the manuals of its dependencies to build/manuals there
```

[Documenting a package](guides/documentation.md) is the guide for writing
comments, examples and guides. For a list of the options, run
`maratus docs --help`.

With `docs all`, a manual is generated for each package in the folder, in
`public/NAME/VERSION`, and an index of the packages. Types from another package
are links to the manual of that package. The result for each package is in
`results.json`, and the exit status is 1 if there is a package without a manual.
In such a folder, the same names are possible as in Cinch's registry, such as
`somebody/some-thing`, and versions such as `1.0.0`.

With `docs dependencies`, this is done for the packages that a project depends
on, in the versions that it's compiled with. For a site without a program, this
is only Maratus. Their examples aren't run.

## Versions

To publish a new version of a package, run `docs all` again with the same
`--out`. The manuals of other versions and packages in this folder aren't
changed, and don't have to be generated again, which would require the revision
of Cinch from that time. If the folder isn't on the same computer, for example
in a CI job, copy it there first, with the hidden file `.maratus`. This is the
list of all generated files. No other files are replaced or removed.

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
- Doc comments in the source start with `-- |`. In a module without any, a
  comment above a declaration is treated as one.
- `README.md`, `CHANGELOG.md` and the Markdown files in `guides` and `docs` are
  pages of the manual. Links between them, to modules and to images are
  converted to links to the corresponding pages. A link to a line of a module,
  such as `src/shapes.cinch#L20`, leads to its source.
- The stylesheets for examples with HTML are listed in `package.toml`, as `styles`
  in the section `[maratus.docs]`. The path of one in a dependency starts with the
  name of that package, such as `benswift/maratus/client/theme.css`.
- A link to any other file is converted to a link to the repository of the
  package, if the package is a clean checkout of a pushed revision, or if the URL
  is specified with `--source`. Without a URL, only the text of the link is
  displayed.

Modules with errors, broken links, failed examples, and names without a doc
comment are listed in the file `report.html` of each manual. Apart from these
names, they're also in `manual.json`.

## Examples

Whenever a manual is generated, the examples in the comments and guides are
compiled and run, and the results are compared. If one of them is different,
there's a note on the page. `maratus docs check` prints it with the actual
result, without generating the pages. With `--no-examples`, nothing is run.

All examples are compiled as one program, with a module for each comment or
guide. The instances for displaying the types of the package are generated, and
so are those for types that are defined in an example. If the program can't be
compiled, the modules are checked separately to find all examples with errors,
and the program is compiled without these. An example that crashes or takes
longer than five seconds has no effect on the others.

A result of the type `Html` from `maratus/html` is displayed in a frame, unless
there's a result in the comment or the guide. The height of the frame is adjusted
to its content by the script of the manual. The HTML is also included as text, and
in the Markdown version of the page.

Except for `docs check` and `docs dev`, the examples that contain strings or
numbers are then compiled to WebAssembly, with one program for each page. They're
run with the original values, and one with another result than before is left
out. Most programs have 90 to 230 kB, and each one is only loaded if a reader
selects one of its values. The runtime and the tools are installed in
`mise run setup`. Without them, the manual is generated without this feature.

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

In the second step, the pages are generated from this folder, without running
anything from it. The whole folder is treated as untrusted: HTML in comments and
guides is escaped, links can't contain scripts, and a symbolic link or a name
for which the path would be outside the manual is an error. Images can be PNG,
JPEG, GIF, WebP or AVIF, and no other files are published, except for the
stylesheets of examples. SVG files are omitted, because they can contain scripts.
The pages also have a content security policy, so only the script of the manual
can be run. The HTML of an example and its stylesheets are only used in a frame
with the attribute `sandbox`, in which scripts, forms and links are disabled.

The WebAssembly programs are also untrusted. They're run in a worker, and can't
access anything except for the values that were written by the reader. Their
output is displayed as text, or as HTML in such a frame. Images from other sites
aren't loaded in a frame, because their addresses could contain what the reader
has written. A program that runs for more than two seconds is stopped, and there
are limits for the memory (32 MB), the output, and the size of the program. The
content security policy only allows WebAssembly on pages with such an example.

The second step is also possible with the output of `cinch doc extract` from the
compiler. There is a note in such a manual that the signatures haven't been
type-checked.

### Packages by other people

Code from the package is run in the first step, so use an isolated environment
for it, without credentials. Before the second step, check what can't be known
from the data:

- whether its author is allowed to publish this version of the package. The name
  and the version are in `package.json`. If two folders contain the same ones,
  only the first is used.
- whether the pages can be generated with limited time and memory. Text that is
  nested or repeated thousands of times can take minutes. Do this for each
  package alone, because the manuals of all packages would otherwise be missing:

  ```sh
  CINCH_HEAP_LIMIT=2G timeout 60 maratus docs pages DATA --out /tmp/manual
  ```

### Parsers

The syntax highlighting is based on the parser that is also used in editors, so
types and constructors have different colours, and so does the HTML in
`html!{…}`. In `mise run setup`, this parser is generated from the grammar of
Cinch with [tree-sitter](https://tree-sitter.github.io/tree-sitter/).

The search for names and types is based on code from the [Cinch
website](https://github.com/iand675/cinch/blob/main/website/src/lib/hoogle-search.ts),
under the Apache License 2.0. It's combined with the scripts in `client` in
`mise run setup`.

## Tests

In `mise run test:docs`, the manual of the package in `tests/package` is
generated and tested in Chrome and Firefox, both from a local disk and from a
folder on a server. Pages are also generated from its Markdown files, to check
that these contain the same text. Scripts are then injected into all data of the
manual, to check that none of them is run. In `tests/untrusted.mjs`, the data
contains links to other files, names of other packages, and text that takes a
lot of time. The package in `tests/examples` contains examples of all kinds,
including some with errors, and the one in `tests/markup` examples with HTML. In
`tests/fields.mjs`, the values in the examples of `tests/fields` are changed, and
the programs are replaced by others that never end, require too much memory or
return scripts.
