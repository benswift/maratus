# A site from a folder of Markdown

Maratus builds a static site from any folder that contains Markdown files in a
`content` folder. It needs no program and no configuration.

```sh
maratus new garden
cd garden
maratus dev
```

`maratus new` creates two pages, and `site.toml` with the settings of the site.
The development server runs at `http://localhost:4000` and reloads the page when
you save a file.

## Pages

Each Markdown file in `content` becomes a page:

| File | URL |
| --- | --- |
| `content/index.md` | `/` |
| `content/about.md` | `/about/` |
| `content/posts/hello.md` | `/posts/hello/` |
| `content/posts/index.md` | `/posts/` |
| `content/talk.deck.mdx` | `/talk/`, a deck of [slides](decks.md) |

Files and folders whose names start with `_` don't generate pages.

Add a post:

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

The frontmatter is YAML, and every field is optional:

| Field | Description |
| --- | --- |
| `title` | the page title. Defaults to a `#` heading at the start of the text, then to the file name |
| `description` | a summary for lists, feeds and search engines |
| `date`, `updated` | the publication date and the date of the last change. The front page lists the ten newest pages with a `date` below the content of `index.md`, and the feeds contain the twenty newest |
| `tags` | a list of tags. Each tag has an index page, such as `/tags/soil/` |
| `draft: true` | omits the page from `maratus build`, unless you add `--drafts`. `maratus dev` displays it |
| `menu: false` | omits the page from the navigation menu |
| `unlisted: true` | omits the page from the menu, lists, feeds and sitemap, and tells search engines not to index it. Anybody with the URL can open it |

The navigation menu links to the top-level pages and folders of `content`. A
folder without an `index.md`, including `content` itself, gets a generated index
page. For the supported syntax, see [Markdown features](markdown.md).

## Links and images

Link to other files by their relative path, as in an editor or on GitHub. The
build replaces the path with the URL of the page. A link to a folder, such as
`[all posts](posts/)`, leads to its index page. Images and other files can be
anywhere in `content`, including next to the page that uses them. The build only
copies the files that a page links to.

Files in `public`, such as `robots.txt`, are copied to the root of the site
unchanged. A `favicon.svg`, `favicon.png` or `favicon.ico` there becomes the
site's icon.

## Site settings

```toml title="site.toml"
title = "The garden"
description = "What grows here, and why"
author = "Vera"
language = "en"
address = "https://garden.example.org"
```

If `address` is set, the build also generates a sitemap at `/sitemap.xml` and,
once there is a page with a date, an Atom feed at `/feed.xml` and an RSS feed at
`/rss.xml`. `zone` is the UTC offset of the dates in the feeds, such as
`"+11:00"`.

## Build errors

A broken link, an invalid date or an unknown frontmatter field fails the build.
`maratus check` reports the same errors without writing the site:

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

Once the date is valid, the next error is
`there's no file content/posts/compots.md for this link: compots.md`.
`maratus dev` also shows these errors in the browser.

```sh
rm content/posts/roses.md
```

## Building the site

```sh
maratus build
```

```text
dist: … pages and … other files, … changed, … removed, in … ms
```

`dist` contains the finished site, which any static web server can serve.
Configure the server to return `404.html` for missing pages. Links start with
`/`, so the site has to be at the root of its host, not below a path.

A build only writes the files that have changed, and deletes files of an earlier
build that no longer belong to the site. `maratus serve` serves `dist` as it is.

## Styles

`public/site.css` loads after the default theme and can override any part of it:

```css title="public/site.css"
:root {
  --cover: light-dark(#3f2a4d, #2e2038);
  --accent: light-dark(#6b3f85, #d3abea);
  --text: Georgia, serif;
}
```

`--cover` is the background colour of the menu. The menu's text is light in both
colour schemes, so choose a dark colour.

The default theme is in [cascade
layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer), so your rules
take precedence regardless of specificity. Its custom properties are at the top
of [theme.css](../client/theme.css). To replace the whole theme, add your own
`public/theme.css`.

## A custom layout

`layout.html` is a template for every page:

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

| Placeholder | Value |
| --- | --- |
| `{{.content}}` | the rendered page with its title, or a list of pages. Every layout needs it |
| `{{.head}}` | the icon, and the metadata for search engines and feed readers |
| `{{.title}}`, `{{.description}}` | the page's title and description |
| `{{.site}}`, `{{.author}}`, `{{.language}}` | the values from `site.toml` |
| `{{.here}}` | the URL path of the page |
| `{{range .menu}}…{{end}}` | repeats its content for each menu entry, which has a `{{.name}}` and an `{{.address}}` |

The template language is that of [Go](https://pkg.go.dev/text/template),
including conditions: `{{if eq .address $.here}}aria-current="page"{{end}}`
marks the menu entry of the current page. Inside `{{range …}}`, the page's own
values need a `$` prefix, as in `{{$.title}}`. Slides don't use `layout.html`.
To style them, add [`public/deck.css`](decks.md#custom-styles).

```sh
maratus build
```

For custom frontmatter fields, or for pages that aren't generated from Markdown,
add [a program](site-with-a-program.md).
