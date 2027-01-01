# A site with a program

No code is required for a site from a [folder of Markdown](static-site.md). With
a Cinch program, you can also add pages from other data, define your own
frontmatter fields, and change the HTML. If you're new to Cinch, read [Cinch for
web developers](cinch.md) first.

## Adding a program

```sh
maratus new kitchen
cd kitchen
maratus new --code
```

Use the first command to create a site from Markdown. With `maratus new --code`,
a program for the same site is added, and the pages stay the same, including
those with a [custom layout](static-site.md#a-custom-layout). You can do this in
the folder of any such site. To do both in one step, run
`maratus new NAME --code`.

This is `src/main.cinch` without the imports:

```cinch
main: [IO] Int
main = program (site (pages content))

-- | The articles of the site, from the Markdown files in `content`.
content: Setting -> [IO] Checked (Articles Unit)
content setting = articles setting "content"
```

`articles` returns an `Article` for each Markdown file, with the address, title,
HTML and frontmatter. `Checked` is a `Result` with a list of problems in the
`Err`. `pages` from [maratus/site/pages](../src/maratus/site/pages.cinch)
creates the files of the site from these articles: a page for each of them, the
lists for folders and tags, the menu, the sitemap and the feeds.

The commands stay the same. If the source of the program has changed, it's
compiled first, which takes several seconds. After an edit to a Markdown file,
nothing has to be compiled, and the page is updated immediately in
`maratus dev`.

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

`html!` contains HTML with Cinch expressions in braces, as described in
[Markup](live-application.md#markup). Both imports of `maratus/html` are
required in a file with `html!`.

Use `article` to create an article from an address, a title and the HTML, and
add it to those from the Markdown files. If the file can't be read, or its
content isn't valid, the problems are returned at the `<-?`:

```diff title="src/main.cinch"
-import maratus/articles (Articles, articles)
+import maratus/articles (Articles, article, articles)
+import maratus/decode/file (from-file)
 import maratus/problem (Checked)
…
 import maratus/site/pages (pages)
+
+import cups (cups, table)
…
-content setting = articles setting "content"
+content setting = do
+  found <-? articles setting "content"
+  weights <-? from-file cups "data/cups.yaml"
+  Ok ({ ..found, all = article "/cups/" "Cups" (table weights) : found.all })
```

```sh
maratus build
```

```text
dist: 7 pages and 1 other file, … changed, 0 removed, in … ms
```

Like any other page, it's in the menu and the sitemap. The description, the date
and the tags are fields of [`Article`](../src/maratus/articles.cinch), and can
be set with a record update. You can also change the articles from the Markdown
files in this way, such as the `text` of the front page, which has the address
`/`. Without an article for this address, the front page is a list of all pages.
For a page without the layout of the site, put the complete HTML document into
the field `document`. The page is still in the menu and the lists.

To combine articles from several folders, use `together`. A package can also
return articles, such as the one for [slides](../packages/slides/README.md).

`content` is called for every build. Other sources of data, such as a database,
can also be read there. `setting.drafts` is true if drafts are included, and
`setting.developing` is true in `maratus dev`.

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
ones](static-site.md#pages), a decoder for reading them, and a function for
displaying them:

```cinch title="src/recipes.cinch"
-- Recipes: the additional frontmatter of the files in `content/recipes`, and how to display it.
import category/applicative (pure, (<*>))
import category/functor ((<$>))
import data/string as string
import text/scan as scan
import text/show (nat-to-string)

import maratus/articles (Article)
import maratus/decode (Decoder, checked, one-of, required, whole)
import maratus/html
import syntax maratus/html as html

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

-- | Display the time and the effort of a recipe below the heading, and in lists.
with-time: Article (Option Recipe) -> Article Unit
with-time one = case one.more of
  None -> Article { ..one, more = () }
  Some recipe ->
    let time = time-of recipe
    in Article { ..one, more = (), heading = html!{{one.heading}<p>{time}</p>}, description = time }

time-of: Recipe -> String
time-of recipe =
  let effort = case recipe.effort of
        Easy -> "easy"
        Hard -> "hard"
  in string/concat-all [nat-to-string recipe.minutes, " minutes, ", effort]
```

Pass the decoder to `articles-with`. The second argument is the function for
rendering [components](markdown.md#components), with `usual` as the default. The
result of the decoder is in the field `more` of an article:

```diff title="src/main.cinch"
-import maratus/articles (Articles, article, articles)
+import maratus/articles (Articles, article, articles-with)
 import maratus/decode/file (from-file)
+import maratus/markdown/components (usual)
…
 import cups (cups, table)
+import recipes (more, with-time)
…
-  found <-? articles setting "content"
+  found <-? articles-with more usual setting "content"
…
-  Ok ({ ..found, all = article "/cups/" "Cups" (table weights) : found.all })
+  Ok (Articles { ..found, all = article "/cups/" "Cups" (table weights) : map with-time found.all })
```

```sh
maratus build
```

```text
dist: 10 pages and 1 other file, … changed, 0 removed, in … ms
```

Recipes also appear in the menu, on the index page at `/recipes/` and under
their tags. The other decoders are in
[maratus/decode](../src/maratus/decode.cinch). A standard field can be read with
your decoder as well. With `required "date" date-time`, for example, a recipe
without a date is an error.

The `date` of an article is an `Option DateTime`. Use `date-part` from
`data/time/date-time` to get the date from a `DateTime`, for example to [compare
it with another one](cinch.md#lists-strings-and-dates). To format dates and
decimal numbers, use `shown-date` and `shown-number` from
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

## Other files and redirects

The result of `pages content setting` is the list of all files of the site. To
add others, such as a redirect from an old address, write a function that
returns a longer list:

```diff title="src/main.cinch"
-import maratus/site (Setting, program, site)
+import maratus/site (Moved, Output, Setting, program, site)
…
-main = program (site (pages content))
+main = program (site make)
+
+make: Setting -> [IO] Checked (List Output)
+make setting = do
+  made <-? pages content setting
+  Ok (Moved "/pancakes/" "/recipes/pancakes/" : made)
```

These are the kinds of outputs:

| Output | Result |
| --- | --- |
| `Page ADDRESS HTML` | a page. The HTML is the complete document, without the layout of the other pages |
| `File ADDRESS BYTES` | a file with this content |
| `Copy ADDRESS FILE` | a copy of a file |
| `Moved ADDRESS OTHER` | a redirect from an old address to a new one |
| `From ADDRESS FILE LINKS` | no output, only a record of the source file of a page and the line of each link in it, for error messages |

The addresses are percent-encoded as in a link: the address of `/für dich/` is
`"/f%C3%BCr%20dich/"`. To encode a name, use `link-to` from
[maratus/addresses](../src/maratus/addresses.cinch). An address that is used
twice is a build error, and so is a broken link on any page.

## Changing the HTML

For a different layout, a [`layout.html`](static-site.md#a-custom-layout) is
enough. To change the HTML of the articles and lists as well, add the modules in
which it's defined to your project:

```sh
maratus new --html
```

| File | Contents |
| --- | --- |
| `src/pages.cinch` | the HTML of each article, the lists, and the feeds |
| `src/layout.cinch` | the HTML around every page, and the settings that are allowed in `site.toml` |
| `tests/pages.cinch` | a test of these pages |

These are copies of the modules in Maratus, so the changes in a new version of
Maratus aren't applied to them. Import your copy in place of the original:

```diff title="src/main.cinch"
 import maratus/site (Moved, Output, Setting, program, site)
-import maratus/site/pages (pages)
…
 import cups (cups, table)
+import pages (pages)
 import recipes (more, with-time)
```

In `src/layout.cinch`, `layout` returns the HTML document around each page. If
there is a `layout.html`, it's used in place of `layout`. Replace the footer
like this:

```diff title="src/layout.cinch"
-      <footer class="page-foot"><p>{maybe around.about.title identity around.about.author}</p></footer>
+      <footer class="page-foot"><p>Cooked and written by Edda</p></footer>
```

```sh
maratus build
```

The HTML of an article is in `article-page` in `src/pages.cinch`, and the list of
the newest pages on the front page in `latest`.

Put changes to the colours and fonts in `public/site.css`. To write all of the
styles yourself, remove the link to `/theme.css` from the layout and
`style-files` from `src/pages.cinch`.

To create a new site with these modules, run `maratus new NAME --html`.

## Assets

The files in `public` are copied under the original names. With `folder` from
[maratus/assets](../src/maratus/assets.cinch), a hash of the content is added to
each file name in another folder, as in `/assets/site.8f4ce896.css`, so that the
files can be cached indefinitely. In `maratus dev`, the names are unchanged.
`address` returns the address for the original name of a file, or a problem if
there's no such file. For scripts that are bundled with Vite, use
[maratus/vite](../src/maratus/vite.cinch), as described in [JavaScript and
WebAssembly](javascript.md#in-a-site-with-a-program).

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
In this one, the time that is displayed for a recipe is tested:

```cinch title="tests/recipes.cinch"
-- Run this with `maratus test`.
import effect/test (assert-eq)

import maratus/articles (Article, article)
import maratus/html
import syntax maratus/html as html
import maratus/testing (suite)

import recipes (Easy, Recipe, with-time)

main: [IO] Int
main =
  let pancakes = Article { ..article "/pancakes/" "Pancakes" html!{}, more = Some (Recipe { minutes = 20, effort = Easy }) }
  in suite [("the time of a recipe", [assert-eq "in lists" "20 minutes, easy" (with-time pancakes).description])]
```

```sh
maratus test recipes
```

```text
ok      the time of a recipe
1 passed
```
