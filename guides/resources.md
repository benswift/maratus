# Resources

A resource is a declaration of how a table is used: the labels of the columns,
who can see the rows, and which actions there are. Live pages are generated from
it, with a searchable list, a page for each row, and forms. You can use
resources for some tables of an application, and write your own pages for
others.

The example in this guide is a catalogue of books. You should know about
[migrations and statements](databases.md) first. The starting point is the
database template without the poll:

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

An `id`, a `version` and a string column for the title of a row are required for
a resource. The version is incremented in every action that changes a row, and
compared with the version that the person has seen, so that concurrent edits of
the same row are detected. Increment it in your own statements as well. With
`AUTOINCREMENT`, the ID of a deleted row is never used again in SQLite.

## The declaration

```cinch title="src/books.cinch"
-- The resource for books: the labels and rules of its columns, and its actions.
import maratus/data/table (Everything, Only, is)
import maratus/resource (
  Markdown, Resource, add, changing, delete, edit, explained, input, listed, needed, resource,
  searched, setting, shaped, subject, tallied, up-to
)

import schema (Book, book, book-state, book-table)

export books

-- | Everybody can see and change every book.
books: Resource Unit Book
books = resource (subject "books" "book" book-table book.title (\_ -> Everything))
  [input "Title" book.title |> needed |> up-to 200 |> explained "book_title_author_key" "This book is already on the list."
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

The arguments of `subject` are the name of the resource in addresses, the
singular of that name, the table, the column with the title, and a function that
returns the rows that somebody can see.

The first list contains an input for each visible column, in the order in which
they're displayed. The form field depends on the type of the column: a select
field for a `CHECK` with a list of strings, a date picker for a date or a time,
and a checkbox for a boolean. Inputs are configured with functions after the
pipe operator `|>`:

| Function | Meaning |
| --- | --- |
| `needed`, `up-to`, `email`, `that` | the input is validated. A string can have up to 1,000 characters, or 100,000 in a Markdown or multi-line field. To set a lower limit, use `up-to` |
| `explained` | a message for a violated constraint of the table, or for a [trigger](databases.md#database-failures) |
| `shaped` | a field for Markdown, for several lines or for a picture |
| `labelled`, `with-help`, `starting` | the labels of the options, a help text below the label, and the initial value in the form for a new row |
| `listed` | the column is also in the list, after the title, and people can sort the list by it |
| `searched` | the column is included in the search, as well as the title |
| `filtered`, `tallied` | people can filter the list by a value of the column. With `tallied`, the number of rows for each value is also displayed above the list |
| `rising`, `falling` | the list is sorted by this column by default. Without them, it's sorted by title |
| `only-in ["lend"]`, `only-shown` | with `only-in`, the input is only in the forms of these actions, and with `only-shown` in none. By default, it's in those of `edit` and `new`, the action that is created with `add` |

`stamped "Changed" book.changed-at` would be a timestamp that is updated
whenever a row is added or changed by an action, and isn't in any form. Other
timestamps can be entered in the forms. They're all displayed in the [time zone
of the browser](live-application.md#times).

The second list contains the actions. For `add`, `edit` and `delete`, there are
default names and messages. The argument of each of them is a function that
returns the rows on which somebody can perform the action. Use `adding`,
`changing` and `removing` for other actions. With `setting`, a column is set to
a fixed value, and with `asking`, people are asked for confirmation.

There is no input in the form of `lend`, so this action is a button. It's only
displayed for books with the state `here`.

The time or the person can also be recorded by an action. In the [admin
example](../examples/admin/README.md), whoever adds a row becomes the owner:

```cinch
Action { ..add (changed-by about), sets = \_ actor -> [give about.owner actor.id] }
```

## The generated pages

```cinch title="src/site.cinch"
-- The routes, and the layout around every page.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)

import maratus/data (Db)
import maratus/html
import syntax maratus/html as html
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

layout: (title: String) -> Html -> Html
layout title content = html!{
  <!doctype html>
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
}
```

The links on these pages start with the first argument of `subject`, so match
the same name, `books`, in `answer`. `head` contains the style sheets and
scripts of the framework.

```sh
maratus dev
```

| Address | Page |
| --- | --- |
| `/books` | the list, with 25 books per page. For a filtered, sorted and searched list, the address is `/books?state=lent&sort=-year&q=eliot` |
| `/books/new` | the form for a new book |
| `/books/12` | a book, with buttons for the actions |
| `/books/12/edit` | the form for changing it |

All of them are live pages. When somebody lends a book, every open page with
this book is updated, including the count above the list. New rows aren't added
to the list while somebody is reading it. Instead, there is a message that the
list has changed, with a link to the current version.

If two people edit the same book, each of them sees the changes that the other
has saved, in the fields that they haven't edited themselves. If both have
edited the same field, they choose which version to keep. This is also possible
without JavaScript and after a lost connection.

In the list, people can select several books and lend or delete them together.
Books that can't be lent are skipped, and the number of skipped books is
displayed. If the action fails for one of the others, none of them is changed.

Without JavaScript, the pages consist of ordinary links and forms. Strings that
aren't part of the declaration, such as "Search", are in English.

## Errors in a declaration

Some errors in a declaration aren't compile errors, such as an `add` action
without a required column. `gaps` returns a list of these errors. Pass it to
`report` to include them in the output of `maratus check` and `maratus dev`:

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
books: title has a message for the constraint books_title_author_key, which doesn't exist. The constraints of the table are book_pkey, …
```

```sh
perl -pi -e 's/ \|> explained "books_title/ |> explained "book_title/' src/books.cinch
maratus check
```

In `maratus dev`, the errors are also displayed in the browser, on top of the
pages of the last version without errors. If there are several resources, pass
the errors of all of them to `report`, as in
`append (gaps () books) (gaps () shelves)`. Without `report`, there is only an
error message on the pages of such a resource, and the reason is in the log.

## Permissions

The current user is called the actor, and is an argument of the functions in a
resource. The type of the actor is `Unit` in this example, because nobody signs
in. In the admin it's an account:

```cinch
data Actor = { id: Id Account, name: String, role: Role }
```

The functions for a subject and for an action return the rows that an actor can
see or change. The result is `Everything`, `Nothing`, or `Only` with a
condition:

```cinch
seen about actor = case actor.role of
  Admin -> Everything
  Editor -> Only (either-of (is about.state about.published) (is about.owner actor.id))
  Viewer -> Only (is about.state about.published)
```

This condition is part of the SQL for every list, count, select field and single
row. It's checked again in the transaction of every action, whether the action
is started from a form, by an event of an open page or by the program itself. A
form is rejected if it contains a value for which there is no input in the
action.

A `Visit` contains the function for looking up the actor. It's called again for
each event, because a session can end and a role can change while a page is
open. With [accounts](accounts.md), the `Visit` is an argument of the function
that you pass to `signed-in`:

```cinch
    _ -> signed-in members db layout request (\visit actor -> page-for db (Visit { ..visit, uploads }) actor request path)
```

`follows` in a `Visit` is a function that returns the topics of messages about
the actor. When the role of a person is changed, such a message is sent, and the
role is looked up again for all open pages of this person.

## Relationships

Use `refers` for the input of a foreign key, and `may-refer` for that of a
nullable foreign key. The last argument of both is the `Subject` of the other
table, in which the title of the rows is defined, and who can see them:

```cinch
  , may-refer "Event" talk.event-id subjects/events |> listed |> filtered
```

Use `linked` for a many-to-many relationship through a join table, such as the
authors of a publication. Two of the arguments are columns of the join table,
first the reference to this row and then the reference to the other row:

```cinch
      , linked "authors" "Authors" authorship.publication-id authorship.person-id subjects/people |> in-order authorship.position |> listed |> filtered
```

The argument of `in-order` is the column for the position of each entry. When
people change the authors, all entries of this row in the join table are
replaced, so any other column there is reset to the default value. With
`filtered`, the list can be filtered by a person, as in
`/publications?authors=12`.

People choose the authors in the form of a publication. On the page of a person,
the publications are displayed, but can't be changed. The argument of `found-by`
is the name of the input on the other side of the relationship. This input has
to be `filtered`, because there is a link to the filtered list if a person has
more publications than are displayed:

```cinch
  , linked "publications" "Publications" authorship.person-id authorship.publication-id subjects/publications |> found-by "authors"
```

References are displayed as links to the pages of the other rows. If there are
no such pages in the application, use `without-pages` for the subject, and only
the titles are displayed:

```cinch skip
accounts = without-pages (subject "accounts" "account" account-table account.name (\_ -> Everything))
```

What happens to other rows when a row is deleted depends on the foreign key.
With `ON DELETE CASCADE` they're deleted as well. Without an `ON DELETE` clause,
the row isn't deleted, and there is a message that other rows still refer to it.

The titles of rows that somebody can't see are hidden from them in lists and in
select fields. A hidden author isn't mentioned in the form of a publication, and
is still an author after the form is saved.

Resources can refer to each other in a cycle, but imports of Cinch modules can't
be cyclic. In the admin, the
[subjects](../examples/admin/src/admin/subjects.cinch) are therefore defined in
a separate module.

## Pictures

The file name of an uploaded picture can be stored in a string column. There
can't be any other input in the action for this column, because the file is
uploaded with a separate form:

```cinch
  , input "Portrait" person.portrait |> shaped Picture |> only-in ["portrait"]
```

```cinch
  [changing "portrait" "Portrait" "Saved." (rights/changed-by subjects/person-owned)]
```

PNG and JPEG files of up to 2 MB and up to 4,000 pixels on each side are
accepted. The folder for these files is the value of the field `uploads` of the
`Visit`. The metadata of a photo, such as the location where it was taken, isn't
removed. When somebody replaces a picture, the old file stays in the folder.

## Rules across columns

A `CHECK` or `UNIQUE` constraint applies to every program that is connected to
the database. Rules that also depend on linked rows are in the field `checks` of
a resource. The argument of each rule is the row as it would be saved, with the
IDs of the linked rows:

```cinch
needs-author: Outcome Publication -> Option (String, String)
needs-author after =
  if holds publication.state publication-state.published after.row && is-empty (maybe [] identity (lookup "authors" after.links))
    then Some ("authors", "A published publication has to have at least one author.")
    else None
```

## Custom pages

To replace a generated page, add your own route before `"books"` in `answer`. To
add content to the page of a row, use the field `more` of the resource:

```cinch
  , use (Resource { ..resources/events, more = programme-link })
```

```cinch
programme-link: Actor -> Seen Event -> Html
programme-link _ event = html!{<p><a class="button" href={address-of event}>Programme</a></p>}
```

The [programme of an event](../examples/admin/src/admin/programme.cinch) in the
admin is a handwritten page. The talks are read with a separate statement, and
several of them can be published with the same action as on the generated pages.
`programme-page` returns a `View` for an actor. To convert it to a page for the
current user, use `visited visit`:

```cinch
      let page = visited visit (programme-page db id)
```

The name of a resource is also the topic of the messages about it. With
`topics = \_ -> ["books"]`, a message is sent to a page of yours after every
action that changes a book, whoever performs it and on whichever page. No
messages are sent for your own statements. The topic for a single book, as on
the page of that book, is `topic-of "books" id`.

`visited` and the other functions for custom pages are in
[maratus/resource/pages](../src/maratus/resource/pages.cinch): `notice-part` for
the result of an action, `trouble-text` for the reason why an action failed,
`shown-references` for a list of links to rows, and `row-address` for the
address of a row.

## Performing actions from code

Use `act` from [maratus/resource/store](../src/maratus/resource/store.cinch) to
perform an action without a page, with the same checks. In the admin, the sample
data is published in this way:

```cinch
  outcome <- act db about "publish" actor (map (\id -> Chosen { id = Id id, version = 1 }) ids) []
```

The last argument contains a string for each input of the action, with the name
of the column or link, as in
`[("title", "Middlemarch"), ("author", "George Eliot")]`. To create this list
from typed values, use `asked`, as in `asked [give book.title "Middlemarch"]`.
`ids-text` returns the string for a link. The result of a successful action
contains messages for open pages. Send them with `Telling`, or from a live page
in the field `messages` of a `Step`.

## Testing

With [stories](testing.md#stories), you can test the generated pages in the same
way as people use them:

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
      , person "Edda" [sees "This book is already on the list."]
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
