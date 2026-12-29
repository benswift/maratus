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
import maratus/data/table (Everything, Only, is)
import maratus/resource (
  Markdown, Resource, add, changing, delete, edit, explained, input, listed, needed, resource,
  searched, setting, shaped, subject, tallied, up-to
)

import schema (Book, book, book-state, book-table)

export books

-- | Everybody may see every book.
books: Resource Unit Book
books = resource (subject "books" "book" book-table book.title (\_ -> Everything))
  [input "Title" book.title |> needed |> up-to 200 |> explained "book_title_author_key" "This book is there already."
  , input "Author" book.author |> needed |> up-to 200 |> listed |> searched
  , input "Year" book.year |> listed |> explained "book_year_check" "Choose a year from 1400 to 2200."
  , input "State" book.state |> listed |> tallied
  , input "Notes" book.notes |> shaped Markdown
  ]
  [add (\_ -> Everything)
  , edit (\_ -> Everything)
  , changing "lend" "Lend" "It's lent now." (\_ -> Only (is book.state book-state.here)) |> setting book.state book-state.lent
  , changing "take-back" "Take back" "It's here again." (\_ -> Only (is book.state book-state.lent)) |> setting book.state book-state.here
  , delete (\_ -> Everything)
  ]
```

`subject` has the table and the column that serves as a title. Its last
parameter says who may see which rows.

The first list has an input for each column that people see, in the order of the
pages. The kind of field comes from the column: a `CHECK` with texts becomes a
list to choose from, a date a calendar, and a yes or no a box to tick. Words
after `|>` say more about it:

| Words | Effect |
| --- | --- |
| `needed`, `up-to`, `email`, `that` | check what people type. Without `up-to`, a text can have 1,000 characters, or 100,000 in a field for Markdown or several lines |
| `explained` | says what to tell somebody when a constraint of the table stops them, or a [trigger](databases.md#when-something-fails) |
| `shaped` | makes a field for Markdown, several lines or a picture |
| `labelled`, `with-help`, `starting` | give the options other names, add a line below the label, and fill in the field of a new row |
| `listed` | shows it in the list, after the title. People can sort by it |
| `searched` | lets a search look there too, besides the title |
| `filtered`, `tallied` | let people narrow the list to one value. `tallied` also counts the rows of each option above the list |
| `rising`, `falling` | start the list in this order. Otherwise it starts in the order of the title |
| `only-in ["lend"]`, `only-shown` | change which forms ask for it. Usually `add` and `edit` do |

`stamped "Changed" book.changed-at` would be an input for a time, which each
action sets that adds or changes a row. Forms can't ask for a time yet, only for
a date.

The second list has what people can do. `add`, `edit` and `delete` have the usual
names and messages, and take a function that says who may do it with which rows.
`adding`, `changing` and `removing` are for others. `setting` is what an action
fills in by itself, and `asking` a question that comes first.

No input is in a form for `Lend`, so it's a button. It's only there for books
that are here.

An action can also record the time or who does it. In the example
[admin](../examples/admin/README.md), whoever adds something owns it:

```cinch
Action { ..add (changed-by about), sets = \_ actor -> [give about.owner actor.id] }
```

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
import maratus/resource/pages (anybody, head, pages)
import maratus/serve (Answer, Reply, redirect)
import maratus/serve/folder (from-folder)
import maratus/words (split)

import books (books)

export answer

answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = case split "/" (http/req-path request) of
  ["", ""] -> Reply (redirect "/books")
  "" : "books" : _ -> pages db anybody books layout request
  _ -> from-folder "public" request

layout: (title: String) -> SafeHtml -> SafeHtml
layout title content = Html/render-html-document (html!{
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      {head}
    </head>
    <body><main>{content}</main></body>
  </html>
})
```

The links on these pages start with the first parameter of `subject`, so
`answer` has to use the same word, `books`. `head` has the framework's style
sheets and scripts.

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
field, they choose which text to keep. That also works without scripts, and
after a lost connection.

In the list, people can tick several books and lend or delete them at once.
Books that can't be lent are left out, and the page says how many that were. If
one of the others fails, the action changes none of them.

The pages also work without scripts, as ordinary links and forms. The texts on
them that don't come from the declaration, such as "Search", are in English.

## Mistakes

There are mistakes in a declaration that the compiler can't find, such as a new
row without a column that it needs. `gaps` lists them, and `report` passes them
on to `maratus check` and `maratus dev`:

```diff title="src/main.cinch"
 import maratus/data/sqlite (with-database)
-import maratus/program (asked, finished, start)
+import maratus/program (asked, finished, report, start)
+import maratus/resource/pages (gaps)
 import maratus/serve (app)
 import maratus/terminal (option)
 
+import books (books)
 import schema (migrations)
 import site (answer)
 
 main: [IO, STM] Int
 main = do
+  report (gaps () books)
   words <- asked [("database", "FILE")]
```

```sh fails
perl -pi -e 's/ \|> explained "book_title/ |> explained "books_title/' src/books.cinch
maratus check
```

```text
books: title explains books_title_author_key, which isn't there. The table has book_pkey, …
```

```sh
perl -pi -e 's/ \|> explained "books_title/ |> explained "book_title/' src/books.cinch
maratus check
```

`maratus dev` shows the same words in the browser, over the pages of the last
version that had no mistakes. With several resources, `report` takes the lists
together, as in `append (gaps () books) (gaps () shelves)`. Without `report`, a
page with a mistake in its declaration only shows an error, and the log says why.

## Who may do what

The first parameter of a resource's functions is whoever asks. Here it's `Unit`,
because nobody signs in. In the admin it's an account:

```cinch
data Actor = { id: Id Account, name: String, role: Role }
```

The functions of a subject and of an action give the rows for an actor, as
`Everything`, `Nothing`, or `Only` those that meet a condition:

```cinch
seen about actor = case actor.role of
  Admin -> Everything
  Editor -> Only (either-of (is about.state about.published) (is about.owner actor.id))
  Viewer -> Only (is about.state about.published)
```

The condition becomes a part of the SQL for every list, count, choice and single
row. An action checks it again in its transaction, for a form, an event of an
open page and a call from the program alike. A form with a value that the action
doesn't ask for is an error.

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
  , may-refer "Event" talk.event-id subjects/events |> listed |> filtered
```

`linked` is for a table between two others, such as the authors of publications.
It takes the column of that table for this row, and then the one for the other:

```cinch
      , linked "authors" "Authors" authorship.publication-id authorship.person-id subjects/people |> in-order authorship.position |> listed |> filtered
```

`in-order` names the column that keeps their order. When people change the
authors, the action writes all rows for them in the table in between again, so
any other column there gets its default. With `filtered`, the list can be
narrowed to those of one person, as in `/publications?authors=12`.

People choose the authors in the form of a publication. The page of a person
only shows their publications, which `found-by` says. If there are more than the
page has room for, it links to the list of all:

```cinch
  , linked "publications" "Publications" authorship.person-id authorship.publication-id subjects/publications |> found-by "authors"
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

A column can have the name of a picture's file. The action that changes it asks
for nothing else, because the browser sends the file with a form of its own:

```cinch
  , input "Portrait" person.portrait |> shaped Picture |> only-in ["portrait"]
```

```cinch
  [changing "portrait" "Portrait" "Saved." (rights/changed-by subjects/person-owned)]
```

The form takes a PNG or a JPEG with up to 2 MB and 4,000 pixels on each side, and
the program keeps it in the folder `uploads` of the `Visit`. What a camera has
written into the file stays in it, such as where the picture was taken. When
somebody replaces a picture, the old file stays in the folder.

## Rules between columns

A `CHECK` or `UNIQUE` in the table holds for every program that uses the
database. `checks`, a field of the resource, has the rules that also depend on
what a row is linked with. Each gets the row as the action would leave it, with
the ids of its links:

```cinch
needs-author: Outcome Publication -> Option (String, String)
needs-author after =
  if holds publication.state publication-state.published after.row && is-empty (maybe [] identity (lookup "authors" after.links))
    then Some ("authors", "A published publication needs an author.")
    else None
```

## Pages of your own

`answer` decides what an address gets, so an address of your own before
`"books"` replaces a page. A resource's field `more` adds something to the page
of a row:

```cinch
  , use (Resource { ..resources/events, more = programme-link })
```

```cinch
programme-link: Actor -> Seen Event -> Live/LiveNode
programme-link _ event = live!{<p><a class="button" href={address-of event}>Programme</a></p>}
```

The admin's
[programme of an event](../examples/admin/src/admin/programme.cinch) is a page
written by hand. It reads the talks with a statement of its own, and publishes
several of them with the action that the other pages have. `programme-page` gives
a `View` for an actor, and `visited visit` makes a page of that for whoever is
signed in:

```cinch
      let page = visited visit (programme-page db id)
```

The topic of a resource is its name. A page of yours with
`topics = \_ -> ["books"]` hears of each change to a book, whoever makes it and
on whichever page. `topic-of "books" id` is the topic of a single one, which its
own page follows.

`visited` is from [maratus/resource/pages](../src/maratus/resource/pages.cinch),
which also has parts for such a page: `notice-part` shows what somebody has just
done, `trouble-text` says why that didn't work, `shown-references` is a list of
links to rows, and `row-address` gives the address of one.

## From a program

`act` in [maratus/resource/store](../src/maratus/resource/store.cinch) does an
action without any page, with the same checks. This is how the admin publishes
its invented entries:

```cinch
  outcome <- act db about "publish" actor (map (\id -> Chosen { id = Id id, version = 1 }) ids) []
```

The last parameter has a text for each input that the action asks for, by the
name of its column or link, as in
`[("title", "Middlemarch"), ("author", "George Eliot")]`. `asked` makes it from
values with types, as in `asked [give book.title "Middlemarch"]`, and `ids-text`
the text for a link. If it worked, the outcome has messages for open pages. Send
them with `Telling`, or from a live page as the `messages` of its `Step`.

## Testing

Stories use the pages like people do:

```cinch title="tests/books.cinch"
import effect/stm (STM)

import maratus/testing (suite)
import maratus/testing/sqlite (on-sqlite)
import maratus/testing/story (
  Step, choose, click, fill, person, sees, sees-no, story, visit, within
)

import schema (migrations)
import site (answer)

main: [IO, STM] Int
main = do
  stories <- on-sqlite migrations (\db -> do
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
  suite stories

added: (title: String) -> List Step
added title = [visit "/books/new", fill "Title" title, fill "Author" "George Eliot", choose "State" "Here", click "Add"]
```

```sh
maratus test
```

```text
ok      a book is only there once
ok      only a book that's here can be lent
2 passed
```
