# Roadmap

## Done

- **Static sites** from a folder of Markdown. A Cinch program can change the
  layout, add pages and validate the content.
- **Slides** in Markdown, with speaker notes, a whiteboard and timers.
- **Live pages** over a WebSocket, tested in Chrome and Firefox. The tests
  include a model of the protocol that covers every order of its messages.
- **Databases**: SQLite or PostgreSQL. SQL statements are type-checked before
  the program is compiled.
- **Resources**: lists, forms, relationships, actions and permissions from a
  declaration of each table. Concurrent edits of the same row are merged field
  by field.
- **Accounts** with passkeys, passwords and single-use links, in the
  application's own database.
- **Tests without a browser**: stories about what people do, and a search
  through every order of their steps.
- **Documentation sites** for Cinch packages, and a Vite plugin that compiles
  Cinch to WebAssembly.

## Next

**Faster builds.** Programs link Maratus as a precompiled library, so a build
only compiles the project's own modules and Maratus's modules for databases.
This needs patches to the seed compiler, the older of Cinch's two compilers. The
newer one, which is written in Cinch, compiles modules separately, but can't
build Maratus yet. In a trial with a compiler process that stayed in memory, a
rebuild took 1.5 seconds. The missing features belong in Cinch itself.

## Later

- **A release** that projects can use without a checkout of this repository.
- An error page in the browser when the program crashes, and a decoder for CSV
  files.
