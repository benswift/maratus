# A site with a program

No code is required for a site from a [folder of Markdown](static-site.md). With
a Cinch program, you can also define your own frontmatter fields, generate pages
from other data, and change the HTML. If you're new to Cinch, read [Cinch for
web developers](cinch.md) first.

## Adding a program

```sh
maratus new kitchen
cd kitchen
maratus new --code
```

Use the first command to create a site from Markdown. With `maratus new --code`,
a program for the same site is added, and the content remains unchanged. You can
do this in the folder of any such site. `layout.html` isn't used by the program.
If there is one in your site, move the changes from there to `src/layout.cinch`.
To do both in one step, run `maratus new NAME --code`.

| File | Contents |
| --- | --- |
| `src/main.cinch` | the start of the program, where the site is assembled from the pages, the files in `public` and the feeds |
| `src/pages.cinch` | the HTML of each article, and the index pages |
| `src/layout.cinch` | the HTML around every page, and the settings that are allowed in `site.toml` |

This is `main.cinch` without the imports:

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

`articles` returns an `Article` for each Markdown file, with the address, title,
HTML and frontmatter. `Checked` is a `Result` with a list of problems in the
`Err`. If there are any, they're returned at the `<-?`.

The commands stay the same. If the source of the program has changed, it's
compiled first, which takes several seconds. After an edit to a Markdown file,
nothing has to be compiled, and the page is updated immediately in
`maratus dev`.

## Custom frontmatter

In this example, there are also recipes on the site, with a preparation time and
a level of effort:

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

Define a type for the fields of a recipe other than the [standard
ones](static-site.md#pages), and a decoder for reading them:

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

Pass this decoder to `articles-with`. The second argument is the function for
rendering [components](markdown.md#components), with `usual` as the default:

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

The field `more` of an article is now a recipe or `None`, and can be displayed
on the pages:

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

`html!` contains HTML with Cinch expressions in braces, as described in
[Markup](live-application.md#markup). Both imports of `maratus/html` are
required in a file with `html!`.

```sh
maratus build
```

```text
dist: 9 pages and 1 other file, … changed, 0 removed, in … ms
```

Like any other article, recipes appear in the menu, on the index page at
`/recipes/` and under their tags. The other decoders are in
[maratus/decode](../src/maratus/decode.cinch). To format dates and decimal
numbers, use `shown-date` and `shown-number` from
[maratus/theme](../src/maratus/theme.cinch).

## Validation errors

All errors in the frontmatter are reported at once, with their files and lines:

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
content/recipes/roast.md:3: there's no field "minute" here. The fields are …
content/recipes/roast.md:4: "effort" should be one of easy, hard, and it's "heroic"
```

```sh
rm content/recipes/roast.md
```

## Changing the layout

In `src/layout.cinch`, `layout` returns the HTML document around each page, and
`slides` the one around a slide deck. Replace the footer like this:

```diff title="src/layout.cinch"
-      <footer class="page-foot"><p>{if around.about.author == "" then around.about.title else around.about.author}</p></footer>
+      <footer class="page-foot"><p>Cooked and written by Edda</p></footer>
```

Put changes to the colours and fonts in `public/site.css`. To write all of the
styles yourself, remove the link to `/theme.css` from the layout and
`style-files` from `main.cinch`.

## Pages from other data

Use `from-file` to read a TOML, YAML or JSON file with a decoder. This file
contains the data for a page with a table:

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

Use `page` in `pages.cinch` to create a page from an address, a title and the
content. The menu is generated from the articles, so add a menu entry for this
page:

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

`make` is called for every build. Other sources of data, such as a database, can
also be read there. `setting.drafts` is true if drafts are included, and
`setting.developing` is true in `maratus dev`.

## Assets

With `as-they-are "public"`, the files of a folder are copied under the original
names. With `folder` from [maratus/assets](../src/maratus/assets.cinch), a hash
of the content is added to each file name, as in `/assets/site.8f4ce896.css`, so
that the files can be cached indefinitely. In `maratus dev`, the names are
unchanged. `address` returns the address for the original name of a file, or a
problem if there's no such file. For scripts that are bundled with Vite, use
[maratus/vite](../src/maratus/vite.cinch), as described in [JavaScript and
WebAssembly](javascript.md#in-a-site-with-a-program).

## Outputs

The result of `make` is a list of outputs. Their addresses are percent-encoded
as in a link: the address of `/für dich/` is `"/f%C3%BCr%20dich/"`. To encode a
name, use `link-to` from [maratus/addresses](../src/maratus/addresses.cinch).

| Output | Result |
| --- | --- |
| `Page ADDRESS HTML` | a page |
| `File ADDRESS BYTES` | a file with this content |
| `Copy ADDRESS FILE` | a copy of a file |
| `Moved ADDRESS OTHER` | a redirect from an old address to a new one |
| `From ADDRESS FILE LINKS` | no output, only a record of the source file of a page and the line of each link in it, for error messages |

A broken link on any page is a build error. `found.files` contains the images in
the articles and a `From` for each article, so the source file and the line are
part of the error message.

## Other content conventions

`articles` is for content with the standard frontmatter, where addresses are
derived from file names. For other conventions, use the modules that it's based
on: [maratus/content](../src/maratus/content.cinch) for reading a folder with a
decoder, and [maratus/content/links](../src/maratus/content/links.cinch) for
converting links between files into links between pages. Before the parsed
Markdown is rendered with `document` from
[maratus/markdown/html](../src/maratus/markdown/html.cinch), it can be
transformed with functions from `Document` to `Document`:

```cinch
    body = with-wide-tables (with-anchors (with-code (with-ids one.body)))
```

These functions are for heading IDs (`with-ids`), syntax highlighting
(`with-code`), a link beside each heading (`with-anchors`) and scrollable wide
tables (`with-wide-tables`). The source of
[maratus/articles](../src/maratus/articles.cinch) is short enough to copy and
adapt.

## Watching other folders

In `maratus dev`, the program is run again after a change in `content`,
`assets`, `public`, `data`, `site.toml` or `layout.html`. More paths can be
listed in the manifest:

```toml skip
[maratus]
site = "src/main.cinch"
watches = ["../recipes"]
```

## Running a step after the build

The field `finish` in the result of `site` is a function that is called at the
end of `maratus build`, once all files are written. The argument is the output
folder. In this example, a search indexer is started in `index`, which is a
function of yours:

```cinch skip
main = program ({ ..site make, finish = \folder -> index folder })
```

## Tests

The [programs in `tests`](testing.md) are compiled and run with `maratus test`.
In the test of this project, the content of the site is read, to check that
there are links to the latest articles on the front page. The new decoder is
required there too:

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
