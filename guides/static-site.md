# A site from a folder of Markdown

A static site can be built from any folder with Markdown files in a subfolder
called `content`. No program or configuration is required.

```sh
maratus new garden
cd garden
maratus dev
```

The new project consists of two pages and `site.toml`, which contains the
settings of the site. The address of the development server is
`http://localhost:4000`. Open pages are reloaded when you save a file.

## Pages

There is a page for each Markdown file in `content`:

| File | URL |
| --- | --- |
| `content/index.md` | `/` |
| `content/about.md` | `/about/` |
| `content/posts/hello.md` | `/posts/hello/` |
| `content/posts/index.md` | `/posts/` |
| `content/talk.deck.mdx` | `/talk/`, a deck of [slides](decks.md) |

Files and folders with names that start with `_` are skipped.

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
| `title` | the page title. The default is a `#` heading at the start of the text, or else the file name |
| `description` | a summary for lists, feeds and search engines |
| `date`, `updated` | the publication date and the date of the last change. The ten newest pages with a `date` are listed on the front page, below the content of `index.md`, and the twenty newest are in the feeds |
| `tags` | a list of tags. There is an index page for each tag, such as `/tags/soil/` |
| `draft: true` | the page is visible in `maratus dev`, and omitted from `maratus build` unless you add `--drafts` |
| `menu: false` | the page is omitted from the navigation menu |
| `unlisted: true` | the page is omitted from the menu, lists, feeds and sitemap, and excluded from search engines with `noindex`. Anybody with the URL can open it |

The navigation menu consists of the top-level pages and folders of `content`.
For a folder without an `index.md`, including `content` itself, an index page is
generated. The supported syntax is described in [Markdown
features](markdown.md).

## Links and images

Link to other files by relative path, as in an editor or on GitHub. In the built
site, the path is replaced with the URL of the page. A link to a folder, such as
`[all posts](posts/)`, is a link to the index page of that folder. Images and
other files can be anywhere in `content`, for example next to the page with the
link. Only files that are linked from a page are copied to the site.

Files in `public`, such as `robots.txt`, are copied to the root of the site
unchanged. A `favicon.svg`, `favicon.png` or `favicon.ico` in this folder is
used as the icon of the site.

## Site settings

```toml title="site.toml"
title = "The garden"
description = "What grows here, and why"
author = "Vera"
language = "en"
address = "https://garden.example.org"
```

If `address` is set, the site also contains a sitemap at `/sitemap.xml` and,
once there is a page with a date, an Atom feed at `/feed.xml` and an RSS feed at
`/rss.xml`. `zone` is the UTC offset of the dates in the feeds, such as
`"+11:00"`.

## Build errors

Broken links, invalid dates and unknown frontmatter fields are build errors. Use
`maratus check` to find them without writing the site:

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
`there's no file content/posts/compots.md for this link: compots.md`. In
`maratus dev`, these errors are also displayed in the browser.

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

The finished site is in `dist`, and can be served by any static web server.
Configure the server to return `404.html` for missing pages. All links start
with `/`, so the site has to be at the root of a host, not below a path.

In a build, only files that have changed are written, and files from earlier
builds that are no longer part of the site are deleted. With `maratus serve`,
`dist` is served as it is, without another build.

## Styles

Put styles that override the default theme in `public/site.css`, which is loaded
after the theme:

```css title="public/site.css"
:root {
  --cover: light-dark(#3f2a4d, #2e2038);
  --accent: light-dark(#6b3f85, #d3abea);
  --text: Georgia, serif;
}
```

`--cover` is the background colour of the menu. Choose a dark colour, because
the text of the menu is light in both colour schemes.

The rules of the default theme are in [cascade
layers](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer), so yours take
precedence regardless of specificity. The custom properties of the theme are at
the top of [theme.css](../client/theme.css). To replace the whole theme, add
your own `public/theme.css`.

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
| `{{.content}}` | the rendered page including the title, or a list of pages. It's required in every layout |
| `{{.head}}` | the icon, and the metadata for search engines and feed readers |
| `{{.title}}`, `{{.description}}` | the title and the description of the page |
| `{{.site}}`, `{{.author}}`, `{{.language}}` | the values from `site.toml` |
| `{{.here}}` | the URL path of the page |
| `{{range .menu}}…{{end}}` | repeated for each menu entry, with the values `{{.name}}` and `{{.address}}` |

The template language is that of [Go](https://pkg.go.dev/text/template),
including conditions. With
`{{if eq .address $.here}}aria-current="page"{{end}}`, for example, the menu
entry of the current page is marked. Inside `{{range …}}`, a `$` prefix is
required for the values of the page, as in `{{$.title}}`. `layout.html` isn't
used for slides. Put the styles for those in
[`public/deck.css`](decks.md#custom-styles).

```sh
maratus build
```

For custom frontmatter fields, for pages that aren't generated from Markdown, or
for changes to the HTML of articles and lists, add [a
program](site-with-a-program.md). `layout.html` can still be used with it.
