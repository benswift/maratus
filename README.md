# CinchWeb

CinchWeb makes websites and web applications in [Cinch](https://cinch.systems/).

- A folder of Markdown is a site as it is, without any code.
- A deck of slides is a Markdown file too.
- A site can have a program, for types, layouts and pages of its own.
- An application can have pages that stay connected to the server and change when
  the data does. It needs no JavaScript of its own for that.
- SQLite and PostgreSQL work the same way, and the compiler knows their tables.
- A declaration of a table's labels, links and rights gives it lists and forms.

```sh
cinchweb new garden
cd garden
cinchweb dev
```

This shows the site at `http://localhost:4000`, and shows it again when a file
in it has changed.

## Guides

1. [Installing](guides/install.md)
2. [A site from a folder of Markdown](guides/static-site.md)
3. [A site with a program](guides/site-with-a-program.md)
4. [What Markdown can do](guides/markdown.md)
5. [A live application](guides/live-application.md)
6. [Databases](guides/databases.md)
7. [Resources](guides/resources.md)
8. [Testing](guides/testing.md)
9. [JavaScript and WebAssembly](guides/javascript.md)
10. [Slides](guides/decks.md)

## What to import

A project only compiles what it imports, so a site without a database has none of
the code for one.

| For | Start with | And then |
| --- | --- | --- |
| sites | [cinchweb/plain](src/cinchweb/plain.cinch) for the usual one with changes, or [cinchweb/site](src/cinchweb/site.cinch) | [content](src/cinchweb/content.cinch), [content/links](src/cinchweb/content/links.cinch) and [decode](src/cinchweb/decode.cinch) to read files, [assets](src/cinchweb/assets.cinch), [vite](src/cinchweb/vite.cinch), [feed](src/cinchweb/feed.cinch), [sitemap](src/cinchweb/sitemap.cinch), [theme](src/cinchweb/theme.cinch) |
| Markdown | [cinchweb/markdown](src/cinchweb/markdown.cinch) | [tree](src/cinchweb/markdown/tree.cinch), [html](src/cinchweb/markdown/html.cinch), [source](src/cinchweb/markdown/source.cinch), [headings](src/cinchweb/markdown/headings.cinch), [code](src/cinchweb/markdown/code.cinch), [links](src/cinchweb/markdown/links.cinch), [components](src/cinchweb/markdown/components.cinch), [untrusted](src/cinchweb/markdown/untrusted.cinch) |
| slides | [cinchweb/decks](src/cinchweb/decks.cinch) | [player](src/cinchweb/decks/player.cinch) for the browser, [slides](src/cinchweb/decks/slides.cinch), [as-text](src/cinchweb/decks/as-text.cinch), [qr](src/cinchweb/qr.cinch) |
| live pages | [cinchweb/live](src/cinchweb/live.cinch) | [serve](src/cinchweb/serve.cinch) and [program](src/cinchweb/program.cinch) for the server around them, [serve/folder](src/cinchweb/serve/folder.cinch), [action](src/cinchweb/live/action.cinch) for events with types, [uploads](src/cinchweb/uploads.cinch) |
| databases | [cinchweb/data](src/cinchweb/data.cinch) | [open](src/cinchweb/data/open.cinch), [table](src/cinchweb/data/table.cinch) |
| resources | [cinchweb/resource](src/cinchweb/resource.cinch) | [pages](src/cinchweb/resource/pages.cinch), [store](src/cinchweb/resource/store.cinch), [visit](src/cinchweb/resource/visit.cinch), [look](src/cinchweb/resource/look.cinch) |
| tests | [cinchweb/testing](src/cinchweb/testing.cinch) | [story](src/cinchweb/testing/story.cinch), [explore](src/cinchweb/testing/explore.cinch), [data/testing](src/cinchweb/data/testing.cinch) |

## Limits

Cinch is young and changes every day. This version of CinchWeb works with one
revision of its compiler. Compiling the program of a small site takes half a
minute, and that of an application with resources 50 to 70 seconds. Nobody has
run it for the public yet. It has only been tested on Linux on x86-64.
