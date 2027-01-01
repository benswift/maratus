# Databases

Application data is stored in SQLite or in [PostgreSQL](#postgresql). You write
the SQL: tables are defined in migrations, and read and changed with named
statements. The SQL is run against a temporary database, and a Cinch module with
the types of the tables and statements is generated from it.

```sh
maratus new votes --data
cd votes
maratus dev
```

This is the poll from [A live application](live-application.md), with the votes
in the SQLite file `build/data.db`.

| File | Contents |
| --- | --- |
| `migrations/sqlite` | the migrations, in the order of their numbers |
| `statements.sql` | the SQL statements of the application, each with a name |
| `src/schema.cinch` | the generated module. Commit it, but don't edit it. It can also be in a subfolder of `src` |

## Migrations and statements

In this example, people can add a choice with a short note, and one person can
offer to fetch it. Two more columns are required in the table, so add a
migration:

```sql title="migrations/sqlite/0002-notes.sql"
ALTER TABLE choice ADD COLUMN note TEXT NOT NULL DEFAULT ''
    CONSTRAINT choice_note_length CHECK (length(note) <= 60);
ALTER TABLE choice ADD COLUMN is_fetched INTEGER NOT NULL DEFAULT 0 CHECK (is_fetched IN (0, 1));
```

In a statement, a name after a colon is a parameter:

```sql title="statements.sql"
-- The generated module src/schema.cinch has the types of these statements.

-- name: all-choices
-- open: choice
SELECT id, name, note, votes, is_fetched FROM choice ORDER BY id;

-- name: vote-for
-- open: choice
UPDATE choice SET votes = votes + 1 WHERE id = :choice;

-- name: add-choice
-- open: choice
INSERT INTO choice (name, note) VALUES (:name, :note);

-- Changes no row if somebody has already offered to fetch it.
-- name: fetch
-- open: choice
UPDATE choice SET is_fetched = true WHERE id = :choice AND NOT is_fetched;
```

If the SQL has changed, the module is generated again whenever the project is
compiled, for example in `maratus dev`. To generate only the module, run
`maratus schema`:

```sh
maratus schema
```

```text
src/schema.cinch: 1 table and 4 statements
```

This is done with a temporary database, without a connection to yours. When the
program starts, new migrations are run on your own database. If an earlier
migration has changed, the program ends with an error, so add a new migration
for every change to a table. As long as nobody needs the data, you can also
change the migration, delete `build/data.db` and start again.

## Queries

Use `query` to read data, and `run` to change it:

```cinch title="src/poll.cinch"
-- A poll that stores its votes in a database, and that everybody can add choices to.
import data/option as option
import effect/stm (STM)
import text/scan as scan

import maratus/data (Db, Failure, Rejected, Taken, Unfit, query, run)
import maratus/html
import syntax maratus/html as html
import maratus/live (Event, Page, Step, View, field, id-field, page, stay, tell, view)

import schema (AddChoiceParams, AllChoicesRow, add-choice, all-choices, fetch, vote-for)

export poll

data Poll = {
  choices: List AllChoicesRow,
  -- | The input of the form, and the error message below it.
  typed: AddChoiceParams,
  problem: String,
}

blank: AddChoiceParams
blank = AddChoiceParams { name = "", note = "" }

poll: Db r -> Page
poll db = page (View
  { ..view "What's for lunch?" (\_ -> do
      choices <-? query db all-choices
      Ok (Poll { choices, typed = blank, problem = "" })) show-poll
  , topics = \_ -> ["votes"]
  , news = \_ now -> do
      choices <-? query db all-choices
      Ok (Poll { ..now, choices })
  , event = on-event db
  })

on-event: Db r -> Event -> Poll -> [IO, STM] Result Failure (Step Poll)
on-event db event now = case (event.name, id-field "choice" event, field "name" event) of
  ("vote", Some choice, _) -> do
    _ <-? run db (vote-for choice)
    tell ["votes"] now
  ("fetch", Some choice, _) -> do
    changed <-? run db (fetch choice)
    if changed == 0 then Err (Rejected "Somebody else is fetching it.") else tell ["votes"] now
  ("add", _, Some name) -> do
    let typed = AddChoiceParams { name = scan/string-strip name, note = option/from "" (field "note" event) }
    if typed.name == "" then stay (Poll { ..now, typed, problem = "Say what it's called." }) else do
      added <- run db (add-choice typed)
      case added of
        Ok _ -> tell ["votes"] (Poll { ..now, typed = blank, problem = "" })
        Err (Taken _) -> stay (Poll { ..now, typed, problem = "This is already on the list." })
        Err (Unfit "choice_note_length") -> stay (Poll { ..now, typed, problem = "Use at most 60 characters for the note." })
        Err why -> Err why
  _ -> stay now

show-poll: Poll -> Html
show-poll now = html!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list" class="choices">
      @for one in {now.choices} {
        <li phx-key={one.id}>
          <button phx-click="vote" phx-value-choice={one.id}>{one.name}</button>
          <output>{one.votes}</output>
          <small>{one.note}</small>
          @if {one.is-fetched} {<em>somebody is fetching it</em>} @else {<button phx-click="fetch" phx-value-choice={one.id}>I'll fetch it</button>}
        </li>
      }
    </ul>
    <form phx-submit="add">
      <label>Something else <input name="name" value={now.typed.name}></label>
      <label>A note <input name="note" value={now.typed.note}></label>
      <p role="status">{now.problem}</p>
      <button>Add</button>
    </form>
  </main>
}
```

`all-choices`, `AllChoicesRow` and `AddChoiceParams` are named after the
statements in `statements.sql`. A single parameter of a statement is passed as
an argument, and several as a record. A nullable column is an `Option`. An ID
has the type `Id Choice`, with `Id` from `maratus/data`, and can't be passed
where the ID of another table is expected. If the parameters or columns of a
statement change, uses of the old ones are compile errors. SQL comments above
tables, columns and statements are included in the module. Statements with the
same columns can have the same row type. For the type `ListedRow`, write the
line `-- row: listed` below the name of each statement.

An `INSERT` without the names of its columns is an error, and a `*` in the
results is replaced with the names in the module. Without the names, values
could end up in the wrong columns during a deployment, if the order of the
columns is changed in a migration while the previous version is still running.

`query` returns a list of rows. `query-one` returns the first row, or
`Err NotFound` if there is none, for example for the ID in an address. `run`
returns the number of changed rows, or the rows themselves if there is a
`RETURNING` clause. The result of `fetch` is therefore 1 for the first person
and 0 for everybody after that, even if two people click the button at the same
moment.

Each `run` is a transaction. Several steps can be combined with `transaction`,
and are then committed together or not at all:

```cinch
  transaction db (\_ -> do
    _ <-? run db (set-password (SetPasswordParams { account = person.id, hash }))
    start-over db days who)
```

Everything that's done with `db` in this function, or in a function that's
called there, is part of the transaction. If a step fails or the result is an
`Err`, the transaction is rolled back. Messages to other pages are only sent
after the commit, so they're never about a change that was rolled back.

## Database failures

These are the reasons why a statement can fail:

| Failure | Cause |
| --- | --- |
| `Taken` | there is another row with this value, in violation of a `UNIQUE` or primary key constraint |
| `Dangling` | there is no row for the value of a foreign key, or there are still references to this row |
| `Unfit` | a value violates a `CHECK`, `NOT NULL` or `EXCLUDE` constraint, or is rejected by a trigger |
| `Busy` | the same data is being changed by somebody else, or the statement took longer than a second or two. Trying again can succeed |
| `Away` | the database can't be reached, or the disk is full |
| `Unsure` | the connection broke during the commit, so the change may or may not have been saved |
| `Fault` | an error in the program |

`Taken` and `Unfit` contain the name of the constraint. For `NOT NULL`, that's
the name of the column, such as `choice.name`. `Dangling` contains a name only
on PostgreSQL. Write a name for each `CHECK` constraint, such as
`choice_note_length` above, to display a message for it.

In a column with a `UNIQUE` constraint, `Pizza` and `pizza` are two different
names. To treat them as the same, add an index. The failure is `Taken` with the
name of the index. On SQLite, this only applies to the letters A to Z:

```sql title="migrations/sqlite/0003-names.sql"
CREATE UNIQUE INDEX choice_any_case ON choice (lower(name));
```

On SQLite, a trigger is required for a rule about several rows, such as bookings
that can't overlap. With `RAISE(ABORT, 'booking_overlap')` in the trigger, the
failure is `Unfit "booking_overlap"`. On PostgreSQL, the failure is the same for
an `EXCLUDE` constraint with this name, or for a trigger with
`RAISE EXCEPTION 'booking_overlap'`.

For each of these failures, [a message is
displayed](live-application.md#failures) on the page of the poll. Those for a
name that's already on the list and for a long note are handled in the code of
the poll, so that the message is beside the fields. If somebody opens the page
while the database is `Away` or `Busy`, the status is 503.

In your own code, use `what-to-say` for a message to people, and `explain` for
one in the log. The latter can contain values from the statement, so don't
display it on a page.

## SQL errors

Errors in the SQL are reported before the program is compiled:

```sh fails
perl -pi -e 's/SET votes = votes \+ 1/SET vote = votes + 1/' statements.sql
maratus schema
```

```text
statements.sql:9: vote-for: no such column: vote
```

```sh
perl -pi -e 's/SET vote = votes \+ 1/SET votes = votes + 1/' statements.sql
maratus schema
```

In CI, run `maratus schema --check`. Nothing is written, and the command fails
if `src/schema.cinch` is out of date:

```sh
maratus schema --check
```

## Permissions for rows

In each statement, you declare who can see the rows of the tables in it. The
line `-- open: speaker` means that everybody can see all rows of the table
`speaker`. For any other table, a condition with `may_see` and the ID of the row
is required:

```sql
-- name: programme
-- open: speaker
SELECT talk.id, talk.version, talk.title, talk.given_on, talk.state, person.id AS speaker_id, person.name AS speaker
FROM talk
LEFT JOIN speaker ON speaker.talk_id = talk.id
LEFT JOIN person ON person.id = speaker.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
```

The condition has to apply to every row of the table. Put it in the `WHERE`
clause, or in the `ON` clause of the join with this table, and combine it with
other conditions by `AND`. A table with neither `may_see` nor an `-- open:` line
is an error. This includes the tables in subqueries, and each occurrence of a
table that's used twice. For a view, only the `-- open:` line is supported.

A function that returns the condition for each table is passed to the statement,
as in `query db (programme sees event)`. With [resources](resources.md), this
function is created from the permissions by `policies`.

## Changes without SQL

No statement is required for simple changes. The generated module also contains
every table and column as a value, and rows can be inserted, updated, deleted
and counted with the functions in
[maratus/data/table](../src/maratus/data/table.cinch):

```cinch
    edda <-? add-row db account-table [give account.name "Edda Editor", give account.email "edda@example.org", give account.role account-role.editor]
```

They all return a `Result`: the ID of the new row for `add-row`, and the number
of rows for `change-rows`, `remove-rows` and `count-rows`. The last three have
two arguments for the rows: those that the person is allowed to see or change,
and a condition for the ones that are meant:

```cinch
count-rows db person-table (people.seen me) (is person.state person-state.draft)
```

Here, `people.seen me` is the policy of a [resource](resources.md). Without one,
write `Only` and a condition, or `Everything` in a program that isn't run for
anybody in particular, such as an import.

`account-role.editor` is one of the strings in the `CHECK` constraint of this
column, so any other string is a compile error.

A condition can also depend on a value that is computed from other rows, such as
the number of publications of a person. Declare it as a
[calculated field](resources.md#calculated-fields) of the table.

For the rows of each table, there's also a record type with a field for each
column, such as `Account`. It's the type of a row in the functions of a
[resource](resources.md#further-steps-in-an-action).

## Column types

| Cinch | SQLite | PostgreSQL |
| --- | --- | --- |
| `I64` | `INTEGER` | `bigint` |
| `String` | `TEXT` | `text` |
| `Bool` | `INTEGER CHECK (active IN (0, 1))` | `boolean` |
| `Date` | `TEXT CHECK (starts_on IS date(starts_on))` | `date` |
| `Timestamp` | `INTEGER` with a name that ends in `_at`, in microseconds since 1970 | `timestamptz` |
| `Id Choice` | `INTEGER PRIMARY KEY AUTOINCREMENT`, or a reference to one | `bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, or a reference to one |
| a separate type | `TEXT CHECK (state IN ('draft', 'published'))` | `text CHECK (state IN ('draft', 'published'))` |

Any other type is an error. SQLite tables have to be `STRICT`, because otherwise
a string can be stored in a numeric column.

## The SQLite file

The database is `build/data.db`, or the file that you specify:

```sh skip
maratus serve --database /srv/votes/data.db
```

Statements are run one at a time over a single connection. Concurrent writes
aren't possible with SQLite in any case. To copy the file while the program is
running, use `VACUUM INTO` or the `.backup` command of `sqlite3`, because the
latest changes can be in a second file beside it, the write-ahead log.

## Tests

With `on-sqlite`, stories are run against a new database in memory. With
`explore-data`, the steps are tried in every order, each time with a new
database. Both are described in [Testing](testing.md#databases). In the second
story, Edda offers to fetch the soup while the button for it is still on Vera's
page:

```cinch title="tests/poll.cinch"
import effect/stm (STM)

import maratus/data (Id, run)
import maratus/testing (suite)
import maratus/testing/explore (Exploration, usual)
import maratus/testing/sqlite (explore-data, on-sqlite)
import maratus/testing/story (
  beside, click, enter, fill, meanwhile, person, reads, sees, story, up-to-date, visit, within
)

import schema (fetch, migrations)
import site (answer)

main: [IO, STM] Int
main = do
  stories <- on-sqlite migrations (\db -> do
    lunch <- story "everybody can vote and add something" (answer db)
      [person "Vera" [visit "/"]
      , person "Edda" [visit "/", click "Salad", fill "Something else" "Pizza", fill "A note" "with olives", enter]
      , person "Vera" [reads "output" ["0", "1", "0", "0"], reads "small" ["", "", "", "with olives"]]
      , person "Vera" [fill "Something else" "pizza", enter, sees "This is already on the list."]
      , person "Vera" [fill "Something else" "Pasta", fill "A note" "with tomatoes, olives, capers, garlic, basil, chilli and parmesan", enter, sees "Use at most 60 characters for the note."]
      ]
    soup <- story "only one of two people fetches the soup" (answer db)
      [person "Vera" [visit "/"]
      , meanwhile "Edda fetches it" (\_ -> do
          done <- run db (fetch (Id 1))
          ignore done
          [])
      , person "Vera" [beside "Soup" [click "I'll fetch it"], sees "Somebody else is fetching it."]
      ]
    [lunch, soup])
  let plan = Exploration { ..usual, always = [within "ul" [up-to-date]], longest = 3 }
  anything <- explore-data "every list is up to date" plan migrations (\db -> answer db)
  suite (append stories [anything])
```

```sh
maratus test
```

```text
ok      everybody can vote and add something
ok      only one of two people fetches the soup
ok      every list is up to date (all … states up to 3 steps)
3 passed
```

## PostgreSQL

Which database is used in a project depends on the folder with the migrations.
To run the poll on PostgreSQL, replace the migrations with this one. The types
are those of PostgreSQL, and the statements stay the same:

```sh
rm -r migrations/sqlite
```

```sql title="migrations/postgres/0001-choices.sql"
CREATE TABLE choice (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    note text NOT NULL DEFAULT '' CONSTRAINT choice_note_length CHECK (length(note) <= 60),
    votes bigint NOT NULL DEFAULT 0,
    is_fetched boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX choice_any_case ON choice (lower(name));

INSERT INTO choice (name) VALUES ('Soup'), ('Salad'), ('Sandwich');
```

Replace the dependency on the package for SQLite with Cinch's package for
PostgreSQL, and change the imports in `src/main.cinch` and in the tests:

```sh
perl -pi -e 's|"benswift/sqlite"|"cinch/postgres"|' package.toml
perl -pi -e 's|data/sqlite|data/postgres|; s|build/data.db|build/postgres/.s.PGSQL.5432|; s|"FILE"|"SOCKET"|' src/main.cinch
perl -pi -e 's|testing/sqlite|testing/postgres|; s|on-sqlite|on-postgres|' tests/poll.cinch
maratus test
```

For `maratus test` and `maratus schema`, a temporary PostgreSQL server is
started. To start a server for development, use `maratus postgres`. It's only
available through a Unix socket, to which other users of the computer can't
connect. There is no password for the user `admin`:

```sh skip
maratus postgres start build/postgres
maratus dev
maratus postgres stop build/postgres
```

To connect to another server, pass a setting such as
`/run/postgresql/.s.PGSQL.5432?user=votes&database=votes` to `with-database`.
The server has to be on the same machine, because only connections through a
Unix socket are supported. The setting can also contain a `password`. The
arguments of a program are visible to other users of the machine, so keep the
password in an environment variable or a file, and assemble the setting in the
program.

On PostgreSQL too, statements are run one at a time over a single connection.

## Supporting both databases

If other people install your application, you can leave the choice of database
to them. Write migrations for both, one in each folder. The tables and the names
of the constraints have to be the same, and each statement has to be valid on
both databases with the same types. This is checked when the module is
generated. Names that are generated by PostgreSQL are accepted, such as
`choice_name_key` for the `UNIQUE` constraint of the column `name`.

Then use `with-database` from
[maratus/data/open](../src/maratus/data/open.cinch), with `sqlite:FILE` or
`postgres:SOCKET` as the setting. The [admin example](../examples/admin) can be
run on both databases, and is tested on each.
