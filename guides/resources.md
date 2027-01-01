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

An `id`, a `version` and a string column for the title of a row are required for
a resource. The version is incremented in every action that changes a row, and
compared with the version that the person has seen, so that concurrent edits of
the same row are detected. Increment it in your own statements as well. With
`AUTOINCREMENT`, the ID of a deleted row is never used again in SQLite.

## The first version

```sh
maratus resource book books
```

This is for the table `book`, and `books` is the name in addresses. The first
version of the resource is written to `src/books.cinch`, with an input for each
column. It isn't overwritten later, so you can edit it as you like:

```cinch
books: Resource actor Book
books = Resource
  { ..resource "books" book-table book.title
  , seen = everybody
  , inputs =
      [input "Title" book.title |> needed
      , input "Author" book.author |> needed |> listed
      , input "Year" book.year |> listed
      , input "State" book.state |> listed |> tallied
      , input "Notes" book.notes |> shaped Markdown
      ]
  , actions = [add everybody, edit everybody, delete everybody]
  }
```

Everybody can see and change all rows in this version. Restrict this with
[permissions](#permissions) before the application is online.

The arguments of `resource` are the name, the table, and the column with the
title of a row. There is a default for every other field:

| Field | Meaning | Default |
| --- | --- | --- |
| `one`, `many` | the names for a single row and for all of them | the name of the table, and the name in addresses with a capital letter: `book` and `Books` |
| `seen` | the rows that somebody can see | none |
| `inputs` | the visible columns and links, in the order in which they're displayed | none |
| `actions` | what people can do with the rows | none |
| `checks` | [rules across columns](#rules-across-columns) | none |
| `more` | [additional content](#custom-pages) for the page of a row | none |
| `has-pages` | whether there are generated pages for the rows | `True` |

## The generated pages

```cinch title="src/site.cinch"
-- The routes, and the layout around every page.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)

import maratus/data (Db)
import maratus/html
import syntax maratus/html as html
import maratus/resource (Section, section)
import maratus/resource/pages (anybody, head, menu, pages)
import maratus/serve (Answer, Reply, redirect)
import maratus/serve/folder (from-folder)

import books (books)

export answer, sections

-- | All resources, in the order of the menu.
sections: List (Section Unit)
sections = [section books]

answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = case http/req-path request of
  "/" -> Reply (redirect "/books")
  _ -> pages db anybody sections (layout request) request (\_ -> from-folder "public" request)

layout: WireRequest -> (title: String) -> Html -> Html
layout request title content = html!{
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      {head}
    </head>
    <body>
      <nav aria-label="Main"><ul>{menu sections () request}</ul></nav>
      <main>{content}</main>
    </body>
  </html>
}
```

`sections` is the list of all resources in the application. The addresses of a
resource start with its name. For all other addresses, the last argument of
`pages` is called. `menu` contains a link to each list, except for the resources
of which this person can't see any rows. `head` contains the style sheets and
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

## Changing the declaration

This version of `src/books.cinch` has limits for the strings, messages for the
constraints of the table, a search by author, and two more actions:

```diff title="src/books.cinch"
+import maratus/data/table (is)
 import maratus/resource (
-  Markdown, Resource, add, delete, edit, everybody, input, listed, needed, resource, shaped,
-  tallied
+  Markdown, Resource, add, changing, delete, edit, everybody, explained, input, listed, needed,
+  only-if, resource, searched, setting, shaped, tallied, up-to
 )
 
-import schema (Book, book, book-table)
+import schema (Book, book, book-state, book-table)
…
-      [input "Title" book.title |> needed
-      , input "Author" book.author |> needed |> listed
-      , input "Year" book.year |> listed
+      [input "Title" book.title |> needed |> up-to 200 |> explained "book_title_author_key" "This book is already on the list."
+      , input "Author" book.author |> needed |> up-to 200 |> listed |> searched
+      , input "Year" book.year |> listed |> explained "book_year_check" "Choose a year from 1400 to 2200."
…
-  , actions = [add everybody, edit everybody, delete everybody]
+  , actions =
+      [add everybody
+      , edit everybody
+      , changing "lend" "Lend" "It's lent now." (only-if (is book.state book-state.here)) |> setting book.state book-state.lent
+      , changing "take-back" "Take back" "It's here again." (only-if (is book.state book-state.lent)) |> setting book.state book-state.here
+      , delete everybody
+      ]
   }
```

### Inputs

The form field for an input depends on the type of the column: a select field
for a `CHECK` with a list of strings, a date picker for a date or a time, and a
checkbox for a boolean. Inputs are configured with functions after the pipe
operator `|>`:

| Function | Meaning |
| --- | --- |
| `needed`, `up-to`, `email`, `that` | the input is validated. A string can have up to 1,000 characters, or 100,000 in a Markdown or multi-line field. To set another limit, use `up-to` |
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

### Actions

For the actions `add`, `edit` and `delete`, there are default names and
messages. Use `adding`, `changing` and `removing` for others. The last argument
is a function that returns the rows on which somebody can perform the action,
such as `everybody` or `only-if` with a condition. With `setting`, a column is
set to a fixed value, and with `asking`, people are asked for confirmation.

There is no input in the form of `lend`, so this action is a button. It's only
displayed for books with the state `here`.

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
 import maratus/terminal (With, option)
 
 import schema (migrations)
-import site (answer)
+import site (answer, sections)
 
 main: [IO, STM] Int
 main = do
+  report (gaps sections)
   words <- asked [With "database" "FILE"]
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
pages of the last version without errors. Without `report`, there is only an
error message on the pages of such a resource, and the reason is in the log.

## References

In this example, there is a second table for the loans of the books:

```sql title="migrations/sqlite/0002-loans.sql"
CREATE TABLE loan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    book_id INTEGER NOT NULL REFERENCES book (id) ON DELETE CASCADE,
    borrower TEXT NOT NULL,
    lent_at INTEGER NOT NULL
) STRICT;

CREATE INDEX loan_book_id_idx ON loan (book_id);

ALTER TABLE book ADD COLUMN borrower TEXT NOT NULL DEFAULT '';
```

```sh
maratus resource loan loans
```

```cinch
loans: Resource actor Loan
loans = Resource
  { ..resource "loans" loan-table loan.borrower
  , seen = everybody
  , inputs =
      [input "Borrower" loan.borrower |> needed
      , input "Book" loan.book-id |> listed |> back-link "Loans"
      , input "Lent at" loan.lent-at |> listed
      ]
  , actions = [add everybody, edit everybody, delete everybody]
  }
```

```diff title="src/site.cinch"
 import books (books)
+import loans (loans)
…
-sections = [section books]
+sections = [section books, section loans]
```

The table to which `loan.book-id` refers is known from the migration. In a form,
people choose one of the books that they can see. If there are more than 50, they
can search for it in the same field. Elsewhere, the title of the book is
displayed as a link to its page. For every reference, there has to be a resource
with the other table in `sections`. If the rows of that table shouldn't have
pages, set `has-pages = False` there. Only their titles are displayed then.

With `back-link "Loans"`, a list with this label is added to the page of each
book. People can also filter the loans by a book, as in `/loans?book_id=12`.

What happens to other rows when a row is deleted depends on the foreign key.
With `ON DELETE CASCADE` they're deleted as well. Without an `ON DELETE` clause,
the row isn't deleted, and there is a message that other rows still refer to it.

The titles of rows that somebody can't see are hidden from them in lists and in
select fields.

## Further steps in an action

Use `also` for anything else that has to be done in the same transaction as the
action. Here, a loan is added whenever somebody lends a book:

```diff title="src/books.cinch"
-import maratus/data/table (is)
+import maratus/data/table (add-row, give, is)
 import maratus/resource (
-  Markdown, Resource, add, changing, delete, edit, everybody, explained, input, listed, needed,
-  only-if, resource, searched, setting, shaped, tallied, up-to
+  Action, Markdown, Resource, add, also, changing, delete, edit, everybody, explained, input,
+  listed, needed, only-if, only-in, resource, searched, setting, shaped, tallied, telling, up-to
 )
 
-import schema (Book, book, book-state, book-table)
+import schema (Book, book, book-state, book-table, loan, loan-table)
…
       , input "Notes" book.notes |> shaped Markdown
+      , input "Borrower" book.borrower |> needed |> only-in ["lend"]
       ]
…
-      , changing "lend" "Lend" "It's lent now." (only-if (is book.state book-state.here)) |> setting book.state book-state.lent
+      , lend
…
       , delete everybody
       ]
   }
+
+lend: Action actor Book
+lend = changing "lend" "Lend" "It's lent now." (only-if (is book.state book-state.here))
+  |> setting book.state book-state.lent
+  |> also (\db now -> add-row db loan-table
+       [give loan.book-id now.id
+       , give loan.borrower now.row.borrower
+       , give loan.lent-at now.time
+       ])
+  |> telling ["loans"]
```

Nobody has to add or change loans by hand any more:

```diff title="src/loans.cinch"
-import maratus/resource (
-  Resource, add, back-link, delete, edit, everybody, input, listed, needed, resource
-)
+import maratus/resource (Resource, back-link, everybody, falling, input, listed, needed, resource)
…
-      , input "Lent at" loan.lent-at |> listed
+      , input "Lent at" loan.lent-at |> listed |> falling
       ]
-  , actions = [add everybody, edit everybody, delete everybody]
   }
```

With the input for the borrower, `lend` has a form in place of the button. The
step is called once for each row, after the row has been changed. These are the
fields of `now`:

| Field | Contents |
| --- | --- |
| `row`, `before` | the row after the action, and before it. `before` is `None` in an action that adds a row |
| `id`, `title` | the ID of the row, and its title |
| `action` | the name of the action |
| `actor`, `time` | who performs the action, and when |
| `differences` | the inputs whose value was changed by the action, with the value before and after it as JSON |

If the result of a step is an error, nothing is saved. Return
`Err (Rejected "…")` for an error message to the person. Only use the database
in a step, because anything else, such as an email, can't be undone if the
transaction fails afterwards.

The open pages with this book are updated after the action. For the list of
loans, there has to be a further message, which is sent with
`telling ["loans"]`.

To record every action on a resource, add a [history](history.md).

To set a column to a value that depends on the person or on the time, use
`recording`. In the [admin example](../examples/admin/README.md), whoever adds a
row becomes the owner:

```cinch
    [[add (changed-by about) |> recording about.owner (\now -> now.actor.id), edit (changed-by about)]
```

## Calculated fields

A value that can be computed from the database doesn't have to be stored. How
often a book was lent, for example, is the number of its loans. Write a query
for it in `statements.sql`. The name consists of the table, a dot and the name
of the field:

```sql title="statements.sql"
-- How often the book was lent
-- name: book.times-lent
SELECT count(*) FROM loan WHERE loan.book_id = book.id AND may_see(loan.id);
```

In the query, you can use the columns of the row, such as `book.id` here. The
field is then used like a column:

```diff title="src/books.cinch"
       , input "Borrower" book.borrower |> needed |> only-in ["lend"]
+      , input "Times lent" book.times-lent |> listed
       ]
…
-      , delete everybody
+      , delete (only-if (is book.times-lent 0))
       ]
```

The number of loans is displayed in the list and on the page of a book, people
can sort the list by it, and only a book that was never lent can be deleted.
When somebody lends a book, the number is also updated on all open pages. A
calculated field can't be in a form, and assigning a value to it is a compile
error.

The result of the query has to be a single value. Use an aggregate such as
`max`, or `ORDER BY` with `LIMIT 1`. If the value is the ID of a row, the title
of that row is displayed as a link to its page.

A policy is required for each table in the query, as in every
[statement](databases.md#permissions-for-rows). In lists and on pages,
`may_see(loan.id)` is the condition in `seen` of the resource for the loans, so
only those that the person can see are counted. In the conditions for actions,
all loans count. A book can't be deleted if there are loans that are hidden from
the person.

For a value that depends on the time, use the parameters `:now` and `:today`, as
in `SELECT due_on < :today`. The day is that of the server's time zone, which
can be set with the variable `TZ`. In a container, the package `tzdata` is
required for this. On an open page, such a value is only updated together with
other changes.

The query is run for each book on a page, and for all books if the list is
sorted by the field. Add an index for the column in the condition, such as the
one for `loan (book_id)` in the migration above.

A column that is declared with `GENERATED ALWAYS AS` in a migration is also a
calculated field.

## Links through a join table

Use `linked` for a many-to-many relationship, such as the authors of a
publication. Two of the arguments are columns of the join table, first the
reference to this row and then the reference to the other row:

```cinch
      , linked "authors" "Authors" authorship.publication-id authorship.person-id |> in-order authorship.position |> listed |> back-link "Publications"
```

People choose the authors in the form of a publication. With `back-link`, the
publications are listed on the page of a person, where they can't be changed.
The list of publications can be filtered by a person, as in
`/publications?authors=12`.

The argument of `in-order` is the column for the position of each entry. When
people change the authors, all entries of this row in the join table are
replaced, so any other column there is reset to the default value.

A hidden author isn't mentioned in the form of a publication, and is still an
author after the form is saved.

## Permissions

The current user is called the actor, and is an argument of the functions in a
resource. Nobody signs in to the example in this guide, so the type of the actor
is `Unit` in `sections`, and the declarations have the type variable `actor`. In
the admin, the actor is an account:

```cinch
data Actor = { id: Id Account, name: String, role: Role }
```

The function in `seen` and the one for an action return the rows that an actor
can see or change. The result is `Everything`, `Nothing`, or `Only` with a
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
    _ -> signed-in members db (layout request) request (\visit actor -> page-for db (Visit { ..visit, uploads }) actor request path)
```

`follows` in a `Visit` is a function that returns the topics of messages about
the actor. When the role of a person is changed, such a message is sent, and the
role is looked up again for all open pages of this person.

## Pictures

The file name of an uploaded picture can be stored in a string column. There
can't be any other input in the action for this column, because the file is
uploaded with a separate form:

```cinch
  , input "Portrait" person.portrait |> shaped Picture |> only-in ["portrait"]
```

```cinch
  [changing "portrait" "Portrait" "Saved." (rights/changed-by person-owned)]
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
  if after.row.state == publication-state.published && is-empty (maybe [] identity (lookup "authors" after.links))
    then Some ("authors", "A published publication has to have at least one author.")
    else None
```

## Custom pages

To replace a generated page, match its address in `answer` before the call of
`pages`. To add content to the page of a row, use the field `more` of the
resource:

```cinch
  , more = programme-link
```

```cinch
programme-link: Actor -> Seen Event -> Html
programme-link _ event = html!{<p><a class="button" href={programme-address event.id}>Programme</a></p>}
```

The second argument contains everything that is displayed of the row: the
columns in `event.row`, the title and the linked rows. The value of a calculated
field is returned by `value-in`, as in `value-in book.times-lent seen`.

The [programme of an event](../examples/admin/src/admin/programme.cinch) in the
admin is a handwritten page. The talks are read with a separate statement, and
several of them can be published with the same action as on the generated pages.
`programme-page` returns a `View` for an actor. To convert it to a page for the
current user, use `visited visit`:

```cinch
      Some id -> Live (visited visit (programme-page db id)) inside
```

The name of a resource is also the topic of the messages about it. With
`topics = \_ -> ["books"]`, a message is sent to a page of yours after every
action that changes a book, whoever performs it and on whichever page. No
messages are sent for your own statements. The topic for a single book, as on
the page of that book, is `topic-of "books" id`.

`visited` and the other functions for custom pages are in
[maratus/resource/pages](../src/maratus/resource/pages.cinch): `trouble-text`
for the reason why an action failed, `shown-references` for a list of links to
rows, and `row-address` for the address of a row. The fields, tabs and messages
of the generated pages are components of
[maratus/ui](../src/maratus/ui.cinch), which you can also use in pages of your
own.

## Performing actions from code

Use `act` from [maratus/resource/store](../src/maratus/resource/store.cinch) to
perform an action without a page, with the same checks. In the admin, the sample
data is published in this way:

```cinch
  outcome <- act db sections about "publish" actor (map (\id -> Chosen { id = Id id, version = 1 }) ids) []
```

The last argument contains a string for each input of the action, with the name
of the column or link, as in
`[("title", "Middlemarch"), ("author", "George Eliot")]`. To create this list
from typed values, use `asked`, as in `asked [give book.title "Middlemarch"]`.
`ids-text` returns the string for a link. The result of a successful action
contains messages for open pages. Send them with `Telling`, or from a live page
in the field `messages` of a `Step`.

To read the rows that somebody can see, use `one` or `find-rows` from the same
module. For programs in other languages, there is a [JSON API](api.md).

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
      , person "Edda" [visit "/books/1", click "Lend", fill "Borrower" "Kofi", click "Lend", sees "It's lent now."]
      , person "Vera" [within ".buttons" [sees "Take back", sees-no "Lend", sees-no "Delete"], sees "Times lent 1"]
      , person "Vera" [click "Loans", click "Kofi", click "Middlemarch", sees "Kofi"]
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
