# Databases

An application stores its data in SQLite or in [PostgreSQL](#postgresql). You
write the SQL: migrations define the tables, and named statements read and
change them. Maratus runs all of it against a temporary database and generates a
Cinch module with the types of the tables and statements.

```sh
maratus new votes --data
cd votes
maratus dev
```

This is the poll from [A live application](live-application.md), with its votes
in the SQLite file `build/data.db`.

| File | Contents |
| --- | --- |
| `migrations/sqlite` | the migrations, which run in the order of their numbers |
| `statements.sql` | the SQL statements of the application, each with a name |
| `src/schema.cinch` | the generated module. Commit it, but don't edit it. It can also be in a subfolder of `src` |

## Migrations and statements

In this example, people can add a choice with a note, and one person can offer
to fetch it. The table needs two more columns, so add a migration:

```sql title="migrations/sqlite/0002-notes.sql"
ALTER TABLE choice ADD COLUMN note TEXT NOT NULL DEFAULT '';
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

`maratus dev` and every other command that compiles the project generate the
module again when the SQL has changed. `maratus schema` only generates the
module:

```sh
maratus schema
```

```text
src/schema.cinch: 1 table and 4 statements
```

It uses a temporary database for this and never connects to yours. When the
program starts, it runs the migrations that its own database lacks, and exits
with an error if an earlier migration has changed. Every change to a table
therefore needs a new migration.

## Queries

`query` runs a statement that reads data, and `run` runs one that changes data:

```cinch title="src/poll.cinch"
-- A poll that stores its votes in a database, and that everybody can add choices to.
import effect/stm (STM)
import text/scan as scan

import maratus/data (Db, Failure, Rejected, Taken, query, run)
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
    let typed = AddChoiceParams { name = scan/string-strip name, note = maybe "" identity (field "note" event) }
    if typed.name == "" then stay (Poll { ..now, typed, problem = "Say what it's called." }) else do
      added <- run db (add-choice typed)
      case added of
        Ok _ -> tell ["votes"] (Poll { ..now, typed = blank, problem = "" })
        Err (Taken _) -> stay (Poll { ..now, typed, problem = "This is there already." })
        Err why -> Err why
  _ -> stay now

show-poll: Poll -> Html
show-poll now = html!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list">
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
statements in `statements.sql`. A statement with one parameter takes it as an
argument, and a statement with several takes a record. A nullable column is an
`Option`. An `Id Choice` can't be passed where the ID of another table is
expected. If the parameters or columns of a statement change, code that still
uses the old ones no longer compiles. The module also contains the SQL comments
above tables, columns and statements. Statements that select the same columns
can share a row type: with the line `-- row: listed` below its name, a statement
returns rows of the type `ListedRow`.

`query` returns a list of rows. `query-one` returns the first row, or
`Err NotFound` if there is none, which suits the row that an address refers to.
`run` returns the number of rows that it changed, or the changed rows if the
statement has a `RETURNING` clause. `fetch` therefore returns 1 for the first
person and 0 for everybody after that, even if two people click the button at
the same moment.

Each `run` is a transaction. `transaction` groups several steps into one, which
is committed as a whole or not at all:

```cinch
  transaction db (\_ -> do
    _ <-? run db (set-password (SetPasswordParams { account = person.id, hash }))
    start-over db days person.id)
```

Everything that uses `db` before this function returns is part of the
transaction, including the functions that it calls. If a step fails or the
function returns an `Err`, the transaction is rolled back. The server sends
messages to other pages after the commit, so they never announce a change that
was rolled back.

## Database failures

A statement can fail for these reasons:

| Failure | Cause |
| --- | --- |
| `Taken` | another row already has this value, which violates a `UNIQUE` or primary key constraint |
| `Dangling` | the row that a foreign key refers to doesn't exist, or other rows still refer to this one |
| `Unfit` | a `CHECK`, `NOT NULL` or `EXCLUDE` constraint or a trigger rejects a value |
| `Busy` | somebody else is changing the same data, or the statement took longer than a second or two. Trying again can succeed |
| `Away` | the database can't be reached, or its disk is full |
| `Unsure` | the connection broke during the commit, so the change may or may not have been saved |
| `Fault` | an error in the program |

`Taken` and `Unfit` contain the name of the constraint. For `NOT NULL`, that's
the name of the column, such as `choice.name`. `Dangling` contains a name only
on PostgreSQL.

A rule that involves several rows, such as bookings that can't overlap, needs a
trigger on SQLite. If the trigger executes `RAISE(ABORT, 'booking_overlap')`,
the change fails with `Unfit "booking_overlap"`. On PostgreSQL, an `EXCLUDE`
constraint with this name has the same result, and so does a trigger with
`RAISE EXCEPTION 'booking_overlap'`.

The page of the poll [displays a message](live-application.md#failures) for each
of these failures. The poll's own code only handles `Taken`, to display the
message beside the field. If somebody opens the page while the database is
`Away` or `Busy`, the status is 503.

In your own code, `what-to-say` returns a message for people, and `explain`
returns one for the log. The second one can contain values from the statement,
so don't display it on a page.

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
maratus schema --check
```

`--check` writes nothing, and fails if `src/schema.cinch` is out of date. Use it
in CI.

## Permissions for rows

Each statement declares who can see the rows of every table that it uses. The
line `-- open: speaker` declares that everybody can see all rows of the table
`speaker`. For any other table, the statement needs a condition with `may_see`
and the ID of the row:

```sql
-- name: programme
-- open: speaker
SELECT talk.id, talk.version, talk.title, talk.given_on, talk.state, person.id AS speaker_id, person.name AS speaker
FROM talk
LEFT JOIN speaker ON speaker.talk_id = talk.id
LEFT JOIN person ON person.id = speaker.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
```

Every row of the table has to pass `may_see`. Put the condition in the `WHERE`
clause, or in the `ON` clause of the join that adds the table, and combine it
with other conditions by `AND`. A table with neither `may_see` nor an `-- open:`
line is an error. This includes the tables in subqueries, and each occurrence of
a table that's used twice. A view only supports the `-- open:` line.

The program passes a function that returns the condition for each table, as in
`query db (programme sees event)`. With [resources](resources.md), `policies`
creates this function from their permissions.

## Changes without SQL

Simple changes don't need a statement of their own. The generated module also
contains every table and column as a value, and the functions in
[maratus/data/table](../src/maratus/data/table.cinch) insert, update, delete and
count rows:

```cinch
    edda <-? add-row db account-table [give account.name "Edda Editor", give account.email "edda@example.org", give account.role account-role.editor]
```

They all return a `Result`: `add-row` returns the ID of the new row, and
`change-rows`, `remove-rows` and `count-rows` return the number of rows.

`account-role.editor` is one of the strings that a `CHECK` constraint allows in
this column, so a string that the database would reject doesn't compile.

## Column types

| Cinch | SQLite | PostgreSQL |
| --- | --- | --- |
| `I64` | `INTEGER` | `bigint` |
| `String` | `TEXT` | `text` |
| `Bool` | `INTEGER CHECK (active IN (0, 1))` | `boolean` |
| `Date` | `TEXT CHECK (starts_on IS date(starts_on))` | `date` |
| `Timestamp` | `INTEGER` with a name that ends in `_at`, in microseconds since 1970 | `timestamptz` |
| `Id Choice` | `INTEGER PRIMARY KEY AUTOINCREMENT`, or a reference to one | `bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, or a reference to one |
| a type of its own | `TEXT CHECK (state IN ('draft', 'published'))` | `text CHECK (state IN ('draft', 'published'))` |

Maratus reports an error for any other type. It also requires SQLite tables to
be `STRICT`, because other tables accept a string in a numeric column.

## The SQLite file

The program stores its data in `build/data.db`, or in the file that you specify:

```sh skip
maratus serve --database /srv/votes/data.db
```

The program runs one statement at a time over a single connection. SQLite
doesn't support concurrent writes in any case. To copy the file while the
program runs, use `VACUUM INTO` or the `.backup` command of `sqlite3`, because
the latest changes can be in a second file beside it, the write-ahead log.

## Tests

`on-sqlite` runs stories against a new database in memory. `explore-data` tries
the steps in every order, with a new database for each.
[Testing](testing.md#databases) describes both. In the second story, Edda offers
to fetch the soup while Vera's page still displays the button for it:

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
      , person "Vera" [fill "Something else" "Pizza", enter, sees "This is there already."]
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

The folder that contains the migrations determines which database a project
uses. To run the poll on PostgreSQL, replace its two migrations with this one,
which uses PostgreSQL's types. The statements stay the same:

```sh
rm -r migrations/sqlite
```

```sql title="migrations/postgres/0001-choices.sql"
CREATE TABLE choice (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    note text NOT NULL DEFAULT '',
    votes bigint NOT NULL DEFAULT 0,
    is_fetched boolean NOT NULL DEFAULT false
);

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

`maratus test` starts a temporary PostgreSQL server for the tests, and
`maratus schema` starts one to generate the module. `maratus postgres` runs a
server for development. It only listens on a Unix socket, and its user `admin`
has no password:

```sh skip
maratus postgres start build/postgres
maratus dev
maratus postgres stop build/postgres
```

To connect to another server, pass `with-database` a setting such as
`/run/postgresql/.s.PGSQL.5432?user=votes&database=votes`. A program can only
connect through a Unix socket on the same machine, not over a network. The
setting can also contain a `password`. Other users of the machine can read the
arguments of a program, so keep the password in an environment variable or a
file, and assemble the setting in the program.

A program uses one connection and runs one statement at a time on PostgreSQL
too.

## Supporting both databases

An application that others install can leave the choice of database to them. It
has migrations in both folders. Maratus checks that they create the same tables,
and that each statement works on both databases with the same types. Constraints
also need the same names. The names that PostgreSQL generates are accepted, such
as `choice_name_key` for the `UNIQUE` constraint of the column `name`.

`with-database` from [maratus/data/open](../src/maratus/data/open.cinch) then
accepts `sqlite:FILE` or `postgres:SOCKET`. The [admin
example](../examples/admin) supports both databases and runs its tests on each.
