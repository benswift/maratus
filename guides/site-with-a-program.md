# A site with a program

A program can add to the site that [a folder of Markdown](static-site.md) makes,
and change how it looks. It can also make a site of its own from the start.

## Add a program

These two files give a site a program:

```sh
cinchweb new kitchen
cd kitchen
```

```toml title="package.toml"
schema = 2
name = "kitchen"
version = "0.1.0"
modules = [{ name = "main", path = "src/main.cinch" }]

[dependencies]
"benswift/cinchweb" = "0.1.0"

[cinchweb]
main = "src/main.cinch"
```

```cinch title="src/main.cinch"
-- The site from the folder, as it is without a program.
import cinchweb/plain (plain)
import cinchweb/serve (Program)
import cinchweb/site (program)

main: Program Int
main = program plain
```

The commands stay the same, and so does the site. The first build compiles the
program, which takes about half a minute. Later ones only do that again if the
program has changed.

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
[lines of every page](static-site.md#pages), and a decoder reads it. A `Look`
says how their pages show it:

```cinch title="src/recipes.cinch"
-- Recipes: what else the files in `content/recipes` have to say, and how the pages show it.
import category/applicative ((<*>))
import category/functor ((<$>))
import text/show (nat-to-string)
import web/html as Html
import syntax web/html as html

import cinchweb/decode (Decoder, checked, one-of, required, whole)
import cinchweb/plain (Kind, Look, kind, link, usual-look)

export recipes

data Recipe = { minutes: Nat, effort: Effort }

data Effort
  | Easy
  | Hard

recipe: Decoder Recipe
recipe = Recipe
  <$> required "minutes" (checked quick whole)
  <*> required "effort" (one-of [("easy", Easy), ("hard", Hard)])

quick: Nat -> Result String Nat
quick minutes = if minutes <= 60 then Ok minutes else Err "should be an hour at most"

recipes: Kind
recipes = kind "recipes" recipe (Look
  { ..usual-look
  , above = \_ one -> html!{<p>{time one.more}</p>}
  , list = \all -> html!{<ul>{map (\one -> html!{<li>{link one}, {time one.more}</li>}) all}</ul>}
  })

time: Recipe -> Html/HtmlNode
time recipe =
  let effort = case recipe.effort of
        Easy -> "easy"
        Hard -> "hard"
  in html!{<>{nat-to-string recipe.minutes} minutes, {effort}</>}
```

`html!` turns markup into a value. What's in braces is a Cinch expression, and a
text in it is escaped. A file that uses `html!` needs the two imports that name
`web/html`. Spaces on a line stay, as in HTML. A line break between two tags, or
between a brace and a tag, leaves no space, so write `{" "}` where one belongs.

The program takes the usual site, and changes one thing in it:

```cinch title="src/main.cinch"
-- The site from the folder, with recipes.
import cinchweb/plain (Changes, plain-with, unchanged)
import cinchweb/problem (Fine)
import cinchweb/serve (Program)
import cinchweb/site (program)

import recipes (recipes)

main: Program Int
main = program (plain-with (\_ -> Fine (Changes { ..unchanged, kinds = [recipes] })))
```

```sh
cinchweb build
```

```text
dist: 9 pages and 1 other file, … changed, 0 removed, in … ms
```

Recipes are in the menu and the feeds, and each is under its tags, like any other
page. What `above` gives stands between the heading and the text, and there's a
`below` for the end of the text. `list` is for the page at `/recipes/`, and comes
after the text of `content/recipes/index.md` if there is one. All three get the
recipes with the newest first. `neighbours` finds the ones before and after a
recipe in such a list.

[cinchweb/decode](../src/cinchweb/decode.cinch) has the other decoders.
`shown-date` and `shown-number` from [cinchweb/theme](../src/cinchweb/theme.cinch)
write a date and a number with a fraction for people.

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
cinchweb check
```

```text
content/recipes/roast.md:2: "minutes" is missing
content/recipes/roast.md:3: "minute" isn't a field here. There are …
content/recipes/roast.md:4: "effort" should be one of easy, hard, and it's "heroic"
```

```sh
rm content/recipes/roast.md
```

## Another look

A file `public/site.css` changes the usual look, also without a program. A
function can also replace the whole page around the content. This one has the
usual styles, and a footer of its own:

```cinch title="src/look.cinch"
-- What's around the content of each page.
import web/html as Html
import web/types (SafeHtml)
import syntax web/html as html

import cinchweb/addresses (link-to)
import cinchweb/theme (Frame)

export look

look: Frame -> SafeHtml -> SafeHtml
look about content = Html/render-html-document (html!{
  <html lang={about.language}>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{about.title}</title>
      <link rel="stylesheet" href="/theme.css">
      {about.head}
    </head>
    <body>
      <a class="skip" href="#Content">Skip to the content</a>
      <header class="page-head">
        <a class="site" href={about.home}>{about.site}</a>
        <nav aria-label="Site"><ul>{map menu-item about.menu}</ul></nav>
      </header>
      <main id="Content">{content}</main>
      <footer class="page-foot"><p>Cooked and written by Edda</p></footer>
    </body>
  </html>
})

menu-item: (String, String) -> Html/HtmlNode
menu-item (name, address) = html!{<li><a href={link-to address}>{name}</a></li>}
```

`about.head` has the site's icon and its `site.css`. Without the link to
`theme.css`, a page only has the styles from `site.css`.

## Other pages

`others` is for pages that no file makes, such as those from a calculation or
other data. This is the last version of the program:

```cinch title="src/main.cinch"
-- The site from the folder, with recipes, a look of its own and a table of measures.
import text/show (nat-to-string)
import web/html as Html
import syntax web/html as html

import cinchweb/plain (Changes, plain-with, unchanged)
import cinchweb/problem (Fine)
import cinchweb/serve (Program)
import cinchweb/site (program)

import look (look)
import recipes (recipes)

main: Program Int
main = program (plain-with (\_ -> Fine (Changes
  { ..unchanged
  , kinds = [recipes]
  , around = look
  , others = \page -> [page "/measures/" "Measures" "How much a cup is" measures]
  })))

measures: Html/HtmlNode
measures = html!{<ul>{map measure cups}</ul>}

cups: List Nat
cups = [2, 3, 4]

measure: Nat -> Html/HtmlNode
measure count = html!{<li>{nat-to-string count} cups are {nat-to-string (count * 250)} ml</li>}
```

```sh
cinchweb build
```

The function that `plain-with` takes runs for every build. It can read files or a
database, and it gets a `Setting`, which says whether drafts belong to the site.
`shows` in the same record is for [components](markdown.md#components).

## A site from the start

A site that needs something else altogether makes its list of pages itself. This
one has a layout, a style sheet and posts, and nothing of the usual site:

```sh
cd ..
cinchweb new club --code
cd club
cinchweb build
```

`src/pages.cinch` says what's on its pages, and `src/main.cinch` which there are:

```cinch
make: Setting -> [IO] Checked (List Output)
make setting = do
  found <- folder post "content/posts"
  let posts = map (filter (\one -> setting.drafts || not one.front.draft)) found
  files <- assets/folder setting.developing "/assets/" "assets"
  public <- as-they-are "public"
  everything public <$> files <*> posts |> and-then identity
```

A `Checked` value is either `Fine`, or `Wrong` with a list of problems. `<$>`
and `<*>` combine several and collect the problems of all of them, and
`and-then` goes on if there are none. `folder` reads the files with a decoder,
and `only` around a decoder is what finds a misspelt name in them.
`setting.drafts` is true in `dev`, and with `--drafts`. At the end,
`check-links` looks for links that lead nowhere:

```cinch
everything public files posts = assets/address "site.css" files |> and-then (\style ->
  check-links (origins address posts) (concat-map identity
    [public
    , outputs files
    , [Page "/" (front-page style posts)]
    , map (\one -> Page (address one) (post-page style one)) posts
    ]))
```

The rest of this guide is about the parts of such a site. The usual one is
[cinchweb/plain](../src/cinchweb/plain.cinch), which only uses modules that every
site can use, so it's a place to copy from.

## Links between files

Without more, a link in a Markdown file is the address of a page, such as
`/posts/hello/`. `link-files` lets people link to files instead, as in
`[hello](hello.md)`, and show pictures that are beside the text. It needs to know
which file makes which page, and where a link to a folder leads. This is how the
usual site does it:

```cinch
    places = Places
      { pages = concat-lists
          [ map (\post -> (post.file, address-of post.name)) shown
          , [("content", "/")]
          , map (\name -> ("content/" <> name, "/" <> name <> "/")) (folders shown) ]
      , others
      , drafts = map (\post -> post.file) (filter (\post -> not setting.drafts && post.front.draft) all) }
```

`others` comes from `beside "content" "/"`. The result has the same entries with
their new links, and the pictures that they use, as outputs for the site. See
[cinchweb/content/links](../src/cinchweb/content/links.cinch).

## Code, callouts and components

`markdown/document` shows a text as it is. Functions from `Document` to
`Document` change it before:

```cinch
    body = with-wide-tables (with-anchors (with-code (with-ids post.body)))
```

`with-ids` gives the headings ids, `with-code` colours the code, `with-anchors`
puts a link beside each heading, and `with-wide-tables` lets tables scroll.
`place usual`, from
[cinchweb/markdown/components](../src/cinchweb/markdown/components.cinch), shows
`:::tip` and the like. `place` with a function of your own shows components, such
as `<Picture file="cat.webp" />` in a file that ends in `.mdx`.

[cinchweb/markdown/source](../src/cinchweb/markdown/source.cinch) writes a
`Document` as Markdown again, for a site that also has its pages as text.

## Styles, pictures and fonts

`assets/folder` puts the files from `assets` into the site, each under a name
that changes with what's in it, such as `/assets/site.8f4ce896.css`. So browsers
can keep them for as long as they like. `assets/address "site.css"` gives the
address, and a wrong name is a problem like any other. `as-they-are "public"`
gives the files of a folder that keep their names.

For scripts that Vite puts together, there's [cinchweb/vite](../src/cinchweb/vite.cinch).
[JavaScript and WebAssembly](javascript.md) has more about that.

## Feeds and other files

An `Output` is one of these:

| Output | What it makes |
| --- | --- |
| `Page ADDRESS HTML` | a page |
| `File ADDRESS BYTES` | any other file |
| `Copy ADDRESS FILE` | a copy of a file |
| `Moved ADDRESS OTHER` | a page that sends people from an old address to a new one |

`atom` and `rss` from [cinchweb/feed](../src/cinchweb/feed.cinch) make the bytes
of a feed, and `sitemap` from [cinchweb/sitemap](../src/cinchweb/sitemap.cinch)
those of a sitemap:

```cinch
      (if known.address /= "" || site.setting.developing then [File "/sitemap.xml" (sitemap mapped)] else []))
```

## Other folders

`cinchweb dev` makes the site again when something changes in `content`,
`assets`, `public`, `data` or `site.toml`. `site` and `plain-with` give a record,
so a program can watch other folders, or do something in the finished folder at
the end. The import from `cinchweb/site` needs `Site` for this, the type of the
record:

```cinch
main = program (
  { ..site make
  , watches = [original "src", original "_data", original "public", "client/dist"]
  , finish = index })
```

## Tests

`cinchweb test` compiles and runs the programs in `tests`. The one that's in this
project reads the real posts, and looks for them in the list on the front page.
See [Testing](testing.md).

```sh
cinchweb test
```
