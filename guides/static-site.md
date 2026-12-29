# A site from a folder of Markdown

A folder with a folder `content` in it is a site.

```sh
maratus new garden
cd garden
maratus dev
```

This writes three files and shows them at `http://localhost:4000`. The page
loads again when you save a file.

## Pages

Each Markdown file in `content` is a page:

| File | Address |
| --- | --- |
| `content/index.md` | `/` |
| `content/about.md` | `/about/` |
| `content/posts/hello.md` | `/posts/hello/` |
| `content/posts/index.md` | `/posts/` |
| `content/talk.deck.mdx` | `/talk/`, a deck of [slides](decks.md) |

Files and folders whose names start with `_` don't make a page.

Here's one more:

```markdown title="content/posts/compost.md"
---
title: Compost
date: 2026-03-14
tags: [soil, worms]
description: What goes in, and what doesn't
---

It takes three months in summer. The [first post](hello.md) says where to put it.

:::tip
Worms don't like onions.
:::
```

The lines at the top are YAML, and all of them are optional:

| Line | What it's for |
| --- | --- |
| `title` | the title. Without it, it's the first heading, or else the name of the file |
| `description` | shows up in lists, in feeds and for search engines |
| `date` and `updated` | pages with a date are listed on the front page and in the feeds, newest first |
| `tags` | each tag has a page with a list, at `/tags/soil/` |
| `draft: true` | shows the page in `maratus dev` and nowhere else |
| `menu: false` | leaves the page out of the menu |
| `unlisted: true` | leaves the page out of the menu, lists, feeds and search engines. Whoever has its address can open it |

The menu has the pages and folders at the top of `content`. A folder without an
`index.md` gets a list of its pages. [What Markdown can do](markdown.md) lists
what the text can have in it.

## Links and pictures

A link leads to another file, as it does in an editor or on GitHub, and becomes
the address of its page. A link to a folder, such as `[all posts](posts/)`, leads
to its list. Pictures and other files can be anywhere in `content`, next to the
page that uses them. Those that no page uses stay out of the site.

`public` is for files that go into the site as they are, such as `robots.txt`.
A `favicon.svg`, `favicon.png` or `favicon.ico` there is the site's icon.

## The site's name

```toml title="site.toml"
title = "The garden"
description = "What grows here, and why"
author = "Vera"
language = "en"
address = "https://garden.example.org"
```

With an `address`, the site also has feeds at `/feed.xml` (Atom) and `/rss.xml`,
and a `/sitemap.xml`. `zone` says how far the dates in them are from UTC, as in
`"+11:00"`.

## Mistakes

A link that leads nowhere, a wrong date or a misspelt line at the top stops the
build. `maratus check` finds the same without writing anything:

```markdown title="content/posts/roses.md"
---
title: Roses
date: 2026-02-30
---

Like [compost](compots.md).
```

```sh fails
maratus check
```

```text
content/posts/roses.md:3: "date" should be a date such as 2024-03-12, or …
```

With the date right, the next one is `there's no file content/posts/compots.md for
this link: compots.md`. While `maratus dev` runs, the page in the browser shows
these too.

```sh
rm content/posts/roses.md
```

## Build it

```sh
maratus build
```

```text
dist: … pages and … other files, … changed, … removed, in … ms
```

`dist` is the finished site. Any web server can send it, and it should use
`404.html` for addresses that don't exist. The links start with `/`, so the site
has to be at the top of its address, not in a folder below it.

`maratus build` only writes files that have changed, and removes those that
aren't part of the site any more. `maratus serve` shows `dist` as it is.

## The look

`public/site.css` comes after the usual look, and can change some of it or all:

```css title="public/site.css"
:root {
  --cover: light-dark(#3f2a4d, #2e2038);
  --accent: light-dark(#6b3f85, #d3abea);
  --text: Georgia, serif;
}
```

`--cover` is the colour behind the menu. The menu's text is light on every page,
so this has to be dark.

The usual look is in [cascade layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer),
so your rules go before it, however short their selectors are. Its properties are
at the top of [theme.css](../client/theme.css). To start from nothing, put your
own `theme.css` in `public`, which replaces it.

## Your own layout

A file `layout.html` is the page around each text:

```html title="layout.html"
<!doctype html>
<html lang="{{.language}}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{{.title}} in {{.site}}</title>
    <link rel="stylesheet" href="/theme.css">
    <link rel="stylesheet" href="/site.css">
    {{.head}}
  </head>
  <body>
    <header class="page-head">
      <a class="site" href="/">{{.site}}</a>
      <nav>
        <ul>
          {{range .menu}}<li><a href="{{.address}}">{{.name}}</a></li>{{end}}
        </ul>
      </nav>
    </header>
    <main>{{.content}}</main>
    <footer class="page-foot"><p>Grown by {{.author}}</p></footer>
  </body>
</html>
```

| In the layout | What it stands for |
| --- | --- |
| `{{.content}}` | the text of the page with its title, or a list. Every layout needs it |
| `{{.head}}` | the icon, and what search engines and programs for feeds look for |
| `{{.title}}` and `{{.description}}` | what the page says about itself |
| `{{.site}}`, `{{.author}}` and `{{.language}}` | what `site.toml` says |
| `{{.here}}` | the address of the page |
| `{{range .menu}}…{{end}}` | what's in between for each entry of the menu, which has a `{{.name}}` and an `{{.address}}` |

This is the language of [Go's templates](https://pkg.go.dev/text/template), which
has conditions too: `{{if eq .address $.here}}aria-current="page"{{end}}` marks
the entry for this page. Between `{{range …}}` and `{{end}}`, the names for the
page need the `$`. Slides keep their own look, for which there's
[deck.css](decks.md#a-look-of-your-own).

```sh
maratus build
```

If the files should say more than other pages do, or a page doesn't come from a
text, give the site [a program](site-with-a-program.md).
