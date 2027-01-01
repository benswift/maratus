# Roadmap

## Done

- **Static sites** from a folder of Markdown, with an optional Cinch program for
  changing the layout, adding pages and validating the content.
- **Slides** in Markdown, in a separate package, with speaker notes, a
  whiteboard and timers.
- **Live pages** over a WebSocket, tested in Chrome and Firefox. The tests
  include a model of the protocol, in which every order of the messages is
  checked.
- **Components** for pages: form fields, combo boxes with a search on the server,
  tables, dialogs, menus and tabs. They're also used on the generated pages.
- **Databases**: SQLite or PostgreSQL. SQL statements are type-checked before
  the program is compiled.
- **Resources**: lists, forms, relationships, actions and permissions from a
  declaration of each table, and fields that are calculated with a query.
  Concurrent edits of the same row are merged field by field.
- **A JSON API** for the resources, with an OpenAPI description, and keys with
  the permissions of a person.
- **A history of changes** for the resources: who performed which action and
  when, with the values before and after it.
- **Accounts** with passkeys, passwords and single-use links, stored in the
  database of the application.
- **Tests without a browser**: stories about what people do, and a search
  through every order of their steps.
- **Documentation sites** for Cinch packages, in which readers can change the
  values in the examples, and a Vite plugin for compiling Cinch to WebAssembly.

## Next

**Faster builds.** Programs are linked with Maratus as a precompiled library, so
only the modules of the project and the database modules of Maratus are compiled
in a build. This requires patches to the seed compiler, the older of the two
Cinch compilers. With the newer one, which is written in Cinch, modules are
compiled separately, but Maratus can't be built with it yet. In a trial with a
compiler process that stayed in memory, a rebuild took 1.5 seconds. The missing
features belong in Cinch itself.

## Later

- **A release** for projects without a checkout of this repository.
- An error page in the browser after a crash of the program, and a decoder for
  CSV files.
