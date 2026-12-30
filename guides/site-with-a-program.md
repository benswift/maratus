# A site with a program

A [folder of Markdown](static-site.md) builds without any code. With a Cinch
program, a site can also have its own frontmatter fields, pages that are
generated from other data, and different HTML. If you're new to Cinch, read
[Cinch for web developers](cinch.md) first.

## Adding a program

```sh
maratus new kitchen
cd kitchen
maratus new --code
```

The first command creates a site from Markdown. `maratus new --code` adds a
program that builds the same site and leaves the content unchanged. It works in
the folder of any such site. The program doesn't use `layout.html`, so if your
site has one, move your changes to `src/layout.cinch`. `maratus new NAME --code`
does both in one step.

| File | Contents |
| --- | --- |
| `src/main.cinch` | assembles the site from its pages, the files in `public` and the feeds |
| `src/pages.cinch` | the HTML of each article, and the index pages |
| `src/layout.cinch` | the HTML around every page, and the settings that `site.toml` accepts |

This is `main.cinch` without its imports:

```cinch
main: [IO] Int
main = program (site make)

make: Setting -> [IO] Checked (List Output)
make setting = do
  known <-? from-file about "site.toml"
  found <-? articles setting "content"
  public <- as-they-are "public"
  let
    sheets = pages known.title found.all
    files = append public (feeds known found.all sheets)
    around = Around { about = known, menu = menu found.all, files = map address-of files }
  Ok (concat
    [files
    , style-files files
    , found.files
    , map (\one -> Page one.address (layout around one)) sheets])
```

`articles` parses the Markdown files and returns an `Article` for each one, with
its address, title, HTML and frontmatter. `Checked` is a `Result` whose `Err`
contains a list of problems, and `<-?` returns early with them.

The commands stay the same. A build compiles the program first if its source has
changed, which takes several seconds. An edit to a Markdown file needs no
compilation, so `maratus dev` updates the page immediately.

## Custom frontmatter

This example adds recipes, which specify a preparation time and a level of
effort:

```markdown title="content/recipes/pancakes.md"
---
title: Pancakes
date: 2026-11-02
minutes: 20
effort: easy
tags: [breakfast]
---

Whisk 2 eggs, 300 ml of milk and 200 g of flour, and fry them one by one.
```

Define a type for the fields that a recipe has besides the [standard
ones](static-site.md#pages), and a decoder that reads them:

```cinch title="src/recipes.cinch"
-- Recipes: the additional frontmatter of the files in `content/recipes`, and how to display it.
import category/applicative (pure, (<*>))
import category/functor ((<$>))
import data/string as string
import text/scan as scan
import text/show (nat-to-string)

import maratus/decode (Decoder, checked, one-of, required, whole)

data Recipe = { minutes: Nat, effort: Effort }

data Effort
  | Easy
  | Hard

-- | The decoder for a file with this name. Only files in `recipes` contain a recipe.
more: (name: String) -> Decoder (Option Recipe)
more name = if scan/string-starts-with "recipes/" name then map Some recipe else pure None

recipe: Decoder Recipe
recipe = Recipe
  <$> required "minutes" (checked quick whole)
  <*> required "effort" (one-of [("easy", Easy), ("hard", Hard)])

quick: Nat -> Result String Nat
quick minutes = if minutes <= 60 then Ok minutes else Err "should be an hour at most"

time: Recipe -> String
time recipe =
  let effort = case recipe.effort of
        Easy -> "easy"
        Hard -> "hard"
  in string/concat-all [nat-to-string recipe.minutes, " minutes, ", effort]
```

`articles-with` accepts this decoder. Its second argument is the function that
renders [components](markdown.md#components), and `usual` is the default:

```diff title="src/main.cinch"
-import maratus/articles (articles, menu)
+import maratus/articles (articles-with, menu)
 import maratus/assets (as-they-are)
 import maratus/decode/file (from-file)
+import maratus/markdown/components (usual)
…
 import pages (feeds, pages)
+import recipes (more)
…
-  found <-? articles setting "content"
+  found <-? articles-with more usual setting "content"
```

The field `more` of an article now contains a recipe or `None`, and the pages
can display it:

```diff title="src/pages.cinch"
 import layout (About, Sheet)
+import recipes (Recipe, time)
…
-type Text = Article Unit
+type Text = Article (Option Recipe)
…
         {about one}
+        {recipe-line one}
…
     <span><a href={one.address}>{one.title}</a>{draft one.is-draft}</span>
+    {recipe-line one}
…
+recipe-line: Text -> Option Html
+recipe-line one = map (\recipe -> html!{<p>{time recipe}</p>}) one.more
+
 tag-links: List String -> Html
```

`html!` contains HTML with Cinch expressions in braces.
[Markup](live-application.md#markup) describes its syntax. A file that uses it
needs both imports of `maratus/html`.

```sh
maratus build
```

```text
dist: 9 pages and 1 other file, … changed, 0 removed, in … ms
```

Recipes appear in the menu, in the index page at `/recipes/` and under their
tags, like any other article. [maratus/decode](../src/maratus/decode.cinch)
contains the other decoders. `shown-date` and `shown-number` from
[maratus/theme](../src/maratus/theme.cinch) format dates and decimal numbers.

## Validation errors

A build reports all errors in the frontmatter at once, with their files and
lines:

```markdown title="content/recipes/roast.md"
---
title: Roast
minute: 240
effort: heroic
---
```

```sh fails
maratus check
```

```text
content/recipes/roast.md:2: "minutes" is missing
content/recipes/roast.md:3: "minute" isn't a field here. There are …
content/recipes/roast.md:4: "effort" should be one of easy, hard, and it's "heroic"
```

```sh
rm content/recipes/roast.md
```

## Changing the layout

In `src/layout.cinch`, `layout` returns the HTML document around each page, and
`slides` the one around a slide deck. This change replaces the footer:

```diff title="src/layout.cinch"
-      <footer class="page-foot"><p>{if around.about.author == "" then around.about.title else around.about.author}</p></footer>
+      <footer class="page-foot"><p>Cooked and written by Edda</p></footer>
```

Keep changes of colours and fonts in `public/site.css`. To write all of the
styles yourself, remove the link to `/theme.css` from the layout and
`style-files` from `main.cinch`.

## Pages from other data

`from-file` reads a TOML, YAML or JSON file with a decoder. This file contains
the data for a page with a table:

```yaml title="data/cups.yaml"
- name: Flour
  grams: 120
- name: Sugar
  grams: 200
```

```cinch title="src/cups.cinch"
-- The weight of a cup of each ingredient, from `data/cups.yaml`.
import category/applicative ((<*>))
import category/functor ((<$>))

import maratus/decode (Decoder, list, only, required, text, whole)
import maratus/html
import syntax maratus/html as html

data Cup = { name: String, grams: Nat }

cups: Decoder (List Cup)
cups = list (only (Cup <$> required "name" text <*> required "grams" whole))

table: List Cup -> Html
table all = html!{
  <table>
    <thead><tr><th>One cup of</th><th>Grams</th></tr></thead>
    <tbody>
      @for one in {all} {<tr><td>{one.name}</td><td>{one.grams}</td></tr>}
    </tbody>
  </table>
}
```

`page` in `pages.cinch` creates a page from an address, a title and its content.
The menu is generated from the articles, so this page needs its own entry:

```diff title="src/main.cinch"
+import cups (cups, table)
 import layout (Around, about, layout)
-import pages (feeds, pages)
+import pages (feeds, page, pages)
…
   public <- as-they-are "public"
+  weights <-? from-file cups "data/cups.yaml"
…
-    sheets = pages known.title found.all
+    sheets = page "/cups/" "Cups" (table weights) : pages known.title found.all
…
-    around = Around { about = known, menu = menu found.all, files = map address-of files }
+    entries = append (menu found.all) [("Cups", "/cups/")]
+    around = Around { about = known, menu = entries, files = map address-of files }
```

```sh
maratus build
```

`make` runs for every build and can read any other source of data, such as a
database. `setting.drafts` is true if the build includes drafts, and
`setting.developing` is true in `maratus dev`.

## Assets

`as-they-are "public"` copies the files of a folder under their own names.
`folder` from [maratus/assets](../src/maratus/assets.cinch) adds a hash of the
content to each file name, as in `/assets/site.8f4ce896.css`, so that browsers
can cache the files indefinitely. In `maratus dev`, the files keep their own
names. `address` returns the address of a file by its original name, and reports
a problem if there's no such file. For scripts that Vite bundles, use
[maratus/vite](../src/maratus/vite.cinch), which [JavaScript and
WebAssembly](javascript.md) describes.

## Outputs

`make` returns a list of outputs. Each one has an address, which is
percent-encoded as in a link: the address of `/für dich/` is
`"/f%C3%BCr%20dich/"`. `link-to` from
[maratus/addresses](../src/maratus/addresses.cinch) encodes a name.

| Output | Result |
| --- | --- |
| `Page ADDRESS HTML` | a page |
| `File ADDRESS BYTES` | a file with this content |
| `Copy ADDRESS FILE` | a copy of a file |
| `Moved ADDRESS OTHER` | a page that redirects from an old address to a new one |
| `From ADDRESS FILE LINKS` | no file. It records the source file of a page, and the line of each link in it |

A broken link on any page fails the build. `found.files` contains the images
that the articles use and a `From` for each article, so the error names the
source file and the line.

## Other content conventions

`articles` expects the standard frontmatter and derives addresses from file
names. A site with other conventions can use the modules that `articles` is
built from. [maratus/content](../src/maratus/content.cinch) reads a folder with
a decoder, and [maratus/content/links](../src/maratus/content/links.cinch) turns
links between files into links between pages. Functions from `Document` to
`Document` transform the parsed Markdown before `document` from
[maratus/markdown/html](../src/maratus/markdown/html.cinch) renders it:

```cinch
    body = with-wide-tables (with-anchors (with-code (with-ids one.body)))
```

`with-ids` adds IDs to the headings, `with-code` highlights code, `with-anchors`
adds a link to each heading, and `with-wide-tables` lets wide tables scroll. The
source of [maratus/articles](../src/maratus/articles.cinch) is short enough to
copy and adapt.

## Watching other folders

`maratus dev` runs the program again after a change in `content`, `assets`,
`public`, `data`, `site.toml` or `layout.html`. The manifest can list more
paths:

```toml skip
[maratus]
site = "src/main.cinch"
watches = ["../recipes"]
```

## Running a step after the build

`site` returns a record whose field `finish` is a function. `maratus build`
calls it with the output folder once all files are written. In this example,
`index` is a function of yours that runs a search indexer:

```cinch skip
main = program ({ ..site make, finish = \folder -> index folder })
```

## Tests

`maratus test` compiles and runs the [programs in `tests`](testing.md). The one
in this project reads the site's own content and checks that the front page
links to the latest articles. It needs the new decoder too:

```diff title="tests/pages.cinch"
-import maratus/articles (articles)
+import maratus/articles (articles-with)
+import maratus/markdown/components (usual)
…
 import pages (pages, tag-address)
+import recipes (more)
…
-  read <- articles (Setting { drafts = True, developing = False }) "content"
+  read <- articles-with more usual (Setting { drafts = True, developing = False }) "content"
```

```sh
maratus test
```
