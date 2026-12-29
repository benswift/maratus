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

## Next

**Faster builds.** A program links Maratus as a library that's compiled already.
Its own modules, and those of Maratus for databases, are compiled after each
change. Cinch's older compiler only does that with our patches. The one that's
written in Cinch can build module by module, but not Maratus yet. In a trial, a
change took 1.5 seconds with it when it stayed in memory. The missing parts belong
in Cinch itself.

## Later

- **Accounts.** Maratus has none. The example keeps sessions in the database, and
  a template with signing in and roles should come from that.
- **A release** that a project can use without a checkout of this repository.
- A page in the browser that says why the program ended, and a reader for CSV
  files.
