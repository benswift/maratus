# Roadmap

## Done

- **Sites.** A folder of Markdown is a site. A program can change its look, add
  pages and check its content.
- **Slides** in Markdown, with speaker notes, a whiteboard and a timer.
- **Live pages** over a WebSocket, tested in Chrome and Firefox. A model of the
  messages is checked in every order whenever the tests run.
- **Data** in SQLite and PostgreSQL, with statements that are checked on both.
- **Resources**: lists, forms, links, actions and rights from a declaration.
- **Tests without a browser**: stories, and random walks through an application.
- **Manuals** of Cinch packages, and Cinch as WebAssembly in a Vite project.

## Next: less of it

A review in December 2026 found that several parts are more complicated than
they need to be. In this order:

1. **Our own live messages.** The script in the browser and the templates began as
   copies from Cinch's `packages/web`, and still speak Phoenix's protocol. One
   connection will be one page, with a handful of messages.
2. **One database for each project.** `maratus schema` needs migrations for both
   and a PostgreSQL server, even for a project that only uses SQLite. A project
   will pick one, and having both stays possible.
3. **A page with a database** in fewer lines. The poll that `maratus new --data`
   starts with should get from 84 lines to under 60.
4. **From Markdown to code in smaller steps.** A Markdown site gets a layout of
   its own as an HTML file, without a compiler. A site that needs more gets the
   usual one written out as code that it owns.
5. **No web server inside static sites.** The command shows the site, and the
   site's program only makes files, which saves 10 of 33 seconds for each build.
6. **Resources that name a column once**, and the usual add, edit and delete in
   one call.
7. **Saving compares versions.** Merging what two people type into the same form
   takes 600 lines now. Text that isn't saved will still survive, and conflicts
   will still show.
8. **Fewer commands and names.** The applications so far use two thirds of what
   the modules for sites export.

## Later

- **Faster builds.** After each change, Cinch's older compiler compiles the whole
  program. The one that's written in Cinch can build module by module, but not
  Maratus yet. In a trial, a change took 6 seconds with it, and 1.5 seconds when
  it stayed in memory.
- **Accounts.** Maratus has none. The example keeps sessions in the database, and
  a template with signing in and roles should come from that.
- **A release** that a project can use without a checkout of this repository.
- An error that names the tag that isn't closed, a page in the browser that says
  why the program ended, and readers for YAML and CSV files.
