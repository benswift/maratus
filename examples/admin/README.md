# School administration

This application manages the people, publications, events, talks, projects and
tags of a fictional school, in SQLite or PostgreSQL. Maratus generates its
lists, forms and pages from a declaration for each table, as the guide on
[resources](../../guides/resources.md) describes.

In this folder:

```sh
. ../../env.sh                            # adds maratus to PATH
maratus dev                               # creates a SQLite database with sample data

maratus postgres start build/postgres     # starts PostgreSQL, and prints its SOCKET
maratus dev --database postgres:SOCKET    # runs the application on PostgreSQL
maratus postgres stop build/postgres
```

The application runs at `http://localhost:4000`. The SQLite database is
`build/admin.db`. If you delete it, the next start creates a new one with the
same sample data.

## Accounts

| Account | Can see | Can change |
| --- | --- | --- |
| Vera Viewer | published rows | nothing |
| Edda Editor, Eno Editor | published rows, and their own drafts | their own rows. They can also add rows and tags |
| Ada Admin | everything | everything except their own account |

Whoever adds a row becomes its owner, and the row starts as a draft. A published
row has to become a draft again before anybody can delete it. Only admins can
change the owner of a row, rename or delete tags, and change accounts. When an
account changes, the open pages of that person update immediately.

**The sign-in page is only for demonstration.** It lists the accounts, and a
click on one of them signs you in without a password. Don't expose this server
to other people, and don't store real data in it. Everything else about
[accounts](../../guides/accounts.md) comes from the framework. If you remove the
two routes for `/sign-in` from `src/admin/site.cinch`, the framework's page for
passkeys and passwords appears instead.

## Files

| File | Contents |
| --- | --- |
| `migrations/sqlite`, `migrations/postgres` | the tables. After a change here or in `statements.sql`, the next build compares both databases, checks the statements on each, and generates `src/admin/schema.cinch` |
| `src/admin/resources.cinch` | the resources, with their labels, validation, relationships, lists and actions |
| `src/admin/subjects.cinch` | the rows of each table that somebody can see, based on the rules for the three roles in `rights.cinch` |
| `src/admin/site.cinch` | the routes, and `each-resource`, the list of all resources |
| `src/admin/programme.cinch` | a handwritten page, the programme of an event at `/events/2/programme`, with its own statement in `statements.sql` |
| `src/admin/seed.cinch` | the sample data |

To add a resource, write a migration for each database and a declaration, and
add a line to `each-resource`. Projects were added last, in 15 lines of Cinch.

## Tests

`mise run test:admin` runs all tests on both databases, and
`mise run test:admin --release` runs them against optimised programs. After
`maratus build`, you can also run each kind of test by itself. `WORD` selects
the tests whose names contain it:

```sh
maratus test                                            # permissions and actions, without a server
maratus postgres run node tests/http.mjs [WORD]...      # responses for each role, and forged requests
maratus postgres run node tests/browser.mjs [WORD]...   # several people in Chrome
maratus postgres run node tests/failures.mjs [WORD]...  # failing databases and full disks
```

With `BROWSER=firefox` before `maratus`, the browser tests use Firefox.
`mise run measure:admin` measures response times, sizes and memory, and
`mise run soak:admin` simulates 200 people who use the application for 10
minutes.
