# Databases

An application with a database runs on SQLite and on PostgreSQL. You write the
SQL: migrations make the tables, and statements read and change them.
`cinchweb schema` tries all of it on both databases, and writes a Cinch module
with a type for each table and statement.

```sh
cinchweb new votes --data
cd votes
cinchweb dev
```

This is the poll from [A live application](live-application.md), but it keeps
its votes in `build/data.db`.

| File | What's in it |
| --- | --- |
| `migrations/sqlite`, `migrations/postgres` | the steps that make the tables, in the order of their numbers |
| `statements.sql` | the statements of the application, each with a name |
| `src/schema.cinch` | what `cinchweb schema` makes of them. Keep it in git, and don't edit it. It can also be in a folder of `src` |

## More columns

Say that people should be able to add something to the list, with a note, and that
one person can offer to fetch it. The table needs two new columns, so there's a
new migration for each database:

```sql title="migrations/sqlite/0002-notes.sql"
ALTER TABLE choice ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE choice ADD COLUMN is_fetched INTEGER NOT NULL DEFAULT 0 CHECK (is_fetched IN (0, 1));
```

```sql title="migrations/postgres/0002-notes.sql"
ALTER TABLE choice ADD COLUMN note text NOT NULL DEFAULT '';
ALTER TABLE choice ADD COLUMN is_fetched boolean NOT NULL DEFAULT false;
```

The statements are written once, for both. A name after a colon is a parameter:

```sql title="statements.sql"
-- `cinchweb schema` runs these on both databases, and gives each one a type.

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
UPDATE choice SET is_fetched = true WHERE id = :choice AND NOT is_fetched RETURNING id;
```

```sh
cinchweb schema
```

```text
src/schema.cinch: 1 table and 4 statements, the same on SQLite and PostgreSQL
```

It uses new databases for this and never touches yours. The program runs the
migrations that its own database lacks when it starts, and stops if one has
changed since it ran there. So a change to a table is always another migration.

## In the program

`look-up` reads rows, and `carry-out` changes them, which needs a transaction:

```cinch title="src/poll.cinch"
-- A poll that keeps its votes, and that everybody can add to.
import data/json
import data/string as string
import effect/stm (STM)
import text/scan as scan
import text/strconv as strconv
import web/live/template as Live
import syntax web/live/template as live

import cinchweb/data (Db, Failure, Taken, explain, reading, transaction, within)
import cinchweb/data/table (Command, Id, carry-out, look-up, no-policy)
import cinchweb/live (Event, Later, Page, Step, View, field, message, page, stay, tell)
import cinchweb/terminal (log)

import schema (AddChoiceParams, AllChoicesRow, Choice, add-choice, all-choices, fetch, vote-for)

export change, poll

data Poll = {
  choices: List AllChoicesRow,
  -- | What's in the form.
  typed: AddChoiceParams,
  -- | Why the last thing that this person did hasn't worked.
  problem: String,
}

blank: AddChoiceParams
blank = AddChoiceParams { name = "", note = "" }

poll: forall (r: Region). Db r -> Page
poll db = page (View
  { start = \_ -> do
      found <- choices db
      case found of
        Ok now -> Ok (Poll { choices = now, typed = blank, problem = "" })
        Err why -> do
          log (explain why)
          Err Later
  , event = on-event db
  , news = \_ now -> again db now
  , topics = \_ -> ["votes"]
  , title = \_ -> "What's for lunch?"
  , show = show-poll
  })

choices: forall (r: Region). Db r -> [IO, STM] Result Failure (List AllChoicesRow)
choices db = look-up (reading db) no-policy all-choices ()

-- | The page with what the database has now. If it doesn't answer, the page stays as it is.
again: forall (r: Region). Db r -> Poll -> [IO, STM] Poll
again db now = do
  found <- choices db
  case found of
    Ok after -> Poll { ..now, choices = after }
    Err why -> do
      log (explain why)
      now

-- | Carry out one statement, and give the rows of its `RETURNING`.
change: forall (r: Region) p a. Db r -> Command p a -> p -> [IO, STM] Result Failure (List a)
change db statement given = transaction identity db (\tx -> carry-out (within tx) no-policy statement given)

on-event: forall (r: Region). Db r -> Event -> Poll -> [IO, STM] Step Poll
on-event db event now = case (event.name, chosen event, field "name" event) of
  ("vote", Some choice, _) -> do
    done <- change db vote-for choice
    after-change db now ({ ..now, problem = "" }) done
  ("fetch", Some choice, _) -> do
    done <- change db fetch choice
    let problem = case done of
          Ok [] -> "Somebody else is fetching it."
          _ -> ""
    after-change db now ({ ..now, problem }) done
  ("add", _, Some name) -> do
    let
      typed = AddChoiceParams { name = scan/string-strip name, note = maybe "" identity (field "note" event) }
      same = Poll { ..now, typed }
    if typed.name == "" then stay ({ ..same, problem = "Say what it's called." }) else do
      done <- change db add-choice typed
      after-change db same ({ ..now, typed = blank, problem = "" }) done
  _ -> stay now

-- | The choice whose button somebody has pressed.
chosen: Event -> Option (Id Choice)
chosen event = do
  text <-? field "choice" event
  number <-? to-option (strconv/atoi text)
  Some (Id number)

-- | The next state if a change has worked, and the same one with a problem if it hasn't.
after-change: forall (r: Region) a. Db r -> (now: Poll) -> (next: Poll) -> Result Failure a -> [IO, STM] Step Poll
after-change db now next outcome = case outcome of
  Ok _ -> do
    after <- again db next
    tell [message "votes" JNull] after
  Err (Taken _) -> stay (Poll { ..now, problem = "This is there already." })
  Err why -> do
    log (explain why)
    stay (Poll { ..now, problem = "This didn't work. Try again in a while." })

show-poll: Poll -> Live/LiveNode
show-poll now = live!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list">
      @for one in {now.choices} {
        <li phx-key={number one.id}>
          <button phx-click="vote" phx-value-choice={number one.id}>#{one.name}</button>
          <output>#{string/from-i64 one.votes}</output>
          <small>#{one.note}</small>
          @if {one.is-fetched} {<em>somebody is fetching it</em>} @else {<button phx-click="fetch" phx-value-choice={number one.id}>I'll fetch it</button>}
        </li>
      }
    </ul>
    <p role="status">#{now.problem}</p>
    <form phx-submit="add">
      <label>Something else <input name="name" value={now.typed.name}></label>
      <label>A note <input name="note" value={now.typed.note}></label>
      <button>Add</button>
    </form>
  </main>
}

number: Id Choice -> String
number (Id one) = string/from-i64 one
```

`all-choices`, `AllChoicesRow` and `AddChoiceParams` come from the names in
`statements.sql`. A column that can be `NULL` is an `Option`, and an `Id Choice`
can't be taken for the id of another table. If a statement changes and the
program doesn't, it no longer compiles. A comment in the SQL above a table, a
column or a statement is also in the module. Statements that give the same columns
share the type `ListedRow` if each has the line `-- row: listed` below its name.

`carry-out` gives a list with the `RETURNING` of each row that has changed.
Without a `RETURNING`, the list is always empty. So `fetch` gives the id to the
first person and an empty list to everybody after that, even if two of them press
the button at the same moment.

`transaction` keeps everything that happens in its function, or nothing if one
step fails or the function gives an `Err`. Its first parameter turns a `Failure`
into the errors of the function, and `identity` leaves it as it is. Reads inside
use `within tx`, and reads outside `reading db`. News for other pages goes out
after the transaction, so nobody hears of a change that didn't happen.

A change can fail for these reasons:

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

A rule between rows, such as bookings that can't overlap, is an `EXCLUDE` on
PostgreSQL and a trigger on SQLite. If the trigger says
`RAISE(ABORT, 'booking_overlap')` and the constraint has the same name, both are
an `Unfit "booking_overlap"`. On PostgreSQL, a trigger's text comes from
`RAISE EXCEPTION`.

`explain` is for the log: its text can have values from the statement in it, so
don't show it on a page.

## Mistakes

Columns that aren't there, tables that differ between the two databases and SQL
that only works on one of them are found before the program is compiled:

```sh fails
sed -i 's/SET votes = votes + 1/SET vote = votes + 1/' statements.sql
cinchweb schema
```

```text
statements.sql:9: vote-for: no such column: vote
```

```sh
sed -i 's/SET vote = votes + 1/SET votes = votes + 1/' statements.sql
cinchweb schema --check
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
`-- open:` line. `cinchweb schema` takes the tables from the tree that PostgreSQL
makes of a statement, so it also finds those in a subquery, and a table that's
there twice. A view can only have the line.

The program then passes a function in place of `no-policy`, which gives the
condition for each table. With [resources](resources.md), `policies` makes that
function from the rules that they have anyway.

## Without a statement

Simple changes don't need SQL of their own. The module has every table and
column as values too, and functions in
[cinchweb/data/table](../src/cinchweb/data/table.cinch) add, change, remove and
count rows:

```cinch
    vera <- add-row tx account-table [give account.name "Vera Viewer", give account.role account-role.viewer]
```

All of these give a `Result`, as `carry-out` does: `add-row` the id of the new
row, and `change-rows`, `remove-rows` and `count-rows` the number of rows.

`account-role.viewer` is one of the texts that a `CHECK` allows in that column,
so a text that the database would reject doesn't compile.

## Columns

| In Cinch | SQLite | PostgreSQL |
| --- | --- | --- |
| `I64` | `INTEGER` | `bigint` |
| `String` | `TEXT` | `text` |
| `Bool` | `INTEGER CHECK (active IN (0, 1))` | `boolean` |
| `Date` | `TEXT CHECK (starts_on IS date(starts_on))` | `date` |
| `Timestamp` | `INTEGER`, in microseconds since 1970 | `timestamptz` |
| `Id Choice` | `INTEGER PRIMARY KEY AUTOINCREMENT`, or a reference to one | `bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, or a reference to one |
| a type of its own | `TEXT CHECK (state IN ('draft', 'published'))` | `text CHECK (state IN ('draft', 'published'))` |

`cinchweb schema` reports any other type, and tables of SQLite that aren't
`STRICT`, because those would also take a text for a number. Constraints need
the same names on both. The names that PostgreSQL gives by itself work, such as
`choice_name_key` for the `UNIQUE` of the column `name`.

## PostgreSQL

`cinchweb postgres` runs a server for development. It only listens on a socket
in the file system, and its user `admin` has no password:

```sh skip
cinchweb postgres start build/postgres
cinchweb dev --database "postgres:$PWD/build/postgres/.s.PGSQL.5432"
cinchweb postgres stop build/postgres
```

`with-database` in `src/main.cinch` opens the one that the option names. For
another server, the setting can be
`postgres:/run/postgresql/.s.PGSQL.5432?user=votes&database=votes`. A program
reaches PostgreSQL through a socket on the same machine, and not over a network.
The setting can also have a `password`. Other users of the machine can read the
arguments of a program, so keep the password in a variable or a file, and let
the program put the setting together.

The program uses one connection and does one thing after the other. For SQLite
that's how it writes anyway. To copy an SQLite database while the program runs,
use `VACUUM INTO` or the `.backup` of `sqlite3`, because the newest changes can
be in a second file beside it.

## Tests

`on-both` runs stories on SQLite and on PostgreSQL, and `explore-data` tries
every order with a database in memory. [Testing](testing.md) has more about
both. In the second story here, Edda offers to fetch the soup while Vera's page
still has the button for it:

```cinch title="tests/poll.cinch"
-- Run this with `cinchweb postgres run cinchweb test`.
import effect/stm (STM)

import cinchweb/data/table (Id)
import cinchweb/data/testing (explore-data, on-both)
import cinchweb/testing (suite)
import cinchweb/testing/explore (Exploration, usual)
import cinchweb/testing/story (
  beside, click, enter, fill, meanwhile, person, reads, sees, story, up-to-date, visit, within
)

import poll (change)
import schema (fetch, migrations)
import site (answer)

main: [IO, MVar, STM] Int
main = do
  stories <- on-both migrations (\db -> do
    lunch <- story "everybody can vote and add something" (answer db)
      [person "Vera" [visit "/"]
      , person "Edda" [visit "/", click "Salad", fill "Something else" "Pizza", fill "A note" "with olives", enter]
      , person "Vera" [reads "output" ["0", "1", "0", "0"], reads "small" ["", "", "", "with olives"]]
      , person "Vera" [fill "Something else" "Pizza", enter, sees "This is there already."]
      ]
    soup <- story "only one of two people fetches the soup" (answer db)
      [person "Vera" [visit "/"]
      , meanwhile "Edda fetches it" (\_ -> do
          done <- change db fetch (Id 1)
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
cinchweb postgres run cinchweb test
```

```text
ok      SQLite: everybody can vote and add something
ok      SQLite: only one of two people fetches the soup
ok      PostgreSQL: everybody can vote and add something
ok      PostgreSQL: only one of two people fetches the soup
ok      every list is up to date (all … states up to 3 steps)
5 passed
```
