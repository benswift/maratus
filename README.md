# Maratus

Maratus makes websites and web applications in [Cinch](https://cinch.systems/).
Its name is that of the [peacock spiders](https://en.wikipedia.org/wiki/Maratus).

- A folder of Markdown is a site as it is, without any code.
- A deck of slides is a Markdown file too.
- A site can have a program, for types, layouts and pages of its own.
- An application can have pages that stay connected to the server and change when
  the data does. It needs no JavaScript of its own for that.
- SQLite and PostgreSQL work the same way, and the compiler knows their tables.
- A declaration of a table's labels, links and rights gives it lists and forms.

```sh
maratus new garden
cd garden
maratus dev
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
| sites | [maratus/plain](src/maratus/plain.cinch) for the usual one with changes, or [maratus/site](src/maratus/site.cinch) | [content](src/maratus/content.cinch), [content/links](src/maratus/content/links.cinch) and [decode](src/maratus/decode.cinch) to read files, [assets](src/maratus/assets.cinch), [vite](src/maratus/vite.cinch), [feed](src/maratus/feed.cinch), [sitemap](src/maratus/sitemap.cinch), [theme](src/maratus/theme.cinch) |
| Markdown | [maratus/markdown](src/maratus/markdown.cinch) | [tree](src/maratus/markdown/tree.cinch), [html](src/maratus/markdown/html.cinch), [source](src/maratus/markdown/source.cinch), [headings](src/maratus/markdown/headings.cinch), [code](src/maratus/markdown/code.cinch), [links](src/maratus/markdown/links.cinch), [components](src/maratus/markdown/components.cinch), [untrusted](src/maratus/markdown/untrusted.cinch) |
| slides | [maratus/decks](src/maratus/decks.cinch) | [player](src/maratus/decks/player.cinch) for the browser, [slides](src/maratus/decks/slides.cinch), [as-text](src/maratus/decks/as-text.cinch), [qr](src/maratus/qr.cinch) |
| live pages | [maratus/live](src/maratus/live.cinch) | [serve](src/maratus/serve.cinch) and [program](src/maratus/program.cinch) for the server around them, [serve/folder](src/maratus/serve/folder.cinch), [action](src/maratus/live/action.cinch) for events with types, [uploads](src/maratus/uploads.cinch) |
| databases | [maratus/data](src/maratus/data.cinch) | [open](src/maratus/data/open.cinch), [table](src/maratus/data/table.cinch) |
| resources | [maratus/resource](src/maratus/resource.cinch) | [pages](src/maratus/resource/pages.cinch), [store](src/maratus/resource/store.cinch), [visit](src/maratus/resource/visit.cinch), [look](src/maratus/resource/look.cinch) |
| tests | [maratus/testing](src/maratus/testing.cinch) | [story](src/maratus/testing/story.cinch), [explore](src/maratus/testing/explore.cinch), [data/testing](src/maratus/data/testing.cinch) |

## Limits

Cinch is young and changes every day. This version of Maratus works with one
revision of its compiler. Compiling the program of a small site takes half a
minute, and that of an application with resources 50 to 70 seconds. Nobody has
run it for the public yet. It has only been tested on Linux on x86-64.
