# Resources

A resource says what a table's columns are called, who may see its rows, and
what people can do with them. Maratus makes the pages from that: a list with a
search, a page for each row, and forms. An application can use resources for
some of its tables and write the pages for others itself.

This guide makes a catalogue of books. It starts from the template with a
database, without its poll. See [Databases](databases.md) for migrations and
statements.

```sh
maratus new shelf --data
cd shelf
rm migrations/*/0001-choices.sql statements.sql src/poll.cinch tests/poll.cinch
```

## A table

```sql title="migrations/sqlite/0001-books.sql"
CREATE TABLE book (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    year INTEGER CONSTRAINT book_year_check CHECK (year BETWEEN 1400 AND 2200),
    state TEXT NOT NULL CONSTRAINT book_state_check CHECK (state IN ('wanted', 'here', 'lent')),
    notes TEXT NOT NULL DEFAULT '',
    CONSTRAINT book_title_author_key UNIQUE (title, author)
) STRICT;
```

```sql title="migrations/postgres/0001-books.sql"
CREATE TABLE book (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    title text NOT NULL,
    author text NOT NULL,
    year bigint CONSTRAINT book_year_check CHECK (year BETWEEN 1400 AND 2200),
    state text NOT NULL CONSTRAINT book_state_check CHECK (state IN ('wanted', 'here', 'lent')),
    notes text NOT NULL DEFAULT '',
    CONSTRAINT book_title_author_key UNIQUE (title, author)
);
```

```sh
maratus schema
```

A resource needs an `id`, a `version` and a text that serves as the title of a
row. The version goes up with each change, and a change names the version that
somebody saw. That's how two people who edit the same row find out about each
other. `AUTOINCREMENT` keeps SQLite from giving the id of a deleted row to a new
one.

## The declaration

```cinch title="src/books.cinch"
-- The books: what the pages call their columns, and what people can do with them.
import maratus/data/table (Everything, Only, give, is)
import maratus/resource (
  Action, Markdown, Resource, Subject, adding, changing, input, needed, removing, resource, shaped,
  subject, up-to
)

import schema (Book, book, book-state, book-table)

export books

-- | Everybody may see every book.
known: Subject Unit Book
known = Subject { ..subject "books" "book" book-table book.title, seen = \_ -> Everything }

books: Resource Unit Book
books =
  let typed = [book.title.column, book.author.column, book.year.column, book.state.column, book.notes.column]
  in Resource
    { ..resource known "Books" book.id book.version
    , inputs =
        [input "Title" book.title |> needed |> up-to 200
        , input "Author" book.author |> needed |> up-to 200
        , input "Year" book.year
        , input "State" book.state
        , input "Notes" book.notes |> shaped Markdown
        ]
    , listed = [book.author.column, book.year.column, book.state.column]
    , searched = [book.title.column, book.author.column]
    , sorted = [book.title.column, book.author.column, book.year.column]
    , narrowed = [book.state.column]
    , tallied = Some book.state.column
    , explained =
        [("book_title_author_key", "This book is there already.")
        , ("book_year_check", "Choose a year from 1400 to 2200.")
        ]
    , actions =
        [Action { ..adding "new" "Add" "Added.", accepts = typed, allows = \_ -> Everything }
        , Action { ..changing "edit" "Edit" "Saved.", accepts = typed, allows = \_ -> Everything }
        , Action
            { ..changing "lend" "Lend" "It's lent now."
            , sets = \_ _ -> [give book.state book-state.lent]
            , allows = \_ -> Only (is book.state book-state.here)
            }
        , Action
            { ..changing "take-back" "Take back" "It's here again."
            , sets = \_ _ -> [give book.state book-state.here]
            , allows = \_ -> Only (is book.state book-state.lent)
            }
        , Action { ..removing "delete" "Delete" "Deleted.", asks = "This can't be undone.", allows = \_ -> Everything }
        ]
    }
```

- `inputs` has the name of each column that people see. The kind of field comes
  from the column: a `CHECK` with texts becomes a list to choose from, a date a
  calendar, and a yes or no a box to tick. `needed`, `up-to`, `email` and `that`
  check what people type, `with-help` adds a line below the name, and `shaped`
  makes a field for Markdown, several lines or a picture. `labelled` gives the
  options of a list other names, and `starting` fills in the field of a new row.
  Without `up-to`, a text can have 1,000 characters, or 100,000 in a field for
  Markdown or several lines
- `listed` has the columns of the list, after the title. People can search, sort
  and narrow the list by those in the next three, and `tallied` counts the rows
  of each option above it
- `explained` says what to tell somebody when a constraint of the table stops
  them
- `actions` are what people can do. An action adds, changes or removes rows.
  `accepts` has the columns that a form asks for, and `sets` those that the
  action fills in by itself. `allows` says with which rows somebody may do it.
  `stamps`, which these books don't have, is what every action sets that adds or
  changes a row, such as the time

`Lend` accepts nothing, so it's a button and needs no form. It's only there for
books that are here. Without a `seen` or an `allows`, nobody can see or do
anything.

## The pages

```cinch title="src/site.cinch"
-- What's at which address, and what's around every page.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)
import web/html as Html
import web/types (SafeHtml)
import syntax web/html as html

import maratus/data (Db)
import maratus/live (NotFound)
import maratus/resource/pages (pages)
import maratus/resource/record (nothing-more)
import maratus/resource/visit (anybody)
import maratus/serve (Answer, Reply, redirect, refusal-in)
import maratus/serve/folder (from-folder)
import maratus/words (split)

import books (books)

export answer

answer: forall (r: Region). Db r -> WireRequest -> [IO, STM] Answer
answer db request = case split "/" (http/req-path request) of
  ["", ""] -> Reply (redirect "/books")
  "" : "books" : rest -> do
    found <- pages db anybody books nothing-more layout request rest
    maybe (Reply (refusal-in layout NotFound)) identity found
  _ -> from-folder "public" request

layout: (title: String) -> SafeHtml -> SafeHtml
layout title content = Html/render-html-document (html!{
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      <link rel="stylesheet" href="/_maratus/theme.css">
      <link rel="stylesheet" href="/_maratus/resources.css">
      <script defer src="/_maratus/resources.js"></script>
      <script defer src="/_maratus/live.js"></script>
    </head>
    <body><main>{content}</main></body>
  </html>
})
```

The links on these pages start with the first parameter of `subject`, so
`answer` has to use the same word, `books`. `resources.js` has to come before
`live.js`, which looks for the functions in it when it starts.

```sh
maratus dev
```

| Address | Page |
| --- | --- |
| `/books` | the list, 25 books at a time. `/books?state=lent&sort=-year&q=eliot` narrows and sorts it |
| `/books/new` | the form for a new book |
| `/books/12` | a book, with buttons for what can be done with it |
| `/books/12/edit` | the form to change it |

All of them are live. When somebody lends a book, every open page that shows it
changes, and so does the count above the list. New rows don't push others away
while somebody reads: the list says that it has changed, and has a link that
shows it as it is now.

If two people edit the same book, each sees what the other has saved in the
fields that they haven't changed themselves. If both have changed the same
field, they choose which text to keep.

In the list, people can tick several books and lend or delete them at once.
Books that can't be lent are left out, and the page says how many that were. If
one of the others fails, the action changes none of them.

The pages also work without scripts, as ordinary links and forms. The texts on
them that don't come from the declaration, such as "Search", are in English.

## Who may do what

The first parameter of a resource's functions is whoever asks. Here it's `Unit`,
because nobody signs in. In the example
[admin](../examples/admin/README.md) it's an account:

```cinch
data Actor = { id: Id Account, name: String, role: Role }
```

`seen` and `allows` give the rows for an actor, as `Everything`, `Nothing`, or
`Only` those that meet a condition:

```cinch
seen about actor = case actor.role of
  Admin -> Everything
  Editor -> Only (either-of (is about.state about.published) (is about.owner actor.id))
  Viewer -> Only (is about.state about.published)
```

The condition becomes a part of the SQL for every list, count, choice and single
row. An action checks it again in its transaction, for a form, an event of an
open page and a call from the program alike. A form with a column that the
action doesn't accept is an error.

A `Visit` says how the pages find out who somebody is. They ask again at each
event, because a session can end and a role can change while a page is open:

```cinch
visit = Visit { who = \_ -> session/who db token, sign-in, follows = \one -> [account-topic one], uploads }
```

`follows` has the topics of messages that are about the reader. When the program
changes somebody's role, it sends one, and their open pages ask again.

Maratus has no accounts or passwords. The admin's
[session.cinch](../examples/admin/src/admin/session.cinch) keeps sessions in
the database, and its page for signing in only has a button for each invented
person.

## Rows that belong together

`refers` is an input for a column with the id of another row, and `may-refer`
one for a column that can be `NULL`. They take the `Subject` of the other table,
because that has the title of a row and says who may see it:

```cinch
      , may-refer "Event" talk.event-id subjects/events
```

`linked` is for a table between two others, such as the authors of publications.
The last column gives them an order:

```cinch
  , links =
      [linked "authors" "Authors" authorship-table authorship.publication-id authorship.person-id (Some authorship.position) subjects/people
```

An action that has `"authors"` in its `links` lets people choose them. When they
change the authors, the action writes all rows for them in the table in between
again, so any other column there gets its default.

With `listed-links = ["authors"]` the list shows them, and with
`narrowed-links = ["authors"]` it can be narrowed to those of one person, as in
`/publications?authors=12`. On the page of a person, a link with
`found-by "authors"` leads to that list if there are more publications than the
page shows:

```cinch
      [linked "publications" "Publications" authorship-table authorship.person-id authorship.publication-id None subjects/publications |> found-by "authors"
```

What deleting a row does with others that refer to it is up to the table. With
`ON DELETE CASCADE` they go as well. Without it, the row stays, and the page
says that others still refer to it.

Nobody sees the title of a row that they may not see, neither in a list nor
among the choices. If an author is hidden from somebody, the form of the
publication doesn't mention them, and saving it keeps the link.

Two resources can refer to each other in circles, and two Cinch modules can't,
so the admin keeps its [subjects](../examples/admin/src/admin/subjects.cinch)
in a file of their own.

## Pictures

A column can have the name of a picture's file. The action that changes it
accepts no other column, because the browser sends the file with a form of its
own:

```cinch
      , input "Portrait" person.portrait |> shaped Picture
```

```cinch
      [Action { ..changing "portrait" "Portrait" "Saved.", accepts = [person.portrait.column] }]
```

The form takes a PNG or a JPEG with up to 2 MB and 4,000 pixels on each side, and
the program keeps it in the folder `uploads` of the `Visit`. What a camera has
written into the file stays in it, such as where the picture was taken. When
somebody replaces a picture, the old file stays in the folder.

## Rules between columns

A `CHECK` or `UNIQUE` in the table holds for every program that uses the
database. `checks` has the rules that also depend on what a row is linked with.
Each gets the row as the action would leave it, with the ids of its links:

```cinch
needs-author: Outcome Publication -> Option (String, String)
needs-author after =
  if holds publication.state publication-state.published after.row && is-empty (maybe [] identity (lookup "authors" after.links))
    then Some ("authors", "A published publication needs an author.")
    else None
```

## Pages of your own

`answer` decides what an address gets, so an address of your own before
`"books"` replaces a page. The last parameter of `pages` before the layout,
which is `nothing-more` above, adds something to the page of a row:

```cinch
programme-link: More Actor Event
programme-link _ event = live!{<p><a class="button" href={address-of event}>Programme</a></p>}
```

The admin's
[programme of an event](../examples/admin/src/admin/programme.cinch) is a page
written by hand. It reads the talks with a statement of its own, and publishes
several of them with the action that the other pages have. Its state and
functions are an `Inner`, which is like the `View` of a live page and also gets
whoever is signed in.

## From a program

`act` in [maratus/resource/store](../src/maratus/resource/store.cinch) does an
action without any page, with the same checks. This is how the admin publishes
its invented entries:

```cinch
    outcome <- act db about publish actor (map (\id -> Chosen { id = Id id, version = 1 }) ids) (plain [])
```

The last parameter has the values for the columns that the action accepts, and
`asked` makes it from values with types, as in
`asked [give book.title "Middlemarch", give book.author "George Eliot"]`. If it
worked, the outcome has messages for open pages. Send them with `Telling`, or
with `tell` from a live page.

## Testing

`gaps` finds mistakes that the compiler can't, such as an action that adds a row
without a column that it needs. Stories use the pages like people do:

```cinch title="tests/books.cinch"
-- Run this with `maratus postgres run maratus test`.
import effect/stm (STM)
import effect/test (assert)

import maratus/data/testing (on-both)
import maratus/resource (gaps)
import maratus/testing (suite)
import maratus/testing/story (
  Step, choose, click, fill, person, sees, sees-no, story, visit, within
)

import books (books)
import schema (migrations)
import site (answer)

main: [IO, MVar, STM] Int
main = do
  stories <- on-both migrations (\db -> do
    twice <- story "a book is only there once" (answer db)
      [person "Vera" [visit "/"]
      , person "Edda" (added "Middlemarch")
      , person "Edda" (added "Middlemarch")
      , person "Edda" [sees "This book is there already."]
      , person "Vera" [click "Show it as it is now", within "table" [sees "Middlemarch"]]
      ]
    lent <- story "only a book that's here can be lent" (answer db)
      [person "Vera" [visit "/books/1"]
      , person "Edda" [visit "/books/1", click "Lend", sees "It's lent now."]
      , person "Vera" [within ".buttons" [sees "Take back", sees-no "Lend"]]
      ]
    [twice, lent])
  suite (("the declaration has no gaps", map (\one -> assert one False) (gaps () books)) : stories)

added: (title: String) -> List Step
added title = [visit "/books/new", fill "Title" title, fill "Author" "George Eliot", choose "State" "Here", click "Add"]
```

```sh
maratus postgres run maratus test
```

```text
ok      the declaration has no gaps
ok      SQLite: a book is only there once
ok      SQLite: only a book that's here can be lent
ok      PostgreSQL: a book is only there once
ok      PostgreSQL: only a book that's here can be lent
5 passed
```
