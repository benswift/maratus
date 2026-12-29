# Databases

An application keeps its data in SQLite, or in [PostgreSQL](#postgresql). You
write the SQL: migrations make the tables, and statements read and change them.
Maratus tries all of it on a new database, and writes a Cinch module with a type
for each table and statement.

```sh
maratus new votes --data
cd votes
maratus dev
```

This is the poll from [A live application](live-application.md), but it keeps
its votes in `build/data.db`, a file of SQLite.

| File | What's in it |
| --- | --- |
| `migrations/sqlite` | the steps that make the tables, in the order of their numbers |
| `statements.sql` | the statements of the application, each with a name |
| `src/schema.cinch` | what Maratus makes of them. Keep it in git, and don't edit it. It can also be in a folder of `src` |

## More columns

Say that people should be able to add something to the list, with a note, and that
one person can offer to fetch it. The table needs two new columns, so there's a
new migration:

```sql title="migrations/sqlite/0002-notes.sql"
ALTER TABLE choice ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE choice ADD COLUMN is_fetched INTEGER NOT NULL DEFAULT 0 CHECK (is_fetched IN (0, 1));
```

In a statement, a name after a colon is a parameter:

```sql title="statements.sql"
-- The module src/schema.cinch has a type for each of these.

-- name: all-choices
-- open: choice
SELECT id, name, note, votes, is_fetched FROM choice ORDER BY id;

-- name: vote-for
-- open: choice
UPDATE choice SET votes = votes + 1 WHERE id = :choice;

-- name: add-choice
-- open: choice
INSERT INTO choice (name, note) VALUES (:name, :note);

-- Changes no row if somebody is fetching it already.
-- name: fetch
-- open: choice
UPDATE choice SET is_fetched = true WHERE id = :choice AND NOT is_fetched;
```

`maratus dev` writes the module again when the SQL has changed, and so does every
other command that compiles the project. `maratus schema` only does that:

```sh
maratus schema
```

```text
src/schema.cinch: 1 table and 4 statements
```

It uses a new database for this and never touches yours. The program runs the
migrations that its own database lacks when it starts, and stops if one has
changed since it ran there. So a change to a table is always another migration.

## In the program

`query` takes a statement that reads, and `run` one that changes something:

```cinch title="src/poll.cinch"
-- A poll that keeps its votes, and that everybody can add to.
import effect/stm (STM)
import text/scan as scan

import maratus/data (Db, Failure, Rejected, Taken, query, run)
import maratus/live (Event, Page, Step, View, field, id-field, page, stay, tell, view)
import maratus/live/template as Live
import syntax maratus/live/template as live

import schema (AddChoiceParams, AllChoicesRow, add-choice, all-choices, fetch, vote-for)

export poll

data Poll = {
  choices: List AllChoicesRow,
  -- | What's in the form, and what's wrong with it.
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

show-poll: Poll -> Live/LiveNode
show-poll now = live!{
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

`all-choices`, `AllChoicesRow` and `AddChoiceParams` come from the names in
`statements.sql`. One parameter is a plain argument, and several are a record. A
column that can be `NULL` is an `Option`, and an `Id Choice` can't be taken for the
id of another table. If a statement changes and the program doesn't, it no longer
compiles. A comment in the SQL above a table, a column or a statement is also in
the module. Statements that give the same columns share the type `ListedRow` if
each has the line `-- row: listed` below its name.

`query` gives a list of rows. If there should be one, such as the row for an
address, `query-one` gives that, or `Err NotFound`. `run` gives how many rows have
changed, or a list with those rows if the statement has a `RETURNING`. So `fetch`
gives 1 to the first person and 0 to everybody after that, even if two of them
press the button at the same moment.

Each `run` is a transaction. `transaction` makes one of several steps, and keeps
all of them or none:

```cinch
  transaction db (\_ -> do
    ended <-? query db (ended-sessions time)
    _ <-? (if is-empty ended then Ok 0 else run db (forget-sessions time))
    Ok ended)
```

Everything that's done with `db` until this function ends belongs to the
transaction, whichever function does it. If a step fails, or the function gives an
`Err`, nothing has changed. News for other pages goes out after the transaction, so
nobody hears of a change that didn't happen.

## When something fails

Statements can fail for these reasons:

| Failure | What has happened |
| --- | --- |
| `Taken` | another row has this value, which a `UNIQUE` or the primary key doesn't allow |
| `Dangling` | there's no row that it refers to, or others still refer to this one |
| `Unfit` | a `CHECK`, a `NOT NULL`, an `EXCLUDE` or a trigger doesn't allow a value |
| `Busy` | others are changing the same, or it took more than a second or two. Trying again can work |
| `Away` | the database can't be reached, or its disk is full |
| `Unsure` | the connection broke at the very end, so the change is there or it isn't |
| `Fault` | a mistake in the program |

`Taken` and `Unfit` have the name of the constraint, or of a column that can't
be `NULL`, such as `choice.name`. `Dangling` only has a name on PostgreSQL.

A rule between rows, such as bookings that can't overlap, is a trigger on SQLite.
If that says `RAISE(ABORT, 'booking_overlap')`, the change is an
`Unfit "booking_overlap"`. On PostgreSQL the same comes from an `EXCLUDE` with
this name, or from a trigger that says `RAISE EXCEPTION 'booking_overlap'`.

The page of the poll says what's wrong for all of these, as
[A live application](live-application.md#when-something-fails) explains. Only
`Taken` has a text of its own there, beside the field that it's about. If somebody
opens the page while the database is `Away` or `Busy`, the status is 503.

In your own code, `what-to-say` gives the sentence for people, and `explain` the
one for the log. The second can have values from the statement in it, so don't
show it on a page.

## Mistakes

A mistake in the SQL is found before the program is compiled:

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

`--check` writes nothing, and fails if `src/schema.cinch` isn't what the SQL
makes. That's for CI.

## Who may see a row

Each statement says for every table that it uses who may see its rows.
`-- open: speaker` means that everybody may see all of them. For the others,
there's a condition with `may_see` and the id of the row:

```sql
-- name: programme
-- open: speaker
SELECT talk.id, talk.version, talk.title, talk.given_on, talk.state, person.id AS speaker_id, person.name AS speaker
FROM talk
LEFT JOIN speaker ON speaker.talk_id = talk.id
LEFT JOIN person ON person.id = speaker.person_id AND may_see(person.id)
WHERE talk.event_id = :event AND may_see(talk.id)
```

`may_see` has to be a condition that every row of its table has to pass. So it
goes after `WHERE`, or after the `ON` of the join that adds the table, with
`AND` between it and the rest. It's an error if a table has neither that nor an
`-- open:` line. That goes for the tables in a subquery too, and for each place of
a table that's there twice. A view can only have the line.

The program then passes a function that gives the condition for each table, as in
`query db (programme sees event)`. With [resources](resources.md), `policies` makes
that function from the rules that they have anyway.

## Without a statement

Simple changes don't need SQL of their own. The module has every table and
column as values too, and functions in
[maratus/data/table](../src/maratus/data/table.cinch) add, change, remove and
count rows:

```cinch
    edda <-? add-row db account-table [give account.name "Edda Editor", give account.role account-role.editor]
```

All of these give a `Result`, as `run` does: `add-row` the id of the new row, and
`change-rows`, `remove-rows` and `count-rows` the number of rows.

`account-role.viewer` is one of the texts that a `CHECK` allows in that column,
so a text that the database would reject doesn't compile.

## Columns

| In Cinch | SQLite | PostgreSQL |
| --- | --- | --- |
| `I64` | `INTEGER` | `bigint` |
| `String` | `TEXT` | `text` |
| `Bool` | `INTEGER CHECK (active IN (0, 1))` | `boolean` |
| `Date` | `TEXT CHECK (starts_on IS date(starts_on))` | `date` |
| `Timestamp` | `INTEGER` with a name that ends in `_at`, in microseconds since 1970 | `timestamptz` |
| `Id Choice` | `INTEGER PRIMARY KEY AUTOINCREMENT`, or a reference to one | `bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, or a reference to one |
| a type of its own | `TEXT CHECK (state IN ('draft', 'published'))` | `text CHECK (state IN ('draft', 'published'))` |

Maratus reports any other type, and tables of SQLite that aren't `STRICT`,
because those would also take a text for a number.

## The database file

The program keeps everything in `build/data.db`, or in another file that you name:

```sh skip
maratus serve --database /srv/votes/data.db
```

It uses one connection and does one thing after the other, which is how SQLite
writes anyway. To copy the file while the program runs, use `VACUUM INTO` or the
`.backup` of `sqlite3`, because the newest changes can be in a second file beside
it.

## Tests

`on-sqlite` gives a new database in memory to stories, and `explore-data` tries
every order, each with a new database. [Testing](testing.md) has more about both.
In the second story here, Edda offers to fetch the soup while Vera's page still
has the button for it:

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

The folder with the migrations says which database a project has. The same poll on
PostgreSQL needs its own types in the migrations. The statements stay as they are:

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

The program needs Cinch's package for PostgreSQL in place of the one for SQLite,
and another import in `src/main.cinch` and in the tests:

```sh
perl -pi -e 's|"benswift/sqlite"|"cinch/postgres"|' package.toml
perl -pi -e 's|data/sqlite|data/postgres|; s|build/data.db|build/postgres/.s.PGSQL.5432|; s|"FILE"|"SOCKET"|' src/main.cinch
perl -pi -e 's|testing/sqlite|testing/postgres|; s|on-sqlite|on-postgres|' tests/poll.cinch
maratus test
```

`maratus test` starts a new server for the tests, and `maratus schema` one for the
module. `maratus postgres` runs one for development. It only listens on a socket
in the file system, and its user `admin` has no password:

```sh skip
maratus postgres start build/postgres
maratus dev
maratus postgres stop build/postgres
```

For another server, the setting that `with-database` takes can be
`/run/postgresql/.s.PGSQL.5432?user=votes&database=votes`. A program reaches
PostgreSQL through a socket on the same machine, and not over a network. The
setting can also have a `password`. Other users of the machine can read the
arguments of a program, so keep the password in a variable or a file, and let the
program put the setting together.

With PostgreSQL too, a program uses one connection and does one thing after the
other.

## Both databases

A program that others install can leave the choice to them. It has migrations in
both folders, and Maratus makes sure that they give the same tables, and that each
statement works on both and gives the same types. Constraints need the same names
too. The names that PostgreSQL gives by itself work, such as `choice_name_key` for
the `UNIQUE` of the column `name`.

`with-database` from [maratus/data/open](../src/maratus/data/open.cinch) then takes
`sqlite:FILE` or `postgres:SOCKET`. The [admin](../examples/admin) does this, and
runs its tests on both.
