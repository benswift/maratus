# School administration

This is an example application for managing the people, publications, events,
talks, projects and tags of a fictional school, with SQLite or PostgreSQL. The
lists, forms and pages are generated from a declaration for each table, as
described in the guide on [resources](../../guides/resources.md).

In this folder:

```sh
. ../../env.sh                            # add maratus to the PATH
maratus dev                               # start with a new SQLite database and sample data

maratus postgres start build/postgres     # start PostgreSQL. The SOCKET is printed
maratus dev --database postgres:SOCKET    # start the application on PostgreSQL
maratus postgres stop build/postgres
```

The address of the application is `http://localhost:4000`. The SQLite database
is `build/admin.db`. If you delete this file, a new database with the same
sample data is created at the next start.

## Accounts

| Account | Can see | Can change |
| --- | --- | --- |
| Vera Viewer | published rows | nothing |
| Edda Editor, Eno Editor | published rows, and their own drafts | their own rows. They can also add rows and tags |
| Ada Admin | everything | everything except their own account |

Whoever adds a row becomes the owner. A new row is a draft, and a published row
has to be changed to a draft again before anybody can delete it. Only admins can
change the owner of a row, rename or delete tags, and change accounts. When an
account is changed, the open pages of that person are updated immediately.

**The sign-in page is only for demonstration.** People choose one of the
accounts there, and are signed in without a password. Don't expose this server
to other people, and don't store real data in it. Everything else about
[accounts](../../guides/accounts.md) is part of the framework. To use the page
of the framework with passkeys and passwords instead, remove the two routes for
`/sign-in` from `src/admin/site.cinch`.

## History

All actions are [recorded](../../guides/history.md), also those with which the
sample data is added. Only admins can see the entries, which are at `/history`
and on the page of each row.

## API

The [JSON API](../../guides/api.md) is at `/api`, with a description at
`/api/openapi.json`. Everybody can create a key for it at `/account`:

```sh
curl "http://localhost:4000/api/people?sort=-joined_on" -H "Authorization: Bearer $KEY"
```

## Files

| File | Contents |
| --- | --- |
| `migrations/sqlite`, `migrations/postgres` | the tables. In the next build after a change here or in `statements.sql`, the tables of both databases are compared, the statements are checked on each, and `src/admin/schema.cinch` is generated |
| `src/admin/resources.cinch` | the resources, with their labels, validation, relationships, lists and actions, and `sections`, the list of all of them |
| `src/admin/rights.cinch` | the three roles, with the rows that people can see and change |
| `src/admin/entries.cinch` | the resource for the history |
| `src/admin/site.cinch` | the routes and the layout |
| `src/admin/programme.cinch` | a handwritten page, the programme of an event at `/events/2/programme`, with a separate statement in `statements.sql` |
| `src/admin/seed.cinch` | the sample data |

To add a resource, write a migration for each database and a declaration, and
add it to `sections`. Projects were added last, in 13 lines of Cinch.

## Tests

Use `mise run test:admin` to run all tests on both databases, and
`mise run test:admin --release` for the same with optimised programs. After
`maratus build`, you can also run each kind of test separately. Add one or more
`WORD`s to select the tests with this text in their names:

```sh
maratus test                                            # permissions and actions, without a server
maratus postgres run node tests/http.mjs [WORD]...      # responses for each role, forged requests, and the API
maratus postgres run node tests/browser.mjs [WORD]...   # several people in Chrome
maratus postgres run node tests/failures.mjs [WORD]...  # failing databases and full disks
```

To run the browser tests in Firefox, write `BROWSER=firefox` before `maratus`.
Response times, sizes and memory are measured with `mise run measure:admin`.
With `mise run soak:admin`, 200 people are simulated for 10 minutes.
