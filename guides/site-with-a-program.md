# A site with a program

With a program, a site decides what its files have to say, what its pages look
like and which pages there are.

```sh
cinchweb new kitchen --code
cd kitchen
cinchweb build
```

The first build compiles the program, which takes about half a minute. After
that, only a change in the program does. `src/main.cinch` says which pages there
are, and `src/pages.cinch` what's on them.

## Another kind of page

This site has posts. Say it should have recipes too, each with the minutes that
it takes:

```markdown title="content/recipes/pancakes.md"
---
title: Pancakes
minutes: 20
tags: [breakfast]
---

Whisk 2 eggs, 300 ml of milk and 200 g of flour, and fry them one by one.
```

A type says what a recipe is, and a decoder reads it from the lines at the top
of the file:

```cinch title="src/recipes.cinch"
-- Recipes: what the files in `content/recipes` have to say, and how they look.
import category/applicative ((<*>))
import category/functor ((<$>))
import data/string as string
import text/show (nat-to-string)
import web/html as Html
import web/types (SafeHtml)
import syntax web/html as html

import cinchweb/content (Entry)
import cinchweb/decode (Decoder, checked, list, only, or-else, required, text, whole)
import cinchweb/markdown/html as markdown

import pages (layout)

export Recipe, recipe, address, page, list-page

data Recipe = { title: String, minutes: Nat, tags: List String }

recipe: Decoder Recipe
recipe = only (Recipe
  <$> required "title" text
  <*> required "minutes" (checked quick whole)
  <*> or-else [] "tags" (list text))

quick: Nat -> Result String Nat
quick minutes = if minutes <= 60 then Ok minutes else Err "should be an hour at most"

address: Entry Recipe -> String
address entry = string/concat-all ["/recipes/", entry.name, "/"]

page: (style: String) -> Entry Recipe -> SafeHtml
page style entry = layout style entry.front.title (html!{
  <article>
    <p>It takes {nat-to-string entry.front.minutes} minutes.</p>
    {markdown/document entry.body}
  </article>
})

list-page: (style: String) -> List (Entry Recipe) -> SafeHtml
list-page style recipes = layout style "Recipes" (html!{
  <ul>{map (\entry -> html!{<li><a href={address entry}>{entry.front.title}</a></li>}) recipes}</ul>
})
```

`html!` turns markup into a value. What's in braces is a Cinch expression, and a
text in it is escaped. A file that uses `html!` needs the two imports that name
`web/html`. Spaces on a line stay, as in HTML. A line break between two tags, or
between a brace and a tag, leaves no space, so write `{" "}` where one belongs.

The program reads the files, and makes a list of everything that belongs to the
site:

```cinch title="src/main.cinch"
-- The site: which pages there are.
import category/applicative ((<*>))
import category/functor ((<$>))

import cinchweb/assets (Assets, outputs)
import cinchweb/assets as assets
import cinchweb/content (Entry, folder)
import cinchweb/problem (Checked, and-then)
import cinchweb/serve (Program)
import cinchweb/site (Output, Page, Setting, program, site)
import cinchweb/site/links (check-links, origins)

import pages (Post, address, front-page, post, post-page)
import recipes (Recipe, recipe)
import recipes as recipes

main: Program Int
main = program (site make)

make: Setting -> [IO] Checked (List Output)
make setting = do
  posts <- folder post "content/posts"
  recipes <- folder recipe "content/recipes"
  files <- assets/folder setting.developing "/assets/" "assets"
  everything <$> files <*> posts <*> recipes |> and-then identity

everything: Assets -> List (Entry Post) -> List (Entry Recipe) -> Checked (List Output)
everything files posts recipes = assets/address "site.css" files |> and-then (\style ->
  let texts = append (origins address posts) (origins recipes/address recipes)
  in check-links texts (concat-map identity
    [ outputs files
    , [Page "/" (front-page style posts), Page "/recipes/" (recipes/list-page style recipes)]
    , map (\one -> Page (address one) (post-page style one)) posts
    , map (\one -> Page (recipes/address one) (recipes/page style one)) recipes
    ]))
```

```sh
cinchweb build
```

```text
dist: 4 pages and 1 other file, … changed, 0 removed, in … ms
```

## Mistakes

A `Checked` value is either `Fine`, or `Wrong` with a list of problems. `<$>`
and `<*>` combine several and collect the problems of all of them, and
`and-then` goes on if there are none. So a build shows everything that's wrong
at once, with the file and the line:

```markdown title="content/recipes/roast.md"
---
title: Roast
minute: 240
---
```

```sh fails
cinchweb check
```

```text
content/recipes/roast.md:2: "minutes" is missing
content/recipes/roast.md:3: "minute" isn't a field here. There are title, minutes, tags
```

```sh
rm content/recipes/roast.md
```

`only` is what finds the misspelt name. [cinchweb/decode](../src/cinchweb/decode.cinch)
lists the decoders.

## Links between files

In a site with a program, a link in a Markdown file is the address of a page,
such as `/recipes/pancakes/`. `link-files` lets people link to files instead, as
in `[pancakes](../recipes/pancakes.md)`, and show pictures that are beside the
text. It needs to know which file makes which page. This is how the site without
a program does it:

```cinch
        places = Places
          { pages = map (\post -> (post.file, address-of post.name)) shown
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
address, and a wrong name is a problem like any other. Files that need no such
name can go into the site as `Copy ADDRESS FILE`.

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
      (if known.address /= "" || setting.developing then [File "/sitemap.xml" (sitemap mapped)] else []))
```

The whole program of the site without a program is in
[cinchweb/plain](../src/cinchweb/plain.cinch). It only uses modules that every
site can use, so it's a place to copy from.

## Other folders

`cinchweb dev` makes the site again when something changes in `content`,
`assets`, `public`, `data` or `site.toml`. `site make` is a record, so a program
can watch other folders, or do something in the finished folder at the end. The
import from `cinchweb/site` needs `Site` for this, the type of the record:

```cinch
main = program (
  { ..site make
  , watches = [original "src", original "_data", original "public", "client/dist"]
  , finish = index })
```

## Tests

`cinchweb test` compiles and runs the programs in `tests`. The one that's there
reads the real posts, and looks for them in the list on the front page. See
[Testing](testing.md).

```sh
cinchweb test
```
