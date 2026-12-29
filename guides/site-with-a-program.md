# A site with a program

[A folder of Markdown](static-site.md) is a site as it is. With a program, its
files can say more, some pages can come from other data, and all of the HTML is
yours to change. If you haven't written any Cinch yet, read
[Cinch for web developers](cinch.md) first.

## Add a program

```sh
maratus new kitchen
cd kitchen
maratus new --code
```

The first command makes a folder of Markdown. The last one works in any such
folder: it adds a program that makes the same site, and leaves the texts as they
are. `maratus new NAME --code` does both at once.

| File | What's in it |
| --- | --- |
| `src/main.cinch` | what's in the site: its pages, the files from `public`, the feeds |
| `src/pages.cinch` | the HTML of a text, and the lists that lead to it |
| `src/layout.cinch` | what's around each page, and what `site.toml` can say |

This is all of `main.cinch` apart from its imports:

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

`articles` reads the texts. Each of them has an address, a title, its HTML, and
what the lines at the top of the file say. `Checked` stands for a `Result` with a
list of problems in its `Err`, and `<-?` ends the block there.

The commands stay the same. The first build compiles the program, which takes
about half a minute, and later ones only do so if the program has changed. A text
that you save while `maratus dev` runs is on its page at once.

## Pages that say more

Say the site should have recipes too, with the minutes that each takes:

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

A type has what these files say in addition to the
[lines of every page](static-site.md#pages), and a decoder reads it:

```cinch title="src/recipes.cinch"
-- Recipes: what the files in `content/recipes` say in addition, and how the pages show it.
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

-- | The recipe in a file with this name, if it's one.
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

`articles-with` takes that decoder. It also takes the function that shows
[components](markdown.md#components), and `usual` is the one that `articles` has:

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

Every text now has a recipe or `None` as its `more`, and the pages show it:

```diff title="src/pages.cinch"
 import layout (About, Sheet)
+import recipes (Recipe, time)
…
-type Text = Article Unit
+type Text = Article (Option Recipe)
…
   {about one}
+  {recipe-line one}
…
   <span><a href={one.address}>{one.title}</a>{draft one.is-draft}</span>
+  {recipe-line one}
…
+recipe-line: Text -> Html/HtmlNode
+recipe-line one = maybe Html/HtmlEmpty (\recipe -> html!{<p>{time recipe}</p>}) one.more
+
 tag-links: List String -> Html/HtmlNode
```

`html!` turns markup into a value. What's in braces is a Cinch expression, and a
text in it is escaped. A file that uses `html!` needs the two imports that name
`web/html`. A space or a line break right before a tag gets lost if there's
another tag or a brace before it, so write `{" "}` where one belongs.

```sh
maratus build
```

```text
dist: 9 pages and 1 other file, … changed, 0 removed, in … ms
```

Recipes are in the menu, in the list at `/recipes/` and under their tags, like
any other text. [maratus/decode](../src/maratus/decode.cinch) has the other
decoders. `shown-date` and `shown-number` from
[maratus/theme](../src/maratus/theme.cinch) write a date and a number with a
fraction for people.

## Mistakes

A build shows everything that's wrong at once, with the file and the line:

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

## Another layout

`layout` in `src/layout.cinch` is the whole page around a text. This gives the
site a footer of its own:

```diff title="src/layout.cinch"
-    <footer class="page-foot"><p>{if around.about.author == "" then around.about.title else around.about.author}</p></footer>
+    <footer class="page-foot"><p>Cooked and written by Edda</p></footer>
```

Colours and fonts still belong in `public/site.css`. For a look that starts from
nothing, take the link to `/theme.css` out of the layout, and `style-files` out of
`main.cinch`.

## Pages from other data

`from-file` reads TOML, YAML and JSON with a decoder. This file is for a page
with a table:

```yaml title="data/cups.yaml"
- name: Flour
  grams: 120
- name: Sugar
  grams: 200
```

```cinch title="src/cups.cinch"
-- What a cup of something weighs, from `data/cups.yaml`.
import category/applicative ((<*>))
import category/functor ((<$>))
import text/show (nat-to-string)
import web/html as Html
import syntax web/html as html

import maratus/decode (Decoder, list, only, required, text, whole)

data Cup = { name: String, grams: Nat }

cups: Decoder (List Cup)
cups = list (only (Cup <$> required "name" text <*> required "grams" whole))

table: List Cup -> Html/HtmlNode
table all = html!{<table>
<thead><tr><th>One cup of</th><th>Grams</th></tr></thead>
<tbody>{map (\one -> html!{<tr><td>{one.name}</td><td>{nat-to-string one.grams}</td></tr>}) all}</tbody>
</table>}
```

`page` in `pages.cinch` makes a page from an address, a title and what's below it.
The menu only knows the texts, so this one has to be added:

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

`make` runs for every build, and can read whatever it needs, also from a
database. `setting.drafts` says whether drafts belong to the site, and
`setting.developing` whether somebody is working on it.

## Styles, pictures and fonts

`as-they-are "public"` gives the files of a folder that keep their names.
`folder` from [maratus/assets](../src/maratus/assets.cinch) puts the files of a
folder into the site under names that change with what's in them, such as
`/assets/site.8f4ce896.css`, so browsers can keep them for as long as they like.
Its function `address` gives the address for a file's name, and a wrong name is a
problem like any other. For scripts that Vite puts together, there's
[maratus/vite](../src/maratus/vite.cinch), and
[JavaScript and WebAssembly](javascript.md) has more about that.

## What a site is made of

`make` gives a list of these. An address is what a link says, so `/für dich/` is
`"/f%C3%BCr%20dich/"`, and `link-to` from
[maratus/addresses](../src/maratus/addresses.cinch) makes one of a name:

| Output | What it makes |
| --- | --- |
| `Page ADDRESS HTML` | a page |
| `File ADDRESS BYTES` | any other file |
| `Copy ADDRESS FILE` | a copy of a file |
| `Moved ADDRESS OTHER` | a page that sends people from an old address to a new one |
| `From ADDRESS FILE LINKS` | nothing. It says which file has the links of a page, and in which lines |

A build ends with a problem if a link on a page leads nowhere. `found.files` has
the pictures that the texts use, and a `From` for each text, so the problem names
the file and the line.

## Files that follow other rules

`articles` expects the lines at the top that every page of the usual site can
have, and makes the address from the name of the file. A site with other rules can
start from what it's made of: [maratus/content](../src/maratus/content.cinch)
reads a folder with a decoder, and
[maratus/content/links](../src/maratus/content/links.cinch) turns links between
files into links between pages. Functions from `Document` to `Document` change a
text before `markdown/document` shows it:

```cinch
    body = with-wide-tables (with-anchors (with-code (with-ids one.body)))
```

`with-ids` gives the headings ids, `with-code` colours the code, `with-anchors`
puts a link beside each heading, and `with-wide-tables` lets tables scroll. All of
[maratus/articles](../src/maratus/articles.cinch) is about 250 lines, to copy
from.

## Other folders

`maratus dev` runs the program again when something changes in `content`,
`assets`, `public`, `data`, `site.toml` or `layout.html`. The manifest can name
more:

```toml skip
[maratus]
site = "src/main.cinch"
watches = ["../recipes"]
```

`site` gives a record, which also says what to do in the folder of the finished
site after a build. This runs a program for it:

```cinch skip
main = program ({ ..site make, finish = \folder -> index folder })
```

## Tests

`maratus test` compiles and runs the programs in `tests`. The one that's in this
project reads the real texts, and looks for them in the list on the front page.
See [Testing](testing.md).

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
