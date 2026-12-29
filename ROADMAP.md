# Roadmap

## Done

- **Sites.** A folder of Markdown is a site. A program can change its look, add
  pages and check its content.
- **Slides** in Markdown, with speaker notes, a whiteboard and a timer.
- **Live pages** over a WebSocket, tested in Chrome and Firefox. A model of the
  messages is checked in every order whenever the tests run.
- **Data** in SQLite or PostgreSQL. Each statement in a project gets a type before
  the program is compiled.
- **Resources**: lists, forms, links, actions and rights from a declaration that
  names each column once. If two people change the same row at the same time, no
  text is lost.
- **Tests without a browser**: stories, and random walks through an application.
- **Manuals** of Cinch packages, and Cinch as WebAssembly in a Vite project.

## Next: less of it

Fewer commands and names. The applications so far use two thirds of what the
modules for sites export.

## Later

- **Faster builds.** After each change, Cinch's older compiler compiles the whole
  program. The one that's written in Cinch can build module by module, but not
  Maratus yet. In a trial, a change took 6 seconds with it, and 1.5 seconds when
  it stayed in memory.
- **Accounts.** Maratus has none. The example keeps sessions in the database, and
  a template with signing in and roles should come from that.
- **A release** that a project can use without a checkout of this repository.
- An error that names the tag that isn't closed, a page in the browser that says
  why the program ended, and a reader for CSV files.
