# An administration for a school

This application keeps the people, publications, events, talks, projects and
tags of an invented school, in SQLite or PostgreSQL. Its lists, forms and pages
come from the framework, which makes them from a declaration for each table.
[Resources](../../cinchweb/guides/resources.md) explains how.

In this folder:

```sh
. ../../env.sh                             # puts cinchweb on the path
cinchweb dev                               # with a new SQLite file and invented people

cinchweb postgres start build/postgres     # starts PostgreSQL, and prints its SOCKET
cinchweb dev --database postgres:SOCKET    # the same on PostgreSQL
cinchweb postgres stop build/postgres
```

Both show the application at `http://localhost:4000`. The SQLite file is
`build/admin.db`. If you delete it, the next start makes a new one with the same
people.

## Accounts

| Account | Sees | Can change |
| --- | --- | --- |
| Vera Viewer | what's published | nothing |
| Edda Editor, Eno Editor | what's published, and their own drafts | what they own. They can also add rows and tags |
| Ada Admin | everything | everything except their own account |

Whoever adds a row owns it, and it starts as a draft. A published row has to
become a draft again before anybody can delete it. Only admins give a row to
another owner, rename or delete a tag, and change accounts. When an account
changes, the pages that are open with it change at once.

**Signing in is only for a demonstration.** The page lists the accounts, and a
click on one is enough. Don't let other people reach this server, and don't put
real data into it. A session is a random token in a cookie that scripts can't
read. The database only has its SHA-256, and the session ends after a day. For
real accounts, replace the page `/sign-in` in `src/admin/site.cinch`, and serve
the application over TLS with `Secure` on the cookie.

## Where things are

- `migrations/sqlite` and `migrations/postgres` have the tables. After a change
  there or in `statements.sql`, `cinchweb schema` compares both databases,
  checks the statements on both, and writes `src/admin/schema.cinch`
- `src/admin/resources.cinch` declares what the tables don't say: labels,
  checks, links between tables, what a list shows, and the actions
- `src/admin/subjects.cinch` says which rows of a table somebody may see, and
  `rights.cinch` has the rules for the three roles that it uses
- `src/admin/site.cinch` has the addresses. `each-resource` there is the list of
  all resources
- `src/admin/programme.cinch` is a page written by hand, the programme of an
  event at `/events/2/programme`. Its statement is in `statements.sql`
- `src/admin/session.cinch` is about signing in, and `seed.cinch` has the
  invented people

Another resource needs a migration for each database, a declaration, and a line
in `each-resource`. Projects came last, and took 32 lines of Cinch.

## Tests

`mise run test:admin` runs all of these on both databases, in two to three
minutes. With `--release` after it, they run against optimised builds. After
`cinchweb build`, each also runs by itself. A WORD picks the parts that have it
in their name:

```sh
cinchweb postgres run cinchweb test                      # policies and actions, without a server
cinchweb postgres run node tests/http.mjs [WORD]...      # what each role gets, and forged requests
cinchweb postgres run node tests/browser.mjs [WORD]...   # several people in Chrome
cinchweb postgres run node tests/failures.mjs [WORD]...  # databases and disks that fail
```

`BROWSER=firefox` before `cinchweb` takes Firefox instead of Chrome.
`mise run measure:admin` measures times, sizes and memory, and
`mise run soak:admin` uses the application like 200 people for 10 minutes.
